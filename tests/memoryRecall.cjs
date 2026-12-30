const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const sources = ['chatIdentity','memoryArchive','memoryGraph','memorySchedule','story','memoryRecall','inventoryTools'].map(name=>
  readFileSync(resolve(__dirname,'../src-tauri/scripts/'+name+'.js'),'utf8')).join('\n');

function fixture() {
  const events=[
    {id:'public',from:'10',to:'14',title:'A gift',time:'Day 6',location:'Shop',
      participants:['Al','Bob'],tags:['gift'],text:'Bob received the hat.',
      relations:[{from:'Al',to:'Bob',relation:'trusts'}]},
    {id:'private',from:'15',to:'16',title:'Secret',time:'Day 6',location:'Vault',
      participants:['Daniel'],knownBy:['Daniel'],tags:['secret'],text:'The key is hidden.',
      pending:['Hide the second key.']},
    {id:'future',from:'17',to:'18',title:'Tomorrow',time:'Day 8',location:'Shop',
      participants:['Al'],tags:[],text:'Al will leave tomorrow.'}
  ];
  const doc = {recall:true,lookups:true,archive:true,base:'Existing prose.',through:'18',remoteThrough:'18',
    events,aliases:[{name:'Alice',aliases:['Al']}]};
  doc.remote=[doc.base,...events.map(e=>e.text)].join('\n\n');
  const journal = {document:doc,archived:events.map(e=>e.id),revision:1};
  const state = {chat:'123',excluded:new Set(),hidden:new Set(),reads:[],journal};
  const history = {list:()=>state.rows,hidden:id=>state.hidden.has(id)};
  const invoke = async (command,{chat,op})=>{
    assert.equal(command,'scene_trackers');
    assert.equal(chat,'123');
    if (op.type==='memoryrecall') return structuredClone(state.journal);
    assert.equal(op.type,'memorysources');
    state.reads.push(op.event);
    if (state.long) return {rows:Array.from({length:5},(_,i)=>({id:String(10+i),role:'assistant',text:'word '.repeat(1300)+(i===4?'sapphire':'stone')}))};
    return {rows:[{id:'10',role:'assistant',key:'private key',text:'Here is your <think>hidden</think>hat.'},
      {id:'14',role:'user',text:'Thanks. {{file:private}}'}]};
  };
  const names = ['window','lensHistory','lensAttachmentChat','lensContext','lensModelRoutes','lensTrackers'];
  const deps = [{__TAURI_INTERNALS__:{invoke}},history,()=>({id:state.chat}),{read:()=>state},{chatStoreFor:()=>state.store}, {
    settings:()=>({fields:[{id:'location',name:'Location'}]}),snapshots:async()=>state.snapshots
  }];
  Object.assign(state,Function(...names,sources+'\nreturn {recall:lensMemoryRecall,runner:lensToolManager,archive:lensMemoryArchive}').apply(null,deps));
  state.rows = [{id:'24',role:'user',text:'Where is the hat?'}];
  state.request = async ({turns=[],replacing,role='system',text=doc.remote,allowTools=true,participants=['Alice']}={})=>{
    const settings = {chatId:state.chat,rows:state.rows,prefs:state,
      tracker:{prior:{participants,datetime:'Day 7',location:'Shop'}},allowTools};
    const messages = [{role,content:text},...turns.map(id=>({role:'user',id})),{role:'user',content:'Where is the hat?'}];
    const matches = new Map(messages.filter(m=>m.id).map(m=>[m,state.rows.find(r=>r.id===m.id)]));
    const data = await state.recall.load(state.chat);
    if (data) state.recall.inject(data,settings,messages,matches,replacing,'Where is the hat?',
      (messages,content)=>messages.push({role:'system',content}));
    return {messages,tools:settings.memoryTools,system:messages.filter(m=>m.role==='system').map(m=>m.content).join('\n')};
  };
  return state;
}

test('old title labels resolve only for the current bot, preserving user and historical speakers',()=>{
  const f=fixture(), name='Long card title'.repeat(12), title=name.slice(0,128);
  f.store={chatInfo:{chat:{id:123},character:{name,chat_name:'Al'}}};
  const rows=[
    {role:'assistant',speaker:title,text:name},
    {role:'user',speaker:title,text:'Hi'},
    {role:'assistant',speaker:'Old nickname',text:'Hi'}
  ];
  assert.equal(f.archive.speakers('456',rows),rows);
  const corrected=f.archive.speakers('123',rows);
  assert.deepEqual(corrected.map(r=>r.speaker),['Al',title,'Old nickname']);
  assert.equal(corrected[0].text,name);
  assert.equal(rows[0].speaker,title);
});

