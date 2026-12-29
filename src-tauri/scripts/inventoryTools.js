// A single provider conversation for all read-only tools. Intermediate
// assistant turns and results never enter the Janitor transcript.
const lensToolManager = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const maxCalls = 4;
  const progress=(text,signal)=>typeof lensFeedback!=='undefined' ? lensFeedback.progress(text,signal) : null;
  const invalid = () => new Error(tr('The model returned an invalid tool call.'));
  const parse = raw => {
    try { return JSON.parse(raw); }
    catch { throw invalid(); }
  };

  const compatible = options=>!options || (!options.protocol && ['standard','modern'].includes(options.mode));
  function supported(body,compatibility) {
    if (!compatible(compatibility)) return false;
    let payload;
    try { payload = JSON.parse(body); } catch { return false; }
    return Array.isArray(payload?.messages) && payload.messages.length > 0 &&
      payload.messages.every(m=>['system','developer','assistant','user'].includes(m?.role) &&
        (!m.tool_calls || (Array.isArray(m.tool_calls) && !m.tool_calls.length)) && !m.function_call) &&
      (payload.n == null || Number(payload.n) === 1) &&
      (payload.response_format == null || payload.response_format.type === 'text') &&
      (payload.tools == null || (Array.isArray(payload.tools) && !payload.tools.length)) &&
      (payload.tool_choice == null || payload.tool_choice === 'auto') &&
      payload.functions == null && payload.function_call == null;
  }

  // A tool call can arrive after ordinary prose or across any number of
  // events. Hold the candidate turn until we know whether it is the answer.
  async function read(response) {
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let raw = '', size = 0;
    for (;;) {
      const {done,value} = await reader.read();
      if (done) return raw + decoder.decode();
      size += value.byteLength;
      if (size > 16 * 1024 * 1024) {
        await reader.cancel();
        throw new Error(tr('The tool response exceeded 16 MB.'));
      }
      raw += decoder.decode(value,{stream:true});
    }
  }

  function* frames(raw) {
    if (/^\s*\{/.test(raw)) {
      yield parse(raw);
      return;
    }
    let done = false;
    for (const event of raw.split(/\r\n\r\n|\n\n|\r\r/)) {
      const lines = event.split(/\r\n|\n|\r/);
      if (lines.some(line=>/^event:\s*error\s*$/.test(line))) throw invalid();
      const data = lines.filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n').trim();
      if (!data) continue;
      if (done) throw invalid();
      if (data === '[DONE]') { done = true; continue; }
      yield parse(data);
    }
  }

  // Reassemble only the fields needed to replay an assistant tool turn.
  // Some providers bind the result to signatures in reasoning_details or
  // extra_content. Preserve them on the round trip to the same provider.
  function toolTurn(raw) {
    const calls = [], details = new Map(), turn = {role:'assistant',content:null};
    let reason, failed = false;
    for (const frame of frames(raw)) {
      if (frame?.error) failed = true;
      if (!frame?.choices?.length) continue; // usage or keepalive
      const choice = frame.choices[0];
      if (frame.choices.length !== 1 || (choice.index ?? 0) !== 0) throw invalid();
      reason = choice.finish_reason ?? reason;
      const delta = choice.message ?? choice.delta;
      if (!delta) continue;
      if (delta.function_call || (delta.role && delta.role !== 'assistant')) throw invalid();
      for (const key of ['content','reasoning','reasoning_content']) {
        if (typeof delta[key] === 'string') turn[key] = (turn[key] ?? '') + delta[key];
      }
      if (Array.isArray(delta.content)) turn.content = delta.content;
      if (delta.extra_content) turn.extra_content = delta.extra_content;
      for (const part of delta.reasoning_details ?? []) {
        const key = part.index ?? part.id ?? details.size;
        const prior = details.get(key), merged = {...prior,...part};
        for (const field of ['text','data','summary','signature']) {
          if (typeof prior?.[field] === 'string' && typeof part[field] === 'string') merged[field] = prior[field] + part[field];
        }
        details.set(key,merged);
      }
      if (delta.tool_calls == null) continue;
      if (!Array.isArray(delta.tool_calls)) throw invalid();
      for (const [i,chunk] of delta.tool_calls.entries()) {
        const index = chunk?.index ?? i;
        if (!chunk || !Number.isInteger(index) || index < 0 || index >= maxCalls) throw invalid();
        const call = calls[index] ??= {type:'function',function:{name:'',arguments:''}};
        if (chunk.type != null && chunk.type !== 'function') throw invalid();
        if (chunk.id) {
          if (call.id && call.id !== chunk.id) throw invalid();
          call.id = chunk.id;
        }
        if (chunk.extra_content) call.extra_content = chunk.extra_content;
        for (const key of ['name','arguments']) {
          const value = chunk.function?.[key];
          if (value == null) continue;
          if (typeof value !== 'string' || call.function[key].length + value.length > 2048) throw invalid();
          call.function[key] += value;
        }
      }
    }
    if (!calls.length) {
      if (reason === 'tool_calls' || reason === 'function_call') throw invalid();
      return null;
    }
    // Some compatible servers omit finish_reason. Only a complete document
    // or an explicit stream terminator can authorize a follow-up in that case.
    const complete = /^\s*\{/.test(raw) || /^data:\s*\[DONE\]\s*$/m.test(raw);
    if (failed || (reason == null ? !complete : !['tool_calls','stop'].includes(reason))) throw invalid();
    if (details.size) turn.reasoning_details = [...details.values()];
    turn.tool_calls = calls;
    return turn;
  }

  function argumentsFor(calls,available,ids) {
    if (ids.size+calls.length>maxCalls) throw invalid();
    return Array.from(calls,call=>{
      if (!available.has(call?.function.name) || typeof call.id !== 'string' ||
          !call.id || call.id.length > 256 || ids.has(call.id)) throw invalid();
      ids.add(call.id);
      const args = parse(call.function.arguments);
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw invalid();
      return args;
    });
  }

  // Policies belong to Lens, never to model-supplied arguments. Enabling a
  // follow-up still requires the chat to have registered both tools.
  const policies = new Map([
    ['memory_search',{followUp:'memory_read'}],
    ['web_search',{external:true,limit:1}],
  ]);
  class TurnTools {
    constructor(tools,signal) {
      this.tools = tools;
      this.signal = signal;
      this.ids = new Set();
      this.uses = new Map();
      this.available = new Map();
      for (const tool of tools) {
        const name = tool.definition.function.name;
        if (!name || this.available.has(name)) throw invalid();
        this.available.set(name,tool);
      }
    }
    current() { return this.tools.every(tool=>tool.current()); }
    check() {
      if (this.signal.aborted) throw this.signal.reason;
      if (!this.current()) throw new DOMException(tr('The active chat changed.'), 'AbortError');
    }
    definitions() {
      return Array.from(this.available.values(),tool=>tool.definition);
    }
    rejected() {
      if (!this.current()) return;
      const web = this.tools.some(t=>policies.get(t.definition.function.name)?.external);
      const settings = web ? (this.tools.length===1 ? tr('World Knowledge') : tr('World Knowledge and model lookups'))
        : tr('“Allow model lookups”');
      lensContext.notify(tr('The provider rejected the request. Try turning off ')+settings+tr(' for this model.'));
    }
    async execute(name,args) {
      this.check();
      const count = this.uses.get(name) || 0;
      const limit = policies.get(name)?.limit ?? maxCalls;
      if (count>=limit) return {error:'Lookup limit reached. Use the available results.'};
      this.uses.set(name,count+1);
      // Between provider requests there is no active stream to cancel. Pass
      // the same signal to the tool and stop waiting even for a slow IPC call.
      const {signal} = this;
      let cancel;
      const canceled = new Promise((_,reject)=>{
        cancel = ()=>reject(signal.reason);
        signal.addEventListener('abort',cancel,{once:true});
      });
      const label={inventory_search:tr('Checking inventory…'),memory_search:tr('Searching memory…'),memory_read:tr('Reading past scenes…')}[name];
      const finish=label && progress(label,signal);
      try {
        const task = async ()=>this.available.get(name).execute(args,signal);
        const result = await Promise.race([canceled,task()]);
        this.check();
        return result;
      } finally {
        finish?.();
        signal.removeEventListener('abort',cancel);
      }
    }
    followUp(calls) {
      const rules = calls.map(call=>policies.get(call.function.name));
      // No further lookups after exposing the model to an external page.
      if (this.ids.size>=maxCalls || rules.some(rule=>rule?.external)) return false;
      const next = new Map();
      for (const rule of rules) {
        const name = rule?.followUp;
        if (name && this.available.has(name)) next.set(name,this.available.get(name));
      }
      this.available = next;
      return next.size>0;
    }
  }

  async function run(body,tracker,signal,post,extraTools=[],onToolSuccess) {
    const tools = new TurnTools([tracker?.inventoryTool,...extraTools].filter(Boolean),signal);
    const payload = JSON.parse(body);
    payload.tools = tools.definitions();
    let failure;
    tracker?.start();
    try {
      for (let round=0; round<3; round++) {
        tools.check();
        const finish=progress(tr('Writing reply…'),signal);
        let response,raw;
        try {
          response = await post(JSON.stringify(payload));
          if (!response.ok || !response.body) {
            if ([400,404,422].includes(response.status)) tools.rejected();
            return response;
          }
          raw = await read(response);
        } finally { finish?.(); }
        tools.check();
        const turn = toolTurn(raw);
        if (!turn) {
          if (round>0) onToolSuccess?.();
          if (!tracker) return new Response(raw,{status:response.status,headers:response.headers});
          const filter = lensTrackerFilter(response.headers.get('content-type'),tracker.complete);
          const data = filter.push(new TextEncoder().encode(raw)), tail = filter.finish();
          const answer = new Uint8Array(data.length + tail.length);
          answer.set(data);
          answer.set(tail,data.length);
          return new Response(answer,{status:response.status,headers:response.headers});
        }
        if (payload.tool_choice==='none') throw new Error(tr('The model exceeded the lookup limit.'));
        const args = argumentsFor(turn.tool_calls,tools.available,tools.ids);
        payload.messages.push(turn);
        for (const [i,call] of turn.tool_calls.entries()) {
          const result = await tools.execute(call.function.name,args[i]);
          const content = JSON.stringify(result).replace(/</g,'\\u003c').replace(/>/g,'\\u003e')
            .replace(/\{\{(?:image|file):/gi,'[Attachment omitted]');
          payload.messages.push({role:'tool',tool_call_id:call.id,content});
        }
        if (round===0 && tools.followUp(turn.tool_calls)) payload.tools = tools.definitions();
        else payload.tool_choice = 'none';
      }
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      tracker?.finish(failure);
    }
  }
  return {compatible,supported,run};
})();
