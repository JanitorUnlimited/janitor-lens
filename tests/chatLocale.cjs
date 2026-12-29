const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const engine = require('./support/browser.cjs');
const ru = require('../ui/locales/ru-chat.json');
const { version } = require('../package.json');

async function fixture(t) {
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:670},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  t.after(()=>assert.deepEqual(errors,[]));
  page.setDefaultTimeout(3500);
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:`<meta charset="utf-8"><title>Assistant</title>
    <div class="_panel_test"><label>Размер контекста</label><input type="number" value="8000">
      <p>Токены контекста — 2000</p><p>Контекст: 4 000 / 8 000 токенов</p></div>
    <div class="_chatInputInner_x"><textarea>Appearance</textarea><div class="_controlsRight_x"></div></div>
    <article data-message-id="1"><p>Storage</p><button aria-label="Ещё" aria-expanded="true">…</button>
      <button id="native" aria-label="Продолжить ответ">»</button></article>
    <div class="_menuList_site"><button>Скопировать сообщение</button><button>Создать ветку</button></div>`}));
  await page.goto('https://janitorai.com/chats/88');
  const code=name=>readFileSync(resolve(__dirname,'../src-tauri/scripts/'+name+'.js'),'utf8');
  await page.addScriptTag({content:`(() => {
    ${code('locale')}
    const lensT=lensTranslator({ru:${JSON.stringify(ru)}},${JSON.stringify(version)},'ru-RU');
    window.changeLanguage=lensT.set;
    const lensAttachmentChat=()=>({id:'88'});
    const lensAccount={mount(host){host.textContent='Storage';}};
    const prefs={files:new Set(),excluded:new Set(),pinned:new Set(),recent:6};
    const row={id:'1',text:'Storage',role:'user',files:[]};
    const lensHistory={messageSelector:'article',identify(){return {row}},list(){return [row]},display:text=>text};
    const lensContext={read(){return prefs},arm(prompt){window.instruction=prompt}};
    window.__TAURI__={core:{invoke:async command=>command==='lens_features' ? {} : {}}};
    ${['features','advanced','appearance','meter','continue'].map(code).join('\n')}
    window.showSettings=mode=>lensAdvanced.settings(mode);
    window.openSearch=()=>lensAdvanced.search();
  })();`});
  return page;
}

test('chat settings follow the runtime locale, leave site/user content intact and expose the installed version',async t=>{
  const page=await fixture(t);
  const settings=page.locator('[data-lens-advanced]');
  const open=mode=>page.evaluate(key=>showSettings(key),mode);
  await open('features');
  assert.equal(await settings.locator('#scope').innerText(),'Все чаты');
  assert.equal(await settings.locator('#settingsLabel').textContent(),'Настройки Lens');
  assert.equal(await settings.locator('#category option[value=appearance]').textContent(),'Оформление');
  assert.equal(await settings.locator('[data-feature=context]').getAttribute('aria-label'),'Управление контекстом');
  await open('about');
  assert.equal(await settings.locator('#lensVersion').innerText(),'Версия '+version);
  assert.match(await settings.locator('#about').innerText(),/провайдеры/);
  await open('storage');
  assert.equal(await settings.locator('#cacheLabel').innerText(),'Файлы и данные истории');
  assert.equal(await settings.locator('#accountStorage').innerText(),'Storage');
  await page.evaluate(()=>changeLanguage('en'));
  assert.equal(await settings.locator('#settingsLabel').textContent(),'Lens Settings');
  assert.equal(await settings.locator('#cacheLabel').innerText(),'Saved files & story data');
  await page.evaluate(()=>changeLanguage('ru'));
  assert.equal(await settings.locator('#accountStorage').innerText(),'Storage');
  for (const mode of ['about','storage','features','context','appearance']) {
    await open(mode);
    assert.equal(await settings.locator('dialog,main').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1)),true,mode);
  }
  await settings.locator('#close').click();
  await page.evaluate(()=>openSearch());
  assert.equal(await settings.locator('#list p').innerText(),'Storage');
  assert.equal(await settings.locator('#query').getAttribute('placeholder'),'Поиск по загруженным сообщениям…');
  assert.equal(await page.locator('textarea').inputValue(),'Appearance');
});

test('Russian native menu, Continue and the token indicator work without translating generation instructions',async t=>{
  const page=await fixture(t);
  await page.locator('[data-lens-option-chat=pin]').waitFor();
  assert.deepEqual(await page.locator('._menuList_site button').allTextContents(),
    ['Скопировать сообщение','Закрепить в контексте','Исключить из контекста','Создать ветку']);
  const meter=page.locator('[data-lens-meter]');
  assert.match(await meter.getAttribute('aria-label'),/Окно контекста, Заполнено на 50%/);
  await page.locator('#native').click();
  await page.getByRole('button',{name:'Пропустить время'}).click();
  assert.match(await page.evaluate(()=>window.instruction),/^Skip ahead/);
  await page.evaluate(()=>changeLanguage('en-US'));
  assert.match(await meter.getAttribute('aria-label'),/Context window, 50% full/);
  assert.equal(await page.locator('#native').getAttribute('aria-label'),'Продолжить ответ');
});
