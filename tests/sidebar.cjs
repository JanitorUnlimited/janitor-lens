const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const engine = require('./support/browser.cjs');

async function sidebar(t, hold = false) {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 264, height: 512 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(3000);
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    const mime = { '/sidebar.html':'text/html', '/sidebar.css':'text/css', '/sidebar.js':'text/javascript' }[path];
    if (!mime) return route.abort();
    return route.fulfill({
      contentType: mime,
      headers: { 'content-security-policy': "default-src 'none'; style-src 'self'; script-src 'self'" },
      body: readFileSync(resolve(__dirname, '../ui' + path)),
    });
  });
  await page.addInitScript(hold => {
    window.calls = [];
    window.state = {
      pages: [{ id:'a', title:'First' }, { id:'b', title:'Second' }],
      active:'a', back:true, forward:false, inset:true, theme:'dark',
    };
    window.refresh = changes => {
      window.state = { ...state, ...changes };
      window.dispatchEvent(new Event('lens-sidebar-refresh'));
    };
    window.__TAURI__ = { core: { async invoke(command, args) {
      if (command === 'sidebar_state') {
        const snapshot = window.state;
        if (hold) {
          hold = false;
          await new Promise(resolve => window.release = resolve);
        }
        return snapshot;
      }
      window.calls.push([command, args]);
    }}};
  }, hold);
  await page.goto('https://lens.test/sidebar.html');
  return page;
}

test('local sidebar sends only the requested actions and leaves system shortcuts alone', async t => {
  const page = await sidebar(t);
  const button = name => page.getByRole('button', {name, exact:true});
  const toggle = button('Hide Sidebar');
  await button('First').waitFor();
  assert.equal(await button('First').getAttribute('aria-current'), 'page');
  assert.equal(await page.locator('li.active').evaluate(el=>getComputedStyle(el,'::before').width),'3px');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.ok(await button('Close Second').evaluate(el=>Number(getComputedStyle(el).opacity)<1));
  await button('Second').focus();
  assert.equal(await button('Close Second').evaluate(el=>getComputedStyle(el).opacity),'1');
  assert.equal(await button('Forward').isDisabled(), true);
  assert.equal(await page.locator('header').getAttribute('data-tauri-drag-region'), 'deep');
  assert.equal((await page.locator('header').boundingBox()).height, 48);
  const {x, width} = await toggle.boundingBox();
  assert.equal(x, 84);
  assert.equal(width, 32);
  await button('Back').click();
  await button('New Tab').click();
  await button('Second').press('Enter');
  await button('Close Second').click();
  await button('Close First').click();
  await button('Lens Settings').click();
  await toggle.click();
  await page.keyboard.press('Escape');
  await page.evaluate(() => refresh({ forward:true, back:false, inset:false }));
  await button('Forward').click();
  assert.equal((await toggle.boundingBox()).x, 6);
  assert.equal(await button('Back').isDisabled(), true);
  const native = await page.evaluate(() => ['S','[',']'].every(key =>
    document.body.dispatchEvent(new KeyboardEvent('keydown', {
      key, metaKey:true, shiftKey:key === 'S', bubbles:true, cancelable:true,
    }))));
  assert.equal(native, true);
  const actions = [
    {action:'back'}, {action:'new'}, {action:'select', id:'b'}, {action:'close', id:'b'},
    {action:'close', id:'a'}, {action:'settings'}, {action:'toggle'}, {action:'toggle'}, {action:'forward'},
  ];
  assert.deepEqual(await page.evaluate(() => calls), actions.map(args => ['sidebar_action', args]));
});

test('newest state wins and titles remain text across refreshes and theme changes', async t => {
  const page = await sidebar(t, true);
  const title = '<img src=x> This tab has a long title that should be truncated';
  await page.evaluate(title => {
    refresh({ pages:[{ id:'c', title }], active:'c', theme:'original' });
    window.release();
  }, title);
  const active = page.locator('[aria-current=page]');
  await active.waitFor();
  assert.equal(await active.textContent(), title);
  assert.equal(await active.evaluate(el => el.scrollWidth > el.clientWidth), true);
  assert.equal(await page.locator('li').count(), 1);
  assert.equal(await page.locator('img').count(), 0);
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(await background(), 'rgb(41, 42, 48)');
  await page.evaluate(() => refresh({ theme:'dark' }));
  assert.equal(await background(), 'rgb(23, 23, 23)');
  for (const width of [500, 763]) {
    await page.setViewportSize({ width, height:460 });
    assert.ok((await active.boundingBox()).width >= width - 64);
    assert.equal((await page.locator('[data-action=toggle]').boundingBox()).x, 84);
    assert.equal(await page.evaluate(() => document.body.scrollWidth), width);
  }
});

test('long tab lists scroll independently and retain keyboard focus when pages change', async t => {
  const page = await sidebar(t);
  await page.evaluate(() => refresh({
    pages:Array.from({length:70}, (_, i) => ({ id:String(i), title:'Tab ' + i })), active:'69',
  }));
  const list = page.locator('#tabs');
  const active = page.locator('[aria-current=page]');
  assert.equal(await active.textContent(), 'Tab 69');
  assert.ok(await list.evaluate(el => el.scrollTop > 0));
  assert.ok((await active.boundingBox()).y < (await page.locator('footer').boundingBox()).y);
  await active.press('Home');
  const focused = () => page.evaluate(() => document.activeElement.textContent);
  assert.equal(await focused(), 'Tab 0');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(), 'Tab 1');
  await page.evaluate(() => {
    state.pages[1].title = 'Updated';
    refresh({});
  });
  assert.equal(await focused(), 'Updated');
  assert.equal(await list.evaluate(el => el.scrollTop), 0);
  await page.evaluate(() => refresh({ pages:state.pages.filter(tab => tab.id !== '1') }));
  assert.equal(await focused(), 'Tab 2');
  await page.keyboard.press('End');
  assert.equal(await focused(), 'Tab 69');
  assert.equal((await page.locator('header').boundingBox()).y, 0);
  assert.deepEqual(await page.evaluate(() => calls), []);
});
