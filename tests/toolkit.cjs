const {test}=require('node:test');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const engine = require('./support/browser.cjs');

test('Toolkit reflects the effective chat model without probing or changing the user’s choices',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:514},hasTouch:true});
  page.setDefaultTimeout(2500);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:`
    <style>footer{position:fixed;right:12px;bottom:12px}button{padding:10px}</style>
    <footer><button id="add">+</button></footer>`}));
  await page.goto('https://janitorai.com/chats/1');
  await page.evaluate(()=>{
    window.config={api:'openai',open_ai_mode:'proxy',selectedProxyConfigId:'a',
      proxyConfigurations:[
        {id:'a',apiUrl:'https://a.test/v1',model:'same'},
        {id:'b',apiUrl:'https://b.test/v1',model:'same'}
      ]};
    window.lensMemorySource={current:()=>({store:{userStore:{config}}})};
    window.lensAttachmentChat=()=>({id:'1'});
    window.lensProxyEndpoint=url=>url;
    window.saved={world:true,persona:true};
    window.requests=[];
    window.lensContext={read:()=>({...saved}),save:(id,value)=>window.saved=value};
    window.__TAURI__={core:{invoke:cmd=>requests.push(cmd)}};
    window.lensBridge={checkModel:()=>requests.push('probe')};
  });
  for (const name of ['feedback','inventory','inventoryTools','inventoryUI','modelRoutes','modelCapabilities','models','toolkit']) {
    await page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/'+name+'.js')});
  }
  await page.evaluate(()=>{lensToolkit.mount(document.querySelector('#add'));});
  const trigger=page.getByRole('button',{name:'Toolkit',exact:true});
  const panel=page.getByRole('dialog',{name:'Toolkit'});
  const tools=panel.locator('#tools'),vision=panel.locator('#vision');
  const world=panel.getByRole('switch',{name:'World Knowledge'});
  await trigger.tap();
  assert.equal(await tools.textContent(),'Tool calling · Unknown');
  assert.equal(await vision.textContent(),'Image input · Unknown');
  await page.evaluate(()=>{
    lensCapabilities.catalog('https://a.test/v1',[{id:'same',tools:true,vision:false}]);
    lensCapabilities.catalog('https://b.test/v1',[{id:'same',tools:false,vision:true}]);
  });
  assert.equal(await tools.textContent(),'Tool calling · Supported');
  assert.equal(await vision.textContent(),'Image input · Not listed');
  await page.evaluate(()=>{
    window.lensTransport=()=>({mode:'plain'});
    window.lensTrackers={inventory:()=>({items:[]})};
    const root=document.createElement('section').attachShadow({mode:'open'});
    root.innerHTML='<dialog><div id="tracking"></div></dialog>';
    const get=id=>root.getElementById(id);
    const ui=lensInventoryUI({get,dialog:root.querySelector('dialog'),symbol:()=>''});
    window.inventoryHelp=()=>{
      ui.manager({enabled:true,lookup:true});
      return get('lookupHelp').textContent;
    };
    window.dispatchEvent(new Event('lens-models-changed'));
  });
  assert.match(await panel.locator('#capHint').textContent(),/Reset format/);
  assert.match(await page.evaluate(()=>inventoryHelp()),/Reset format/);
  await page.evaluate(()=>{
    const routes=new lensModelRoutes.Routes('1');
    routes.save({chat:lensModelRoutes.assignment(routes.list[1],'same')},false);
  });
  assert.equal(await tools.textContent(),'Tool calling · Not listed');
  assert.doesNotMatch(await page.evaluate(()=>inventoryHelp()),/Reset format|paused|Reasoning/);
  assert.equal(await vision.textContent(),'Image input · Supported');
  assert.ok(await world.isEnabled() && await world.isChecked());
  assert.ok(await panel.getByRole('switch',{name:'Read Links'}).isEnabled());
  await page.evaluate(()=>lensCapabilities.verify(new lensModelRoutes.Routes('1').chatTarget,'tools'));
  assert.equal(await tools.textContent(),'Tool calling · Verified');
  assert.equal(await panel.locator('#capHint').isVisible(),false);
  await page.setViewportSize({width:320,height:284});
  await page.waitForFunction(()=>{
    const dialog=document.querySelector('[data-lens-toolkit-panel]').shadowRoot.querySelector('dialog');
    const rect=dialog.getBoundingClientRect();
    return rect.left>=0 && rect.right<=innerWidth && rect.top>=0 && rect.bottom<=innerHeight &&
      dialog.scrollWidth<=dialog.clientWidth && dialog.scrollHeight>dialog.clientHeight;
  });
  const close=panel.getByRole('button',{name:'Close Toolkit'});
  assert.ok((await close.boundingBox()).width>=44);
  await close.tap();
  assert.equal(await trigger.getAttribute('aria-expanded'),'false');
  await page.evaluate(()=>config.proxyConfigurations.pop());
  await trigger.tap();
  assert.match(await panel.locator('#capHint').textContent(),/connection unavailable/);
  assert.match(await page.evaluate(()=>inventoryHelp()),/connection unavailable/);
  await page.keyboard.press('Escape');
  await page.evaluate(()=>config.api='janitor');
  await trigger.tap();
  assert.equal(await tools.isVisible(),false);
  assert.ok(await world.isDisabled() && await world.isChecked());
  assert.match(await panel.locator('#webHint').textContent(),/Choose Proxy/);
  assert.match(await page.evaluate(()=>inventoryHelp()),/Choose Proxy/);
  await page.touchscreen.tap(3,3);
  assert.equal(await trigger.getAttribute('aria-expanded'),'false');
  assert.deepEqual(await page.evaluate(()=>({saved,requests})),{saved:{world:true,persona:true},requests:[]});
  assert.deepEqual(errors,[]);
});
