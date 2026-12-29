const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const sources = ['memoryGraph','story','memoryMapModel'].map(name=>
  readFileSync(resolve(__dirname,'../src-tauri/scripts/'+name+'.js'),'utf8')).join('\n');
const Draft = Function(sources+'\nreturn LensMapDraft')();
const link = (from,to,relation)=>({from,to,relation});

function journal() {
  return {
    base:'A previous chapter.',baseThrough:'1',through:'9',remoteThrough:'9',
    remote:'A previous chapter.\n\nThey met.\n\nA fight broke out.',
    prompt:'Remember the promises.',archive:true,recall:true,lookups:true,
    aliases:[{name:'Alice',aliases:['Al']}],
    events:[
      {id:'meeting',from:'2',to:'5',title:'Meeting',text:'They met.',participants:['Al','Bob'],
        relations:[link('Al','Bob','trusts'),link('Bob','Alice','wary of')],pending:['Deliver the package']},
      {id:'fight',from:'6',to:'9',title:'Fight',text:'A fight broke out.',participants:['Bob'],
        knownBy:['Alice'],relations:[link('Al','Bob','doubts')]}
    ]
  };
}

test('map creation requires no saved scenes and keeps drafts separate until save',()=>{
  const doc = Draft.empty();
  const draft = new Draft(doc);
  assert.equal(draft.dirty,false);
  assert.deepEqual(draft.graph.characters,[]);
  assert.equal(draft.edit('','  Dr.   Keene  ','Doc, Doctor, doc'), 'Dr. Keene');
  assert.equal(draft.dirty,true);
  assert.equal(draft.resolve(' ＤＯＣ '),'Dr. Keene');
  assert.deepEqual(draft.entries('Doctor'),[]);
  assert.equal(draft.profile('Doc').aliases.length,2);
  assert.equal(draft.connect('Dr. Keene',' Bea ',' sibling ',true),'Bea');
  assert.deepEqual(draft.graph.relations,[
    {...link('Dr. Keene','Bea','sibling'),event:null},
    {...link('Bea','Dr. Keene','sibling'),event:null}
  ]);
  assert.deepEqual(doc,Draft.empty());
  const saved = draft.apply(doc);
  assert.equal(saved.mapOnly,true);
  assert.equal(saved.recall,false);
  assert.equal(saved.remote,'');
  assert.equal(saved.through,null);
  assert.deepEqual(saved.events,[]);
  const reopened = new Draft(JSON.parse(JSON.stringify(saved)));
  assert.equal(reopened.dirty,false);
  assert.deepEqual(reopened.graph,draft.graph);
  draft.undo();
  assert.equal(draft.resolve('Bea'),undefined);
  draft.undo();
  assert.equal(draft.dirty,false);
  assert.deepEqual(draft.graph.characters,[]);
});

test('renaming a historical person keeps the original story and remaps both manual directions',()=>{
  const doc = journal(), before = structuredClone(doc);
  const draft = new Draft(doc);
  assert.deepEqual(draft.scenes('Al').map(s=>s.id),['fight','meeting']);
  draft.connect('Alice','Cleo','companion',true);
  draft.connect('Alice','Bob','owes money');
  const name = draft.edit('Alice','Alicia','Al, Ally');
  assert.equal(name,'Alicia');
  for (const label of ['Al','Ally','Alice','Alicia']) {
    assert.equal(draft.resolve(label),name);
    assert.deepEqual(draft.scenes(label).map(s=>s.id),['fight','meeting']);
  }
  assert.deepEqual(draft.graph.pending,['Deliver the package']);
  assert.deepEqual(draft.link(name,'Bob'),{...link(name,'Bob','owes money'),event:null});
  assert.deepEqual(draft.link('Bob',name),{...link('Bob',name,'wary of'),event:'meeting'});
  assert.deepEqual(draft.data.map.relations,[
    link(name,'Cleo','companion'),link('Cleo',name,'companion'),link(name,'Bob','owes money')
  ]);
  const saved=draft.apply(doc);
  assert.deepEqual(doc,before);
  assert.deepEqual({...saved,aliases:doc.aliases,map:undefined},{...before,map:undefined});
  assert.deepEqual(new Draft(saved).graph,draft.graph);
  draft.remove(name);
  assert.equal(draft.resolve(name),undefined);
  assert.equal(draft.link('Al','Bob').relation,'doubts');
  assert.equal(draft.link('Bob','Alice').relation,'wary of');
  assert.equal(draft.resolve('Cleo'),'Cleo');
  assert.equal(draft.data.map.relations.length,0);
  draft.undo();
  assert.equal(draft.profile(name).name,'Alicia');
});

