const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const engine = require('./support/browser.cjs');

async function fixture(t) {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport:{ width:520, height:540 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(3000);
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    const mime = { '/cache.html':'text/html', '/cache.js':'text/javascript', '/tools.js':'text/javascript',
      '/cache.css':'text/css', '/tools.css':'text/css' }[path];
    if (!mime) return route.abort();
    return route.fulfill({ contentType:mime,
      headers:{ 'content-security-policy':"default-src 'none'; style-src 'self'; script-src 'self'" },
      body:readFileSync(resolve(__dirname, '../ui' + path)) });
  });
  await page.addInitScript(() => {
    window.calls = [];
    window.summary = {
      files:4, bytes:4194304,
      chats:[
        { id:'chat-aaaaaa', title:'Assistant', files:2, bytes:2097152, shared:1, current:false },
        { id:'chat-bbbbbb', title:'Assistant', files:2, bytes:2097152, shared:1, current:true },
      ],
      unassigned:{ files:1, bytes:1048576 },
    };
    window.changed = () => window.dispatchEvent(new Event('lens-cache-changed'));
    window.__TAURI__ = {core:{async invoke(command, args) {
      if (command === 'cache_summary') {
        const snapshot = structuredClone(summary);
        if (window.pause) {
          window.pause = false;
          await new Promise(resolve => window.resume = resolve);
        }
        if (window.unavailable) throw new Error('Read failed');
        return snapshot;
      }
      calls.push([command,args]);
      if (command !== 'clear_attachment_cache' || window.rejectClear) throw new Error('Delete failed');
      if (window.pauseClear) await new Promise(resolve => window.complete = resolve);
      summary.files--;
      summary.bytes -= 1048576;
      if (args.id === null) summary.unassigned = { files:0, bytes:0 };
      else {
        summary.chats = summary.chats.filter(chat => chat.id !== args.id);
        for (const chat of summary.chats) chat.shared = 0;
      }
      changed();
    }}};
  });
  await page.goto('https://lens.test/cache.html');
  await page.locator('#contents').waitFor();
  return page;
}

test('current chat first, shared files explained, one confirmed clear for the selected id', async t => {
  const page = await fixture(t);
  const rows = page.locator('#chats li');
  const dialog = page.getByRole('dialog');
  assert.equal(await page.locator('#total').textContent(), '4 MB · 4 files on this device');
  assert.deepEqual(await rows.locator('code').allTextContents(), ['#bbbbbb','#aaaaaa']);
  assert.equal(await rows.first().getByText('Current').isVisible(), true);
  assert.equal(await rows.first().locator('.details').textContent(), '2 MB · 2 files · 1 shared');
  await rows.first().getByRole('button').click();
  assert.match(await dialog.textContent(), /shared files/i);
  assert.match(await dialog.textContent(), /Assistant #bbbbbb/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'cancel');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state:'hidden' });
  assert.deepEqual(await page.evaluate(() => calls), []);
  await page.evaluate(() => window.pauseClear = true);
  await rows.first().getByRole('button').click();
  await dialog.getByRole('button', { name:'Clear files' }).click();
  await page.waitForFunction(() => !!window.complete);
  assert.equal(await dialog.getByRole('button', { name:'Clear files' }).isDisabled(), true);
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(), true);
  await page.evaluate(() => window.complete());
  await dialog.waitFor({ state:'hidden' });
  assert.deepEqual(await page.evaluate(() => calls), [['clear_attachment_cache', {id:'chat-bbbbbb',scope:'files',revision:'',storyRevision:null}]]);
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.first().locator('.details').textContent(), '2 MB · 2 files');
  assert.equal(await page.locator('#total').textContent(), '3 MB · 3 files on this device');
});

test('clearing a chat warns about local illustrations and closes stale confirmations', async t => {
  const page = await fixture(t);
  const row = page.locator('#chats li').first();
  await page.evaluate(() => {
    summary.chats[1].illustrations = 1;
    window.changed();
  });
  await row.getByText(/1 illustration/).waitFor();
  await row.getByRole('button').click();
  const dialog = page.getByRole('dialog');
  assert.match(await dialog.textContent(), /illustrations, their prompts/);
  await page.evaluate(() => {
    summary.chats[1].illustrations = 0;
    window.changed();
  });
  await dialog.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(() => calls), []);
});