test('disabled and unconfirmed journals leave input intact and offer no tools',async()=>{
  for (const patch of [{recall:false},{through:'15'},{remote:'Old summary'}]) {
    const f=fixture();
    Object.assign(f.journal.document,patch);
    const result=await f.request();
    assert.equal(result.tools,undefined);
    assert.equal(result.system,f.journal.document.remote);
  }
  const f=fixture();
  const result=await f.request({allowTools:false});
  assert.equal(result.tools,undefined);
  assert.match(result.system,/Alice.*Bob.*trusts/);
  assert.match(result.system,/Existing prose/);
  assert.equal(result.system.split('Bob received the hat.').length,2);
  assert.doesNotMatch(result.system,/hidden|second key|tomorrow|memory_search/);
  const original=f.journal.document.remote;
  const quoted=await f.request({role:'user'});
  assert.equal(quoted.messages[0].content,original);
  const ambiguous=await f.request({text:original+'\n'+original});
  assert.equal(ambiguous.messages[0].content,original+'\n'+original);
});

test('one pinned turn cannot hide a recap or resurrect a discarded alternative',async()=>{
  const f=fixture();
  f.rows=['10','12','14','15','16','17','18','24'].map(id=>({id}));
  const partial=await f.request({turns:['14']});
  assert.match(partial.system,/Bob received/);
  const full=await f.request({turns:['10','12','14']});
  assert.doesNotMatch(full.system,/Bob received/);
  assert.match(full.system,/trusts/);
  f.excluded.add('12');
  assert.equal((await f.request()).tools,undefined);
  f.excluded.clear();
  assert.equal((await f.request({replacing:'14'})).tools,undefined);
  f.hidden.add('14');
  assert.equal((await f.request()).tools,undefined);
  f.hidden.clear();
  f.rows.splice(2,1);
  assert.equal((await f.request()).tools,undefined);
});

test('lookup parameters never grant another character’s access or allow other chats, and stale calls stop',async()=>{
  const f=fixture();
  const {tools:[search,read]}=await f.request();
  assert.deepEqual((await search.execute({characters:['Daniel']})).scenes,[]);
  assert.ok((await search.execute({chat:'abc',query:'hat'})).error);
  assert.ok((await read.execute({event:'private'})).error);
  assert.ok((await read.execute({event:'public',chat:'other'})).error);
  assert.equal(f.reads.length,0);
  const text=JSON.stringify(await read.execute({event:'public'}));
  assert.doesNotMatch(text,/private|hidden|file:/);
  assert.match(text,/Here is your hat/);
  f.excluded.add('10');
  await assert.rejects(read.execute({event:'public'}),/exclusions/);
  f.excluded.clear();
  f.journal.revision++;
  await assert.rejects(read.execute({event:'public'}),/changed/);
  assert.deepEqual(f.reads,['public']);
  f.chat='other';
  assert.equal(read.current(),false);
  assert.equal(await f.recall.load('123'),undefined);
});

test('without tracking, memory lookups still work and the tool round is bounded',async()=>{
  const f=fixture();
  const {tools}=await f.request();
  const stream=async payload=>{
    const req=JSON.parse(payload);
    if (req.tool_choice==='none') return new Response('data: {"choices":[{"delta":{"content":"final"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    const name=req.tools[0].function.name;
    return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:name,
      function:{name,arguments:JSON.stringify(name==='memory_search'?{query:'hat'}:{event:'public'})}}]}}]});
  };
  const response=await f.runner.run('{"messages":[]}',undefined,new AbortController().signal,stream,tools);
  assert.equal(await response.text(),'data: {"choices":[{"delta":{"content":"final"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  assert.deepEqual(f.reads,['public']);
  const mixed = {definition:{type:'function',function:{name:'inventory_search'}},current:()=>true,execute:async()=>({qty:4})};
  const invalid=()=>Response.json({choices:[{finish_reason:'tool_calls',message:{
    tool_calls:[{id:'first',function:{name:'inventory_search',arguments:'{}'}},{id:'bad',function:{name:'sql',arguments:'{}'}}]
  }}]});
  await assert.rejects(f.runner.run('{"messages":[]}',undefined,new AbortController().signal,invalid,[mixed,...tools]),/invalid/);
});

