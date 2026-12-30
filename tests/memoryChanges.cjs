const assert=require('node:assert/strict');
const {test}=require('node:test');
const {resolve}=require('node:path');
const engine = require('./support/browser.cjs');

// WebKit runs the real network hooks, dialog, journal and Janitor adapters.
// Requests stay inside the fixture. The SQLite transaction has separate tests.
async function open(t) {
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:700}});
  page.setDefaultTimeout(3500);
  const errors=[], sent=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(()=>assert.deepEqual(errors,[]));
  await page.route('**/*',route=>{
    const req=route.request();
    if (req.isNavigationRequest()) return route.fulfill({contentType:'text/html',body:'<textarea></textarea>'});
    sent.push(req.url());
    return route.fulfill(req.url().endsWith('/3') ? {status:500} : {status:204});
  });
  await page.goto('https://janitorai.com/chats/123');
  await page.evaluate(()=>{
    const msgs=[1,2,3,4].map(id=>({id:String(id),text:'turn '+id}));
    const first={id:'a',from:'1',to:'2',title:'The ferry',text:'They met.',pending:['Bring water'],
      relations:[{from:'Alice',to:'Bob',relation:'friend'}]};
    const second={...first,id:'b',from:'3',to:'4',title:'<img src=x>',text:'They fought.',pending:[],
      relations:[{from:'Alice',to:'Bob',relation:'enemy'},{from:'Bob',to:'Alice',relation:'angry'}]};
    const doc={base:'',through:'4',baseThrough:null,remoteThrough:'4',remote:'They met.\n\nThey fought.',
      events:[first,second],map:{people:[],relations:[{from:'Bob',to:'Alice',relation:'trusts'}]}};
    const current={id:123,summary:doc.remote,summary_chat_id:4};
    const store={chatStore:{chatInfo:{chat:current}},messagesToConsider:[],snapshotMemory:()=>({...current}),
      updateSummary:s=>current.summary=s,restoreMemory:s=>Object.assign(current,s),
      saveSummary:async ({summaryChatId})=>{
        current.summary_chat_id=summaryChatId;
        log.push(['sync',current.summary,summaryChatId]);
        return true;
      },settingsStore:{endpoints:{api:{chat:{view:async()=>({chat:{...current,summary:window.other || current.summary}})}}}}};
    document.querySelector('textarea').__reactFiber$test={memoizedProps:{summaryStore:store}};
    window.log=[];
    window.lensMemoryEngine={defaultPrompt:''};
    window.lensMemoryPanel={session:()=>window.editor};
    window.lensContext={notify:s=>log.push(['note',s]),read:()=>({excluded:new Set()})};
    window.lensHistory={list:()=>msgs,all:()=>msgs,hidden:()=>false,removeMany:(chat,ids)=>log.push(['removed',ids])};
    window.lensTrackers={ready:async()=>{},fingerprint:r=>r.id.repeat(64),changedAfterDelete:()=>log.push(['reload'])};
    window.__TAURI_INTERNALS__={invoke:async (_,{op})=>{
      if (op.type==='memoryimpact') return {snapshots:2,affected:['b'],revision:4,document:structuredClone(doc)};
      if (op.type==='memorydelete') {
        log.push(['commit',op.ids,op.rollback,op.tail.map(row=>row.id)]);
        if (op.rollback) {
          doc.events.pop();
          doc.through='2';
          doc.rollbackPending=true;
        }
        return {changed:true,rolledBack:op.rollback};
      }
      if (op.type==='memoryload') return {revision:5,document:structuredClone(doc)};
      if (op.type==='memorysave') {
        log.push(['save',op.revision,!!op.document.rollbackPending]);
        return {revision:op.revision+1};
      }
    }};
    window.run=id=>fetch('/hampter/chats/123/messages/'+id,{method:'DELETE'}).then(r=>r.status,e=>e.name);
  });
  for (const name of ['chatIdentity','attachments','memorySource','memoryArchive','memoryGraph','memorySchedule','story','memoryJournal','memoryChanges']) {
    await page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/'+name+'.js')});
  }
  return {page,sent,dialog:page.locator('[data-lens-memory-change] dialog')};
}

test('simultaneous deletions ask once, count live edges, and restore only confirmed IDs',async t=>{
  const {page,dialog,sent}=await open(t);
  await page.evaluate(()=>{window.result=Promise.all([run(3),run(4)]);});
  await dialog.waitFor();
  assert.equal(sent.length,0);
  assert.match(await dialog.innerText(),/Delete 2 messages/);
  assert.deepEqual(await dialog.locator('strong').allTextContents(),['1','1','2']);
  await dialog.locator('summary').click();
  assert.equal(await dialog.locator('li').textContent(),'<img src=x>');
  assert.equal(await dialog.locator('img').count(),0);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth===el.clientWidth));
  await dialog.locator('[data-action=restore]').click();
  assert.deepEqual(await page.evaluate(()=>result),[500,204]);
  await page.evaluate(()=>lensMemoryChanges.settled('123'));
  assert.deepEqual(await page.evaluate(()=>log.filter(e=>e[0]!=='note')),[
    ['commit',['4'],true,[]],['removed',['4']],['reload'],['save',5,true],['sync','They met.',2],['save',6,false]
  ]);
});

test('cancel and failure have no side effects, keep carries only the selected tail',async t=>{
  const {page,dialog,sent}=await open(t);
  await page.evaluate(()=>{window.result=run(4);});
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>result),'AbortError');
  assert.equal(sent.length,0);
  await page.evaluate(()=>{window.result=run(3);});
  await dialog.locator('[data-action=restore]').click();
  assert.equal(await page.evaluate(()=>result),500);
  assert.deepEqual(await page.evaluate(()=>log),[]);
  await page.evaluate(()=>{window.result=run(4);});
  await dialog.locator('[data-action=keep]').click();
  assert.equal(await page.evaluate(()=>result),204);
  assert.deepEqual(await page.evaluate(()=>log),[['commit',['4'],false,['3','4']],['removed',['4']],['reload']]);
});

test('a remote edit is preserved and a dirty local draft prevents deletion',async t=>{
  const {page,dialog,sent}=await open(t);
  assert.equal(await page.evaluate(()=>{window.editor={dirty:true};return run(4);}), 'AbortError');
  assert.equal(sent.length,0);
  await page.evaluate(()=>{window.editor=null;window.other='An edit on another device.';window.result=run(4);});
  await dialog.locator('[data-action=restore]').click();
  assert.equal(await page.evaluate(()=>result),204);
  assert.equal(await page.evaluate(()=>log.some(e=>e[0]==='sync')),false);
  assert.match(await page.evaluate(()=>log.at(-1)[1]),/review and sync/);
});
