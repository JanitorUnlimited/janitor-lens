const {test}=require('node:test');
const assert=require('node:assert/strict');
const engine = require('./support/browser.cjs');
const {integration}=require('./fixtures/integration.cjs');
const {version}=require('../package.json');
const script=integration('window.rc={lensT,lensAccount,lensContext,lensAdvanced,localStorage,lensHistory,lensChat,lensAttachmentChat};',true);
function native(){
  window.originalFetch=window.fetch;
  window.calls=[];
  const invoke=async (name,payload)=>{
    calls.push({name,payload});
    if(name==='lens_document' && location.search==='?starting' && calls.length===1) throw Error('Not yet available');
    if(name==='lens_profile')return {space:payload.id==='123'?'original':'other',original:payload.id==='123'};
    if(name==='lens_interface')return {theme:'dark'};
    if(name==='lens_features')return {};
    if(name==='scene_trackers')return {entries:[]};
  };
  window.__TAURI_INTERNALS__={invoke};
  window.__TAURI__={core:{invoke}};
}
async function setup(t){
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const context=await browser.newContext({locale:'ru-RU',viewport:{width:392,height:700}});
  const errors=[];
  t.after(()=>assert.deepEqual(errors,[]));
  await context.addInitScript({content:'('+native+')();\n'+script});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.includes('profiles/')) return route.fulfill({json:{id:url.searchParams.get('account')||'123',
      config:{privateField:'not-for-lens'},username:'anonymous'}});
    return route.fulfill({contentType:'text/html',body:'<html lang="ru-RU"><title>JanitorAI</title><main id="root"><header></header><article>Storage</article><textarea>Inventory</textarea></main></html>'});
  });
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(5000);
  const open=()=>page.goto('https://janitorai.com/chats/91');
  await open();
  return {page,open};
}
test('welcome links to Features after sign in, dismisses across tabs and stays per account',async t=>{
  const {page,open}=await setup(t);
  const welcome=page.locator('[data-lens-welcome]');
  assert.equal(await welcome.count(),0);
  const signIn=async (tab,id='123')=>{
    await tab.evaluate(id=>fetch('/hampter/profiles/mine?account='+id),id);
    await tab.waitForFunction(()=>rc.lensAccount.available);
  };
  await signIn(page);
  await welcome.getByText('Добро пожаловать в Lens').waitFor();
  await page.evaluate(()=>document.documentElement.lang='en');
  await welcome.getByText('Welcome to Lens').waitFor();
  const other=await page.context().newPage();
  await other.goto(page.url());
  await signIn(other);
  const second=other.locator('[data-lens-welcome]');
  await second.getByText('Выбрать функции').click();
  await other.locator('[data-lens-advanced] #features').waitFor();
  await welcome.waitFor({state:'detached'});
  assert.equal(await second.count(),0);
  assert.equal(await other.evaluate(()=>calls.some(c=>c.name==='lens_features' && c.payload?.key)),false);
  await other.close();
  await open();
  await signIn(page);
  assert.equal(await welcome.count(),0);
  await open();
  await signIn(page,'456');
  await welcome.getByText('Закрыть').click();
  assert.equal(await page.locator('[data-lens-advanced] dialog[open]').count(),0);
  await open();
  await signIn(page,'456');
  assert.equal(await welcome.count(),0);
});
test('active site language drives settings, version and native menu without translating page data',async t=>{
  const {page}=await setup(t);
  await page.evaluate(()=>rc.lensAdvanced.settings('about'));
  const panel=page.locator('[data-lens-advanced]');
  assert.equal(await panel.locator('#lensVersion').innerText(),'Версия '+version);
  await page.evaluate(()=>document.documentElement.lang='en-US');
  await page.waitForFunction(()=>rc.lensT.locale==='en');
  assert.equal(await panel.locator('#settingsLabel').innerText(),'Lens Settings');
  await page.evaluate(()=>document.documentElement.lang='zh');
  assert.equal(await page.evaluate(()=>rc.lensT.locale),'en');
  await page.evaluate(()=>document.documentElement.lang='ru');
  await page.waitForFunction(()=>rc.lensT.locale==='ru');
  assert.equal(await panel.locator('#settingsLabel').innerText(),'Настройки Lens');
  assert.equal(await page.locator('article').innerText(),'Storage');
  assert.equal(await page.locator('textarea').inputValue(),'Inventory');
  assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.name==='lens_locale').map(c=>c.payload.locale)),['ru','en','ru']);
});
test('signed-in profile GET gates early reads, excludes foreign profiles and preserves old preferences',async t=>{
  const {page,open}=await setup(t);
  await page.evaluate(async()=>{
    localStorage.setItem('janitor-lens:context:2:91',JSON.stringify({excluded:['58']}));
    await fetch('/hampter/profiles/123');
    await fetch('/hampter/profiles/mine',{method:'PATCH'});
    await fetch('https://other.invalid/hampter/profiles/mine');
  });
  assert.equal(await page.evaluate(()=>rc.lensAccount.available),false);
  assert.equal(await page.evaluate(()=>rc.lensContext.read('91').excluded.size),0);
  assert.equal(await page.evaluate(()=>calls.some(c=>c.name==='lens_profile')),false);
  await page.evaluate(async()=>{
    window.pendingRead=rc.lensAccount.invoke('read_text',{id:'test'});
    await fetch('/hampter/profiles/mine?account=123');
    await pendingRead;
  });
  const data=await page.evaluate(()=>calls.find(c=>c.name==='lens_profile').payload);
  assert.equal(data.id,'123');
  assert.equal(data.legacy,true);
  assert.deepEqual(Object.keys(data).sort(),['id','legacy','observer','page']);
  assert.equal(await page.evaluate(()=>rc.lensContext.read('91').excluded.has('58')),true);
  await open();
  await page.evaluate(()=>new Promise(resolve=>{
    const xhr=new XMLHttpRequest();
    xhr.open('GET','/hampter/profiles/mine?account=456');
    xhr.onloadend=()=>resolve();
    xhr.send();
  }));
  await page.waitForFunction(()=>rc.lensAccount.available);
  assert.deepEqual(await page.evaluate(()=>{
    const before=rc.lensContext.read('91').excluded.size;
    rc.lensContext.save('91',{excluded:['75']});
    return [before, [...rc.lensContext.read('91').excluded],Object.keys(rc.localStorage).filter(k=>k.includes('context:2')),
      JSON.parse(localStorage.getItem('janitor-lens:context:2:91')).excluded];
  }),[0,['75'],['janitor-lens:context:2:91'],['58']]);
  await open();
  await page.evaluate(()=>fetch('/hampter/profiles/mine'));
  await page.waitForFunction(()=>rc.lensAccount.available);
  assert.deepEqual(await page.evaluate(()=>[...rc.lensContext.read('91').excluded]),['58']);
});
test('profile already mounted by Janitor is detected, login and unrelated pages keep native network methods',async t=>{
  const {page}=await setup(t);
  await page.evaluate(()=>{
    document.querySelector('header').__reactFiber$test={memoizedProps:{userStore:{profile:{id:123},isAuth:true}}};
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(()=>rc.lensAccount.available);
  for(const url of ['https://janitorai.com/login','https://janitorai.com/ru/login','https://example.org/chats/91']){
    await page.goto(url);
    assert.equal(await page.evaluate(()=>originalFetch===fetch && !window.rc),true);
  }
});

test('localized chat URLs keep the same context and attachment identity',async t=>{
  const {page}=await setup(t);
  await page.evaluate(()=>fetch('/hampter/profiles/mine'));
  await page.waitForFunction(()=>rc.lensAccount.available);
  await page.evaluate(()=>rc.lensContext.save(rc.lensChat(),{excluded:['34']}));
  await page.goto('https://janitorai.com/ru/chats/91');
  await page.evaluate(()=>fetch('/hampter/profiles/mine'));
  await page.waitForFunction(()=>rc.lensAccount.available);
  assert.deepEqual(await page.evaluate(()=>[rc.lensChat(),rc.lensAttachmentChat().id,
    [...rc.lensContext.read(rc.lensChat()).excluded]]),['91','91',['34']]);
});

test('a delayed webview registration recovers and a profile change locks the old document',async t=>{
  const {page}=await setup(t);
  await page.goto('https://janitorai.com/chats/91?starting');
  await page.evaluate(()=>fetch('/hampter/profiles/mine'));
  await page.waitForFunction(()=>rc.lensAccount.available);
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='lens_document').length),2);
  await page.evaluate(()=>rc.lensContext.save('91',{excluded:['58']}));
  await Promise.all([page.waitForURL('https://janitorai.com/'),page.evaluate(()=>{void fetch('/hampter/profiles/mine?account=456')})]);
  assert.equal(await page.evaluate(()=>rc.lensAccount.available),false);
  await page.evaluate(()=>fetch('/hampter/profiles/mine?account=456'));
  await page.waitForFunction(()=>rc.lensAccount.available);
  assert.equal(await page.evaluate(()=>rc.lensContext.read('91').excluded.size),0);
});
