const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { test } = require('node:test');
const engine = require('./support/browser.cjs');

async function fixture(t) {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 560, height: 490 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(3000);
  await page.setContent(`<!doctype html><title>JanitorAI</title><style>
    body { background:#313338; color:white; }
    .chakra-menu__menuitem { display:flex; align-items:center; gap:10px; font:14px system-ui;
      color:inherit; background:none; border:0; text-decoration:none; padding:10px; }
    [data-lens-theme=dark] { --lens-surface:#212121; --lens-text:#ececec; --lens-accent:#d4bdff;
      --lens-line:#454545; --lens-raised:#2f2f2f; --lens-muted:#b4b4b4; }
    </style><button id="profile" class="pp-top-bar-app-menu" aria-expanded="false">Profile</button>
    <div id="portal"></div>
    <template><div class="pp-top-bar-app-menu-list" role="menu" aria-labelledby="profile"><div class="css-0">
      <a class="chakra-menu__menuitem pp-top-bar-app-menu-list-item profile-top-bar-app-menu-list-item _linkDesktopWhite_w5u3i_244 css-f3bom4"
        role="menuitem" href="/profile-settings" tabindex="-1">Settings</a>
      <hr><button role="menuitem" class="chakra-menu__menuitem" tabindex="-1">Log out</button>
    </div></div></template>`);
  await page.evaluate(() => {
    const profile = document.getElementById('profile');
    const portal = document.getElementById('portal');
    profile.onclick = () => {
      const open = !portal.firstElementChild;
      profile.setAttribute('aria-expanded', String(open));
      portal.innerHTML = open ? document.querySelector('template').innerHTML : '';
    };
    window.nativeClicks = [];
    portal.onclick = event => {
      event.preventDefault();
      nativeClicks.push(event.target.textContent);
    };
    window.calls = [];
    window.theme = value => {
      document.documentElement.dataset.lensTheme = value;
      window.dispatchEvent(new CustomEvent('lens-theme', { detail:value }));
    };
    window.__TAURI__ = { core: { async invoke(...args) {
      calls.push(args);
      if (window.fail) throw new Error('Test failure');
      if (args[0] === 'set_lens_theme') window.theme(args[1].theme);
    }}};
  });
  await page.evaluate(()=>{
    window.lensAttachmentChat=()=>null;
    window.lensHistory={messageSelector:'article'};
  });
  for (const script of ['advanced','appearance']) {
    await page.addScriptTag({ path: resolve(__dirname, '../src-tauri/scripts/'+script+'.js') });
  }
  return page;
}

test('Lens Settings follows Settings in a recreated profile menu and preserves native actions', async t => {
  const page = await fixture(t);
  const profile = page.locator('#profile');
  const settings = page.getByRole('menuitem', { name:'Settings', exact:true });
  const lens = page.getByRole('menuitem', { name:'Lens Settings' });
  const logout = page.getByRole('menuitem', { name:'Log out' });
  await profile.click();
  await lens.waitFor();
  assert.equal(await lens.getAttribute('class'), await settings.getAttribute('class'));
  assert.equal(await page.locator('a[href="/profile-settings"] + [data-lens-settings-item] + hr').count(), 1);
  await settings.click();
  await logout.click();
  await profile.click();
  await profile.click();
  await lens.waitFor();
  await page.evaluate(() => document.querySelector('hr').before(document.createTextNode(' ')));
  assert.equal(await lens.count(), 1);
  await settings.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Lens Settings');
  await lens.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Log out');
  await logout.press('ArrowUp');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name:'Lens Settings' }).waitFor();
  assert.equal(await profile.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(await page.evaluate(() => nativeClicks), ['Settings','Log out']);
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state:'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'profile');
  await profile.click();
  await lens.click();
  assert.equal(await page.getByRole('radio', { name:'Original' }).isChecked(), true);
  await page.mouse.click(3, 3);
  await page.locator('dialog').waitFor({ state:'hidden' });
  assert.deepEqual(await page.evaluate(() => calls), []);
});

