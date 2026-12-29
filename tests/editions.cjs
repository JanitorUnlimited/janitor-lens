const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const engine = require('./support/browser.cjs');
const {integration}=require('./fixtures/integration.cjs');

const relay='http://127.0.0.1:PORT/00000000-0000-4000-8000-000000000001/v1';
const editions=[
  {name:'Lens',dev:false,port:8766,otherPort:8765},
  {name:'Lens Dev',dev:true,port:8765,otherPort:8766}
];

test('both editions recognize their own relay and stop foreign traffic before WebKit or IPC',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  for (const edition of editions) {
    const page=await browser.newPage();
    const network=[];
    await page.route('**/*',route=>{
      const request=route.request();
      if (request.method()!=='GET') network.push(request.url());
      return route.fulfill({contentType:'text/html',body:'<main>Test</main>'});
    });
    const bridge=readFileSync(resolve(__dirname,'../src-tauri/scripts/bridge.js'),'utf8');
    await page.addInitScript({content:'const lensBuild='+JSON.stringify(edition)+';\n'+bridge+'\nwindow.api=lensBridge;'});
    await page.goto('https://janitorai.com/chats/55');
    const own=relay.replace('PORT',edition.port);
    const other=relay.replace('PORT',edition.otherPort);
    const seen=await page.evaluate(async({own,other})=>{
      const calls=[];
      window.__TAURI__={core:{
        Channel:class {constructor(cb){this.send=cb}},
        invoke:async(command,args)=>{
          calls.push([command,args.url]);
          if (command!=='lens_fetch') throw Error('Unexpected command');
          args.channel.send({status:200,contentType:'application/json'});
          args.channel.send({done:true});
        }
      }};
      const post=url=>fetch(url,{method:'POST',body:'{}',headers:{Authorization:'Bearer synthetic'}});
      const blocked=async request=>{
        try {await request(); return false} catch(error){return /local proxy URL/.test(error.message)}
      };
      const results=[
        (await post(own)).status,
        await blocked(()=>post(other)),
        await blocked(()=>post(other.replace('127.0.0.1','localhost')+'/chat/completions')),
        await blocked(()=>api.completion({url:other,key:'dummy',model:'fixture'},[]))
      ];
      return {calls,results};
    },{own,other});
    assert.deepEqual(seen,{calls:[['lens_fetch',own]],results:[200,true,true,true]});
    assert.deepEqual(network,[]);
    await page.close();
  }
});

test('each edition identifies itself in chat and exposes only its own proxy to model assignment',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  for (const build of editions) {
    const page=await browser.newPage({locale:'ru-RU'});
    page.setDefaultTimeout(4500);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:
      '<html lang="ru"><title>JanitorAI</title><main id="root"><header></header><textarea></textarea></main></html>'}));
    const setup='const invoke=async n=>n==="lens_interface"?{theme:"dark"}:{};window.__TAURI_INTERNALS__={invoke};window.__TAURI__={core:{invoke}};';
    await page.addInitScript({content:setup+integration('window.ui={lensAdvanced,lensModelRoutes};',true,build.dev)});
    await page.goto('https://janitorai.com/ru/chats/55');
    await page.evaluate(()=>ui.lensAdvanced.settings('about'));
    assert.equal(await page.locator('#productName').innerText(),build.name);
    const updates=page.locator('#lensUpdates');
    assert.equal(await updates.isVisible(),!build.dev);
    if (!build.dev) assert.match(await updates.innerText(),/Проверить обновления/);
    assert.equal(await page.locator('#lens-navigation[data-dev]').count(),Number(build.dev));
    await page.evaluate(()=>ui.lensAdvanced.settings('tools'));
    assert.equal((await page.locator('#diagnosticsDetails').innerText()).includes('проверка изображений'),build.dev);
    const list=await page.evaluate(address=>new ui.lensModelRoutes.Routes('55',{
      proxyConfigurations:[8765,8766].map(port=>({apiUrl:address.replace('PORT',port),id:String(port)}))
    }).list.map(p=>p.id),relay);
    assert.deepEqual(list,[String(build.port)]);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