test('profile-only renames leave no ghost names and character removal only deletes incident links',()=>{
  const draft = new Draft(Draft.empty());
  draft.edit('','Winter','W');
  draft.connect('Winter','Bran','friend',true);
  draft.connect('Bran','Lia','colleague');
  draft.edit('Winter','Eve','Ev');
  assert.deepEqual(draft.graph.characters,['Eve','Bran','Lia']);
  assert.equal(draft.resolve('W'),undefined);
  assert.equal(draft.resolve('Winter'),undefined);
  assert.equal(draft.resolve('Ev'),'Eve');
  draft.remove('Eve');
  assert.deepEqual(draft.graph.characters,['Bran','Lia']);
  assert.deepEqual(draft.data.map.relations,[link('Bran','Lia','colleague')]);
});

test('hiding a relationship and restoring the latest scene are distinct, reversible actions',()=>{
  const doc = journal();
  const draft = new Draft(doc);
  const reverse = draft.link('Bob','Alice');
  assert.equal(draft.link('Alice','Bob').relation,'doubts');
  draft.connect('Alice','Bob','avoids');
  draft.connect('Alice','Bob','admires');
  assert.deepEqual(draft.data.map.relations,[link('Alice','Bob','admires')]);
  draft.unlink('Alice','Bob');
  assert.deepEqual(draft.data.map.relations,[link('Alice','Bob','')]);
  assert.equal(draft.link('Alice','Bob'),undefined);
  assert.deepEqual(draft.link('Bob','Alice'),reverse);
  const saved=draft.apply(doc);
  const revised = structuredClone(saved);
  revised.events.at(-1).relations[0].relation='forgives';
  const after = new Draft(revised);
  assert.equal(after.link('Alice','Bob'),undefined);
  after.unlink('Alice','Bob',true);
  assert.deepEqual(after.link('Alice','Bob'),{...link('Alice','Bob','forgives'),event:'fight'});
  assert.deepEqual(after.data.map.relations,[]);
  after.undo();
  assert.equal(after.dirty,false);
  assert.equal(after.link('Alice','Bob'),undefined);
  draft.undo();
  assert.equal(draft.link('Alice','Bob').relation,'admires');
});

test('invalid edits never commit a partial map, including name and alias collisions',()=>{
  const draft = new Draft(journal());
  draft.edit('','Nora','N');
  const before = structuredClone(draft.data);
  const undoCount = draft.history.length;
  for (const invalid of [
    ()=>draft.edit('',''),
    ()=>draft.edit('','al'),
    ()=>draft.edit('Alice','nora'),
    ()=>draft.edit('Bob','Bob','N'),
    ()=>draft.edit('Bob','Bob','nora'),
    ()=>draft.edit('Nora','Nora','x'.repeat(129)),
    ()=>draft.edit('Nora','Nora',Array.from({length:65},(_,i)=>'N'+i).join(',')),
    ()=>draft.connect('Alice','ＡＬ','friend'),
    ()=>draft.connect('Alice','Bad, name','friend'),
    ()=>draft.connect('Nora','New','  '),
    ()=>draft.connect('Nora','New','x'.repeat(257))
  ]) {
    assert.throws(invalid);
    assert.deepEqual(draft.data,before);
    assert.equal(draft.history.length,undoCount);
  }
  draft.undo();
  assert.equal(draft.dirty,false);
});

