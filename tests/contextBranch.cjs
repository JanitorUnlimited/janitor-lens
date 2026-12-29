const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const engine = require('./support/browser.cjs');

async function testChat(t) {
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(()=>assert.deepEqual(errors,[]));
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<title>Chat</title><main></main>'}));
  await page.goto('https://janitorai.com/chats/123');
  await page.evaluate(()=>{
    window.db={};
    window.__TAURI_INTERNALS__={invoke:async(command,{chat,op})=>{
      if (command!=='scene_trackers') throw new Error('Unexpected native call');
      if (op.type==='load') return structuredClone(db[chat] || {entries:[]});
      if (op.type==='save') db[chat].saved=op.entries;
    }};
    window.lensAttachmentChat=()=>({id:location.pathname.split('/').at(-1)});
    window.gotoChat=id=>{
      history.pushState({},'', '/chats/'+id);
      window.dispatchEvent(new Event('lens-location'));
    };
    window.chatRow=(id,role,message)=>({id,role,message});
    window.input=(role,content,id)=>({role,content,...(id && {message_id:id})});
    window.request=async messages=>{
      const settings=lensContext.snapshot(lensAttachmentChat());
      try {return JSON.parse(await lensContext.enrich(JSON.stringify({messages}),settings)).messages;}
      catch (e) {return e.message;}
    };
  });
  for (const name of ['feedback','transcript','context','trackers','memoryBranch']) {
    await page.addScriptTag({content:readFileSync(resolve(__dirname,'../src-tauri/scripts/'+name+'.js'),'utf8')});
  }
  return page;
}

test('explicit exclusions hold before loading rows and never consume an unrelated identical message',async t=>{
  const page=await testChat(t);
  const result=await page.evaluate(async()=>{
    lensContext.toggle('123','excluded','1');
    const other=input('user','same text','9');
    const first=await request([input('user','same text',1),other]);
    lensHistory.load('123',[chatRow(1,'user','same text')]);
    const second=await request([other]);
    return {first,second};
  });
  const expected=[{role:'user',content:'same text',message_id:'9'}];
  assert.deepEqual(result,{first:expected,second:expected});
});

test('unidentified messages wait for history, reject incomplete or ambiguous exclusions and align duplicate rows by order',async t=>{
  const page=await testChat(t);
  const result=await page.evaluate(async()=>{
    lensContext.toggle('123','excluded','1');
    const anonymous=[input('user','private'),input('assistant','ok')];
    const incomplete=await request(anonymous);
    const pending=request(anonymous);
    setTimeout(()=>lensHistory.load('123',[chatRow(1,'user','private'),chatRow(2,'assistant','ok')]),30);
    const loaded=await pending;
    lensHistory.load('123',[chatRow(1,'user','private'),chatRow(2,'user','private')]);
    const ambiguous=await request(anonymous);
    const ordered=await request([anonymous[0],anonymous[0],anonymous[1]]);
    return {incomplete,loaded,ambiguous,ordered};
  });
  assert.match(result.incomplete,/exclusion/i);
  assert.deepEqual(result.loaded,[{role:'assistant',content:'ok'}]);
  assert.match(result.ambiguous,/exclusion/i);
  assert.deepEqual(result.ordered,[{role:'user',content:'private'},{role:'assistant',content:'ok'}]);
});

