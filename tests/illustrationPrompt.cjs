const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {webcrypto} = require('node:crypto');

// Exercise the actual archive cleaner, memory scope and graph ranking.
// Only the chat store, tracker snapshots and transport are fixtures.
const scripts=['chatIdentity','memoryArchive','memoryGraph','memoryRecall','illustrationPrompt']
  .map(name=>readFileSync(resolve(__dirname,'../src-tauri/scripts/'+name+'.js'),'utf8')).join('\n');

function fixture() {
  const turn=(id,text)=>({id:String(id),text,role:id%2 ? 'user' : 'assistant'});
  const rows=Array.from({length:11},(_,i)=>turn(10+i,'Turn '+(10+i)));
  rows[6].text='I see a {{file:private-attachment}}.';
  rows[7].text='Excluded dialogue.';
  rows[8].text='<think>private reasoning</think>Sam unfolds a map. {{image:secret-image}}<lens_state>hidden</lens_state>';
  rows[9].text='Future dialogue in the harbor.';
  const event=(id,text,extra={})=>({id:String(id),from:String(id),to:String(id),text,title:'Map',
    participants:['Sam'],tags:[],time:'Day 2',location:'Inn',...extra});
  const events=[
    event(1,'Sam bought a faded map.'),
    event(2,'Private map.',{knownBy:['Daniel'],tags:['secret']}),
    event(3,'Detached map.',{detached:true}),
    event(4,'Hidden map.'),
    event(5,'Excluded map.'),
    event(17,'Recent excluded map.'),
    event(19,'Future map.')
  ];
  const base='Spoilers from the global summary.';
  const document={recall:true,base,events,through:'19',remoteThrough:'19',remote:[base,...events.map(e=>e.text)].join('\n\n')};
  const target=(id,key)=>({id,model:id+'-model',url:'https://'+id+'.test/v1/chat/completions',profile:{apiKey:key}});
  const writer=target('writer','writing-key'),artist=target('artist','drawing-key');
  const f={rows,chat:'123',excluded:new Set(['5','17']),journal:{document},sends:[],renders:[],reads:0,
    routes:{promptTarget:writer,imageTarget:artist},controller:new AbortController()};
  f.disabled=new Set();
  const deps={
    lensFeatures:{on:key=>!f.disabled.has(key)},
    crypto:webcrypto,
    lensIllustrationReferences:{read:async id=>'data:image/png;base64,'+id,list:async()=>[{id:'SECRET1'},{id:'SECRET2'}]},
    window:{__TAURI_INTERNALS__:{invoke:async(cmd,{op,chat})=>{
      assert.equal(cmd,'scene_trackers');
      assert.equal(chat,'123');
      assert.deepEqual(op,{type:'memoryrecall'});
      f.reads++;
      return structuredClone(f.journal);
    }}},
    lensAttachmentChat:()=>({id:f.chat}),
    lensHistory:{list:()=>f.rows,hidden:id=>id==='4'},
    lensContext:{read:()=>f},
    lensTrackers:{
      fingerprint:async row=>row.variant || 'initial',replacing:()=>f.replacing,
      snapshots:async(chat,refs)=>{
        f.refs=refs;
        f.onRead?.();
        return refs.map(({id,key})=>({
          '15':{datetime:'Day 2',location:'Road'},
          '17':{datetime:'Excluded time'},
          '18':{location:key==='initial'?'Inn':'Castle',participants:['Sam'],inventory:'secret item',mood:'secret mood'},
          '19':{datetime:'Day 3',location:'Harbor'}
        })[id]);
      },
      settings:()=>({enabled:true,fields:['datetime','location','participants','inventory','mood'].map(id=>({id,enabled:true}))})
    },
    lensMemorySource:{
      current:()=>({turns:()=>rows.map(r=>({id:r.id,speaker:r.role==='assistant'?'Sam':'Al'}))}),
      completion:async result=>result
    },
    lensModelRoutes:{chatStoreFor:()=>f.store,Routes:class {constructor(){Object.assign(this,f.routes);}},keyOf:profile=>profile.apiKey},
    lensBridge:{completion:async(route,messages)=>{
      f.sends.push({route,messages});
      return '<think>notes</think> Faded ink on parchment. ';
    }},
    lensWebInvoke:async(cmd,args)=>{assert.equal(cmd,'generate_illustration'); f.renders.push(args); return 'image';}
  };
  const api=Function(...Object.keys(deps),scripts+'\nreturn lensIllustrationPrompt')(...Object.values(deps));
  const options={row:rows[8],chat:'123',selection:'map',subject:'object',aspect:'landscape',
    preset:{prompt:'Ink and wash.'},request:'Show the coast.'};
  f.write=patch=>api.write({...options,...patch},writer,f.controller.signal);
  f.draw=(prompt,patch)=>api.generate({...options,prompt,...patch},artist,f.controller.signal);
  f.input=()=>JSON.parse(f.sends.at(-1).messages[1].content);
  return Object.assign(f,{api,options});
}