test('disabling recall switches off lookups without changing the saved summary or source archive',()=>{
  const doc = journal();
  const draft = new Draft(doc);
  draft.change(d=>{d.recall=false;});
  const saved = draft.apply(doc);
  assert.equal(saved.lookups,false);
  assert.equal(saved.recall,false);
  assert.equal(saved.archive,true);
  assert.equal(saved.remote,doc.remote);
  assert.deepEqual(saved.events,doc.events);
  assert.equal(doc.lookups,true);
  draft.undo();
  assert.equal(draft.dirty,false);
  assert.equal(draft.apply(doc).lookups,true);
});

test('merging aliases never collapses a manual edge into a loop or duplicates a direction',()=>{
  const doc = {events:[{participants:['Alice','Bob','Cleo']}]};
  for (const links of [[['Alice','Bob','trusts']],[['Alice','Cleo','likes'],['Bob','Cleo','dislikes']]]) {
    const draft = new Draft(doc);
    for (const args of links) draft.connect(...args);
    const before = structuredClone(draft.data);
    assert.throws(()=>draft.edit('Alice','Alice','Bob'));
    assert.deepEqual(draft.data,before);
    assert.equal(draft.graph.relations.length,links.length);
  }
});

test('exceeding character capacity by linking a new name rolls back the entire change',()=>{
  const doc=Draft.empty();
  doc.map.people=Array.from({length:256},(_,i)=>({name:'NPC '+i,state:''}));
  const draft=new Draft(doc);
  assert.throws(()=>draft.connect('NPC 0','Newcomer','friend',true));
  assert.equal(draft.resolve('Newcomer'),undefined);
  assert.equal(draft.dirty,false);
  assert.equal(draft.history.length,0);
  assert.deepEqual(draft.graph.relations,[]);
  draft.connect('NPC 0','NPC 255','friend',true);
  assert.equal(draft.graph.relations.length,2);
});

test('opening a legacy status presents an editable note without writing or creating an undo step',()=>{
  const doc=journal();
  doc.map={people:[{name:'Alice',state:' Out for water '},{name:'Bob',state:''}],relations:[]};
  const draft=new Draft(doc);
  const [note]=draft.entries('Al');
  assert.ok(note.id);
  assert.equal(note.kind,'note');
  assert.equal(note.text,'Out for water');
  assert.equal(note.visibility,'context');
  assert.deepEqual(draft.entries('Bob'),[]);
  assert.equal(draft.dirty,false);
  assert.equal(draft.history.length,0);
  assert.equal(doc.map.people[0].state,' Out for water ');
  assert.deepEqual(new Draft(doc).entries('Alice'),[note]);
  draft.saveEntry({id:note.id,text:'Bought water on Sunday.'});
  const saved=draft.apply(doc);
  assert.equal(saved.map.people[0].state,'');
  assert.deepEqual(new Draft(saved).entries('Alice'),[{...note,text:'Bought water on Sunday.'}]);
  assert.equal(saved.remote,doc.remote);
  assert.equal(saved.through,doc.through);
  assert.deepEqual(saved.events,doc.events);
  draft.undo();
  assert.equal(draft.dirty,false);
  assert.deepEqual(draft.entries('Alice'),[note]);
});