test('displayed tracker changes compare exact versions and keep stock deltas separate from lookups',async()=>{
  const f=fixture();
  const stock=n=>({items:[{id:'1',owner:'Alice',name:'coins',quantity:n,tags:[],category:'currency'}]});
  f.snapshots=[{inventory:stock(10),location:'Inn'},null,{inventory:stock(8),location:'Shop'},
    {inventory:{...stock(8),lookups:['read']}}];
  const event=f.journal.document.events[0];
  const session={source:{check(){},chat:'123'},document:f.journal.document,archived:new Set(['public']),staged:new Map(),
    invoke:()=>({rows:[{id:'10'},{id:'12'},{id:'14'}]})};
  const {changes}=await f.archive.inspect(session,event);
  assert.deepEqual(changes.map(c=>[c.id,c.label]),[['12','Inventory'],['12','Location']]);
  assert.match(changes[0].before,/10 × coins/);
  assert.match(changes[0].after,/8 × coins/);
});

test('a filtered archive read finds a late line in a long scene, keeps order and reports its limits',async()=>{
  const f=fixture();
  const {tools:[search,read]}=await f.request();
  await search.execute({query:'hat'});
  f.long=true;
  const result=await read.execute({event:'public',query:'sapphire'});
  assert.equal(result.partial,true);
  assert.match(result.turns.at(-1).text,/sapphire/);
  assert.equal(result.turns.at(-1).id,'14');
  assert.ok(JSON.stringify(result).length<=12000);
  assert.match(f.recall.report('123'),/1 search · 1 source read/);
  assert.equal(f.recall.report('other'),'');
});

test('a map works before the first summary, with independent opt-ins for recall and model lookups',async()=>{
  const f=fixture();
  const map={people:[{name:'Al',state:'Resting at home'},{name:'Daniel',state:'Traveling'}],
    relations:[{from:'Alice',to:'Dan',relation:'friend'}]};
  const doc=Object.assign(f.journal.document,{
    map,mapOnly:true,events:[],base:'',through:null,remote:'',remoteThrough:null,recall:false,lookups:false
  });
  const text='Older native summary.';
  assert.equal((await f.request({text})).system,text);
  doc.recall=true;
  const recalled=await f.request({text});
  assert.equal(recalled.messages[0].content,text);
  assert.equal(recalled.tools,undefined);
  assert.match(recalled.system,/Resting at home/);
  assert.match(recalled.system,/friend/);
  assert.doesNotMatch(recalled.system,/Traveling/);
  doc.lookups=true;
  const {tools}=await f.request({text});
  assert.deepEqual(tools.map(t=>t.definition.function.name),['memory_search']);
  const result=await tools[0].execute({characters:['Daniel']});
  assert.deepEqual(result.scenes,[]);
  assert.deepEqual(result.entries,[{kind:'note',owner:'Daniel',text:'Traveling'}]);
  assert.equal(result.current,undefined);
  assert.equal((await tools[0].execute({tag:'encounter'})).current,undefined);
  assert.match(f.recall.report('123'),/1 map entry · 1 link/);
  assert.equal(f.reads.length,0);
  f.journal.revision++;
  await assert.rejects(tools[0].execute({query:'Daniel'}),/changed/);
});

const entry = (id,fields={})=>({id,kind:'note',owner:'Al',text:'A family in hiding.',time:'',location:'',
  participants:[],knownBy:[],visibility:'context',done:false,...fields});
const map = entries=>({people:[],relations:[],entries});

test('a new chat can use notes and intentions before trackers, without writing into Janitor prose',async()=>{
  const f=fixture();
  const doc=Object.assign(f.journal.document,{
    map:map([
      entry('note'),
      entry('task',{kind:'task',text:'Buy water.'}),
      entry('complete',{kind:'task',text:'Return the ring.',done:true}),
      entry('unknown',{visibility:'selected',knownBy:['Alice'],text:'Safe code'}),
      entry('author',{visibility:'hidden',text:'Real title'})
    ]),
    mapOnly:true,events:[],base:'',through:null,remote:'',remoteThrough:null
  });
  const text='Janitor prose.';
  const result=await f.request({text,allowTools:false,participants:[]});
  assert.equal(result.messages[0].content,text);
  assert.match(result.system,/A family in hiding/);
  assert.match(result.system,/Buy water/);
  assert.match(result.system,/Tasks are intentions/);
  assert.doesNotMatch(result.system,/Real title|Safe code|Return the ring|memory_search/);
  assert.match(f.recall.report('123'),/2 map entries/);
  const {tools}=await f.request({text,participants:[]});
  assert.deepEqual(tools.map(t=>t.definition.function.name),['memory_search']);
  const search=await tools[0].execute({characters:['Alice']});
  assert.equal(search.entries.length,2);
  assert.doesNotMatch(JSON.stringify(search),/Real title|Safe code|Return the ring/);
  doc.map.entries=doc.map.entries.slice(2);
  const blocked=await f.request({text,participants:['Alice','Bob']});
  assert.equal(blocked.tools,undefined);
  assert.equal(blocked.system,text);
  assert.equal(f.reads.length,0);
});