test('unassigned cleanup warns separately and needs its own confirmation at minimum window size', async t => {
  const page = await fixture(t);
  await page.setViewportSize({ width:390, height:390 });
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('lens-theme', {detail:'dark'}));
    summary.chats[1].title = '<img src=x>' + 'A'.repeat(200);
    window.changed();
  });
  assert.equal(await page.locator('img').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.lensTheme), 'dark');
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 390);
  const button = page.getByRole('button', {name:'Clear unassigned files'});
  await button.click();
  const dialog = page.getByRole('dialog', {name:'Clear unassigned files?'});
  assert.match(await dialog.textContent(), /older chats/);
  await dialog.getByText('Cancel').click();
  assert.deepEqual(await page.evaluate(() => calls), []);
  await button.click();
  await dialog.getByText('Clear files').click();
  await button.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(() => calls), [['clear_attachment_cache', {id:null,scope:'files',revision:'',storyRevision:null}]]);
  assert.equal(await page.locator('#chats li').count(), 2);
});

test('newer summaries win, stale confirmations close, errors allow retry and empty state is accessible', async t => {
  const page = await fixture(t);
  await page.locator('#chats button').first().click();
  await page.evaluate(() => {
    window.pause = true;
    window.dispatchEvent(new Event('focus'));
    summary.chats[1].files++;
    window.changed();
    window.resume();
  });
  await page.getByRole('dialog').waitFor({state:'hidden'});
  assert.match(await page.locator('#notice').textContent(), /changed/);
  assert.match(await page.locator('#chats .details').first().textContent(), /3 files/);
  assert.deepEqual(await page.evaluate(() => calls), []);
  await page.evaluate(() => window.rejectClear = true);
  await page.locator('#chats button').first().click();
  await page.getByRole('dialog').getByText('Clear files').click();
  assert.match(await page.getByRole('dialog').getByRole('alert').textContent(), /Could not clear/);
  await page.getByText('Cancel').click();
  await page.evaluate(() => { window.unavailable = true; window.changed(); });
  assert.match(await page.locator('#notice').textContent(), /Could not load/);
  await page.evaluate(() => {
    window.unavailable = false;
    window.summary = { files:0, bytes:0, chats:[], unassigned:{ files:0, bytes:0 } };
  });
  await page.getByRole('button', {name:'Refresh cache'}).click();
  await page.getByText('No local chat data').waitFor();
  assert.equal(await page.getByRole('button').count(), 1);
});

test('shared prefixes and suffixes remain distinguishable, exact ID and scope confirmed',async t=>{
  const page=await fixture(t);
  await page.setViewportSize({width:390,height:390});
  const ids=['123456711222333','123456722222333'];
  await page.evaluate(ids=>{
    summary.chats=ids.map(id=>({id,title:'Assistant',bytes:20,files:1,shared:1,shared_bytes:20,revision:'abc'}));
    changed();
  },ids);
  const rows=page.locator('li');
  await page.locator('li[data-id="'+ids[0]+'"]').waitFor();
  assert.equal(new Set(await rows.locator('code').allTextContents()).size,2);
  await rows.first().getByRole('button').click();
  const modal=page.getByRole('dialog');
  assert.match(await modal.innerText(),new RegExp(ids[0]));
  assert.match(await modal.innerText(),/0 B/);
  assert.equal(await page.evaluate(()=>document.body.scrollWidth),390);
  await page.evaluate(()=>{ summary.chats[0].revision='xyz';changed(); });
  await modal.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>calls),[]);
});

test('story-only chat lists archive counts and requires explicit scope before local-only removal',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{
    summary={files:0,bytes:0,unassigned:{files:0,bytes:0},chats:[{
      id:'123',title:'Journal',bytes:0,files:0,revision:'',story:{journal:true,sources:2,scenes:3,snapshots:7,revision:'m3'}
    }]};
    changed();
  });
  await page.getByText('Journal',{exact:true}).waitFor();
  assert.equal(await page.getByText('No local chat data').isVisible(),false);
  const row=page.locator('li[data-id="123"]');
  assert.match(await row.textContent(),/3 scenes.*2 archives/);
  await row.getByRole('button').click();
  const modal=page.getByRole('dialog');
  assert.match(await modal.innerText(),/Janitor/);
  await modal.getByRole('radio',{name:/All local data/}).check();
  await modal.locator('#confirm').click();
  await modal.waitFor({state:'hidden'});
  const [command,args]=await page.evaluate(()=>calls[0]);
  assert.equal(command,'clear_attachment_cache');
  assert.deepEqual([args.id,args.scope,args.storyRevision],['123','all','m3']);
});