test('fork exclusions are local, wait for the matching page and preserve only the selected prefix',async t=>{
  const page=await testChat(t);
  const result=await page.evaluate(async()=>{
    const image='a01112ea-f736-434a-9e7d-a991421f5411';
    const other='a01112ea-f736-434a-9e7d-a991421f5412';
    const rows=[chatRow(1,'user','note {{image:'+image+'}}'),chatRow(2,'assistant','a private reply'),
      chatRow(3,'user','new {{image:'+other+'}}')];
    lensHistory.load('123',rows);
    for(const id of ['2','3']) lensContext.toggle('123','excluded',id);
    for(const id of [image,other]) lensContext.toggle('123','omitted',id);
    await lensContext.inherit('123','456',lensHistory.list().slice(0,2));
    const stored=JSON.stringify(localStorage);
    gotoChat('456');
    lensHistory.load('456',[chatRow(12,'assistant','a private reply')]);
    const incomplete=await request([input('assistant','a private reply',12)]);
    lensHistory.page('456',[chatRow(11,'user',rows[0].message)]);
    const filtered=await request([input('user',rows[0].message),input('assistant','a private reply')]);
    const prefs=lensContext.read('456');
    return {stored,incomplete,filtered,excluded:[...prefs.excluded],omitted:[...prefs.omitted],
      parent:[...lensContext.read('123').excluded],unrelated:[...lensContext.read('789').excluded]};
  });
  assert.doesNotMatch(result.stored,/private reply|note |\{\{image/);
  assert.match(result.incomplete,/exclusion/i);
  assert.deepEqual(result.filtered,[{role:'user',content:'note [Attachment omitted]'}]);
  assert.deepEqual(result.excluded,['12']);
  assert.deepEqual(result.omitted,['a01112ea-f736-434a-9e7d-a991421f5411']);
  assert.deepEqual(result.parent,['2','3']);
  assert.deepEqual(result.unrelated,[]);
});

test('branch trackers bind identical lines by ordered role and version, refusing partial or ambiguous sequences',async t=>{
  const page=await testChat(t);
  const result=await page.evaluate(async()=>{
    const rows=[chatRow(11,'user','Yes.'),chatRow(12,'assistant','Yes.'),chatRow(13,'assistant','Yes.')];
    const path=await lensMemoryBranch.keys(rows.map(({role,message})=>({role,text:message})));
    const initial={entries:[
      {id:'fork_2',key:path[1].slice(1),values:{location:'Courtyard'}},
      {id:'fork_3',key:path[2].slice(1),values:{location:'Hall'}}
    ],forkPath:path.map((key,i)=>[String(i+1),key])};
    db['456']=structuredClone(initial);
    gotoChat('456');
    lensHistory.load('456',rows.slice(1));
    await lensTrackers.ready();
    const early=db['456'].saved || null;
    lensHistory.page('456',[rows[0]]);
    await lensTrackers.ready();
    const values=lensHistory.list().map(row=>lensTrackers.values(row)?.location ?? null);
    db['789']=structuredClone(initial);
    gotoChat('789');
    lensHistory.load('789',[...rows,...rows.map(row=>({...row,id:row.id+3}))]);
    await lensTrackers.ready();
    const duplicate=db['789'].saved || null;
    db['999']={entries:initial.entries};
    gotoChat('999');
    lensHistory.load('999',rows);
    await lensTrackers.ready();
    return {early,values,duplicate,legacy:db['999'].saved || null};
  });
  assert.deepEqual(result,{early:null,values:[null,'Courtyard','Hall'],duplicate:null,legacy:null});
});

test('a fork without a verified cut needs explicit review and the storage reset closes the open editor',async t=>{
  const page=await testChat(t);
  page.setDefaultTimeout(2300);
  await page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/advanced.js')});
  await page.evaluate(async()=>{
    lensContext.toggle('123','excluded','1');
    await lensContext.inherit('123','444');
    gotoChat('444');
    lensAdvanced.settings('context');
  });
  const prefs=page.locator('[data-lens-settings]');
  await prefs.locator('#manage').click();
  await prefs.getByRole('button',{name:'Discard unmatched exclusions…'}).click();
  assert.equal(await page.evaluate(()=>!!lensContext.read().branchExclusions),true);
  await prefs.getByRole('button',{name:'Allow unmatched messages in future requests'}).click();
  assert.equal(await page.evaluate(()=>!!lensContext.read().branchExclusions),false);
  assert.equal(await page.evaluate(()=>lensContext.read('123').excluded.has('1')),true);
  await page.evaluate(()=>window.dispatchEvent(new Event('lens-story-reset')));
  assert.equal(await prefs.locator('dialog').isVisible(),false);
});

test('inactive excluded alternatives never enter the active storyline or prevent delivery of the chosen one',async t=>{
  const page=await testChat(t);
  const result=await page.evaluate(async()=>{
    lensContext.toggle('123','excluded','3');
    const rows=[chatRow(1,'user','hello'),{...chatRow(2,'assistant','chosen'),is_main:false},
      {...chatRow(3,'assistant','private'),is_main:false}];
    lensHistory.load('123',rows);
    const messages=rows.map(r=>input(r.role,r.message));
    const sent=await request(messages);
    return {sent,visible:lensHistory.list().map(r=>r.id)};
  });
  assert.deepEqual(result,{sent:[{role:'user',content:'hello'},{role:'assistant',content:'chosen'}],visible:['1','2']});
});

test('deleting a chat invalidates a captured scene and prevents the pending completion from writing into the next one',async t=>{
  const page=await testChat(t);
  const result=await page.evaluate(async()=>{
    const scene=lensTrackers.capture('123',true);
    await lensTrackers.ready();
    db['123']={entries:[]};
    lensTrackers.deleted(['123']);
    const replacement=lensTrackers.capture('123',true);
    await lensTrackers.ready();
    await scene.persist([{id:'1',key:'x'.repeat(64),values:{location:'before deletion'}}]);
    return {different:scene!==replacement,old:scene.current(),saved:db['123'].saved || null};
  });
  assert.deepEqual(result,{different:true,old:false,saved:null});
});
