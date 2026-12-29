const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const engine = require('./support/browser.cjs');

test('one-shot scene directions use native Continue and leave drafts, Send and navigation alone', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(4000);
  await page.route('**/*', route => route.fulfill({ contentType:'text/html', body:`
    <button id="outside">Continue</button>
    <div class="_messagesMain_x">
      <span role="button"><button aria-label="Continue generating" id="native">»</button></span>
      <button id="swipe"><svg width="20" height="20"><path d="M1 1L19 10 1 19Z"/></svg></button>
    </div>
    <textarea>Unsent draft</textarea><button id="send">Send</button>` }));
  await page.goto('https://janitorai.com/chats/1234');
  await page.evaluate(() => {
    window.calls = [];
    window.lensContext = {arm(direction){calls.push(direction);}};
    document.addEventListener('click',event => {
      const id = event.target.closest('button')?.id;
      if (id) calls.push(id);
    });
  });
  await page.addScriptTag({path:path.resolve(__dirname,'../src-tauri/scripts/continue.js')});
  const actions = page.locator('[data-lens-directions]');
  const trigger=page.locator('#native');
  assert.equal(await page.locator('._messagesMain_x button').count(),2);
  assert.equal(await trigger.getAttribute('aria-haspopup'),'dialog');
  await page.click('#outside');
  await page.click('#send');
  await page.click('#swipe');
  await trigger.click();
  await actions.getByRole('button',{name:'Continue',exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>calls),['outside','send','swipe']);
  await page.keyboard.press('Escape');
  await actions.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>calls.length),3);
  await trigger.press('Enter');
  await actions.getByRole('button',{name:'Continue',exact:true}).click();
  await actions.waitFor({state:'detached'});
  let calls = await page.evaluate(()=>window.calls);
  assert.deepEqual(calls.slice(0,3),['outside','send','swipe']);
  assert.match(calls[3],/naturally/);
  assert.equal(calls[4],'native');
  await trigger.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await actions.waitFor({state:'detached'});
  calls = await page.evaluate(()=>window.calls);
  assert.equal(calls.length,7);
  assert.match(calls[5],/Skip ahead/);
  assert.equal(calls[6],'native');
  await trigger.click();
  await actions.getByText('Custom direction…').click();
  await actions.locator('textarea').fill('Start a storm.');
  await actions.getByRole('button',{name:'Continue'}).click();
  await actions.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>calls.slice(7)),['Start a storm.','native']);
  assert.equal(await page.locator('textarea').inputValue(),'Unsent draft');
  await page.evaluate(()=>{
    document.querySelector('#native').outerHTML = '<button id="icon"><svg width="24" height="18"><path d="M0 0L12 9 0 18ZM12 0L24 9 12 18Z"/></svg></button>';
  });
  await page.waitForSelector('#icon[aria-haspopup=dialog]');
  await page.locator('#icon svg').click();
  await actions.getByText('Expand scene').click();
  await actions.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>calls.at(-1)),'icon');
  await page.locator('#icon').click();
  await page.evaluate(()=>document.querySelector('#icon').disabled = true);
  await actions.getByText('Expand scene').click();
  await actions.getByText(/Continue is unavailable/).waitFor();
  await page.keyboard.press('Escape');
  await actions.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>calls.length),11);
  assert.deepEqual(errors,[]);
});

test('touch Continue handles feature switches, recycled messages and navigation without accidental requests',async t=>{
  const browser = await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({hasTouch:true,viewport:{width:320,height:540}});
  page.setDefaultTimeout(4000);
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:`
    <article data-message-id="1">
      <div id="next" style="cursor:pointer;width:44px;height:44px">
        <svg width="28" height="20" data-icon="fast-forward"><path d="M1 0L14 10 1 20ZM14 0L27 10 14 20Z"/></svg>
      </div>
    </article>`}));
  await page.goto('https://janitorai.com/chats/1234');
  await page.evaluate(()=>{
    window.calls=[];
    window.lensContext={arm:s=>calls.push(s)};
    window.lensFeatures={on:()=>true};
    document.querySelector('#next').onclick=()=>calls.push('native');
  });
  await page.addScriptTag({path:path.resolve(__dirname,'../src-tauri/scripts/continue.js')});
  const trigger=page.locator('#next'), menu=page.locator('[data-lens-directions]');
  await trigger.tap();
  assert.ok((await menu.getByText('Next action').boundingBox()).height>=44);
  await page.evaluate(()=>document.querySelector('article').dataset.messageId='2');
  await menu.getByText('Next action').tap();
  await menu.getByText(/Continue is unavailable/).waitFor();
  await menu.getByText('Close').tap();
  await trigger.tap();
  await menu.getByText('Custom direction…').tap();
  const rect=await menu.locator('dialog').boundingBox();
  assert.ok(rect.x>=0 && rect.x+rect.width<=320 && rect.y+rect.height<=540);
  await page.evaluate(()=>{
    history.pushState(null,'','/chats/5678');
    dispatchEvent(new Event('lens-location'));
  });
  await menu.waitFor({state:'detached'});
  await trigger.tap();
  await menu.getByText('Next action').waitFor();
  await page.evaluate(()=>{
    lensFeatures.on=()=>false;
    dispatchEvent(new Event('lens-features-changed'));
  });
  await menu.waitFor({state:'detached'});
  assert.equal(await trigger.getAttribute('aria-haspopup'),null);
  assert.equal(await trigger.getAttribute('role'),null);
  assert.deepEqual(await page.evaluate(()=>calls),[]);
  await trigger.tap();
  assert.deepEqual(await page.evaluate(()=>calls),['native']);
});
