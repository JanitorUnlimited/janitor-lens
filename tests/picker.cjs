const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const engine = require('./support/browser.cjs');

test('model picker stays inside Janitor settings, filters and discards stale catalogs', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 410, height: 520 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(3000);
  await page.setContent(`<style>
    body,dialog { background:#303038;color:#eee;font:16px system-ui; }
    dialog { transform:translateX(4px);border:0;border-radius:12px;width:325px;overflow:hidden;height:275px; }
    label { display:flex;align-items:center;justify-content:space-between; }
    #model { box-sizing:border-box;width:100%;margin-top:5px;border:1px solid #666;background:#38383f;color:#eee;padding:10px;border-radius:7px; }
  </style><dialog><form>
    <label for="model">Model Name <span id="host"></span></label>
    <input id="model" value="shop/qwen-875"><button id="outside" type="button">Outside</button>
  </form></dialog>`);
  await page.addScriptTag({path: path.resolve(__dirname, '../src-tauri/scripts/picker.js')});
  await page.evaluate(() => {
    document.querySelector('dialog').showModal();
    const model = document.querySelector('#model');
    window.calls = 0;
    window.sent = false;
    model.form.onsubmit = e => { window.sent = true; e.preventDefault(); };
    window.picker = createLensPicker({
      anchor: document.querySelector('#host'),
      current: () => model.value,
      select: id => model.value = id,
      load: () => {
        ++window.calls;
        if (window.delay) return new Promise(resolve => window.resume = resolve);
        if (window.fail) return Promise.reject('Connection failed');
        return Promise.resolve(['google/gemini', 'google/gemini', 'Google/Gemini-pro',
          '<img src=x>', ...Array.from({ length: 950 }, (_, i) => 'shop/qwen-' + i)]);
      }
    });
  });
  const trigger = page.getByRole('button', { name: 'Models', exact: true });
  const input = page.getByRole('combobox');
  await trigger.click();
  await input.waitFor();
  assert.equal(await page.evaluate(() => document.querySelector('#host').shadowRoot.activeElement?.tagName), 'INPUT');
  assert.equal(await page.getByRole('option').count(), 953);
  assert.equal(await page.locator('#host img').count(), 0);
  assert.equal(await page.locator('.active').textContent(), 'shop/qwen-875');
  const box = await page.locator('#panel').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 410 && box.y + box.height <= 520);
  await input.fill('NOT-found');
  assert.equal(await page.getByRole('option').count(), 0);
  await input.fill('GEM google');
  await input.press('ArrowDown');
  await input.press('Enter');
  assert.equal(await page.inputValue('#model'), 'Google/Gemini-pro');
  assert.equal(await page.evaluate(() => window.sent), false);
  await trigger.click();
  await input.press('Escape');
  assert.equal(await page.locator('dialog[open]').count(), 1);
  assert.equal(await input.count(), 0);
  assert.equal(await page.evaluate(() => window.calls), 1);
  await trigger.click();
  await page.evaluate(() => window.fail = true);
  await page.getByRole('button', { name: 'Refresh models' }).click();
  assert.equal(await page.getByRole('status').textContent(), 'Connection failed');
  await page.evaluate(() => { window.delay = true; window.fail = false; });
  await page.getByRole('button', { name: 'Refresh models' }).click();
  await page.waitForFunction(() => !!window.resume);
  await page.evaluate(() => {
    window.picker.invalidate();
    window.delay = false;
    window.resume(['stale/model']);
  });
  await trigger.click();
  assert.equal(await page.getByRole('option').count(), 953);
  await input.fill('gemini');
  await page.getByRole('option').first().click();
  assert.equal(await page.inputValue('#model'), 'google/gemini');
  await trigger.click();
  await page.mouse.click(15, 110);
  assert.equal(await input.count(), 0);
  await page.evaluate(() => window.picker.destroy());
  assert.equal(await trigger.count(), 0);
  assert.deepEqual(errors, []);
});

test('model picker presents capabilities, keeps IDs intact and supports saved favorites in a settings dialog', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport:{width:375,height:525} });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(3000);
  await page.route('https://janitorai.com/**',route=>route.fulfill({ contentType:'text/html', body:'<div id="settings"></div>' }));
  await page.goto('https://janitorai.com/chats/123');
  await page.addScriptTag({path:path.resolve(__dirname,'../src-tauri/scripts/picker.js')});
  const records = [
    {id:'vendor/model-a', name:'Alpine Dawn', tools:true, vision:true, context:128000, structured:true},
    {id:'vendor/model-b', name:'Alpine Ridge', vision:true},
    {id:'vendor/model-c', name:'<img src=x>', tools:true},
    {id:'vendor/model-d'}
  ];
  await page.evaluate(data=>{
    const root = document.querySelector('#settings').attachShadow({mode:'open'});
    root.innerHTML = '<dialog style="width:290px;height:370px;background:#28282c;border:none"><div id="host"></div></dialog>';
    root.querySelector('dialog').showModal();
    window.picker = createLensPicker({
      anchor:root.querySelector('#host'), current:()=>'', load:async()=>[...data, 'vendor/model-a', null],
      onCatalog:records=>window.loaded=records,
      select:(id,record)=>window.selected={id,record}
    });
  },records);
  const button = name=>page.getByRole('button',{name,exact:true});
  const models = button('Models');
  const options = page.getByRole('option');
  const search = page.getByRole('combobox');
  await models.click();
  await search.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.loaded),records);
  assert.equal(await options.count(),4);
  assert.match(await options.first().textContent(),/128K context/);
  assert.equal(await page.locator('img').count(),0);
  await search.fill('dawn');
  assert.equal(await options.count(),1);
  await search.fill('');
  await button('Vision').click();
  assert.equal(await options.count(),2);
  await button('Tools').click();
  assert.equal(await options.count(),1);
  await button('Favorite vendor/model-a').click();
  assert.equal(await button('Favorite vendor/model-a').getAttribute('aria-pressed'),'true');
  assert.equal(await page.evaluate(()=>window.selected),undefined);
  await search.press('Escape');
  await models.click();
  assert.equal(await options.count(),4);
  await button('Favorites').click();
  assert.equal(await options.count(),1);
  await search.press('Enter');
  assert.deepEqual(await page.evaluate(()=>window.selected),{id:'vendor/model-a',record:records[0]});
  await models.click();
  await options.nth(1).locator('.name').click();
  assert.deepEqual(await page.evaluate(()=>window.selected),{id:'vendor/model-b',record:records[1]});
  await models.click();
  await page.evaluate(()=>document.querySelector('#settings').shadowRoot.querySelector('#host').remove());
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('dialog[open]').count(),0);
  assert.deepEqual(errors,[]);
});
