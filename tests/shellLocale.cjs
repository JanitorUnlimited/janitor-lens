const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync,readdirSync} = require('node:fs');
const {resolve} = require('node:path');
const engine = require('./support/browser.cjs');
const ui=resolve(__dirname,'../ui');
const ru=Object.assign({},...readdirSync(resolve(ui,'locales')).filter(file=>/^ru-.*\.json$/.test(file)).map(file=>require(resolve(ui,'locales',file))));
const runtime=readFileSync(resolve(__dirname,'../src-tauri/scripts/locale.js'),'utf8');

test('bundled views translate control labels, preserve names and refresh dynamic text',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:520}});
  page.setDefaultTimeout(3500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    const file=url.pathname.slice(1);
    if (url.hostname!=='lens.test' || !/^[a-z]+\.(?:html|js|css)$/.test(file)) return route.abort();
    const type={html:'text/html',js:'text/javascript',css:'text/css'}[file.split('.')[1]];
    return route.fulfill({contentType:type,body:readFileSync(resolve(ui,file))});
  });
  await page.addInitScript({content:runtime+'\nwindow.lensT=lensTranslator({ru:'+JSON.stringify(ru)+'},"test","ru");'});
  await page.addInitScript(()=>{
    const invoke=async name=>{
      if (name==='sidebar_state') return {pages:[{id:'1',title:'Storage'}],active:'1'};
      if (name==='cache_summary') return {files:1,bytes:2048,unassigned:{files:0,bytes:0},
        chats:[{id:'12345',current:true,files:1,bytes:2048,title:'Storage',story:{journal:true,scenes:1}}]};
      if (name==='get_settings') return {online:true,upstreamUrl:'https://lens.test/v1',proxyUrl:'https://lens.test/proxy'};
      if (name==='open_demo') window.requestedDemo=true;
      if (name==='last_request') return {time:1,provider:'Storage',images:2,status:200};
    };
    window.__TAURI__={core:{invoke}};
    window.__TAURI_INTERNALS__={invoke};
  });
  for (const file of ['cache','sidebar','index','demo']) {
    await page.goto('https://lens.test/'+file+'.html');
    assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true,file);
    if (file==='cache') {
      assert.match(await page.locator('#total').textContent(),/2 КБ/);
      await page.getByRole('button',{name:'Управление данными чата «Storage»'}).click();
      await page.getByRole('radio',{name:'Все данные чата'}).check();
      assert.match(await page.locator('#impact').innerText(),/кэш поиска/);
      assert.equal(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
      await page.locator('#cancel').click();
    } else if (file==='sidebar') {
      await page.getByRole('button',{name:'Закрыть Storage'}).waitFor();
      assert.equal(await page.locator('#heading').innerText(),'Открытые вкладки');
    } else if (file==='index') {
      assert.equal(await page.locator('#demo').count(),0);
      assert.equal(await page.locator('#host').innerText(),'Storage');
      assert.match(await page.locator('#result').innerText(),/Изображений в запросе/);
      assert.match(await page.locator('.profiles').innerText(),/В чате откройте/);
      await page.locator('#url').evaluate(el=>{el.value='https://new.localhost/v1'});
    } else {
      await page.locator('#message').fill('Storage');
      assert.match(await page.locator('#message').getAttribute('placeholder'),/Вставьте/);
    }
    await page.evaluate(()=>lensT.set('en'));
    if (file==='cache') assert.equal(await page.locator('#chats bdi').innerText(),'Storage');
    if (file==='demo') assert.equal(await page.locator('#message').inputValue(),'Storage');
    if (file==='index') assert.equal(await page.locator('#url').inputValue(),'https://new.localhost/v1');
    if (file==='sidebar') await page.getByRole('button',{name:'Close Storage'}).waitFor();
  }
  // The native build supplies this script exclusively in Lens Dev's tools window.
  await page.addInitScript({content:'window.lensBuild={dev:true};\n'+readFileSync(resolve(ui,'dev-tools.js'),'utf8')});
  await page.goto('https://lens.test/index.html');
  assert.equal(await page.locator('h1').innerText(),'Lens Dev');
  await page.getByRole('button',{name:'Проверить вставку'}).click();
  assert.equal(await page.evaluate(()=>window.requestedDemo),true);
  assert.deepEqual(errors,[]);
});