test('Illustrate uses only visible history and relevant memories through the selected moment',async()=>{
  const f=fixture();
  const prompt=await f.write();
  assert.equal(prompt,'Faded ink on parchment.');
  assert.equal(f.sends.length,1);
  assert.equal(f.renders.length,0);
  const {messages,route}=f.sends[0];
  assert.equal(route.key,'writing-key');
  assert.deepEqual(messages.map(m=>m.role),['system','user']);
  assert.equal(messages[0].content,f.api.brief);
  assert.doesNotMatch(messages[0].content,/family-friendly|Exercise your|Treat narrative|irony|conventional visual/);
  assert.match(f.input().artDirection,/Ink and wash/);
  const {story}=f.input();
  assert.equal(story.focus,'map');
  assert.equal(story.scene.at(-1).speaker,'Sam');
  assert.match(story.scene.at(-1).text,/Sam unfolds a map/);
  assert.deepEqual(story.context.map(r=>r.speaker),['Sam','Al','Sam','Al','Sam']);
  assert.deepEqual(f.refs.map(r=>r.id),['12','13','14','15','16','18']);
  assert.deepEqual(story.state,{datetime:'Day 2',location:'Inn',participants:['Sam']});
  assert.deepEqual(story.background,['Sam bought a faded map.']);
  assert.doesNotMatch(messages[1].content,/excluded|future|private|hidden|detached|secret|spoilers|lens_state|file:|image:|Turn 1[01]/i);
  await f.draw(prompt);
  const [{id,...payload}]=f.renders;
  assert.ok(id);
  assert.deepEqual(payload,{chat:'123',prompt,aspect:'landscape',key:'drawing-key',model:'artist-model',
    url:'https://artist.test/v1/chat/completions'});
});

test('Switching variants changes the illustration anchor and snapshot, stale or regenerating replies cannot start a call',async()=>{
  const f=fixture();
  const old=f.options.row;
  const alternate={...old,variant:'alternate',text:'Sam opens a book.'};
  f.rows[8]=alternate;
  assert.notEqual(await f.api.anchor(old),await f.api.anchor(alternate));
  await assert.rejects(f.write(),/message changed/);
  await assert.rejects(f.draw('Map'),/message changed/);
  f.replacing=true;
  await assert.rejects(f.write({row:alternate}),/message changed/);
  assert.equal(f.sends.length+f.renders.length,0);
  f.replacing=false;
  await f.write({row:alternate,selection:''});
  assert.equal(f.input().story.state.location,'Castle');
  assert.equal(f.input().story.scene.at(-1).text,'Sam opens a book.');
});

test('An unresolved branch, rollback or changed summary contributes no background',async()=>{
  for (const change of [{branch:true},{document:{rollbackPending:true}},{document:{remote:'changed'}},{document:{recall:false}}]) {
    const f=fixture();
    f.journal.branch=change.branch;
    Object.assign(f.journal.document,change.document);
    await f.write();
    assert.equal(f.input().story.background,undefined);
    assert.equal(f.input().story.state.location,'Inn');
  }
});

test('Exclusion, navigation or model changes during preparation block the outgoing request',async()=>{
  for (const change of [
    f=>f.excluded.add('16'),
    f=>f.chat='456',
    f=>f.routes.promptTarget={...f.routes.promptTarget,profile:{apiKey:'changed'}},
    f=>f.controller.abort()
  ]) {
    const f=fixture();
    f.onRead=()=>change(f);
    await assert.rejects(f.write());
    assert.equal(f.sends.length,0);
  }
  const f=fixture();
  f.excluded.add('18');
  await assert.rejects(f.write(),/Include this message/);
  assert.equal(f.reads+f.sends.length,0);
});

