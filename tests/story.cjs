const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const sources = ['memorySchedule','memoryGraph','story'].map(name=>
  readFileSync(resolve(__dirname,'../src-tauri/scripts/'+name+'.js'),'utf8'));
const story=Function(sources.join('\n')+'\nreturn lensStory')();
const task=(id,extra={})=>({id,kind:'task',owner:'Alice',text:'Task '+id,visibility:'context',
  participants:[],knownBy:[],done:false,...extra});
const journal=(entries=[])=>({events:[],map:{people:[],entries,relations:[]},
  aliases:[{name:'Alice',aliases:['Al']}]});
const turn=(doc,state,participants=['Alice'])=>story.turn(doc,state,{time:'Day 2',participants});

test('references are scoped to active tasks and the entire current cast',()=>{
  const doc=journal([task('secret',{visibility:'hidden'}),task('restricted',{visibility:'selected',knownBy:['Al']}),
    task('deferred',{deferUntil:'Day 3'}),task('expired',{completeAt:'Day 1'}),task('done',{done:true}),
    task('note',{kind:'note'}),task('public',{completeAt:'Day 4'})]);
  const all=turn(doc);
  assert.deepEqual(all.data.tasks.map(t=>t.text),['Task public','Task restricted']);
  for (const participants of [[],['Al','Bob']]) {
    const scoped=turn(doc,undefined,participants);
    assert.deepEqual(scoped.data.tasks,[{ref:'T1',owner:'Alice',text:'Task public',completeAt:'Day 4'}]);
    assert.throws(()=>scoped.resolve({complete:['T2']}));
    assert.throws(()=>scoped.resolve({complete:['secret']}));
  }
  assert.deepEqual(all.resolve({complete:['T2']}).completed,['restricted']);
  assert.equal(doc.map.entries[1].done,false);
});

test('legacy tasks share the checklist, respect edits and can be reopened after model completion',()=>{
  const doc=journal();
  doc.events=[{pending:['First task']},{pending:['Visit the well']}];
  const initial=turn(doc);
  assert.equal(initial.data.tasks.length,1);
  assert.equal(initial.resolve({add:[{owner:'Al',text:'Visit  THE well'}]}),undefined);
  const state=initial.resolve({complete:['T1']});
  assert.equal(turn(doc,state).data.tasks.length,0);
  const [legacy]=story.project(doc,state).entries;
  assert.equal(legacy.done,true);
  assert.match(legacy.id,/^thread-/);
  doc.map.entries=[{...legacy,version:'reopened',done:false,text:'Visit the old well'}];
  const reopened=turn(doc,state);
  assert.equal(reopened.data.tasks.length,1);
  assert.equal(reopened.data.tasks[0].text,'Visit the old well');
  assert.deepEqual(reopened.resolve({complete:['T1']}).completed,[legacy.id,'reopened']);
  doc.map.entries=[];
  doc.map.dismissed=[legacy.id];
  assert.equal(turn(doc,state).resolve({add:[{owner:'Alice',text:'Visit the well'}]}),undefined);
  assert.equal(story.view(doc,state).events.at(-1).pending,undefined);
});

test('model edits are directional, respect aliases and leave manual links in place',()=>{
  const doc=journal(), forward={from:'Al',to:'Bob',relation:'trusts'};
  const reverse={from:'Bob',to:'Alice',relation:'rival'};
  doc.map.relations=[reverse];
  const state=turn(doc).resolve({relations:[forward,{...reverse,relation:'likes'}]});
  assert.deepEqual(state.relations,[{...forward,from:'Alice'}]);
  const next=turn(doc,state);
  assert.deepEqual(next.data.relations.find(r=>r.from==='Bob'),{...reverse,fixed:true});
  const ended=next.resolve({relations:[{...forward,relation:''}]});
  assert.deepEqual(turn(doc,ended).data.relations,[{...reverse,fixed:true}]);
  assert.equal(state.relations[0].relation,'trusts');
  assert.equal(doc.map.relations[0].relation,'rival');
});

