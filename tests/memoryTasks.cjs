const assert = require('node:assert/strict');
const {test}=require('node:test');
const {resolve}=require('node:path');
const {readFileSync}=require('node:fs');
const src=['memorySchedule','memoryGraph','story','memoryMapModel'].map(name=>
  readFileSync(resolve(__dirname,'../src-tauri/scripts/'+name+'.js'),'utf8')).join('\n');
const {schedule,graph,Draft}=Function(src+'\nreturn {schedule:lensTaskSchedule,graph:lensMemoryGraph,Draft:LensMapDraft}')();

test('tasks defer, run and auto-complete in story time, switching back on rewind',()=>{
  const task={kind:'task',owner:'Alice',text:'Send the package',deferUntil:'Day 3',completeAt:'Day 4 14:30'};
  assert.equal(schedule.status(task,'Day 2 23:59'),'deferred');
  assert.equal(schedule.status(task,'Day 3'),'scheduled');
  assert.equal(schedule.status(task,'День 4, 2:29 pm'),'scheduled');
  assert.equal(schedule.status(task,'Day 4 14:30'),'completed');
  assert.equal(schedule.status(task,'Day 6'),'completed');
  assert.equal(schedule.status(task,'Day 1'),'deferred');
  assert.equal(schedule.status({...task,done:true},'Day 1'),'completed');
  assert.equal(schedule.status({...task,completeAt:''},'Day 3'),'open');
  assert.equal(schedule.status({...task,deferUntil:'2028-02-29',completeAt:'2028-03-01'},'2028-03-01T04:05'),'completed');
});
test('dates are canonical, invalid deadlines fail, and unknown clocks preserve uncertainty',()=>{
  assert.deepEqual(schedule.normalize({kind:'task',deferUntil:'День 03',completeAt:'Day 3, 5:30 pm'}),
    {deferUntil:'Day 3',completeAt:'Day 3 17:30'});
  for (const completeAt of ['Wednesday','2027-02-29','Day 3 10:60','Day 9 24:00','Day 100000000','Day 3, sometime']) {
    assert.throws(()=>schedule.normalize({kind:'task',completeAt}));
  }
  assert.throws(()=>schedule.normalize({kind:'memory',completeAt:'Day 3'}));
  for (const completeAt of ['Day 3','Day 4 09:00','2028-03-01']) {
    assert.throws(()=>schedule.normalize({kind:'task',deferUntil:'Day 4 09:00',completeAt}));
  }
  assert.deepEqual(schedule.inspect({completeAt:'Day 4 15:00'},'Day 4'),{status:'scheduled',waiting:true});
  for (const now of [undefined,'Sunday','2028-02-29']) {
    assert.deepEqual(schedule.inspect({deferUntil:'Day 3'},now),{status:'deferred',waiting:true});
    assert.deepEqual(schedule.inspect({completeAt:'Day 3'},now),{status:'scheduled',waiting:true});
  }
});
test('scheduled tasks share the draft, automatic recall and lookup with no writes on time changes',()=>{
  const d=new Draft(Draft.empty());
  const task=d.saveEntry({kind:'task',owner:'Alice',text:'Bring water',deferUntil:'Day 3',completeAt:'Day 4 06:00'});
  const doc=d.apply(d.source), original=structuredClone(doc);
  for (const [time,visible] of [['Day 1',false],['Day 3',true],['Day 4 06:00',false],['Day 4 05:55',true]]) {
    const context={time,participants:['Alice']};
    const active=graph.active(doc,context).entries || [];
    const lookup=graph.lookup(doc,context,{tag:'task'})?.entries || [];
    assert.equal(active.length,Number(visible));
    assert.equal(lookup.length,Number(visible));
    if (visible) assert.equal(active[0].completeAt,'Day 4 06:00');
  }
  assert.deepEqual(doc,original);
  assert.throws(()=>d.saveEntry({id:task.id,deferUntil:'Day 7'}));
  const later=d.saveEntry({id:task.id,done:true});
  assert.equal(later.completeAt,task.completeAt);
  const reopened=d.saveEntry({id:task.id,done:false,deferUntil:'',completeAt:''});
  assert.ok(!('completeAt' in reopened) && !('deferUntil' in reopened));
  assert.deepEqual(d.entries('Alice'),[reopened]);
  d.undo();
  assert.deepEqual(d.entries('Alice'),[later]);
});