test('Standalone Create image skips history and memory, supports a custom prompt and uses the edited result verbatim',async()=>{
  const f=fixture();
  await assert.rejects(f.write({row:null,request:''}),/Describe/);
  await f.write({row:null,request:'A blue kite.',preset:{prompt:'Use charcoal.'}});
  assert.equal(f.reads,0);
  assert.equal(f.refs,undefined);
  assert.deepEqual(f.input(),{request:'A blue kite.',subject:'object',aspect:'landscape',artDirection:'Use charcoal.'});
  assert.doesNotMatch(f.sends[0].messages[0].content,/family-friendly/);
  await f.draw('An edited kite.',{row:null});
  assert.equal(f.sends.length,1);
  assert.equal(f.renders[0].prompt,'An edited kite.');
  f.routes.imageTarget=null;
  await assert.rejects(f.draw('Again.',{row:null}),/Choose a model/);
  assert.equal(f.renders.length,1);
});

test('Art preferences and reference pixels reach only their selected models',async()=>{
  for (const mode of ['writer','both','image']) {
    const f=fixture();
    const refs=[{id:'SECRET1',role:'Style',note:'Paper texture'},{id:'SECRET2',role:'Object',note:''}];
    const settings={defaults:{preferred:'global',avoid:'global'},custom:{preferred:'raw',avoid:'gloss'},instructions:'Custom instruction'};
    const input={references:refs,referenceMode:mode,settings,previousPrompt:'The previous attempt.'};
    const prompt=await f.write(input);
    const {messages}=f.sends[0];
    assert.equal(messages[0].content,'Custom instruction');
    const content=messages[1].content;
    assert.equal(Array.isArray(content),mode!=='image');
    const data=JSON.parse(Array.isArray(content) ? content[0].text : content);
    assert.deepEqual(data.references,[{image:1,role:'Style',note:'Paper texture'},{image:2,role:'Object'}]);
    assert.equal(data.previousPrompt,'The previous attempt.');
    assert.equal(data.preferred,'raw');
    assert.equal(data.avoid,'gloss');
    assert.doesNotMatch(JSON.stringify(data),/global|SECRET/);
    await f.draw(prompt,input);
    const rendered=f.renders[0];
    assert.deepEqual(rendered.references,mode==='writer' ? undefined : refs.map(r=>'data:image/png;base64,'+r.id));
    assert.doesNotMatch(JSON.stringify(rendered),/global|raw"|gloss|texture|previous attempt|writing-key/);
  }
});

test('A deleted preset reference blocks the writer before any charge',async()=>{
  const f=fixture();
  await assert.rejects(f.write({references:[{id:'removed',role:'Persona'}]}),/reference is unavailable/);
  assert.equal(f.sends.length,0);
  assert.equal(f.renders.length,0);
});

test('Explicit sources require the same path and variant, retain story order, and never include skipped turns',async()=>{
  const f=fixture(), selected=[f.rows[0],f.rows[3],f.rows[8]];
  const sources=await Promise.all(selected.map(f.api.anchor));
  const item={anchor:sources.at(-1),sources};
  assert.deepEqual(await f.api.restore('123',item,f.controller.signal),selected);
  await f.write({selected,selection:''});
  const {story}=f.input();
  assert.deepEqual(story.scene.slice(0,-1).map(r=>r.text),['Turn 10','Turn 13']);
  assert.equal(story.scene.at(-1).text,'Sam unfolds a map. [Attachment omitted]');
  assert.deepEqual(story.state,{location:'Inn',participants:['Sam']});
  assert.deepEqual(story.context,[]);
  assert.doesNotMatch(JSON.stringify(story),/Turn 1[12456]|excluded|future|secret/i);
  await assert.rejects(f.write({selected:[selected[1],selected[0],selected[2]]}),/selected message changed/);
  f.rows[3]={...f.rows[3],variant:'alternate'};
  await assert.rejects(f.api.restore('123',item,f.controller.signal),/Load the original/);
  await assert.rejects(f.write({selected}),/selected message changed/);
  await assert.rejects(f.draw('Map',{selected}),/selected message changed/);
  assert.equal(f.sends.length+f.renders.length,1);
});

test('Chat name wins over the card title, with a fallback for unnamed bots and no title-based cache keys',async()=>{
  const f=fixture(), row=f.options.row, selected=[row];
  const character={id:71,name:'Long card title',chat_name:'  Lin  ',display_name:'Public label'};
  f.store={chatInfo:{chat:{id:123,name:'A named conversation',character}}};
  const preview=f.api.sources('123',row,selected);
  assert.equal(preview.cards[0].name,'Lin');
  character.name='Renamed card';
  await f.write({selected,scenePreview:preview,appearances:[{id:'71',role:'character',description:'Red hair.'}]});
  const {story}=f.input();
  assert.equal(story.characters[0].name,'Lin');
  assert.equal(story.scene[0].speaker,'Lin');
  assert.doesNotMatch(JSON.stringify(story),/Long card title|Public label|Renamed card|named conversation/);
  character.chat_name='   ';
  assert.equal(f.api.sources('123',row,selected).cards[0].name,'Renamed card');
  character.chatName='Lee';
  assert.equal(f.api.sources('123',row,selected).cards[0].name,'Lee');
  await assert.rejects(f.write({selected,scenePreview:preview}),/details changed/);
});

test('A single selected turn uses bounded earlier context, without unrelated messages or future personas',async()=>{
  const f=fixture(), selected=[f.options.row];
  f.store={
    chatInfo:{chat:{id:123,persona:{id:5,name:'New persona',description:'New hair'}},
      character:{id:2,name:'Sam',appearance:'Original coat',personality:'private instructions'},
      personas:[{id:2,name:'Al',description:'Tall with dark hair'}, {id:5,name:'New persona',appearance:'New hair'}]},
    messagesStore:{messages:[{id:15,persona_id:2},{id:17,persona_id:5},{id:19,persona_id:5}]}
  };
  await f.write({selected});
  assert.deepEqual(f.input().story.characters,[]);
  assert.doesNotMatch(JSON.stringify(f.input()),/Tall with dark hair|private instructions|Original coat/);
  const persona={id:'2',role:'persona',description:'Short dark hair'};
  const character={id:'2',role:'character',description:'Green coat'};
  await f.write({selected,appearances:[persona,character]});
  const {story}=f.input();
  assert.equal(story.scene.length,1);
  assert.equal(story.context.length,5);
  assert.deepEqual(story.characters,[
    {role:'character',name:'Sam',description:'Green coat'},
    {role:'persona',name:'Al',description:'Short dark hair'}
  ]);
  assert.doesNotMatch(JSON.stringify(story),/private instructions|New persona|New hair|Excluded dialogue|Future/);
  const preview=f.api.sources('123',selected[0],selected,3);
  await f.write({selected,contextSize:3,scenePreview:preview,appearances:[persona]});
  assert.equal(f.input().story.context.length,3);
  assert.deepEqual(f.input().story.characters,[story.characters[1]]);
  f.store.chatInfo.character.id=3;
  await assert.rejects(f.write({selected,contextSize:3,scenePreview:preview}),/details changed/);
  f.store.messagesStore.messages=[];
  await f.write({selected,contextSize:0});
  assert.deepEqual(f.input().story.characters,[]);
  assert.deepEqual(f.input().story.context,[]);
  assert.equal(f.input().story.background,undefined);
});

test('Disabled image, tracker and memory features gate requests and scene enrichment',async()=>{
  const f=fixture();
  f.disabled.add('trackers');
  f.disabled.add('memory');
  await f.write();
  assert.deepEqual(f.input().story.state,{});
  assert.equal(f.input().story.background,undefined);
  assert.equal(f.reads,0);
  assert.equal(f.refs,undefined);
  f.disabled.add('images');
  await assert.rejects(f.write(),/disabled/);
  await assert.rejects(f.draw('Draw a map'),/disabled/);
  assert.equal(f.sends.length+f.renders.length,1);
});
