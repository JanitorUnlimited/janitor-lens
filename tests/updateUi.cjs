const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const engine = require('./support/browser.cjs');

async function fixture(t, dev = false) {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:490,height:520}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(4000);
  await page.route('**/*', route => {
    const {hostname, pathname} = new URL(route.request().url());
    const type = {js:'text/javascript',css:'text/css',html:'text/html'}[pathname.split('.')[1]];
    if (hostname !== 'lens.test' || !/^\/[a-z]+\.(js|css|html)$/.test(pathname)) return route.abort();
    return route.fulfill({contentType:type, body:readFileSync(resolve(__dirname, '../ui'+pathname))});
  });
  const translator = readFileSync(resolve(__dirname, '../src-tauri/scripts/locale.js'), 'utf8');
  const ru = {...require('../ui/locales/ru-shell.json'), ...require('../ui/locales/ru-chat.json')};
  await page.addInitScript({content:translator+'\nwindow.lensT=lensTranslator({ru:'+JSON.stringify(ru)+'},"test","en");'});
  await page.addInitScript(dev => {
    window.lensBuild = {dev};
    window.calls = [];
    window.info = {state:'idle', current:'1.0.0', automatic:true};
    window.publish = patch => {
      window.info = {...info, ...patch};
      window.dispatchEvent(new Event('lens-update-changed'));
    };
    const invoke = async (name,args) => {
      if (name === 'sidebar_state') return {pages:[], theme:'dark'};
      if (name === 'get_settings') return {online:true, upstreamUrl:'https://lens.test/v1'};
      if (name === 'last_request') return;
      calls.push(name);
      if (name === 'update_status') return info;
      if (name === 'set_auto_update') return window.info = {...info, automatic:args.enabled};
      if (name === 'check_update') {
        publish({state:'checking'});
        await new Promise(resolve => window.finishCheck = resolve);
        return window.info = {...info, state:'available', version:'1.0.1', notes:'<img src=x>\nNew release'};
      }
      if (name === 'install_update') {
        window.consent = args;
        publish({state:'downloading', downloaded:10, total:100});
        await new Promise(resolve => window.finishInstall = resolve);
        publish({state:'error', error:'Could not install the update.'});
        throw Error('installation failed');
      }
    };
    window.__TAURI__ = {core:{invoke}};
    window.__TAURI_INTERNALS__ = {invoke};
  }, dev);
  return page;
}

test('Lens Dev keeps the updater hidden and makes no updater calls', async t => {
  const page = await fixture(t, true);
  for (const view of ['index','sidebar']) {
    await page.goto('https://lens.test/'+view+'.html');
    await page.evaluate(() => publish({state:'available',version:'1.0.1'}));
    assert.equal(await page.locator('#updates:visible, [data-action=updates]:visible').count(),0);
    assert.deepEqual(await page.evaluate(() => calls),[]);
  }
});

test('the local sidebar opens updates only on request and only for an available release', async t => {
  const page = await fixture(t);
  await page.setViewportSize({width:264,height:510});
  await page.goto('https://lens.test/sidebar.html');
  const link = page.locator('[data-action=updates]');
  assert.equal(await link.isHidden(),true);
  await page.evaluate(() => {
    lensT.set('ru');
    publish({state:'available',version:'1.0.1'});
  });
  await page.getByRole('button',{name:'Доступно обновление'}).click();
  assert.deepEqual(await page.evaluate(() => calls),['update_status','update_status','open_updates']);
  await page.evaluate(() => publish({state:'installing'}));
  await link.waitFor({state:'hidden'});
});

test('manual checks, release notes, restart consent and progress work in both languages', async t => {
  const page = await fixture(t);
  await page.goto('https://lens.test/index.html');
  const action = page.locator('#update-action');
  const automatic = page.locator('#auto-update');
  const message = page.locator('#update-message');
  assert.equal(await automatic.isChecked(),true);
  await automatic.uncheck();
  assert.equal(await page.evaluate(() => info.automatic),false);
  await page.evaluate(() => publish({state:'unpublished'}));
  assert.match(await message.textContent(),/No public release/);
  await action.click();
  assert.equal(await action.isDisabled(),true);
  assert.match(await message.textContent(),/Checking/);
  await page.evaluate(() => {finishCheck(); lensT.set('ru')});
  await page.locator('#update-notes').waitFor();
  assert.equal(await page.locator('#update-notes').textContent(),'<img src=x>\nNew release');
  assert.equal(await page.locator('img').count(),0);
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth),true);
  await page.evaluate(() => dispatchEvent(new Event('lens-open-updates')));
  assert.equal(await page.evaluate(() => document.activeElement.id),'update-action');
  await action.click();
  await page.getByRole('dialog',{name:'Установить Lens 1.0.1?'}).waitFor();
  assert.match(await page.locator('#restart-warning').innerText(),/черновики/);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => calls.includes('install_update')),false);
  await action.click();
  await page.evaluate(() => publish({version:'1.0.2'}));
  await page.locator('#update-dialog').waitFor({state:'hidden'});
  await action.click();
  await page.getByRole('dialog',{name:'Установить Lens 1.0.2?'}).waitFor();
  await page.getByRole('button',{name:'Обновить и перезапустить'}).click();
  assert.deepEqual(await page.evaluate(() => consent),{version:'1.0.2'});
  assert.equal(await page.locator('#update-progress').evaluate(el => el.position),0.1);
  assert.equal(await action.isDisabled(),true);
  await page.evaluate(() => finishInstall());
  assert.equal(await message.textContent(),'Не удалось установить обновление.');
  assert.equal(await action.isEnabled(),true);
  await page.evaluate(() => lensT.set('en'));
  assert.equal(await message.textContent(),'Could not install the update.');
  assert.equal(await page.evaluate(() => calls.filter(name => name === 'install_update').length),1);
});
