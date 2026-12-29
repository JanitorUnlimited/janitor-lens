const assert = require('node:assert/strict');
const { test } = require('node:test');
const { resolve } = require('node:path');
const engine = require('./support/browser.cjs');

const chat = `<div data-chat-header="true"><div class="_headerGrid_x_1">
<div><button class="_desktopBackBtn_x_2">‹<span class="_desktopBackLabel_x_3">Back</span></button></div>
<div class="_menuWrapper_y_1"><button class="_apiTag_y_2">using proxy</button><button>Menu</button></div>
</div><div class="_customDivider_x_5"><span class="_customDividerText_y_3">
A character with a very long name that needs to be truncated without ever covering the buttons
</span></div></div>`;

async function fixture(t,options={}) {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport:{width:1180,height:800},...options });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(3000);
  await page.route('https://janitorai.com/**',route=>route.fulfill({ contentType:'text/html', body:`<!doctype html><style>
    * {box-sizing:border-box} body{margin:0;background:#313338;}
    [data-chat-header]{display:flex;position:fixed;inset:0 0 auto;flex-direction:column;height:64px;}
    [class*="_headerGrid_"] {display:grid;max-width:672px}
    [class*="_customDivider_"] {display:flex;position:relative;min-width:80%;height:24px}
    [class*="_menuWrapper_"] {display:flex;gap:6px}
    button{min-height:28px}
    .pp-top-bar-outer{position:sticky;top:0;}
    .pp-top-bar{display:grid;height:56px;align-items:center;}
  </style><main>${chat}</main><textarea>draft</textarea>` }));
  await page.goto('https://janitorai.com/chats/test');
  await page.evaluate(() => {
    window.calls = [];
    window.state = {theme:'original',sidebar:false,inset:true,back:false,forward:false};
    window.__TAURI__ = {core:{async invoke(name,args){
      window.calls.push({name,args}); return {...state,back:state.back || args.chatBack};
    }}};
  });
  await page.addScriptTag({path:resolve(__dirname, '../src-tauri/scripts/chrome.js')});
  await page.waitForSelector('html[data-lens-inset]');
  return page;
}

test('collapsed navigation and chat controls fit on one row, even at minimum width', async t => {
  const page = await fixture(t);
  for (const width of [1180, 770, 500]) {
    await page.setViewportSize({width,height:720});
    await page.waitForFunction(() => {
      const header = document.querySelector('[data-chat-header]');
      return header.style.getPropertyValue('--lens-title-margin') &&
        document.querySelector('[class*="_customDividerText_"]').getBoundingClientRect().right <=
        document.querySelector('[class*="_menuWrapper_"]').getBoundingClientRect().left;
    });
    const [bar,nav,name,menu] = await page.evaluate(() =>
      ['[data-chat-header]', '#lens-navigation',
        '[class*="_customDividerText_"]','[class*="_menuWrapper_"]'].map(selector=>{
          const el=document.querySelector(selector);
          const {x,y,width,height} = el.getBoundingClientRect();
          return {x,right:x+width,cx:x+width/2,cy:y+height/2,height};
        }));
    assert.equal(bar.height,48);
    assert.ok(nav.x>76 && nav.right<name.x && name.right<menu.x);
    assert.ok(Math.abs(name.cx-width/2)<1);
    for(const node of [nav,name,menu]) assert.ok(Math.abs(node.cy-24)<1);
  }
  assert.equal(await page.locator('#lens-pages').count(),0);
  assert.equal(await page.getByRole('button',{name:'Forward'}).isDisabled(),true);
  await page.getByRole('button',{name:'Show Sidebar'}).click();
  await page.getByRole('button',{name:'Back'}).click();
  assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.name==='page_action').map(c=>c.args.action)),['toggle','back']);
  assert.ok(await page.evaluate(()=>{
    document.querySelector('[class*="_desktopBackBtn_"]').onclick=()=>window.leftChat=true;
    window.dispatchEvent(new Event('lens-chat-back'));
    return window.leftChat;
  }));
});

test('docking removes duplicate controls, preserves drafts and centers long titles after toggling', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    Object.assign(state,{sidebar:true,inset:false,theme:'dark'});
    window.dispatchEvent(new Event('lens-layout'));
  });
  await page.waitForSelector('#lens-navigation',{state:'hidden'});
  assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor),'rgb(33, 33, 33)');
  assert.equal(await page.locator('[class*="_desktopBackBtn_"]').isVisible(),false);
  await page.evaluate(() => {
    document.querySelector('main').innerHTML = '<header class="pp-top-bar-outer"><div class="pp-top-bar pp-top-bar-inner"><button>Home</button></div></header>';
  });
  await page.waitForSelector('header #lens-navigation',{state:'attached'});
  assert.equal(await page.locator('#lens-navigation').count(),1);
  assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.pp-top-bar')).paddingLeft),'12px');
  await page.evaluate(html => {
    Object.assign(state,{sidebar:false,theme:'original'});
    document.querySelector('main').innerHTML = html;
  },chat);
  await page.waitForSelector('[data-chat-header] #lens-navigation');
  assert.equal(await page.locator('#lens-navigation').count(),1);
  assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor),'rgb(49, 51, 56)');
  assert.equal(await page.inputValue('textarea'),'draft');
});

