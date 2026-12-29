const {test}=require('node:test');
const assert=require('node:assert/strict');
const engine = require('./support/browser.cjs');
const {integration}=require('./fixtures/integration.cjs');

test('clearing files, story data and whole chats invalidates exactly the matching tabs', async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const context=await browser.newContext();
  await context.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<title>Assistant</title><div id="root"></div>'}));
  await context.addInitScript(()=>{
    window.applied=[];
    const invoke=async (cmd,args)=>{
      if(cmd==='observe_attachments' && args.observation.type==='applied') window.applied.push(args.observation.receipts);
      return cmd==='scene_trackers' ? {entries:[]} : {};
    };
    window.__TAURI_INTERNALS__={invoke};
    window.__TAURI__={core:{invoke}};
  });
  const errors=[];
  const tabs=[];
  const script=integration(`
    window.storageTest={list:()=>lensHistory.list().map(r=>r.text),resets:0,clears:0};
    window.addEventListener('lens-story-reset',()=>storageTest.resets++);
    window.addEventListener('lens-attachments-cleared',()=>storageTest.clears++);
    const id=lensAttachmentChat().id;
    lensHistory.load(id,{chat:{id},chatMessages:[{id:'1',message:'Turn '+id,is_bot:false}]});
    localStorage.setItem('janitor-lens:format:'+id,'{"mode":"standard"}');
    lensContext.save(id,{excluded:['1']});
  `);
  for (const id of ['123','123','456']) {
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto('https://janitorai.com/chats/'+id);
    await page.addScriptTag({content:script});
    tabs.push(page);
  }
  const fire=type=>Promise.all(tabs.map(p=>p.evaluate(type=>window.dispatchEvent(new CustomEvent(type,{detail:{ids:['123']}})),type)));
  const inspect=()=>Promise.all(tabs.map(p=>p.evaluate(()=>{
    const id=location.pathname.split('/').pop();
    return [storageTest.list(),storageTest.clears,storageTest.resets,!!localStorage.getItem('janitor-lens:format:'+id),
      !!localStorage.getItem('janitor-lens:context:2:'+id)];
  })));
  const third=[['Turn 456'],0,0,true,true];
  await fire('lens-files-cleared');
  const files=[['Turn 123'],1,0,true,true];
  assert.deepEqual(await inspect(),[files,files,third]);
  await fire('lens-story-cleared');
  const story=[['Turn 123'],1,1,true,true];
  assert.deepEqual(await inspect(),[story,story,third]);
  await fire('lens-chat-deleted');
  const cleared=[[],2,2,false,false];
  assert.deepEqual(await inspect(),[cleared,cleared,third]);
  // Only WebKit preferences need to be retried after a committed native
  // reset. A replay in a different tab must leave its story and files alone.
  assert.deepEqual(await tabs[2].evaluate(()=>{
    localStorage.setItem('janitor-lens:format:123','{}');
    window.dispatchEvent(new CustomEvent('lens-preferences-cleared',{detail:{ids:['123'],receipts:['test']}}));
    return [localStorage.getItem('janitor-lens:format:123'),window.applied];
  }),[null,[['test']]]);
  assert.deepEqual(await inspect(),[cleared,cleared,third]);
  assert.deepEqual(errors,[]);
});