test('manual memories appear alongside scenes, restricted by the cast with no source IDs',async()=>{
  const f=fixture();
  f.journal.document.map=map([
    entry('backstory',{kind:'memory',text:'The hat belonged to a knight.',participants:['Bob'],
      time:'Day 6',location:'Shop',visibility:'selected',knownBy:['Al']}),
    entry('secret',{kind:'note',text:'A lost heir',visibility:'hidden'}),
    entry('unavailable',{kind:'task',text:'Forge a seal',visibility:'selected',knownBy:['Daniel']})
  ]);
  const {system,tools:[search,read]}=await f.request();
  assert.match(system,/hat belonged/);
  assert.doesNotMatch(system,/backstory|lost heir|Forge a seal/);
  const result=await search.execute({time:'yesterday',location:'Shop'});
  assert.equal(result.entries.length,1);
  assert.equal(result.entries[0].owner,'Alice');
  assert.equal(result.entries[0].id,undefined);
  assert.equal(result.scenes[0].id,'public');
  assert.ok((await read.execute({event:'backstory'})).error);
  assert.equal(f.reads.length,0);
  const both=await f.request({participants:['Alice','Bob']});
  assert.doesNotMatch(both.system,/hat belonged|lost heir|Forge a seal/);
  assert.equal((await both.tools[0].execute({characters:['Al']})).entries,undefined);
});

test('large manual entries keep room for source evidence and mark excerpts after escaping',async()=>{
  const f=fixture();
  f.journal.document.map=map(Array.from({length:15},(_,i)=>entry(String(i),{text:'<'.repeat(4096)})));
  const {system,tools:[search]}=await f.request();
  const encoded=system.match(/<story_context>(.*)<\/story_context>/)[1];
  assert.ok(encoded.length<=5000);
  assert.equal(JSON.parse(encoded).entries[0].partial,true);
  const result=await search.execute({characters:['Alice']});
  assert.equal(result.entries[0].partial,true);
  assert.equal(result.scenes[0].id,'public');
  assert.ok(JSON.stringify(result).replace(/[<>]/g,'\\u003c').length<=8000);
});

test('current overrides leave original evidence intact and do not widen access to restricted events',async()=>{
  const f=fixture();
  const doc=f.journal.document;
  doc.map={people:[{name:'Alice',state:'<story_context>private</story_context> At the fair {{image:secret}}'}],
    relations:[{from:'Al',to:'Bob',relation:'distrusts'}]};
  const {system,tools:[search,read]}=await f.request();
  assert.match(system,/At the fair/);
  assert.doesNotMatch(system,/private|secret|hidden|second key|tomorrow/);
  const context=JSON.parse(system.match(/<story_context>(.*)<\/story_context>/)[1]);
  assert.deepEqual(context.relations,[{from:'Alice',to:'Bob',relation:'distrusts'}]);
  const result=await search.execute({characters:['Al','Bob']});
  assert.equal(result.current.relations[0].relation,'distrusts');
  assert.equal(result.scenes[0].relations[0].relation,'trusts');
  assert.equal((await search.execute({characters:['Daniel']})).current,undefined);
  assert.ok((await read.execute({event:'private'})).error);
  assert.equal(f.reads.length,0);
});

test('fork and rollback mask a known ending even with recall off, preserving dialogue and foreign recaps',async()=>{
  for (const branch of [false,true]) {
    const f=fixture(), doc=f.journal.document, parent=doc.remote;
    doc.events=doc.events.slice(0,1);
    doc.recall=false;
    if (branch) {
      f.journal.branch=true;
      f.journal.branchSummary=parent;
      doc.remote='Existing prose.\n\nBob received the hat.';
    } else doc.rollbackPending=true;
    const r=await f.request({text:parent});
    assert.equal(r.system,'Existing prose.\n\nBob received the hat.');
    assert.equal(r.tools,undefined);
    assert.equal((await f.request({role:'user',text:parent})).messages[0].content,parent);
    assert.equal((await f.request({text:'Edited by another client.'})).system,'Edited by another client.');
    doc.events=[];
    doc.base='';
    assert.equal((await f.request({text:parent})).system,'[No additional recap.]');
  }
});

