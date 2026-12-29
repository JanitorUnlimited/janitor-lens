const assert = require('node:assert/strict');
const { integration } = require('./fixtures/integration.cjs');
const { test } = require('node:test');
const engine = require('./support/browser.cjs');

const app=integration('window.currentHistory=()=>lensHistory.list().map(row=>row.text);');
function native() {
  window.beforeLens=window.fetch;
  const invoke=async name=>{
    if (name==='lens_features') return {};
    if (name==='lens_interface') return {theme:'dark'};
    if (name==='scene_trackers') return {entries:[],settings:null};
  };
  window.__TAURI_INTERNALS__={invoke};
  window.__TAURI__={core:{invoke}};
}

test('Janitor integration leaves intermediate documents alone, then starts when the site renders', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript({content:'('+native+')();\n'+app});
  await page.route('**/*', route => route.fulfill({contentType: 'text/html', body: '<title>Loading</title><main>Loading…</main>'}));
  await page.goto('https://janitorai.com/');
  assert.equal(await page.evaluate(() => window.beforeLens === window.fetch), true);
  await page.evaluate(() => document.title = 'JanitorAI');
  await page.waitForFunction(() => window.beforeLens !== window.fetch, null, {timeout: 3000});
  await page.goto('https://example.com/');
  await page.evaluate(() => document.title = 'JanitorAI');
  assert.equal(await page.evaluate(() => window.beforeLens === window.fetch), true);
  assert.deepEqual(errors, []);
});

test('direct chats capture the first deferred script request via fetch and XHR, exactly once', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript({content:'('+native+')();\n'+app});
  let mode,requests=0;
  await page.route('**/*', route => {
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType:'text/html',
      body:'<title>Assistant</title><script defer src="/defer.js"></script><div id="root"></div>' });
    if (route.request().url().endsWith('/defer.js')) return route.fulfill({contentType:'text/javascript',body:`
      const url='/hampter/chats/1234';
      window.phase=document.readyState;
      window.eventsSeen=0;
      window.addEventListener('lens-history-changed',()=>eventsSeen++);
      if (location.pathname!='/sign-in') {
        if ('${mode}'==='fetch') window.first=fetch(url).then(response=>response.json());
        else window.first=new Promise(resolve=>{
          const req=new XMLHttpRequest();
          req.open('GET',url);
          req.responseType='json';
          req.addEventListener('load',()=>resolve(req.response));
          req.send();
        });
      }`});
    if (route.request().url().endsWith('/hampter/chats/1234')) {
      requests++;
      return route.fulfill({json:{chat:{id:1234},chatMessages:[{id:1,message:mode}]}});
    }
    return route.abort();
  });
  for (mode of ['fetch','xhr']) {
    await page.goto('https://janitorai.com/chats/1234');
    const data=await page.evaluate(async()=>[(await first).chatMessages[0].message,phase,currentHistory(),eventsSeen]);
    assert.deepEqual(data,[mode,'interactive',[mode],1]);
  }
  assert.equal(requests,2);
  await page.goto('https://janitorai.com/sign-in');
  assert.equal(await page.evaluate(()=>window.beforeLens===window.fetch),true);
  assert.deepEqual(errors,[]);
});
