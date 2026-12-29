const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const code = ['memoryGraph','memoryJournal'].map(name=>
  readFileSync(resolve(__dirname,'../src-tauri/scripts/'+name+'.js'),'utf8')).join('\n');
const Journal = Function(code+'\nreturn LensMemoryJournal')();
const journal = () => ({
  mapOnly:true, base:'', prompt:'', remote:'', through:null, baseThrough:null,
  remoteThrough:null, events:[], map:{people:[],relations:[]}
});
const memory = {
  id:'story_1',kind:'memory',owner:'Ada',text:'Ada left the city.',
  time:'Monday',location:'Harbor',participants:['Ada'],visibility:'selected',knownBy:['Ada'],done:false
};

test('a map can hold local memories, to-dos and notes before the first scene',()=>{
  const doc = journal();
  Journal.validateDocument(doc);
  doc.map.entries = [
    memory,
    {...memory,id:'task-2',kind:'task',done:true,knownBy:[],visibility:'context'},
    {...memory,id:'note_3',kind:'note',knownBy:[],visibility:'hidden'}
  ];
  Journal.validateDocument(doc);
  const instance = Object.create(Journal.prototype);
  instance.document = doc;
  assert.deepEqual(instance.target,{text:'',through:null});
  const entries = structuredClone(doc.map.entries);
  instance.newIds = new Set();
  instance.staged = new Map();
  instance.useBase({text:'Opening scene.',through:'7'});
  assert.deepEqual(instance.document.map.entries,entries);
  assert.deepEqual(instance.target,{text:'Opening scene.',through:'7'});
});

test('invalid manual entries cannot be saved with ambiguous access or IDs',()=>{
  const doc = journal();
  for (const changes of [
    {owner:' '},{owner:'A'.repeat(129)},{kind:'state'},{text:''},{text:'🔑'.repeat(4097)},
    {id:'wrong id'},{done:true},{done:0},{visibility:'context'},{visibility:'public'},
    {knownBy:[]},{knownBy:[' ']},{participants:Array(65).fill('Ada')},
    {time:'x'.repeat(257)},{location:null},{extra:null}
  ]) {
    doc.map.entries=[{...memory,...changes}];
    assert.throws(()=>Journal.validateDocument(doc));
  }
  doc.map.entries=[memory,memory];
  assert.throws(()=>Journal.validateDocument(doc));
  doc.map.entries=Array.from({length:513},(_,i)=>({...memory,id:String(i)}));
  assert.throws(()=>Journal.validateDocument(doc),/512/);
  doc.map.entries.pop();
  Journal.validateDocument(doc);
  const text='🔑'.repeat(4096);
  for (const item of doc.map.entries) item.text=text;
  assert.throws(()=>Journal.validateDocument(doc),/8 MiB/);
});
