const {test}=require('node:test');
const assert=require('node:assert/strict');
const {integration}=require('./fixtures/integration.cjs');
const engine = require('./support/browser.cjs');

const app=integration('window.lensTest={lensFeatures,lensContext,lensFeedback,lensHistory};');

test('features sync across tabs, restore choices, and gate tools without dropping exclusions',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:375,height:682},hasTouch:true,reducedMotion:'reduce'});
  const errors=[];
  const config={trackers:false,inventory:false,memory:false,web:false,images:false};
  const calls=[];
  await context.exposeFunction('nativeFeatures',async ({key,enabled})=>{
    if (key) {
      config[key]=enabled;
      for (const tab of context.pages()) await tab.evaluate(()=>window.dispatchEvent(new Event('lens-refresh-features')));
    }
    return config;
  });
  await context.exposeFunction('record',name=>calls.push(name));
  await context.addInitScript(()=>{
    const invoke=async (command,args)=>{
      if (command==='lens_features') return nativeFeatures(args);
      if (command==='lens_interface') return {theme:'dark'};
      if (command==='scene_trackers' && args.op.type==='load') return {entries:[],settings:null};
      if (command==='scene_trackers') return record(args.op.type);
      if (command==='lens_web') return record(command);
    };
    window.__TAURI_INTERNALS__={invoke};
    window.__TAURI__={core:{invoke}};
  });
  await context.addInitScript({content:app});
  await context.route('**/*',r=>r.fulfill({contentType:'text/html',body:`<title>Assistant</title>
    <div id="root"><main class="_messagesMain_test"><button aria-label="Continue generating">»</button></main>
    <div class="_chatInputInner_x"><textarea class="_chatTextarea_x">draft</textarea>
      <div class="_controlsLeft_test"><span>Account</span></div></div></div>`}));
  async function tab() {
    const page=await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto('https://janitorai.com/chats/123');
    await page.evaluate(()=>window.lensTest.lensFeatures.ready);
    return page;
  }
  const page=await tab(), other=await tab();
  const settings=page.locator('[data-lens-advanced]');
  const toggle=name=>settings.locator('[data-feature='+name+']');
  const show=name=>page.evaluate(detail=>window.dispatchEvent(new CustomEvent('lens-show-settings',{detail})),name);
  await show('features');
  assert.equal(await settings.locator('#scope').innerText(),'All chats');
  await toggle('images').waitFor();
  assert.equal(await toggle('inventory').isDisabled(),true);
  assert.equal(await settings.locator('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth && d.getBoundingClientRect().width<=innerWidth),true);
  assert.equal(await page.locator('[data-lens-illustrate]').count(),0);
  assert.equal(await settings.locator('[data-section=illustrate]').isHidden(),true);
  await toggle('images').check();
  await other.locator('[data-lens-illustrate]').waitFor();
  await toggle('avatars').uncheck();
  await other.locator('[data-lens-toolkit]').waitFor({state:'detached'});
  await toggle('web').check();
  await other.locator('[data-lens-toolkit]').click();
  const kit=other.locator('[data-lens-toolkit-panel]');
  assert.equal(await kit.locator('[name=character]').isHidden(),true);
  assert.equal(await kit.locator('[name=world]').isVisible(),true);
  await toggle('web').uncheck();
  await toggle('trackers').check();
  await toggle('inventory').check();
  await toggle('trackers').uncheck();
  // The native preference change is broadcast asynchronously to both tabs.
  await settings.locator('[data-feature=inventory]:disabled:not(:checked)').waitFor({state:'attached'});
  await toggle('trackers').check();
  await settings.locator('[data-feature=inventory]:enabled:checked').waitFor({state:'attached'});
  await toggle('trackers').uncheck();
  await other.evaluate(()=>{
    const row={id:'1',role:'assistant',text:'A reply',files:[]};
    const identify=lensTest.lensHistory.identify;
    lensTest.lensHistory.identify=el=>el?.id==='turn' ? {row,node:el} : identify(el);
    document.querySelector('main').insertAdjacentHTML('beforeend',
      '<article data-message-id="1" id="turn"><button aria-label="More actions" aria-expanded="true">…</button></article>');
    document.body.insertAdjacentHTML('beforeend',
      '<div class="_menuList_test"><button>Copy message</button><button>Fork</button></div>');
  });
  const menu=other.locator('._menuList_test');
  await menu.locator('[data-lens-option-chat=pin]').waitFor();
  await toggle('context').uncheck();
  await menu.locator('[data-lens-option-chat=pin]').waitFor({state:'detached'});
  assert.deepEqual(await menu.locator('button').allTextContents(),['Copy message','Fork']);
  await toggle('context').check();
  await menu.locator('[data-lens-option-chat=pin]').waitFor();
  assert.deepEqual(await menu.locator('button').allTextContents(),['Copy message','Pin to context','Exclude from context','Fork']);
  await toggle('context').uncheck();
  await menu.evaluate(el=>el.remove());
  await toggle('continue').uncheck();
  await toggle('images').uncheck();
  await other.locator('[data-lens-illustrate]').waitFor({state:'detached'});
  await other.locator('[data-lens-toolkit]').waitFor({state:'detached'});
  await show('tools');
  await settings.locator('#searchChat').click();
  await settings.locator('#query').waitFor();
  await settings.locator('#close').click();
  assert.equal(await page.locator('textarea._chatTextarea_x').inputValue(),'draft');
  const sent=await other.evaluate(async()=>{
    const {lensContext:c,lensHistory:h}=lensTest;
    const id='a01112ea-f736-434a-9e7d-a991421f5410';
    const text='Card {{file:'+id+'}}';
    h.list=()=>[{id:'11',role:'user',text,files:h.attachments(text)},{id:'12',role:'assistant',text:'hidden',files:[]}];
    const prefs=c.read('123');
    Object.assign(prefs,{world:true,links:true,character:true,persona:true});
    c.save('123',prefs);
    c.toggle('123','pinned','11');
    c.toggle('123','files',id);
    c.toggle('123','omitted',id);
    c.toggle('123','excluded','12');
    c.arm('Jump to sunrise');
    const settings=c.snapshot({id:'123'});
    const body={messages:[{role:'user',content:[{type:'text',text}]},{role:'assistant',content:'hidden'},
      {role:'user',content:'Look https://example.org'}]};
    const request=JSON.parse(await c.enrich(JSON.stringify(body),settings));
    const after=c.read('123');
    return {request,pinned:after.pinned.has('11'),omitted:after.omitted.has(id),filePin:after.files.size,world:after.world};
  });
  assert.deepEqual(sent,{request:{messages:[{role:'user',content:[{type:'text',text:'Card [Attachment omitted]'}]},
    {role:'user',content:'Look https://example.org'}]},pinned:true,omitted:true,filePin:0,world:true});
  assert.equal(calls.includes('lens_web') || calls.includes('memoryrecall'),false);
  // A hidden role may point to a temporarily unavailable provider. Saving
  // a new chat model must preserve it without validating its credentials.
  await page.evaluate(()=>{
    const config={api:'openai',open_ai_mode:'proxy',selectedProxyConfigId:'p',
      proxyConfigurations:[{id:'p',name:'Proxy',model:'a',apiUrl:'https://models.test/v1'}]};
    document.querySelector('textarea').__reactFiber$lens={memoizedProps:{
      chatStore:{chatInfo:{chat:{id:123}},userStore:{config}}
    }};
    localStorage.setItem('janitor-lens:models:1:chat:123',JSON.stringify({
      image:{id:'offline',origin:'https://elsewhere.test',model:'paint'},
      memory:{id:'p',origin:'https://models.test',model:'remember'}
    }));
  });
  await show('models');
  assert.equal(await settings.locator('[data-role=memory],[data-role=image],[data-role=prompt]').count(),0);
  await settings.getByLabel('Chat connection').selectOption('p');
  await settings.getByLabel('Chat model',{exact:true}).fill('narrate');
  await settings.locator('#models #save').click();
  const roles=await page.evaluate(()=>JSON.parse(localStorage.getItem('janitor-lens:models:1:chat:123')));
  assert.deepEqual([roles.chat.model,roles.image.model,roles.memory.model],['narrate','paint','remember']);
  await settings.locator('#close').click();
  await page.evaluate(()=>{
    const controller=new AbortController();
    window.stopWaiting=()=>controller.abort();
    lensTest.lensFeedback.progress('Testing…',controller.signal);
  });
  const spinner=page.locator('[data-lens-status] [data-lens-busy]');
  await spinner.waitFor();
  assert.equal(await spinner.evaluate(node=>getComputedStyle(node,'::before').animationName),'none');
  await page.evaluate(()=>stopWaiting());
  await spinner.waitFor({state:'detached'});
  await page.evaluate(()=>lensTest.lensFeedback.notify('Previous chat'));
  await page.getByText('Previous chat').waitFor();
  await page.evaluate(()=>window.dispatchEvent(new Event('lens-location')));
  await page.locator('[data-lens-status]').waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
});
