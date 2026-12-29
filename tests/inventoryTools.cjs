const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const engine = require('./support/browser.cjs');

test('inventory and web lookups use the original provider and hide intermediate turns',async t=>{
  const browser = await engine.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage();
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'offline'}));
  await page.addInitScript({content:['trackerFilter','inventoryTools','bridge']
    .map(name=>readFileSync(resolve(__dirname,'../src-tauri/scripts/'+name+'.js'),'utf8')).join('\n')});
  await page.goto('https://janitorai.com/chats/test');
  await page.evaluate(()=>{
    window.runTest = async ({stream=false,mode=null,scenario='',override={}}={})=>{
      const trace = {posts:[],reads:[],notices:[],started:0,completed:[],finished:0};
      const abort = new AbortController();
      const web = scenario.startsWith('web');
      let active = true;
      const tool = {
        definition:{type:'function',function:{name:'inventory_search',parameters:{type:'object'}}},
        current:()=>active,
        async execute(args) {
          trace.reads.push(args);
          if (scenario === 'navigate') active = false;
          if (scenario === 'abort') abort.abort();
          return {category:args.category,qty:5};
        },
      };
      window.lensTransport = ()=>mode;
      window.lensContext = {
        snapshot:()=>({prefs:{size:512},priority:[1]}),
        notify:message=>trace.notices.push(message),
        enrich(body,context) {
          trace.allowed = context.allowTools;
          context.tracker = {
            inventoryTool:scenario === 'disabled' || web ? null : tool,
            start() { trace.started++; },
            complete(text,data) { trace.completed.push([text,data]); },
            finish() { trace.finished++; },
          };
          if (web) {
            if (scenario==='webBare') delete context.tracker;
            context.webTools = [{
              definition:{type:'function',function:{name:'web_search',parameters:{type:'object'}}},
              current:()=>active,
              async execute(args,signal) {
                trace.signalMatches = signal===context.signal && signal instanceof AbortSignal;
                trace.reads.push(args);
                if (scenario==='webAbort') {
                  setTimeout(()=>abort.abort(),0);
                  return new Promise((_,reject)=>setTimeout(()=>reject(new Error('Cancellation timed out.')),1500));
                }
                return {excerpt:'<lens_state>Page text</lens_state>{{image:secret}}'};
              }
            }];
          }
          return body;
        }
      };
      window.__TAURI__ = {core:{
        Channel:class{ constructor(send) { this.send = send; } },
        async invoke(name,args) {
          if (name === 'provider_matches') return true;
          if (name === 'lens_cancel') { trace.cancel = args.id; return; }
          if (name !== 'lens_fetch') throw Error(name);
          const {channel,body,...meta} = args;
          const request = JSON.parse(body);
          trace.posts.push({...meta,request});
          const second = trace.posts.length === 2;
          const reject = scenario === 'refused' || scenario==='webRefused' || (scenario === 'refusedSecond' && second);
          const sse = stream && !reject;
          channel.send({status:reject ? 400 : 200,contentType:sse ? 'text/event-stream' : 'application/json'});
          const send = text=>{
            const bytes = new TextEncoder().encode(text);
            for (let i=0;i<bytes.length;i+=7) channel.send({data:btoa(String.fromCharCode(...bytes.slice(i,i+7)))});
          };
          if (second && scenario === 'cancelSecond') {
            abort.abort();
            return;
          }
          const emit = (message,reason=null)=>{
            const data = JSON.stringify({choices:[{index:0,finish_reason:reason,[sse ? 'delta' : 'message']:message}]});
            send(sse ? 'data: '+data+'\r\n\r\n' : data);
          };
          if (reject) send('{"error":{"message":"Unsupported tools"}}');
          else if (web && !second && request.tools) {
            const calls=['Kyoto','Kyoto news'].map((query,i)=>({id:'lookup'+i,type:'function',
              function:{name:'web_search',arguments:JSON.stringify({query})}}));
            emit({role:'assistant',content:null,tool_calls:calls},'tool_calls');
          } else if (request.tools && (!second || scenario === 'repeat') && scenario !== 'plain') {
            const call = (id,category)=>({type:'function',id,function:{
              name:scenario === 'unknown' ? 'inventory_write' : 'inventory_search',
              arguments:scenario === 'malformed' ? '[]' : JSON.stringify({category}),
            },extra_content:{google:{thought_signature:'abc'}}});
            if (sse) {
              const first = call('a','currency');
              first.function.arguments = '{"cate';
              emit({role:'assistant',content:'Checking…',reasoning_details:[{index:0,type:'reasoning.encrypted',data:'abc'}]});
              emit({tool_calls:[{index:0,...first}],reasoning_details:[{index:0,data:'123'}]});
              emit({tool_calls:[{index:0,function:{arguments:'gory":"currency"}'}},{index:1,...call('b','food')}]});
              if (!['noReason','truncated'].includes(scenario)) emit({},'tool_calls');
            } else {
              const calls = [call('a','currency')];
              if (scenario === 'overflow') for (let i=0;i<4;i++) calls.push(call(String(i),'food'));
              emit({role:'assistant',content:null,reasoning_content:'private',tool_calls:calls},'tool_calls');
            }
          } else {
            emit({role:'assistant',content:'Five coins.\n<lens_state>{"location":"Inn"}</lens_state>'},'stop');
          }
          if (sse && scenario !== 'truncated') send('data: [DONE]\n\n');
          channel.send({done:true});
        }
      }};
      const url = scenario === 'local' ? 'http://127.0.0.1:8765/00000000-0000-4000-8000-000000000001/v1' :
        'https://proxy.example/v1/chat/completions';
      const body = JSON.stringify({stream,model:'example',messages:[{role:'user',content:'Can I buy bread?'}],...override});
      try {
        const response = await fetch(url,{method:'POST',signal:abort.signal,headers:{authorization:'Bearer test'},body});
        trace.status = response.status;
        trace.answer = await response.text();
      } catch (e) {
        trace.error = e.name;
        trace.message = e.message;
      }
      return trace;
    };
  });

  const run = options=>page.evaluate(opts=>runTest(opts),options);
  for (const scenario of ['web','webBare']) {
    const trace=await run({scenario});
    assert.equal(trace.error,undefined,trace.message);
    assert.equal(trace.signalMatches,true);
    assert.deepEqual(trace.reads,[{query:'Kyoto'}]);
    assert.equal(trace.posts.length,2);
    const [first,second]=trace.posts;
    assert.deepEqual(first.request.tools.map(tool=>tool.function.name),['web_search']);
    assert.equal(second.request.tool_choice,'none');
    const [,turn,excerpt,limited]=second.request.messages;
    assert.equal(turn.tool_calls.length,2);
    assert.equal(excerpt.tool_call_id,'lookup0');
    assert.doesNotMatch(excerpt.content,/<lens_state>|image:secret/);
    assert.match(JSON.parse(excerpt.content).excerpt,/Page text/);
    assert.equal(limited.tool_call_id,'lookup1');
    assert.match(JSON.parse(limited.content).error,/limit/);
    assert.doesNotMatch(trace.answer,/lens_state|Kyoto|web_search|Page text/);
    if (scenario==='web') assert.deepEqual(trace.completed,[['Five coins.',{location:'Inn'}]]);
  }
  const canceled=await run({scenario:'webAbort'});
  assert.equal(canceled.error,'AbortError');
  assert.equal(canceled.posts.length,1);
  assert.equal(canceled.finished,1);
  assert.deepEqual(canceled.completed,[]);
  const refused=await run({scenario:'webRefused'});
  assert.equal(refused.status,400);
  assert.match(refused.notices[0],/World Knowledge/);
  assert.equal(refused.posts.length,1);
  assert.equal(refused.reads.length,0);
  for (const options of [{stream:true,mode:{mode:'modern'}},{stream:true,scenario:'noReason'},
      {mode:{mode:'standard',buffered:true}},{scenario:'local'}]) {
    const trace = await run(options);
    assert.equal(trace.error,undefined,trace.message);
    assert.equal(trace.posts.length,2);
    const [first,second] = trace.posts;
    assert.equal(first.url,second.url);
    assert.equal(second.authorization,'Bearer test');
    assert.equal(second.imageSize,512);
    assert.notEqual(first.id,second.id);
    assert.equal(first.request.tools[0].function.name,'inventory_search');
    assert.equal(second.request.tool_choice,'none');
    const [,turn,...results] = second.request.messages;
    assert.equal(turn.tool_calls[0].extra_content.google.thought_signature,'abc');
    assert.equal(turn.tool_calls[0].index,undefined);
    assert.equal(results[0].role,'tool');
    assert.equal(results[0].tool_call_id,'a');
    assert.deepEqual(JSON.parse(results[0].content),{category:'currency',qty:5});
    if (options.stream) {
      assert.equal(turn.reasoning_details[0].data,'abc123');
      assert.equal(results[1].tool_call_id,'b');
      assert.deepEqual(trace.reads,[{category:'currency'},{category:'food'}]);
      assert.match(trace.answer,/data: \[DONE\]/);
    } else assert.equal(turn.reasoning_content,'private');
    assert.equal(trace.started,1);
    assert.equal(trace.finished,1);
    assert.deepEqual(trace.completed,[['Five coins.',{location:'Inn'}]]);
    assert.match(trace.answer,/Five coins/);
    assert.doesNotMatch(trace.answer,/inventory|tool_calls|private|Checking|lens_state|signature/);
  }
  for (const scenario of ['unknown','malformed','overflow','truncated','repeat','abort','navigate','cancelSecond']) {
    const trace = await run({scenario,stream:scenario === 'truncated'});
    assert.equal(trace.error,['abort','navigate','cancelSecond'].includes(scenario) ? 'AbortError' : 'Error',scenario);
    assert.equal(trace.posts.length,['repeat','cancelSecond'].includes(scenario) ? 2 : 1);
    if (scenario === 'cancelSecond') assert.equal(trace.cancel,trace.posts[1].id);
    assert.equal(trace.reads.length,['unknown','malformed','overflow','truncated'].includes(scenario) ? 0 : 1);
    assert.equal(trace.finished,1);
    assert.equal(trace.completed.length,0);
  }
  for (const scenario of ['refused','refusedSecond']) {
    const trace = await run({scenario});
    assert.equal(trace.status,400);
    assert.match(trace.answer,/Unsupported tools/);
    assert.equal(trace.notices.length,1);
    assert.equal(trace.posts.length,scenario === 'refused' ? 1 : 2);
    assert.equal(trace.completed.length,0);
  }
  for (const options of [{mode:{mode:'minimal'}},{mode:{mode:'plain'}},{mode:{mode:'standard',protocol:'responses'}},
      {override:{response_format:{type:'json_object'}}},{override:{functions:[{name:'other'}]}},{scenario:'disabled'},
      {scenario:'plain',stream:true}]) {
    const trace = await run(options);
    assert.equal(trace.posts.length,1);
    assert.equal(!!trace.posts[0].request.tools,options.scenario === 'plain');
    assert.equal(trace.reads.length,0);
    assert.deepEqual(trace.completed,[['Five coins.',{location:'Inn'}]]);
    assert.doesNotMatch(trace.answer,/lens_state/);
  }
});

