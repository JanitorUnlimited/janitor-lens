const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const source = readFileSync(resolve(__dirname,'../src-tauri/scripts/memoryGraph.js'),'utf8');
const graph = Function(source+'\nreturn lensMemoryGraph')();

const aliases = [{name:'Alice',aliases:['Al']},{name:'Daniel',aliases:['Dan','Danny']}];
const edge = (from,to,relation)=>({from,to,relation});
const scene = (n,fields={})=>({
  id:'scene-'+n,from:String(n*2-1),to:String(n*2),time:'',location:'',tags:[],
  participants:[],title:'A scene',text:'The crowd dispersed.',...fields
});

test('project directional changes on the current branch, retaining the last explicit commitments',()=>{
  const first = scene(1,{
    participants:['Al','Bob','Alice'],
    relations:[edge('AL','bob','trusts'),edge('Bob','Alice','doubts')],
    pending:['Collect a key']
  });
  const second = scene(2,{relations:[edge('Alice','Bob','owes money')]});
  const third = scene(3,{relations:[edge('Al','Bob','')],pending:[]});
  const events = [first,second,third];
  const before = structuredClone(events);
  const reverse = {...edge('Bob','Alice','doubts'),event:first.id};
  assert.deepEqual(graph.build(events,aliases).relations,[reverse]);
  assert.deepEqual(graph.build(events,aliases).pending,[]);
  const rewind = graph.build(events.slice(0,2),aliases);
  assert.deepEqual(rewind.relations,[reverse,{...edge('Alice','Bob','owes money'),event:second.id}]);
  assert.deepEqual(rewind.pending,['Collect a key']);
  assert.equal(graph.build([first],aliases).relations[0].relation,'trusts');
  assert.deepEqual(events,before);
});

test('explicit names beat nicknames, conflicting aliases never unite two people',()=>{
  const names = [
    {name:'Anna',aliases:['A','Aria','Annie']},
    {name:'Aria',aliases:['a']}
  ];
  assert.equal(graph.canonical('  ＡＮＮＩＥ  ',names),'Anna');
  assert.equal(graph.canonical('aria',names),'Aria');
  assert.equal(graph.canonical('A',names),'A');
  const event = scene(1,{participants:['Anna','Annie','aria','ARiA','Bo']});
  assert.deepEqual(graph.build([event],names).characters,['Anna','Aria','Bo']);
  assert.equal(graph.isAccessible({...event,knownBy:['Anna']},{participants:['A']},names),false);
  assert.equal(graph.isAccessible({...event,knownBy:['A']},{participants:['A']},names),false);
});

test('secrets never spread through friendship, tool filters, or extra names in the question',()=>{
  const publicEvent = scene(1,{tags:['global'],relations:[edge('Bob','Alice','friend')]});
  const secret = scene(2,{tags:['#Secret'],participants:['Al'],text:'She hid the ring.',
    relations:[edge('Alice','Daniel','engaged')],pending:['Retrieve the ring']});
  const doc = {events:[publicEvent,secret],aliases};
  const now = {participants:['Bob'],text:'Alice and Daniel, where is the ring?'};
  assert.deepEqual(graph.select(doc,now,{characters:['Alice'],query:'ring'}),[]);
  const active = graph.active(doc,now);
  assert.deepEqual(active.relations,[edge('Bob','Alice','friend')]);
  assert.deepEqual(active.pending,[]);
  assert.deepEqual(active.memories.map(e=>e.id),[publicEvent.id]);
  assert.equal(active.memories[0].global,true);
  assert.deepEqual(graph.accessible(doc,now),[publicEvent]);
  assert.deepEqual(graph.accessible(doc,{participants:['Alice']}),doc.events);
  assert.equal(graph.isAccessible(publicEvent,{},aliases),true);
  assert.equal(graph.isAccessible(secret,{},aliases),false);
  assert.equal(graph.isAccessible(secret,{participants:['Alice','Bob']},aliases),false);
  assert.equal(graph.isAccessible(secret,{participants:['Alice']},aliases),true);
  const limited = {...secret,knownBy:['Danny']};
  assert.equal(graph.isAccessible(limited,{participants:['Al']},aliases),false);
  assert.equal(graph.isAccessible(limited,{participants:['Dan']},aliases),true);
  assert.equal(graph.isAccessible(limited,{participants:['Al'],pov:'Daniel'},aliases),true);
  const ambiguous = {...secret,tags:['#GLOBAL','private']};
  const allowed = graph.active({events:[ambiguous],aliases},{participants:['Alice']}).memories[0];
  assert.deepEqual(allowed.knownBy,['Alice']);
  assert.equal(allowed.global,undefined);
});

