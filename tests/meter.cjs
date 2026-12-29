const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const engine = require('./support/browser.cjs');

test('meter uses only saved conversation turns, refreshes from Janitor and isolates chats', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(3000);
  await page.route('**/*', route => route.fulfill({ contentType:'text/html', body:`
    <div class="_chatInputInner_x"><textarea>unsent draft</textarea>
      <div class="_controlsRight_x"><button aria-label="Send">Send</button></div>
    </div><main>Context tokens: 100,000</main>` }));
  await page.goto('https://janitorai.com/chats/123');
  const js = readFileSync(resolve(__dirname,'../src-tauri/scripts/meter.js'),'utf8');
  await page.addScriptTag({ content:`(() => {
    const lensAttachmentChat = () => ({id:location.pathname.split('/')[2]});
    const lensAdvanced = {open() { window.opened = true; }};
    ${js}
    window.meter = lensMeter;
  })()` });
  const ring = page.locator('[data-lens-meter]');
  await page.evaluate(() => {
    meter.update('123', {chat:{context_size:80640,context_tokens:40320}, token_count:60000});
    meter.history('123', [{role:'user',text:'Hi'}]);
  });
  await page.waitForSelector('[data-lens-meter][aria-label*="40,320 / 80,640"]');
  await ring.hover();
  assert.match(await page.locator('[data-lens-meter-tip]').innerText(),/50%/);
  await ring.click();
  assert.equal(await page.evaluate(()=>window.opened),undefined);
  assert.equal(await ring.getAttribute('role'),'img');
  assert.match(await page.locator('[data-lens-meter-tip]').innerText(),/40.3k \/ 80.6k tokens used/);
  await page.mouse.move(400,200);
  assert.equal(await page.locator('[data-lens-meter-tip]').count(),0);
  await page.evaluate(() => {
    meter.history('123', [{role:'user',text:'1234'},{role:'assistant',text:'5678'},{role:'system',text:'never count this'}]);
  });
  await page.waitForSelector('[data-lens-meter][aria-label*="≈2 / 80,640"]');
  await page.evaluate(() => {
    history.pushState({},'', '/chats/456');
    meter.update('456',{});
    meter.history('456', [{role:'assistant',text:'12345678'}]);
  });
  await page.waitForSelector('[data-lens-meter][data-unknown]');
  await page.evaluate(() => {
    document.querySelector('main').innerHTML = '<div class="_panel_test"><div><span>Context size</span><input type="range"><input type="number" value="8000"></div><div>Context tokens: 4,250</div></div>';
  });
  await page.waitForSelector('[data-lens-meter][aria-label*="4,250 / 8,000"]');
  await page.fill('input[type=number]','16000');
  await page.waitForSelector('[data-lens-meter][aria-label*="4,250 / 16,000"]');
  await page.evaluate(() => meter.clear('123'));
  assert.equal(await page.evaluate(()=>localStorage.getItem('janitor-lens:context-size:123')),null);
  assert.deepEqual(errors,[]);
});

test('touch and keyboard show the same read-only meter and respect global settings',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({hasTouch:true,viewport:{width:360,height:640}});
  page.setDefaultTimeout(3000);
  await page.setContent('<textarea></textarea><div class="_chatInputInner_x"><div class="_controlsRight_x"></div></div>');
  await page.evaluate(()=>{
    window.lensAttachmentChat=()=>({id:'123'});
    window.lensFeatures={on:()=>true};
  });
  await page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/meter.js')});
  const ring=page.locator('[data-lens-meter]'), tip=page.getByRole('tooltip');
  await ring.tap();
  await tip.waitFor();
  const bounds=await tip.boundingBox();
  assert.ok(bounds.y>=0 && bounds.x>=0 && bounds.x+bounds.width<=360);
  await page.touchscreen.tap(85,500);
  assert.ok(await tip.isHidden());
  await page.locator('textarea').focus();
  await page.keyboard.press('Tab');
  await tip.waitFor();
  await page.evaluate(()=>{
    lensFeatures.on=key=>key!=='context';
    dispatchEvent(new Event('lens-features-changed'));
  });
  assert.ok(await ring.isHidden());
  assert.ok(await tip.isHidden());
});