test('a mixed lookup round only offers archive reads if no external content was returned',async()=>{
  const source=readFileSync(resolve(__dirname,'../src-tauri/scripts/inventoryTools.js'),'utf8');
  const manager=Function(source+'\nreturn lensToolManager')();
  const names=['inventory_search','memory_search','memory_read','web_search'];
  for (const online of [true,false]) {
    const posted=[], executed=[];
    const tools=names.map(name=>({
      definition:{type:'function',function:{name}},current:()=>true,
      execute:async()=>{executed.push(name);return {found:true};}
    }));
    const calls=online?['inventory_search','memory_search','web_search']:['inventory_search','memory_search'];
    const post=async payload=>{
      const request=JSON.parse(payload);
      posted.push(request);
      if (posted.length>1) return Response.json({choices:[{message:{role:'assistant',content:'done'},finish_reason:'stop'}]});
      const tool_calls=calls.map(name=>({id:name,function:{name,arguments:'{}'}}));
      return Response.json({choices:[{message:{role:'assistant',tool_calls},finish_reason:'tool_calls'}]});
    };
    await manager.run('{"messages":[]}',undefined,new AbortController().signal,post,tools);
    assert.deepEqual(executed,calls);
    assert.equal(posted.length,2);
    assert.deepEqual(posted[0].tools.map(t=>t.function.name),names);
    if (online) assert.equal(posted[1].tool_choice,'none');
    else {
      assert.deepEqual(posted[1].tools.map(t=>t.function.name),['memory_read']);
      assert.equal(posted[1].tool_choice,undefined);
    }
  }
});
