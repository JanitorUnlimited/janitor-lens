const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const engine = require('./support/browser.cjs');

const script = name => readFileSync(resolve(__dirname, '../src-tauri/scripts/' + name + '.js'), 'utf8');
const integration = script('bootstrap').replace('/* LENS_INTEGRATION */', () =>
  ['bridge','picker','connection','profiles','panel'].map(script).join('\n'));
const form = `<div>
  <input id="proxy-name"><input id="proxy-url" type="url">
  <input id="proxy-key" type="password"><input id="proxy-model">
  <select id="proxy-prompt"><option>None</option><option>Adventure</option></select>
  <button id="nativeCancel">Cancel</button><button id="nativeAdd">Add</button>
</div>`;
const body = `<!DOCTYPE html><title>JanitorAI</title>
  <style>._panelBlurred_a { pointer-events:none; opacity:.4 }
    ._panel_a {width:365px;} ._panelResizeTL_a { position:absolute; width:24px; height:24px; z-index:4; }
  </style>
  <div class="_panel_a"><div class="_panelResizeTL_a"></div>
    <div class="_header_a _panelBlurred_a"><div class="_headerLeft_a">
      <button aria-label="Close panel">X</button><button aria-label="Collapse panel">–</button>
    </div></div>
    <div class="_body_a">
      <div class="custom-select__control"><div class="custom-select__single-value">Proxy</div>
        <input id="api-provider-select" aria-controls="providers">
      </div>
      <div id="providers" role="listbox"><div role="option">Proxy</div><div role="option">OpenAI</div></div>
      <textarea id="global-prompt">Global</textarea>
      <section id="native"><h3>Proxy configurations</h3><button id="new">+ New</button>
        <div class="_docsProxyGroup_a"><button class="_docsProxyRowMain_a">
          <span class="_activeDot_a"></span><span class="_docsProxyRowName_a">Test</span>
        </button><button class="_docsProxyEdit_a">Edit</button></div>
        <div id="mount"></div>
      </section>
    </div>
  </div>`;

async function fixture(t) {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(2800);
  await page.route('**/*', route => route.fulfill({ contentType:'text/html', body }));
  await page.addInitScript({ content:integration });
  await page.addInitScript(form => {
    window.requests = [];
    window.__TAURI__ = {core:{
      Channel: class { constructor(f){ this.send = f; } },
      async invoke(action,args) {
        if (action === 'provider_matches') return true;
        if (action === 'list_models') return ['demo/vision'];
        if (action !== 'lens_fetch') throw Error(action);
        window.requests.push([args.url,args.compatibility,args.body]);
        args.channel.send({status:200,contentType:'text/plain'});
        args.channel.send({done:true});
      }
    }};
    document.addEventListener('click', event => {
      const mount = document.getElementById('mount');
      switch (event.target.id) {
        case 'new': mount.innerHTML = form; break;
        case 'nativeAdd':
          window.promptChoice = [document.querySelector('#global-prompt').value,mount.querySelector('#proxy-prompt').value];
          window.saved = [...mount.querySelectorAll('input')].map(e=>e.value);
          mount.replaceChildren();break;
        case 'nativeCancel': mount.replaceChildren();break;
      }
      if (event.target.ariaLabel) window.pressed = event.target.ariaLabel;
    });
  },form);
  await page.goto('https://janitorai.com/chats/test');
  return page;
}

test('Proxy is the only proxy editor and Janitor still owns both prompt controls and the save action', async t => {
  const page = await fixture(t);
  assert.deepEqual(await page.locator('#providers [role=option]').allTextContents(),['Proxy','OpenAI']);
  assert.equal(await page.locator('[data-lens-option],[data-lens-provider]').count(),0);
  assert.equal(await page.locator('[data-lens-models]').count(),0);
  await page.locator('#new').click();
  await page.locator('[data-lens-models]').waitFor();
  await page.locator('#global-prompt').fill('Stay in character');
  await page.locator('#proxy-prompt').selectOption('Adventure');
  await page.fill('#proxy-name','Example');
  await page.fill('#proxy-url','https://example.org/v1');
  await page.fill('#proxy-key','temporary');
  await page.getByRole('button',{name:'Models'}).click();
  await page.getByRole('option',{name:'demo/vision'}).click();
  await page.locator('#nativeAdd').click();
  assert.deepEqual(await page.evaluate(()=>saved),
    ['Example','https://example.org/v1/chat/completions','temporary','demo/vision']);
  assert.deepEqual(await page.evaluate(()=>promptChoice),['Stay in character','Adventure']);
  assert.equal(await page.evaluate(()=>localStorage.length),0);
  const sent=await page.evaluate(async()=>{
    const messages = promptChoice.map(content=>({role:'system',content}));
    await fetch(saved[1],{method:'POST',body:JSON.stringify({model:saved[3],messages})});
    return requests.at(-1);
  });
  assert.equal(sent[1],null);
  assert.deepEqual(JSON.parse(sent[2]).messages,[
    {role:'system',content:'Stay in character'},{role:'system',content:'Adventure'}
  ]);
  assert.equal(await page.locator('[data-lens-models]').count(),0);
  await page.locator('#new').click();
  assert.equal(await page.locator('[data-lens-models]').count(),1);
  await page.locator('#nativeCancel').click();
  assert.equal(await page.locator('[data-lens-models]').count(),0);
});