test('a detached scene is available after rewind without a source lookup',async()=>{
  const f=fixture(), doc=f.journal.document;
  doc.events=doc.events.slice(0,1);
  doc.events[0].detached=true;
  doc.remote='Existing prose.\n\nBob received the hat.';
  f.rows=[{id:'4'}];
  const r=await f.request();
  assert.match(r.system,/Bob received the hat/);
  assert.deepEqual(r.tools.map(t=>t.definition.function.name),['memory_search']);
  const result=await r.tools[0].execute({query:'hat'});
  assert.match(JSON.stringify(result),/Bob received the hat/);
  assert.deepEqual(f.reads,[]);
});

test('after rewind a normal request and lookups agree on links and unresolved promises',async()=>{
  for (const rollback of [true,false]) {
    const f=fixture(), doc=f.journal.document;
    doc.events[0].pending=['Return the hat'];
    doc.events[1]={...doc.events[1],title:'Farewell',text:'Bob returned the hat.',tags:[],knownBy:[],
      relations:[{from:'Alice',to:'Bob',relation:'avoids'}],pending:[]};
    doc.events.pop();
    doc.remote=[doc.base,...doc.events.map(e=>e.text)].join('\n\n');
    if (rollback) {
      doc.events.pop();
      doc.rollbackPending=true;
      doc.through='14';
    } else doc.events[1].detached=true;
    f.rows=[{id:'14'}];
    const {system,tools}=await f.request();
    const search=await tools[0].execute({characters:['Alice','Bob']});
    const state=JSON.parse(system.split('<story_context>')[1].split('</story_context>')[0]);
    assert.deepEqual(state.pending,[]);
    assert.deepEqual((state.entries||[]).filter(e=>e.kind==='task').map(e=>e.text),rollback?['Return the hat']:[]);
    for (const graph of [state,search.current]) {
      assert.equal(graph.relations[0].relation,rollback?'trusts':'avoids');
    }
    assert.equal(system.includes('Bob returned the hat.'),!rollback);
  }
});

test('lookup tools cannot write tasks, links or notes and unknown tracker fields are ignored',async()=>{
  const f=fixture(), before=structuredClone(f.journal);
  const {tools}=await f.request();
  assert.deepEqual(tools.map(t=>t.definition.function.name),['memory_search','memory_read']);
  const body=JSON.stringify({messages:[{role:'user',content:'Done.'}]});
  for (const name of ['task_create','task_complete','memory_write','relationship_update']) {
    await assert.rejects(f.runner.run(body,null,new AbortController().signal,async()=>Response.json({
      choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,
        tool_calls:[{id:'x',type:'function',function:{name,arguments:'{}'}}]}}]
    }),tools));
  }
  const prompt=Function(readFileSync(resolve(__dirname,'../src-tauri/scripts/scenePrompt.js'),'utf8')+
    '\nreturn lensScenePrompt')();
  const scene=prompt.apply([{role:'user',content:'We arrived.'}],new Map(),{rows:[],prefs:f},
    [{type:'text',id:'location',name:'Location'}],()=>null,()=>{});
  assert.deepEqual(scene.resolve({location:'Pier',relations:[{from:'Bob',to:'Al',relation:'enemy'}],
    tasks:[{done:true}],pending:[],notes:['Again']}),{location:'Pier'});
  assert.deepEqual(f.journal,before);
});

test('old promises resolve against accessible tasks without exposing hidden tasks or storage IDs',async()=>{
  const f=fixture(),doc=f.journal.document;
  doc.events[0].taskRefs=['job123','job456','job789'];
  doc.map={people:[],relations:[],entries:[
    entry('job123',{kind:'task',text:'Find the hat',description:'Returned the hat',done:true}),
    entry('job456',{kind:'task',text:'Invisible',visibility:'hidden',done:true}),
    entry('job789',{kind:'task',text:'Restricted',visibility:'selected',knownBy:['Bob'],done:true})
  ]};
  const r=await f.request();
  const result=await r.tools[0].execute({query:'hat'});
  for(const payload of [r.system,JSON.stringify(result)]){
    assert.match(payload,/Returned the hat/);
    assert.match(payload,/"status":"completed"/);
    assert.doesNotMatch(payload,/job123|job456|job789|Invisible|Restricted/);
  }
});
