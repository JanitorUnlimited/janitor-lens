const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const source = readFileSync(resolve(__dirname,'../src-tauri/scripts/trackerFilter.js'),'utf8');
const create = Function(source+'\nreturn lensTrackerFilter')();
const sample = {location:'Inn 🎈',time:'18:42'};
const block = '\n<lens_state>'+JSON.stringify(sample)+'</lens_state>';
const event = payload=>'data: '+JSON.stringify(payload)+'\r\n\r\n';
const delta = (content,finish_reason=null)=>event({choices:[{index:0,delta:{content},finish_reason}]});
const frames = output=>output.split('\n').filter(line=>line.startsWith('data: {')).map(line=>JSON.parse(line.slice(6)));

function fixture(type='text/event-stream; charset=utf-8') {
  const saved = [];
  const filter = create(type,(...args)=>saved.push(args));
  const write = data=>Buffer.from(filter.push(Buffer.from(data))).toString();
  const finish = ()=>Buffer.from(filter.finish()).toString();
  return {saved,write,finish};
}

test('streams visible tokens immediately, withholds split tags, and captures state before DONE is delivered',()=>{
  const f = fixture();
  const early = f.write(': keep-alive\r\n\r\n'+delta('Привет 👋'));
  assert.match(early,/Привет 👋/);
  const input = Array.from(' < 3!'+block).map(c=>delta(c)).join('')+
    delta('', 'stop')+event({choices:[],usage:{completion_tokens:111}})+'data: [DONE]\r\n\r\n';
  let output=early;
  for (const byte of Buffer.from(input)) output += f.write([byte]);
  assert.deepEqual(f.saved,[['Привет 👋 < 3!',sample]]);
  output += f.finish();
  assert.equal(f.saved.length,1);
  const events = frames(output);
  assert.equal(events.at(-1).usage.completion_tokens,111);
  assert.equal(events.map(data=>data.choices[0]?.delta.content).join(''),'Привет 👋 < 3!');
  assert.doesNotMatch(output,/lens_state|Inn/);
  assert.match(output,/data: \[DONE\]\n\n$/);
});

test('echoes of prior snapshots and tracking instructions remain hidden',()=>{
  const f = fixture();
  const echo = '<scene_snapshot>{"location":"Old"}</scene_snapshot>' +
    '<story_context>{"memories":[{"title":"Hidden"}]}</story_context>'+
    '<scene_tracking>prompt with <lens_state>{}</lens_state></scene_tracking>';
  const content = 'Hi'+echo+'!'+block;
  const output = f.write([...content].map(c=>delta(c)).join('')+delta('', 'stop'))+f.finish();
  assert.equal(frames(output).map(x=>x.choices[0].delta.content).join(''),'Hi!');
  assert.deepEqual(f.saved,[['Hi!',sample]]);
});

test('filters the entire JSON response, including multiple choices and text parts',()=>{
  const f = fixture('application/json');
  const body = JSON.stringify({choices:[
    {index:0,message:{role:'assistant',content:[{type:'text',text:'Hi\n<len'},{type:'text',text:block.slice(5)}]}},
    {index:1,message:{content:'Second'+block,reasoning_content:'Thinking'+block}}
  ]});
  for (const byte of Buffer.from(body)) assert.equal(f.write([byte]),'');
  const result = JSON.parse(f.finish());
  assert.equal(result.choices[0].message.content.map(part=>part.text).join(''),'Hi');
  assert.deepEqual(result.choices[1].message,{content:'Second',reasoning_content:'Thinking'});
  assert.deepEqual(f.saved,[['Hi',sample]]);
});

test('malformed, incomplete or absent tracker data preserves ordinary content without committing new values',()=>{
  for (const suffix of ['', '\n<lens_sta', '\n<lens_state>{', '\n<lens_state>[]</lens_state>',
    '\n<lens_state>oops</lens_state>', '\n<LENS_STATE>{bad}</LENS_STATE>']) {
    const f = fixture();
    const text='*Hi* <b>story</b> 🐈';
    const output = f.write(delta(text)+delta(suffix)+delta('', 'stop'))+f.finish();
    assert.equal(frames(output).map(x=>x.choices[0].delta.content).join(''),text);
    assert.deepEqual(f.saved,[[text,null]]);
  }
});

test('preserves ordinary multiline content even when the provider omits the stop delta',()=>{
  const f = fixture('application/octet-stream');
  const output = f.write(delta('First\n')+delta('Second\n')+'data: [DONE]\n\n')+f.finish();
  assert.equal(frames(output).map(x=>x.choices[0].delta.content).join(''),'First\nSecond\n');
  assert.deepEqual(f.saved,[['First\nSecond\n',null]]);
});

test('no state commit on interruption, errors or length / safety stops',()=>{
  for (const suffix of ['', delta('', 'length')+'data: [DONE]\n\n',delta('', 'content_filter'),
    event({error:{message:'failure'}})+'data: [DONE]\n\n']) {
    const f = fixture();
    const result = f.write(delta('Hello'+block)+suffix)+f.finish();
    assert.doesNotMatch(result,/lens_state|Inn/);
    assert.deepEqual(f.saved,[]);
  }
  const f = fixture('application/json');
  f.write('{"choices":[{"message":{"content":"Hello<lens_state>secret');
  assert.throws(f.finish,/^Error: The provider returned an invalid chat response\.$/);
  assert.deepEqual(f.saved,[]);
});
