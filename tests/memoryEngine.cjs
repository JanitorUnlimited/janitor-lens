const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const source = readFileSync(resolve(__dirname,'../src-tauri/scripts/memoryEngine.js'),'utf8');
const {generate,defaultPrompt} = Function(source+'\nreturn lensMemoryEngine')();
const rows = n=>Array.from({length:n},(_,i)=>({
  id:'message_'+(400+i*3),role:i%2 ? 'assistant' : 'user',text:'Turn '+(i+1)
}));
const event = (from,to,fields={})=>({
  from,to,title:'An agreement',text:'She agreed to meet him at dawn.',...fields
});
const reply = (events,deferredFrom=null)=>JSON.stringify({events,deferredFrom});

test('the provider receives a bounded continuity excerpt, new prose and changes to scene trackers',async()=>{
  const turns=rows(5);
  const scene={'Date & Time':'Sunday',Location:'Inn',Participants:['A','B'],Hunger:30};
  turns[1].scene=turns[2].scene=scene;
  turns[3].scene={...scene,Hunger:40};
  turns[0].text='<think>private thoughts</think>I send {{image:e876cf95-d754-4a2b-8931-16547b94c77a}}.';
  const previous='Old chapter. '+'🎭'.repeat(1800)+' Last saved beat.';
  const before=structuredClone(turns);
  const prompt='Retell the story in German.';
  const draft=await generate({rows:turns,previous,prompt,request:async({messages})=>{
    assert.deepEqual(messages.map(m=>m.role),['system','user']);
    assert.ok(messages[0].content.includes(prompt));
    assert.ok(!messages[0].content.includes(defaultPrompt));
    const {previous:excerpt,turns:input,finalBatch}=JSON.parse(messages[1].content);
    assert.equal(Array.from(excerpt).length,1600);
    assert.ok(previous.endsWith(excerpt));
    assert.equal(finalBatch,true);
    assert.doesNotMatch(messages[1].content,/Old chapter|private thoughts|image:|e876cf95|message_400/);
    assert.deepEqual(input.map(t=>t.n),[1,2,3,4,5]);
    assert.deepEqual(input.map(t=>t.scene),[undefined,scene,undefined,turns[3].scene,{}]);
    return '<think>private</think>\n```json\n'+reply([
      event(1,2),event(3,4,{text:'Sie trennten sich.',participants:['A','B'],tags:['plan'],location:'Inn'})
    ],5)+'\n```';
  }});
  assert.deepEqual(turns,before);
  assert.equal(draft.through,turns[3].id);
  assert.deepEqual(draft.events.map(e=>[e.from,e.to]),[['message_400','message_403'],['message_406','message_409']]);
  const [a,b]=draft.events;
  assert.notEqual(a.id,b.id);
  assert.deepEqual({...a,id:''},{...event(a.from,a.to),id:'',location:'',time:'',participants:[],tags:[]});
  assert.deepEqual(b.tags,['plan']);
  assert.deepEqual(b.participants,['A','B']);
});

test('oldest-first batches carry over only deferred turns and never skip a source turn',async()=>{
  const turns=rows(140);
  const batches=[], progress=[];
  const draft=await generate({rows:turns,progress:(...args)=>progress.push(args),request:async({messages})=>{
    assert.ok(messages[0].content.includes(defaultPrompt));
    const {turns:input,finalBatch,previous}=JSON.parse(messages[1].content);
    batches.push([input[0].text,input.at(-1).text,finalBatch,previous]);
    if (batches.length===1) return reply([event(1,60,{text:'First.'})],61);
    if (batches.length===2) return reply([event(1,64,{text:'Second.'})]);
    return reply([event(1,10,{text:'Third.'})],11);
  }});
  assert.deepEqual(batches,[
    ['Turn 1','Turn 64',false,''],
    ['Turn 61','Turn 124',false,'First.'],
    ['Turn 125','Turn 140',true,'First.\n\nSecond.']
  ]);
  assert.deepEqual(progress,[[0,140],[60,140],[124,140],[134,140]]);
  assert.equal(draft.through,turns[133].id);
  assert.equal(draft.events[1].from,turns[60].id);
});

test('empty and unfinished input never trigger automatic retries or invent coverage',async()=>{
  for (const n of [0,3,100]) {
    let calls=0;
    const result=await generate({rows:rows(n),request:async()=>{calls++; return reply([],1);}});
    assert.deepEqual(result,{events:[],through:null});
    assert.equal(calls,n ? 1 : 0);
  }
});