test('the native menu, theme events, keyboard selection and tools share one settings dialog', async t => {
  const page = await fixture(t);
  await page.setViewportSize({ width:320, height:445 });
  const open = () => page.evaluate(() => window.dispatchEvent(new Event('lens-show-settings')));
  await page.evaluate(() => document.documentElement.dataset.lensTheme = 'dark');
  await open();
  await open();
  const dialog = page.getByRole('dialog');
  const original = page.getByRole('radio', { name:'Original' });
  const dark = page.getByRole('radio', { name:'Dark' });
  assert.equal(await dialog.count(), 1);
  assert.equal(await dialog.evaluate(el => el.clientWidth === el.scrollWidth), true);
  assert.equal(await dark.isChecked(), true);
  assert.equal(await dark.evaluate(el => el.matches(':focus')), true);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await original.isChecked(), true);
  await page.getByText('Dark', {exact:true}).click();
  assert.equal(await dark.isChecked(), true);
  assert.equal(await dialog.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(33, 33, 33)');
  await page.evaluate(() => theme('original'));
  assert.equal(await original.isChecked(), true);
  await page.getByRole('button', { name:'Close settings' }).click();
  await open();
  await dialog.locator('#category').selectOption('storage');
  await page.getByRole('button', { name:'Saved files & story data' }).click();
  await dialog.waitFor({state:'hidden'});
  await open();
  await dialog.locator('#category').selectOption('tools');
  await page.getByRole('button', { name:'Lens tools' }).click();
  await dialog.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(() => calls), [
    ['set_lens_theme', {theme:'original'}], ['set_lens_theme', {theme:'dark'}],
    ['open_attachment_cache',{preferences:[]}], ['open_lens_tools'],
  ]);
});

test('failure keeps settings available and restores the native theme', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    window.fail = true;
    window.dispatchEvent(new Event('lens-show-settings'));
  });
  await page.getByRole('radio', { name:'Dark' }).click();
  assert.equal(await page.getByRole('radio', { name:'Original' }).isChecked(), true);
  assert.match(await page.getByRole('alert').textContent(), /change the theme/);
  await page.locator('#category').selectOption('tools');
  await page.getByRole('button', { name:'Lens tools' }).click();
  assert.match(await page.getByRole('alert').textContent(), /open Lens tools/);
  await page.evaluate(() => window.fail = false);
  await page.getByRole('button', { name:'Lens tools' }).click();
  await page.getByRole('dialog').waitFor({ state:'hidden' });
});

test('model settings mount only when requested, clean up across categories and close on chat change', async t => {
  const page = await fixture(t);
  await page.setViewportSize({width:850,height:650});
  await page.evaluate(()=>{
    window.lensAttachmentChat=()=>({id:'a'});
    window.lensContext={read:()=>({pinned:[],recent:5,files:[],excluded:[]})};
    window.lensModels={
      mount(container) {
        calls.push('mounted');
        container.attachShadow({mode:'open'}).innerHTML='<button>Example assignment</button>';
        return ()=>calls.push('closed');
      },
      limited:()=>true
    };
    window.dispatchEvent(new CustomEvent('lens-show-settings',{detail:'models'}));
  });
  const dialog=page.getByRole('dialog',{name:'Lens Settings'});
  const assignment=dialog.getByText('Example assignment');
  await assignment.waitFor();
  await dialog.getByRole('button',{name:'Models',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>calls),['mounted']);
  await dialog.getByRole('button',{name:'Context',exact:true}).click();
  assert.equal(await assignment.count(),0);
  assert.equal(await dialog.locator('#limited').isVisible(),true);
  assert.equal(await dialog.locator('#size').isDisabled(),true);
  await page.setViewportSize({width:320,height:490});
  assert.equal(await dialog.getByRole('combobox',{name:'Settings category'}).inputValue(),'context');
  assert.equal(await dialog.locator('#scope').innerText(),'This chat');
  assert.equal((await dialog.boundingBox()).width,320);
  await dialog.locator('#category').selectOption('models');
  await assignment.waitFor();
  assert.equal(await dialog.evaluate(el=>el.clientWidth===el.scrollWidth),true);
  await page.evaluate(()=>{
    window.lensAttachmentChat=()=>null;
    window.dispatchEvent(new Event('lens-location'));
  });
  await dialog.waitFor({state:'hidden'});
  await page.waitForFunction(()=>calls.length===4);
  assert.deepEqual(await page.evaluate(()=>calls),['mounted','closed','mounted','closed']);
  await page.evaluate(()=>window.dispatchEvent(new Event('lens-show-settings')));
  assert.equal(await dialog.locator('#category').inputValue(),'appearance');
  assert.equal(await dialog.locator('option[value=models]').isDisabled(),true);
});