test('backstory can precede chat history and appear on every linked card without marking readers as present',()=>{
  const doc=Draft.empty(), draft=new Draft(doc);
  const memory=draft.saveEntry({owner:'Sir Wiscus',kind:'memory',text:' Lost his title. ',
    participants:'Court clerk, Sir Wiscus, COURT clerk',time:' Day 3 ',location:' Palace ',
    visibility:'selected',knownBy:['Judge','judge']});
  assert.equal(draft.resolve('sir wiscus'),'Sir Wiscus');
  assert.equal(draft.resolve('court clerk'),'Court clerk');
  assert.deepEqual(draft.entries('Judge'),[]);
  assert.deepEqual(memory,{id:memory.id,owner:'Sir Wiscus',kind:'memory',text:'Lost his title.',
    participants:['Court clerk'],time:'Day 3',location:'Palace',visibility:'selected',knownBy:['Judge'],done:false});
  const note=draft.saveEntry({owner:'Sir Wiscus',kind:'note',text:'Missing for five years.'});
  assert.notEqual(memory.id,note.id);
  assert.deepEqual(draft.entries('Sir Wiscus'),[note,memory]);
  assert.deepEqual(draft.entries('Court clerk'),[memory]);
  const saved=draft.apply(doc);
  assert.equal(saved.mapOnly,true);
  assert.deepEqual(saved.events,[]);
  assert.equal(saved.through,null);
  assert.equal(saved.remote,'');
  const reopened=new Draft(saved);
  const updated=reopened.saveEntry({id:memory.id,location:'Old courthouse'});
  assert.deepEqual(updated,{...memory,location:'Old courthouse'});
  assert.deepEqual(reopened.entries('Sir Wiscus'),[note,updated]);
  reopened.removeEntry(updated.id);
  assert.deepEqual(reopened.entries('Court clerk'),[]);
  assert.deepEqual(reopened.entries('Sir Wiscus'),[note]);
  assert.throws(()=>reopened.saveEntry(memory));
  reopened.undo();
  reopened.undo();
  assert.equal(reopened.dirty,false);
  assert.deepEqual(reopened.entries('Court clerk'),[memory]);
});

test('task completion, reopening and undo preserve independent notes and generated story threads',()=>{
  const doc=journal(), draft=new Draft(doc);
  const task=draft.saveEntry({kind:'task',owner:'Al',text:'Buy water',participants:['Alice','Bob']});
  assert.equal(task.owner,'Alice');
  assert.equal(task.done,false);
  assert.deepEqual(task.participants,['Bob']);
  const note=draft.saveEntry({kind:'note',owner:'Al',text:'Can swim.'});
  const [copy]=draft.entries('Bob');
  copy.done=true;
  assert.equal(draft.entries('Bob')[0].done,false);
  const done=draft.saveEntry(copy);
  assert.equal(done.id,task.id);
  assert.equal(done.done,true);
  assert.deepEqual(draft.entries('Alice'),[note,done]);
  assert.deepEqual(draft.graph.pending,['Deliver the package']);
  const reopened=new Draft(draft.apply(doc));
  reopened.saveEntry({id:task.id,done:false});
  assert.deepEqual(reopened.entries('Bob'),[task]);
  reopened.undo();
  assert.deepEqual(reopened.entries('Bob'),[done]);
  assert.equal(reopened.dirty,false);
});

test('rename and removal update owners, participants and readers without broadening access',()=>{
  const draft=new Draft(journal());
  const note=draft.saveEntry({kind:'note',owner:'Al',text:'Find Sir Wiscus.'});
  const secret=draft.saveEntry({kind:'memory',owner:'Bob',text:'Secret',participants:['Al'],
    visibility:'selected',knownBy:['Al','Alice']});
  const shared=draft.saveEntry({kind:'note',owner:'Bob',text:'Shared',
    visibility:'selected',knownBy:['Al','Bob']});
  draft.edit('Alice','Alicia','Ally');
  assert.deepEqual(draft.entries('Ally'),[
    {...secret,participants:['Alicia'],knownBy:['Alicia']},{...note,owner:'Alicia'}
  ]);
  draft.remove('Alicia');
  assert.deepEqual(draft.entries('Bob'),[
    {...shared,knownBy:['Bob']},{...secret,participants:[],visibility:'hidden',knownBy:[]}
  ]);
  assert.equal(draft.data.map.entries.length,2);
  draft.undo();
  assert.deepEqual(draft.entries('Bob')[0].knownBy,['Alicia','Bob']);
  draft.undo();
  assert.deepEqual(draft.entries('Al'),[secret,note]);
});