test('byte budget keeps whole messages, caps provider calls and exposes only the covered prefix',async()=>{
  const turns=rows(12);
  for (const turn of turns) turn.text='🎭'.repeat(8000);
  let calls=0;
  const draft=await generate({rows:turns,request:async({messages})=>{
    const batch=JSON.parse(messages[1].content).turns;
    assert.equal(batch.length,1);
    assert.equal(batch[0].text,turns[calls++].text);
    return reply([event(1,1,{text:'Scene '+calls})]);
  }});
  assert.equal(calls,8);
  assert.equal(draft.through,turns[7].id);
  await assert.rejects(generate({rows:[{...turns[0],text:'a'.repeat(50000)}]}),/too large/);
});

test('invalid coverage, malformed output and leaked protocol data reject the entire draft',async()=>{
  for (const raw of [
    'not JSON','{"events":[',reply([]),reply([null]),reply([event(1,1)]),
    reply([event(1,1),event(3,3)]),reply([event(1,2),event(2,3)]),
    reply([event(1,2)],2),reply([event(1,3)],4),reply([event(1,4)]),
    reply([event(1,0)],1),reply([event(1,1.5)],2.5),
    reply([event(1,3,{title:' '})]),reply([event(1,3,{text:'<lens_state>private'})]),
    reply([event(1,3,{text:'{{file:a}}'})]),reply([event(1,3,{tags:[null]})]),
    reply([event(1,3,{participants:['x'.repeat(129)]})])
  ]) await assert.rejects(generate({rows:rows(3),request:async()=>raw}),/invalid or incomplete/);
  let count=0;
  await assert.rejects(generate({rows:rows(100),request:async()=>++count===1 ? reply([event(1,64)]) : 'broken'}),/invalid or incomplete/);
  assert.equal(count,2);
});

test('aborting a provider request cannot advance the coverage marker',async()=>{
  const controller=new AbortController();
  await assert.rejects(generate({rows:rows(2),signal:controller.signal,request:async({signal})=>{
    assert.equal(signal,controller.signal);
    controller.abort();
    return reply([event(1,2)]);
  }}),{name:'AbortError'});
});

test('a verbatim repeat of a prior paragraph cannot consume new turns',async()=>{
  await assert.rejects(generate({
    previous:'A long road lay ahead.\n\nShe agreed to meet him at dawn.',
    rows:rows(2),
    request:async()=>reply([event(1,2,{text:'She agreed to meet him at   dawn.\n\nHe set off.'})])
  }),/repeated an earlier memory/);
});

test('structured changes keep direction, audience and open commitments across batches and revisions',async()=>{
  const graph=readFileSync(resolve(__dirname,'../src-tauri/scripts/memoryGraph.js'),'utf8');
  const engine=Function(graph+'\n'+source+'\nreturn lensMemoryEngine')();
  const earlier=[{id:'one',participants:['Sam'],pending:['Meet Sam'],
    relations:[{from:'Alex',to:'Sam',relation:'trusts'}]}];
  const fields={knownBy:['Sam'],relations:[{from:'Alex',to:'Sam',relation:''}],pending:[]};
  const draft=await engine.generate({rows:rows(3),earlier,rewrite:true,request:async({messages})=>{
    const {previousState}=JSON.parse(messages[1].content);
    assert.deepEqual(previousState,{pending:['Meet Sam'],relations:earlier[0].relations});
    assert.match(messages[0].content,/knownBy/);
    return reply([event(1,3,fields)]);
  }});
  for (const [k,v] of Object.entries(fields)) assert.deepEqual(draft.events[0][k],v);
  for (const invalid of [{knownBy:[false]},{pending:['x'.repeat(257)]},
      {relations:[{from:'Alex',to:'Sam'}]},{relations:[{from:'',to:'Sam',relation:'trusts'}]}]) {
    await assert.rejects(engine.generate({rows:rows(2),request:async()=>reply([event(1,2,invalid)])}),/invalid/);
  }
});

test('summarizing a tracked scene keeps its relationships without creating duplicate tasks',async()=>{
  const turns=rows(4);
  turns[1].storyTracked=true;
  const relations=[{from:'Al',to:'Bob',relation:'rival'}];
  const draft=await generate({rows:turns,request:async({messages})=>{
    const {turns:input}=JSON.parse(messages[1].content);
    assert.equal(input[1].storyTracked,true);
    return reply([event(1,2,{relations,pending:['Find water']}),event(3,4,{text:'They set out for home.',pending:['Return home']})]);
  }});
  assert.equal(draft.events[0].pending,undefined);
  assert.deepEqual(draft.events[0].relations,relations);
  assert.deepEqual(draft.events[1].pending,['Return home']);
});
