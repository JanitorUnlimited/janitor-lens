const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const engine = require('./support/browser.cjs');

async function setup(t) {
  const browser = await engine.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:375,height:660}});
  page.setDefaultTimeout(2500);
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setContent(`<style>body{background:#242426;color:white}
    ._chatInputInner_fixture{position:fixed;bottom:15px;left:15px;right:15px;background:#333;padding:15px;border-radius:12px}
    [data-lens-toolkit]{padding:6px;vertical-align:middle;border:0;border-radius:8px;color:white;background:#4b4b55}
    </style>
    <div data-message-id="a"><div class="_messageDisplayWrapper_fixture"><div class="_messageBody_fixture">The lake.</div>
      <div class="_messageFooter_fixture"></div></div></div>
    <div class="_chatInputInner_fixture"><button id="picker">+</button></div>`);
  const read = name=>readFileSync(resolve(__dirname,'../src-tauri/scripts/'+name+'.js'),'utf8');
  await page.addScriptTag({content:`
    window.chatId='chat1';
    window.opened=[]; window.cleared=[]; window.saved={}; window.notes=[];
    window.row={id:'a',role:'assistant'};
    window.state={web:{provider:'tavily',searches:[{query:'lakes <script>',cached:true}],
      sources:[{title:'<img onerror=alert() />',url:'https://example.org/lakes'},
        {title:'invalid',url:'javascript:void(0)'},{title:'bad',url:'https://user:pw@example.org'}],errors:[]}};
    const lensAttachmentChat=()=>({id:chatId});
    const lensContext={read:id=>saved[id] || {},save:(id,prefs)=>saved[id]=prefs,notify:msg=>notes.push(msg)};
    const lensHistory={identify:()=>({row}),list:()=>[row],hidden:()=>window.hiddenRow,
      messageSelector:'[data-message-id],[class*="_messageDisplayWrapper_"]'};
    const lensTrackers={values:()=>state,replacing:()=>window.replacing};
    const lensWeb={clear:id=>cleared.push(id),open:url=>opened.push(url)};
    ${read('toolkit')}
    ${read('webUI')}
    lensToolkit.mount(document.querySelector('#picker'));
    window.progress=lensWebUI.progress;
  `});
  return {page,errors};
}

test('web settings are per chat, show the selected provider and clear the current cache',async t=>{
  const {page,errors}=await setup(t);
  const button=page.getByRole('button',{name:'Toolkit'}), panel=page.getByRole('dialog',{name:'Toolkit'});
  await button.click();
  const provider=panel.getByRole('combobox',{name:'Web provider'});
  const world=panel.getByRole('switch',{name:'World Knowledge'}), links=panel.getByRole('switch',{name:'Read Links'});
  assert.equal(await provider.inputValue(),'keenable');
  assert.equal(await links.isChecked(),false);
  assert.equal(await world.isChecked(),false);
  await world.check();
  await links.check();
  await provider.selectOption('tavily');
  assert.match(await panel.locator('p').innerText(),/Tavily receives/);
  assert.deepEqual(await page.evaluate(()=>saved.chat1),{world:true,links:true,webProvider:'tavily'});
  if (process.env.LENS_WEB_SHOT) await page.screenshot({path:process.env.LENS_WEB_SHOT});
  await panel.getByRole('button',{name:/Clear web/}).click();
  assert.deepEqual(await page.evaluate(()=>cleared),['chat1']);
  await page.evaluate(()=>{window.chatId='chat2'; dispatchEvent(new Event('lens-location'));});
  assert.equal(await panel.isVisible(),false);
  await button.click();
  assert.equal(await world.isChecked(),false);
  assert.equal(await provider.inputValue(),'keenable');
  await page.keyboard.press('Escape');
  assert.deepEqual(errors,[]);
});

test('saved sources stay out of chat text, follow regeneration and only open on trusted clicks',async t=>{
  const {page,errors}=await setup(t);
  const card=page.locator('[data-lens-web-sources]');
  await card.waitFor();
  assert.equal(await card.count(),1);
  assert.equal(await page.locator('[data-message-id]').textContent().then(s=>s.trim()),'The lake.');
  await card.getByText('Searched the web · 1 source').click();
  assert.match(await card.locator('section').innerText(),/Tavily · Cached · lakes <script>/);
  assert.equal(await card.locator('img,script').count(),0);
  const link=card.getByRole('button');
  assert.equal(await link.count(),1);
  await link.evaluate(el=>el.click());
  assert.deepEqual(await page.evaluate(()=>opened),[]);
  await link.click();
  assert.deepEqual(await page.evaluate(()=>opened),['https://example.org/lakes']);
  await page.evaluate(()=>{window.replacing=true;dispatchEvent(new Event('lens-tracker-visibility'));});
  await card.waitFor({state:'detached'});
  await page.evaluate(()=>{
    window.replacing=false;
    window.state={web:{searches:[],sources:[],provider:'keenable',errors:['Timed out']}};
    dispatchEvent(new Event('lens-trackers-changed'));
  });
  await card.getByText('Read links · Unavailable').click();
  assert.match(await card.locator('section').innerText(),/Timed out/);
  await page.evaluate(()=>{window.hiddenRow=true;dispatchEvent(new Event('lens-history-changed'));});
  await card.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
});

test('progress belongs to the active chat and dismissing a previous search preserves new progress',async t=>{
  const {page,errors}=await setup(t);
  await page.evaluate(()=>{
    const old=progress('chat1','Reading links');
    progress('chat1','Searching the web');
    old();
    progress('another chat','Ignore');
  });
  const status=page.getByRole('status');
  assert.equal(await status.innerText(),'Searching the web');
  await page.evaluate(()=>{window.chatId='chat2';dispatchEvent(new Event('lens-location'));});
  assert.equal(await status.count(),0);
  assert.deepEqual(errors,[]);
});