test('invalid manual changes leave the last audience, contents and undo history intact',()=>{
  const draft=new Draft(journal());
  const note=draft.saveEntry({owner:'Bob',kind:'note',text:'Secret',visibility:'selected',knownBy:['Cleo']});
  const snapshot=structuredClone(draft.data);
  const many=Array.from({length:65},(_,i)=>'NPC '+i);
  for (const changes of [{owner:' '},{owner:'x'.repeat(129)},{kind:'state'},{text:' '},{text:'x'.repeat(4097)},
    {visibility:'public'},{knownBy:[]},{knownBy:[' ']},{knownBy:many},{participants:many},{time:'x'.repeat(257)},
    {location:'x'.repeat(257)},{done:true}]) {
    assert.throws(()=>draft.saveEntry({id:note.id,...changes}));
  }
  assert.throws(()=>draft.edit('Bob','Bob','Cleo'));
  assert.throws(()=>draft.edit('Bob','Cleo'));
  draft.saveEntry({id:note.id,visibility:undefined});
  assert.deepEqual(draft.data,snapshot);
  assert.equal(draft.history.length,1);
  const doc=Draft.empty();
  doc.map.entries=Array.from({length:512},(_,i)=>({...note,id:'note-'+i}));
  const full=new Draft(doc);
  assert.throws(()=>full.saveEntry({owner:'Bob',kind:'note',text:'One too many.'}));
  assert.equal(full.dirty,false);
  full.saveEntry({id:'note-500',text:'A permitted change.'});
  assert.equal(full.data.map.entries.length,512);
});

test('model links and tasks follow the selected snapshot, with manual corrections layered on top',()=>{
  const doc=journal(), baseline=structuredClone(doc);
  const event={id:'auto-task',owner:'Alice',text:'Write to Léon'};
  const state={tasks:[event],completed:[],relations:[link('Al','Bob','owes a debt'),link('Bob','Alice','')]};
  const draft=new Draft(doc,state);
  assert.equal(draft.dirty,false);
  assert.equal(draft.link('Alice','Bob').relation,'owes a debt');
  assert.equal(draft.link('Bob','Alice'),undefined);
  assert.equal(draft.entries('Alice').find(t=>t.id===event.id).text,event.text);
  assert.equal(draft.origins.get(event.id).kind,'model');
  draft.connect('Alice','Bob','siblings');
  const override=draft.apply(doc);
  assert.deepEqual(override.map.entries,[]);
  assert.deepEqual(override.map.relations,[link('Alice','Bob','siblings')]);
  const reopened=new Draft(override,state);
  assert.equal(reopened.link('Al','Bob').relation,'siblings');
  reopened.unlink('Al','Bob',true);
  assert.equal(reopened.link('Al','Bob').relation,'owes a debt');
  const other=new Draft(reopened.apply(override));
  assert.equal(other.link('Al','Bob').relation,'doubts');
  assert.ok(!other.allEntries.some(e=>e.id===event.id));
  assert.deepEqual(doc,baseline);
});

test('derived commitments are editable, dismissible, reversible and deduplicated against generated tasks',()=>{
  const doc=journal();
  const saved=new Draft(doc);
  const old=saved.allEntries.find(e=>e.text==='Deliver the package');
  assert.equal(old.owner,'');
  assert.equal(saved.origins.get(old.id).source.id,'meeting');
  assert.ok(!saved.resolve('Story'));
  const id=old.id;
  saved.saveEntry({id,done:true});
  assert.equal(saved.allEntries.find(e=>e.id===id).done,true);
  assert.equal(saved.data.map.entries[0].owner,'');
  saved.saveEntry({id,text:'Deliver it to the docks',owner:'Bob',done:false});
  assert.equal(saved.allEntries.length,1);
  assert.equal(saved.entries('Bob')[0].text,'Deliver it to the docks');
  const corrected=saved.apply(doc);
  assert.equal(corrected.events[0].pending[0],'Deliver the package');
  const reopened=new Draft(corrected);
  reopened.removeEntry(id);
  assert.equal(reopened.allEntries.length,0);
  assert.deepEqual(reopened.data.map.dismissed,[id]);
  reopened.undo();
  assert.equal(reopened.allEntries[0].owner,'Bob');
  reopened.removeEntry(id);
  const trimmed=new Draft(reopened.apply(doc));
  assert.deepEqual(trimmed.allEntries,[]);
  assert.equal(trimmed.originalStory().entries[0].id,id);
  assert.equal(trimmed.taskSource(id).title,'Meeting');
  trimmed.restoreTask(id);
  assert.deepEqual(trimmed.allEntries,[old]);
  assert.deepEqual(trimmed.data.map.entries,[]);
  const state={tasks:[{id:'auto-abc',owner:'Bob',text:old.text}],completed:[],relations:[]};
  const both=new Draft(doc,state);
  assert.deepEqual(both.allEntries.map(e=>e.id),['auto-abc']);
  both.removeEntry('auto-abc');
  assert.equal(both.allEntries.length,0);
});