test('existing per-chat transports survive an upgrade without changing the native editor', async t=>{
  const page=await fixture(t);
  const request = mode => page.evaluate(async mode=>{
    if (mode) localStorage.setItem('janitor-lens:format:test',JSON.stringify({mode,buffered:true}));
    await fetch('http://127.0.0.1:1234/v1/chat/completions',{method:'POST',body:'{}'});
    return requests.at(-1)[1];
  },mode);
  assert.deepEqual(await request('minimal'),{mode:'minimal',buffered:true});
  await page.reload();
  assert.deepEqual(await request(),{mode:'minimal',buffered:true});
  assert.equal(await page.locator('#mode,[data-lens-option],[data-lens-provider]').count(),0);
  assert.deepEqual(await request('responses'),{mode:'standard', buffered:true,protocol:'responses'});
  await page.goto('https://janitorai.com/chats/second');
  assert.equal(await request(),null);
});

test('disabled editor header controls remain reachable and keep site handlers', async t => {
  const page = await fixture(t);
  for (const label of ['Collapse panel','Close panel']) {
    await page.getByRole('button',{name:label}).click({position:{x:4,y:5}});
    assert.equal(await page.evaluate(()=>pressed),label);
  }
});

test('model picker inherits a live theme while the original fields stay visible', async t => {
  const page = await fixture(t);
  await page.locator('#new').click();
  await page.fill('#proxy-url','https://example.org/v1');
  await page.getByRole('button', { name: 'Models' }).click();
  await page.getByRole('option',{name:'demo/vision'}).waitFor();
  const color = (selector, property) =>
    page.locator(selector).evaluate((el, key) => getComputedStyle(el)[key], property);
  assert.equal(await color('#panel', 'backgroundColor'), 'rgb(41, 42, 50)');
  await page.addStyleTag({ content: `html[data-lens-theme=dark] {
    --lens-surface:#212121; --lens-raised:#2f2f2f; --lens-field:#171717; --lens-line:#454545;
    --lens-text:#ececec; --lens-muted:#b4b4b4; --lens-accent:#d4bdff;
  }` });
  await page.evaluate(() => document.documentElement.dataset.lensTheme = 'dark');
  assert.equal(await page.locator('#proxy-url').isVisible(),true);
  assert.equal(await page.locator('#proxy-prompt').isVisible(),true);
  assert.equal(await color('#panel', 'backgroundColor'), 'rgb(33, 33, 33)');
  assert.equal(await color('#panel', 'borderTopColor'), 'rgb(69, 69, 69)');
  assert.equal(await color('#tools', 'borderTopColor'), 'rgb(212, 189, 255)');
  assert.equal(await color('#list .row:has(.active)', 'backgroundColor'), 'rgb(47, 47, 47)');
  await page.evaluate(() => delete document.documentElement.dataset.lensTheme);
  assert.equal(await color('#panel', 'backgroundColor'), 'rgb(41, 42, 50)');
});

test('the editor leaves provider navigation and native manual endpoints alone', async t => {
  const page = await fixture(t);
  const control = page.locator('#api-provider-select');
  await control.press('End');
  await control.press('Enter');
  assert.equal(await page.locator('#providers [role=option]').count(),2);
  await page.locator('#new').click();
  await page.fill('#proxy-url','https://example.test/generate');
  await page.fill('#proxy-model','my-model');
  await page.locator('#nativeAdd').click();
  assert.deepEqual(await page.evaluate(()=>saved.slice(1)),['https://example.test/generate','','my-model']);
  const links = await page.evaluate(() => {
    const opened=[];
    window.open = url => opened.push(url);
    const link=document.createElement('a');
    link.href='/chats/other';
    document.body.append(link);
    link.addEventListener('click',e=>e.preventDefault());
    link.click();
    link.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,metaKey:true}));
    link.href='https://www.example.org/';
    link.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,metaKey:true}));
    return opened;
  });
  assert.deepEqual(links,['https://janitorai.com/chats/other']);
});