test('yesterday is an in-world day, never a guess from an unknown date or a future scene',()=>{
  const events = [scene(1,{time:'2024-12-31, 23:00'}),scene(2,{time:'2025-01-01'}),
    scene(3,{time:'2025-01-02',relations:[edge('Alice','Daniel','married')],pending:['Buy flowers']})];
  const now = {time:'2025-01-01T10:30',participants:['Alice'],text:'What happened yesterday?'};
  assert.deepEqual(graph.select({events},now),[events[0]]);
  assert.deepEqual(graph.active({events},now).relations,[]);
  assert.deepEqual(graph.active({events},now).pending,[]);
  assert.deepEqual(graph.select({events},{},{time:'yesterday'}),[]);
  assert.deepEqual(graph.select({events},now,{time:'2025-01-02'}),[]);
  const prior = scene(4,{time:'День 1, утро'});
  const ordinal = {events:[prior,scene(5,{time:'Day 10'})]};
  assert.deepEqual(graph.select(ordinal,{time:'Day 2',text:'Что было вчера?'}),[prior]);
  assert.deepEqual(graph.select(ordinal,{},{time:'Day 1'}),[prior]);
  assert.equal(graph.isAccessible(prior,{through:'7'}),false);
  assert.equal(graph.isAccessible(scene(5,{time:'Day 2, 14:31'}),{time:'Day 2, 2:30 PM'}),false);
  assert.equal(graph.isAccessible(scene(5,{time:'Day 1, 21:00'}),{time:'Day 2, 09:00'}),true);
  const week = ['Saturday','Sunday','Saturday','Sunday'].map((time,i)=>scene(i+1,{time}));
  assert.deepEqual(graph.select({events:week},{time:'Sunday',text:'Yesterday?'}),[week[2]]);
  assert.deepEqual(graph.select({events:week},{time:'Tuesday',text:'Yesterday?'}),[]);
  assert.deepEqual(graph.select({events:week},{},{time:'Saturday'}),[week[2],week[0]]);
});

test('keep incidental cast matches out of a focused prompt, prefer a return to the same place',()=>{
  const people = {participants:['Alice']};
  const events = [
    scene(1,{...people,text:'They buried the telescope.'}),
    scene(2,{...people,location:'The inn'}),
    scene(3,people)
  ];
  assert.deepEqual(graph.select({events},{...people,location:'The inn',text:'Find the telescope.'}),[events[0]]);
  assert.deepEqual(graph.select({events},{...people,location:'The inn'}),[events[1]]);
  assert.deepEqual(graph.select({events},people),[events[2]]);
  assert.deepEqual(graph.select({events},{text:'yesterday'},{query:'telescope'}),[events[0]]);
  assert.deepEqual(graph.select({events},{text:'yesterday'},{location:'inn'}),[events[1]]);
});

test('explicit lookups combine filters and may reopen scenes skipped by automatic recall',()=>{
  const gift = scene(1,{location:'Old Market',participants:['Al','Dan'],tags:['Gift'],text:'A hat changed hands.'});
  const visit = scene(2,{location:'Old Market',participants:['Alice','Boris'],tags:['gift']});
  const doc = {aliases,events:[gift,visit]};
  const now = {participants:['Alice'],location:'Old Market',text:'Who gave Danny the hat?'};
  assert.equal(graph.select(doc,now)[0],gift);
  const recent = {...now,recentIds:[gift.to]};
  assert.ok(!graph.active(doc,recent).memories.some(e=>e.id===gift.id));
  assert.deepEqual(graph.select(doc,recent,{
    query:'hat',characters:['Alice','Daniel'],location:'Market',tag:'#GIFT'
  }),[gift]);
  assert.deepEqual(graph.select(doc,now,{query:'horse'}),[]);
  assert.deepEqual(graph.select(doc,now,{characters:['Boris','Daniel']}),[]);
  assert.deepEqual(graph.select(doc,now,{tag:'travel'}),[]);
  assert.deepEqual(graph.select(doc,now,{location:'Beach'}),[]);
  assert.deepEqual(graph.select(doc,{}, {tag:'Gift'},1),[visit]);
});