test('history mutations update navigation state without replacing the site header', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    document.querySelector('main').innerHTML = '<header class="pp-top-bar-outer"></header>';
  });
  await page.waitForSelector('header [data-action=back]:disabled');
  await page.evaluate(() => {
    state.back = true;
    history.pushState({route:2},'', '/chats/other');
  });
  await page.waitForSelector('[data-action=back]:enabled');
  await page.evaluate(() => {
    Object.assign(state,{back:false,forward:true});
    history.back();
  });
  await page.waitForSelector('[data-action=forward]:enabled');
  await page.click('[data-action=forward]');
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='page_action').at(-1).args.action),'forward');
  assert.ok(await page.isDisabled('[data-action=back]'));
});

test('the memory map opens from the active chat without a message or enabled tracker', async t=>{
  const page = await fixture(t);
  await page.addScriptTag({path:resolve(__dirname, '../src-tauri/scripts/sceneBar.js')});
  await page.evaluate(()=>{
    window.lensAttachmentChat = ()=>({id:location.pathname.split('/').at(-1)});
    window.lensTrackers = {settings:()=>({enabled:false,fields:[]})};
    window.lensMemoryMap = {open:button=>calls.push([button.id,lensAttachmentChat().id])};
    lensSceneBar({symbol:()=>''});
  });
  const button = page.getByRole('button',{name:'Memory map'});
  await button.click();
  await page.evaluate(()=>history.pushState({},'','/chats/new'));
  await button.press('Enter');
  assert.deepEqual(await page.evaluate(()=>calls.filter(Array.isArray)),[['memoryMap','test'],['memoryMap','new']]);
});

test('mobile header folds trackers into a touch menu and keeps disabled features out', async t=>{
  const page=await fixture(t,{hasTouch:true});
  await page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/sceneBar.js')});
  await page.evaluate(()=>{
    state.inset=false;
    dispatchEvent(new Event('lens-layout'));
    window.lensAttachmentChat=()=>({id:'123'});
    window.hiddenTools=new Set();
    window.lensFeatures={on:key=>!hiddenTools.has(key)};
    window.lensHistory={list:()=>[]};
    window.lensTrackers={settings:()=>({enabled:true,display:'bar',fields:[
      {id:'participants',type:'list',enabled:true},{id:'inventory',type:'inventory',enabled:true}
    ]})};
    window.lensScenePrompt={value:()=>['Alice','Bob']};
    window.lensMemoryMap={open:()=>calls.push('map')};
    window.lensMemoryTasks={open:()=>calls.push('tasks')};
    window.lensMapView={icon:()=>''};
    lensSceneBar({symbol:()=>'',open:mode=>calls.push(mode)});
  });
  const bar=page.locator('[data-lens-scene]');
  await bar.locator('#leading #inventory').waitFor();
  await page.setViewportSize({width:320,height:640});
  const nav=page.getByRole('button',{name:'Navigation'});
  await nav.tap();
  await page.getByRole('button',{name:'Back'}).tap();
  assert.equal(await nav.getAttribute('aria-expanded'),'false');
  await page.waitForFunction(()=>{
    const root=document.querySelector('[data-lens-scene]').shadowRoot;
    const boxes=[document.querySelector('#lens-navigation'),root.getElementById('scene'),
      document.querySelector('._customDividerText_y_3'),root.getElementById('settings'),
      document.querySelector('._menuWrapper_y_1')].map(el=>el.getBoundingClientRect());
    return boxes.every((r,i)=>r.width>=(i===2?8:44) && (!i || r.left>=boxes[i-1].right));
  });
  const scene=bar.locator('#scene');
  await scene.tap();
  for (const id of ['participants','inventory','memoryMap','tasks']) {
    assert.ok((await bar.locator('#links #'+id).boundingBox()).height>=44);
  }
  await bar.locator('#links #inventory').tap();
  assert.ok(await page.evaluate(()=>calls.includes('bag')));
  await scene.tap();
  await bar.locator('#links #participants').tap();
  await bar.locator('#people').getByText('Alice').waitFor();
  await page.touchscreen.tap(105,240);
  await bar.locator('#sheet').waitFor({state:'hidden'});
  await page.evaluate(()=>{
    hiddenTools.add('inventory');
    hiddenTools.add('memory');
    dispatchEvent(new Event('lens-features-changed'));
  });
  await scene.tap();
  assert.deepEqual(await bar.locator('#links button').evaluateAll(items=>items.map(b=>b.id)),['participants']);
  await page.evaluate(()=>{
    hiddenTools.add('trackers');
    dispatchEvent(new Event('lens-features-changed'));
  });
  assert.ok(await scene.isHidden());
  assert.ok(await bar.locator('#sheet').isHidden());
  assert.ok(await bar.locator('#settings').isVisible());
});