test('completion remains attached to a reply until the user explicitly reopens the task',()=>{
  const doc=Draft.empty(), original=new Draft(doc);
  const task=original.saveEntry({kind:'task',owner:'Ada',text:'Close the gate'});
  const saved=original.apply(doc);
  const state={tasks:[],completed:[task.id],relations:[]};
  const draft=new Draft(saved,state);
  assert.equal(draft.allEntries[0].done,true);
  draft.saveEntry({id:task.id,text:'Close the inner gate'});
  assert.equal(draft.allEntries[0].done,true);
  assert.equal(new Draft(draft.apply(saved)).allEntries[0].done,false);
  const reopened=draft.saveEntry({id:task.id,done:false});
  assert.ok(reopened.version);
  assert.equal(reopened.done,false);
  assert.equal(new Draft(draft.apply(saved),state).allEntries[0].done,false);
  draft.saveEntry({id:task.id,text:'Close the garden gate'});
  const same=new Draft(draft.apply(saved),state).allEntries[0];
  assert.equal(same.version,reopened.version);
  assert.equal(same.done,false);
  const next={...state,completed:[task.id,reopened.version]};
  assert.equal(new Draft(draft.apply(saved),next).allEntries[0].done,true);
});

test('renaming a character created by the model preserves links and task ownership by alias',()=>{
  const doc=Draft.empty();
  const state={tasks:[{id:'auto-x',owner:'Ada',text:'Return the ring'}],
    relations:[link('Ada','Sam','cousin')],completed:[]};
  const draft=new Draft(doc,state);
  draft.edit('Ada','Adele');
  assert.equal(draft.resolve('Ada'),'Adele');
  assert.equal(draft.link('Adele','Sam').relation,'cousin');
  assert.equal(draft.entries('Adele')[0].id,'auto-x');
  assert.equal(draft.data.map.entries.length,0);
  assert.deepEqual(draft.graph.characters,['Adele','Sam']);
});

test('progress edits supersede the selected automatic update, undo and reopening preserve the correct version',()=>{
  const doc=journal();
  const state={tasks:[{id:'auto-x',owner:'Bob',text:'Return the ledger'}],relations:[],completed:[],
    updates:[{ref:'auto-x',description:'Got the book',due:'Friday'}]};
  const draft=new Draft(doc,state);
  assert.equal(draft.entries('Bob')[0].description,'Got the book');
  draft.saveEntry({id:'auto-x',description:'Returned it'});
  assert.equal(draft.entries('Bob')[0].description,'Returned it');
  assert.equal(draft.entries('Bob')[0].due,'Friday');
  draft.undo();
  assert.equal(draft.entries('Bob')[0].description,'Got the book');
  draft.saveEntry({id:'auto-x',done:true});
  assert.equal(draft.data.map.entries[0].description,undefined);
  const closed=new Draft(doc,{...state,completed:['auto-x'],aliases:[{name:'Guest',alias:'G'}]});
  assert.deepEqual(closed.suggestions(closed.resolve('Guest')),['G']);
  assert.equal(closed.resolve('G'),undefined);
  const reopened=closed.saveEntry({id:'auto-x',done:false});
  assert.equal(reopened.done,false);
  assert.equal(reopened.description,'Got the book');
  assert.equal(reopened.due,'Friday');
});