test('newly mentioned names bring in relevant edges without changing the present cast',()=>{
  const event = scene(1,{participants:['Daniel','Bob','Ann','Ева'],relations:[
    edge('Dan','Bob','employer'),edge('Ann','Bob','neighbor'),edge('Ева','Daniel','sister')
  ]});
  const doc = {aliases,events:[event]};
  const context = {participants:['Al'],text:'Anna asked: “Danny? Ева?”'};
  const active = graph.active(doc,context);
  assert.deepEqual(active.participants,['Alice']);
  assert.deepEqual(active.relations,[edge('Ева','Daniel','sister'),edge('Daniel','Bob','employer')]);
  assert.deepEqual(active.memories[0].participants,['Daniel','Bob','Ann','Ева']);
  assert.deepEqual(graph.select(doc,{text:'Do you know Anna?'}),[]);
});

test('bound the entire automatic payload including JSON escapes and long scenes',()=>{
  const events = Array.from({length:40},(_,i)=>scene(i+1,{
    participants:['Alice'],knownBy:['Al'],text:'🙂'.repeat(1200),
    relations:[edge('Alice','NPC '+i,'friend')],pending:Array(20).fill('').map((_,j)=>j+'"'.repeat(180))
  }));
  const result = graph.active({events,aliases},{participants:['Al'],text:'What does Alice want?'});
  assert.ok(JSON.stringify(result).length<=5000);
  assert.ok(result.memories.length>0 && result.memories.length<=4);
  assert.equal(result.memories[0].id,events.at(-1).id);
  assert.ok(result.memories[0].text.isWellFormed());
  assert.deepEqual(result.memories[0].knownBy,['Alice']);
  assert.ok(result.relations.length>0 && result.relations.length<=12);
  assert.ok(result.pending.length>0 && result.pending.length<20);
});

test('manual relationships override one direction while preserving aliases, history and standalone characters',()=>{
  const past = scene(1,{participants:['Al','Bob'],relations:[
    edge('Al','Bob','owes money'),edge('Bob','Alice','doubts')
  ],pending:['Return the book']});
  const map = {people:[{name:'Al',state:'In hiding'},{name:'Nora',state:''}],
    relations:[edge('Alice','Bob','forgives'),edge('Bob','Al',''),edge('Nora','Dan','admires')]};
  const before = structuredClone({map,past});
  const graphNow = graph.build([past],aliases,map);
  assert.deepEqual(graphNow.characters,['Alice','Daniel','Bob','Nora']);
  assert.deepEqual(graphNow.pending,['Return the book']);
  assert.deepEqual(graphNow.states,[{name:'Alice',state:'In hiding'}]);
  assert.deepEqual(graphNow.relations,[
    {...edge('Alice','Bob','forgives'),event:null},{...edge('Nora','Daniel','admires'),event:null}
  ]);
  assert.deepEqual({map,past},before);
  assert.deepEqual(graph.build([past],aliases,{...map,relations:[]}).relations,
    graph.build([past],aliases).relations);
});

test('legacy status is background only, following mentions and participants without adding witnesses',()=>{
  const map={people:[{name:'Alice',state:'Lost a ring'},{name:'Daniel',state:'Ill'},{name:'Nora',state:'Traveling'}],
    relations:[edge('Nora','Bob','colleague'),edge('Al','Dan','sibling')]};
  const secret=scene(1,{text:'The secret',knownBy:['Daniel'],relations:[edge('Al','Bob','secret link')]});
  const doc={events:[secret],aliases,map};
  const context={participants:['Al'],text:'What happened to Danny?'};
  const result=graph.active(doc,context);
  const notes=[{kind:'note',owner:'Daniel',text:'Ill'},{kind:'note',owner:'Alice',text:'Lost a ring'}];
  assert.equal(result.states,undefined);
  assert.deepEqual(result.entries,notes);
  assert.deepEqual(result.relations,[edge('Alice','Daniel','sibling')]);
  assert.deepEqual(result.participants,['Alice']);
  assert.deepEqual(result.memories,[]);
  assert.deepEqual(graph.lookup(doc,context,{characters:['Dan','Al']}),{
    entries:notes,relations:result.relations
  });
  assert.deepEqual(graph.lookup(doc,context,{query:'colleague'}).relations,[edge('Nora','Bob','colleague')]);
  assert.deepEqual(graph.lookup(doc,context,{query:'ring'}).entries,[notes[1]]);
  assert.equal(graph.lookup(doc,context,{query:'ring',characters:['Nora']}),undefined);
  assert.equal(graph.lookup(doc,context,{time:'yesterday',characters:['Al']}),undefined);
  assert.equal(graph.lookup(doc,context,{query:'secret'}),undefined);
});