test('invalid commands are atomic and duplicate or dismissed commitments stay suppressed',()=>{
  const doc=journal(), item={owner:'Al',text:'Collect water'};
  const prior=turn(doc).resolve({add:[item,{...item,owner:'Alice'}]});
  assert.equal(prior.tasks.length,1);
  const next=turn(doc,prior);
  const before=structuredClone(prior);
  for (const bad of [{delete:['T1']},{complete:['T900']},{add:[{...item,id:'fake'}]},
    {relations:[{from:'Alice',to:'Al',relation:'friend'}]},{add:[{...item,text:'</lens_state>'}]}]) {
    assert.throws(()=>next.resolve({add:[{owner:'Bob',text:'Find food'}],...bad}));
  }
  assert.deepEqual(prior,before);
  doc.map.dismissed=[prior.tasks[0].id];
  const dismissed=turn(doc,prior);
  assert.equal(dismissed.data.tasks.length,0);
  assert.equal(dismissed.resolve({add:[item]}),undefined);
  assert.equal(dismissed.resolve({add:[{...item,owner:'Bob'}]}).tasks.length,2);
});

test('edits survive older snapshots and a later change follows its selected reply only',()=>{
  const doc=journal(), link=relation=>({from:'Alice',to:'Bob',relation});
  const old=turn(doc).resolve({relations:[link('enemy')]});
  doc.map.relations=[{...link('friend'),editId:crypto.randomUUID()}];
  const before=turn(doc,old);
  assert.deepEqual(before.data.relations,[link('friend')]);
  const next=before.resolve({relations:[link('enemy')]});
  assert.deepEqual(turn(doc,next).data.relations,[link('enemy')]);
  assert.deepEqual(turn(doc,old).data.relations,[link('friend')]);
  assert.ok(!JSON.stringify(turn(doc,next).data).includes('editId'));
  doc.map.relations=[link('ally')];
  assert.equal(turn(doc,next).resolve({relations:[link('rival')]}),undefined);
});

test('updates use visible turn references only, preserve deadlines and respect completion and rewind',()=>{
  const doc=journal([task('hidden',{visibility:'hidden'})]);
  const start=turn(doc).resolve({add:[{owner:'Alice',text:'Find the crown',due:'Day 6'}]});
  const ref=start.tasks[0].id;
  assert.equal(start.updates[0].ref,ref);
  const mid=turn(doc,start).resolve({update:[{ref:'T1',description:'Bought a map'}]});
  assert.deepEqual(mid.updates,[{ref,due:'Day 6',description:'Bought a map'}]);
  assert.equal(turn(doc,start).data.tasks[0].description,undefined);
  const final=turn(doc,mid).resolve({update:[{ref:'T1',description:'Returned it to the king'}],complete:['T1']});
  assert.equal(turn(doc,final).data.tasks.length,0);
  assert.equal(story.project(doc,final).entries.at(-1).description,'Returned it to the king');
  assert.equal(turn(doc,mid).data.tasks.length,1);
  assert.doesNotMatch(JSON.stringify(turn(doc,mid).data),/auto-|hidden/);
  for (const patch of [{ref:'hidden',description:'bad'},{ref:'T1',owner:'Bob'},{ref:'T1',description:'x'.repeat(513)}])
    assert.throws(()=>turn(doc,mid).resolve({update:[patch]}));
});

test('suggested aliases do not silently grant access to restricted tasks',()=>{
  const doc=journal([task('priv',{visibility:'selected',knownBy:['Alice']})]);
  const state=turn(doc).resolve({aliases:[{name:'Al',alias:'Ally'}]});
  assert.deepEqual(state.aliases,[{name:'Alice',alias:'Ally'}]);
  assert.equal(turn(doc,state,['Ally']).data.tasks.length,0);
});
