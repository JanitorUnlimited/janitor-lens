// The provider bridge converts every supported protocol to Chat Completions.
// Filter *inside* the choice, before any text is delivered to Janitor.
const lensTrackerFilter = (contentType, onComplete) => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const decoder = new TextDecoder(), encoder = new TextEncoder();
  const choices = new Map();
  let buffer = '', streaming = /text\/event-stream/i.test(contentType) || undefined;
  let failed = false, completed = false;

  // Keep only the possible opening tag and its line break across deltas.
  // Once inside a block, even a truncated or malformed value stays private.
  function field(collect = true) {
    const tags = ['<lens_state','<scene_snapshot','<scene_tracking','<story_context','<web_reference'];
    let tail = '', block = '', closing, state = null, text = '', overflow = false;
    function write(chunk, final = false) {
      let raw = tail + chunk, visible = '';
      tail = '';
      while (raw) {
        if (block) {
          const end = raw.search(closing);
          if (end < 0) {
            // A closing tag can itself straddle two chunks.
            const split = Math.max(0, raw.length-24);
            tail = raw.slice(split);
            if (block.length + split > 32768) overflow = true;
            if (!overflow) block += raw.slice(0,split);
            break;
          }
          // A model can echo its instructions or a past turn's snapshot.
          // Hide either, but only accept the designated output block as new data.
          if (collect && block.startsWith('<lens_state')) {
            const match = !overflow && block.length+end <= 32768 &&
              (block + raw.slice(0,end)).match(/^<lens_state\s*>([\s\S]*)$/i);
            state = null;
            if (match) {
              try {
                const value = JSON.parse(match[1]);
                if (value && typeof value === 'object' && !Array.isArray(value)) state = value;
              } catch { /* Leave the last saved state intact. */ }
            }
          }
          block = '';
          overflow = false;
          raw = raw.slice(raw.indexOf('>',end)+1);
          continue;
        }
        const opening = /<(lens_state|scene_snapshot|scene_tracking|story_context|web_reference)\b/i.exec(raw);
        if (opening) {
          visible += raw.slice(0,opening.index).replace(/\r?\n$/,'');
          block = opening[0].toLowerCase();
          closing = new RegExp('</'+opening[1]+'\\s*>','i');
          raw = raw.slice(opening.index+block.length);
          continue;
        }
        const lt = raw.lastIndexOf('<');
        const partial = lt >= 0 && tags.some(tag=>tag.startsWith(raw.slice(lt).toLowerCase()));
        const safe = partial ? raw.slice(0,lt) : raw;
        if (final && (!partial || raw.length-lt === 1)) visible += raw;
        else {
          const prefix = safe.replace(/\r?\n$|\r$/,'');
          visible += prefix;
          tail = raw.slice(prefix.length);
        }
        break;
      }
      if (collect) text += visible;
      return visible;
    }
    return {write, get text() { return text; }, get state() { return block ? null : state; }};
  }

  function filter(payload) {
    if (payload?.error) failed = true;
    if (!Array.isArray(payload?.choices)) return;
    payload.choices.forEach((choice,i)=>{
      const index = choice.index ?? i;
      if (!choices.has(index)) choices.set(index,{content:field()});
      const item = choices.get(index);
      const message = choice.delta ?? choice.message ?? choice;
      // Token-level traces would duplicate the hidden values outside content.
      if (choice.logprobs) choice.logprobs = null;
      const key = message === choice ? 'text' : 'content';
      const final = !streaming || choice.finish_reason != null;
      if (choice.finish_reason != null) item.reason = choice.finish_reason;
      if (Array.isArray(message[key])) {
        const parts = message[key].filter(part=>typeof part?.text === 'string');
        parts.forEach((part,i)=>{ part.text = item.content.write(part.text, final && i === parts.length-1); });
      } else {
        const value = message[key];
        const clean = item.content.write(typeof value === 'string' ? value : '',final);
        if (clean || typeof value === 'string') message[key] = clean;
      }
      // Some providers expose thoughts in a separate visible panel.
      for (const key of ['reasoning','reasoning_content']) {
        if (typeof message[key] === 'string') {
          item[key] ??= field(false);
          message[key] = item[key].write(message[key],final);
        }
      }
      if (Array.isArray(message.reasoning_details)) {
        item.details ??= field(false);
        for (const part of message.reasoning_details) {
          if (typeof part?.text === 'string') part.text = item.details.write(part.text);
        }
      }
    });
  }

  function complete(terminal) {
    if (completed) return;
    completed = true;
    const choice = choices.get(0) ?? choices.values().next().value;
    if (!choice || failed) return;
    if (choice.reason != null ? choice.reason !== 'stop' : !terminal) return;
    if (choice.content.text.trim()) onComplete(choice.content.text, choice.content.state);
  }

  function parse(data) {
    try { return JSON.parse(data); }
    catch { throw new Error(tr('The provider returned an invalid chat response.')); }
  }
  function event(raw) {
    const headers = [], data = [];
    for (const line of raw.split(/\r\n|\n|\r/)) {
      if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      else if (/^(?:id|retry|event|):/.test(line)) headers.push(line);
    }
    if (headers.some(line=>/^event:\s*error\s*$/.test(line))) failed = true;
    const body = data.join('\n').trim();
    if (body === '[DONE]') {
      // Some providers send no stop delta. Release any final ordinary
      // newline or less-than sign held while checking for a split marker.
      const last = [];
      for (const [index,item] of choices) {
        const content = item.content.write('',true);
        if (content) last.push({index,delta:{content}});
      }
      complete(true);
      headers.push('data: [DONE]');
      if (last.length) headers.unshift('data: '+JSON.stringify({choices:last})+'\n');
    } else if (body) {
      const payload = parse(body);
      filter(payload);
      headers.push('data: '+JSON.stringify(payload));
    }
    return headers.length ? headers.join('\n')+'\n\n' : '';
  }

  function read(chunk, final) {
    buffer += decoder.decode(chunk,{stream:!final});
    if (streaming == null && buffer.trim()) streaming = !/^\s*[\[{]/.test(buffer);
    if (!streaming) {
      if (!final || !buffer.trim()) return encoder.encode('');
      const payload = parse(buffer);
      filter(payload);
      complete(true);
      return encoder.encode(JSON.stringify(payload));
    }
    let output = '', offset = 0;
    const separator = /\r\n\r\n|\n\n|\r\r/g;
    for (let match; (match = separator.exec(buffer));) {
      output += event(buffer.slice(offset,match.index));
      offset = separator.lastIndex;
    }
    buffer = buffer.slice(offset);
    if (final) {
      if (buffer.trim()) output += event(buffer);
      complete(false);
    }
    return encoder.encode(output);
  }
  return {push:chunk=>read(chunk,false),finish:()=>read(undefined,true)};
};