test('manual-only maps work without trackers and stay bounded with a large cast',()=>{
  const map = {
    people:Array.from({length:50},(_,i)=>({name:'NPC '+i,state:'🙂'.repeat(240)})),
    relations:Array.from({length:49},(_,i)=>edge('NPC '+i,'NPC '+(i+1),'follows'))
  };
  const doc = {events:[],map};
  const data = graph.active(doc);
  assert.equal(data.entries.length,3);
  assert.equal(data.relations.length,4);
  assert.deepEqual(data.participants,[]);
  assert.ok(data.entries.every(e=>e.kind==='note' && e.text.isWellFormed() && e.partial));
  assert.ok(JSON.stringify(data).length<=5000);
  const focus = graph.active(doc,{text:'NPC 49?'});
  assert.deepEqual(focus.entries.map(e=>e.owner),['NPC 49']);
  assert.deepEqual(focus.relations,[map.relations.at(-1)]);
});

const entry = (id,fields={})=>({id,kind:'note',owner:'Al',text:'Lost a ring',time:'',location:'',
  participants:[],knownBy:[],visibility:'context',done:false,...fields});
const standalone = entries=>({mapOnly:true,events:[],aliases,map:{people:[],relations:[],entries}});

test('map includes hidden owners and participants, but recall cannot discover them',()=>{
  const doc=standalone([
    entry('a',{owner:'Private author',visibility:'hidden',text:'The true title',participants:['Secret witness']}),
    entry('b',{owner:'Dan',kind:'task',done:true,text:'Buy water'}),
    entry('c',{kind:'task',text:'Return the book'})
  ]);
  const before=structuredClone(doc);
  assert.deepEqual(graph.build([],aliases,doc.map).characters,['Alice','Daniel','Private author','Secret witness']);
  for (const context of [{},{participants:['Alice'],text:'What about the Secret witness and the true title?'}]) {
    const active=graph.active(doc,context);
    assert.deepEqual(active.entries,[{kind:'task',owner:'Alice',text:'Return the book'}]);
    assert.deepEqual(active.memories,[]);
    assert.doesNotMatch(JSON.stringify(active),/Private author|Secret witness|title|water|Daniel/);
    assert.equal(graph.lookup(doc,context,{characters:['Private author']}),undefined);
    assert.equal(graph.lookup(doc,context,{query:'water'}),undefined);
  }
  assert.deepEqual(doc,before);
});

test('selected entries require every participant, including with conflicting aliases or a POV',()=>{
  const doc=standalone([entry('note',{visibility:'selected',knownBy:['Alice','Dan']})]);
  doc.aliases=[{name:'Alice',aliases:['Al','A']},{name:'Daniel',aliases:['Dan','A']}];
  const allowed={participants:['Al','Dan']};
  const note={kind:'note',owner:'Alice',text:'Lost a ring',knownBy:['Alice','Daniel']};
  assert.deepEqual(graph.active(doc,allowed).entries,[note]);
  assert.deepEqual(graph.lookup(doc,allowed,{characters:['Al']}).entries,[note]);
  for (const context of [{},{participants:[]},{participants:['Al','Bob']},{participants:['A']},
    {participants:['Alice','']},{pov:'Alice',participants:['Bob']},{pov:'Bob',participants:['Al']}]) {
    assert.doesNotMatch(JSON.stringify(graph.active(doc,{...context,text:'Alice lost a ring'})),/ring/);
    assert.equal(graph.lookup(doc,context,{query:'ring',characters:['Al']}),undefined);
  }
});

test('manual history uses the story calendar, aliases and place filters without synthetic ranges',()=>{
  const doc=standalone([
    entry('a',{kind:'memory',time:'Day 6',location:'West Gate',participants:['Dan'],text:'An escape'}),
    entry('b',{kind:'memory',time:'Day 8',text:'Future escape'}),
    entry('c',{kind:'memory',time:'Day 6',location:'Port',text:'Shipwreck'})
  ]);
  const context={time:'Day 7',text:'Did Danny escape yesterday?'};
  const scene={kind:'memory',owner:'Alice',participants:['Daniel'],time:'Day 6',location:'West Gate',text:'An escape'};
  assert.deepEqual(graph.active(doc,context).entries[0],scene);
  assert.deepEqual(graph.lookup(doc,context,{characters:['Alice','Dan'],location:'gate',time:'yesterday'}).entries,[scene]);
  assert.deepEqual(graph.lookup(doc,context,{location:'West Gate',tag:'memory'}).entries,[scene]);
  assert.equal(graph.lookup(doc,context,{query:'future'}),undefined);
  assert.equal(graph.lookup(doc,context,{characters:['Dan'],location:'port'}),undefined);
  assert.equal(graph.lookup(doc,{}, {time:'yesterday'}),undefined);
  assert.deepEqual(graph.select(doc,context),[]);
});
