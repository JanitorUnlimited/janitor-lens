const assert=require('node:assert/strict');
const {test}=require('node:test');
const engine = require('./support/browser.cjs');
const {integration}=require('./fixtures/integration.cjs');
const init=integration();

async function open(t,multiple=false) {
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:950,height:730}});
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message); console.error(e.message);});
  t.after(()=>assert.deepEqual(errors,[]));
  page.setDefaultTimeout(3800);
  await page.addInitScript({content:init});
  await page.addInitScript(()=>{
    window.images=[];
    window.writes=[];
    window.renders=[];
    window.styles=[];
    window.shared=[];
    window.creative={defaults:{preferred:'',avoid:''},instructions:'',custom:null};
    window.config={api:'openai',open_ai_mode:'proxy',selectedProxyConfigId:'chat',proxyConfigurations:[
      {id:'chat',apiUrl:'https://writer.test/v1',apiKey:'writer-key',model:'story'},
      {id:'art',apiUrl:'https://art.test/v1',apiKey:'artist-key',model:'text'}
    ]};
    localStorage.setItem('janitor-lens:models:1:chat:123',JSON.stringify({image:{id:'art',origin:'https://art.test',model:'illustrator'}}));
    const invoke=async(cmd,args)=>{
      if(cmd==='lens_features')return {images:!window.hideImages};
      if (cmd==='lens_interface') return {theme:'dark'};
      if (cmd==='provider_matches') return args.url==='https://writer.test/v1/chat/completions';
      if (cmd==='illustration_settings') {
        if (args.after) creative=structuredClone(args.after);
        return structuredClone(creative);
      }
      if (cmd==='illustration_library') {
        const {action,data}=args;
        if (action==='list') return shared.map(({image,...r})=>r);
        if (action==='save') {
          const {image,...record}=data;
          record.id=crypto.randomUUID();
          shared.push({...record,image});
          return record;
        }
        if (action==='read') return shared.find(r=>r.id===data.id)?.image;
      }
      if (cmd==='illustration_presets') {
        if(args.before) styles=styles.filter(i=>i.id!==args.before.id);
        if(args.after) styles.push(args.after);
        return structuredClone(styles);
      }
      if(cmd==='lens_fetch') {
        writes.push({body:JSON.parse(args.body),auth:args.authorization});
        args.channel.send({status:200,contentType:'application/json'});
        args.channel.send({data:btoa(JSON.stringify({choices:[{message:{content:window.reply ?? 'A map on a wooden desk.'},finish_reason:'stop'}]}))});
        args.channel.send({done:true});
      }
      if(cmd==='generate_illustration') {
        renders.push(args);
        if (window.hold) return new Promise(resolve=>window.release=resolve);
        if(window.fail) throw 'Generation declined.';
        const canvas=document.createElement('canvas');
        canvas.width=180;
        canvas.height=120;
        return canvas.toDataURL();
      }
      if (cmd==='lens_cancel') { window.cancelled=args.id; window.release?.(); }
      if (cmd==='illustrations') {
        const {action,data}=args;
        if(action==='epoch') return 2;
        if(action==='list') return images.map(({image,...i})=>i);
        if(action==='save') {
          if(args.epoch!==2) throw new Error('Missing storage epoch');
          if(window.failSave) throw 'Disk full.';
          const {image,...item}=data;
          if(item.anchor) for(const i of images) if(i.anchor===item.anchor) i.active=false;
          item.active=!!item.anchor;
          images.push({...item,image});
          return item;
        }
        if(action==='activate'||action==='hide') {
          const current=images.find(i=>i.id===data.id);
          for(const i of images) if(i.anchor===current.anchor) i.active=action==='activate' && i.id===data.id;
          return images.map(({image,...i})=>i);
        }
        if(action==='read') return images.find(i=>i.id===data.id).image;
        if(action==='delete') images=images.filter(i=>i.id!==data.id);
        if(action==='export') window.downloaded=data.id;
      }
    };
    window.__TAURI_INTERNALS__={invoke};
    window.__TAURI__={core:{invoke,Channel:class{constructor(f){this.send=f;}}}};
  });
  await page.route('**/*',route=>{
    if(!route.request().isNavigationRequest()) {
      if(!route.request().url().endsWith('/hampter/chats/123')) return route.abort();
      return route.fulfill({json:{chat:{id:123},chatMessages:[
        ...(multiple ? [
          {id:20,is_bot:true,message:'The old gate.'},
          {id:21,is_bot:false,message:'A private note.'},
          {id:22,is_bot:true,message:'A silver key.'}
        ] : []),
        {id:25,is_bot:false,message:'What did you find?'},{id:26,is_bot:true,message:'A weathered map.'},
        {id:27,is_bot:false,message:'Future spoiler.'}
      ]}});
    }
    return route.fulfill({contentType:'text/html',body:`<title>Assistant</title>
      <style>body{background:#222;color:white;font:16px system-ui}main{margin:70px 20px}
      ._chatInputInner_x{position:fixed;bottom:12px;left:12px;right:12px;padding:12px;background:#303030}
      textarea{width:90%;background:none;color:white;border:0} ._controlsLeft_x{display:flex}</style>
      <div id="root"><main class="_messagesMain_x">
      ${multiple ? '<div data-message-id="20"><p>The old gate.</p></div><div data-message-id="21"><p>A private note.</p></div><div data-message-id="22"><p>A silver key.</p></div><div data-message-id="25"><p>What did you find?</p></div>' : ''}
      <div data-message-id="26"><div class="_messageBody_x"><p>A weathered map.</p></div>
      <button title="More" id="more" aria-expanded="false">…</button></div></main>
      <div class="_chatInputInner_x"><textarea class="_chatTextarea_x">Keep my draft</textarea>
      <div class="_controlsLeft_x"></div><div class="_controlsRight_x"></div></div></div>
      <script>
      document.querySelector('textarea').__reactFiber$test={memoizedProps:{chatStore:{chatInfo:{chat:{id:123}},userStore:{config}}}};
      more.onclick=()=>{
        const opened=more.getAttribute('aria-expanded')==='true';
        more.setAttribute('aria-expanded',!opened);
        document.querySelector('._menuList_x')?.remove();
        if (!opened) document.body.insertAdjacentHTML('beforeend','<div class="_menuList_x"><button>Copy message</button><button>Fork</button></div>');
      }
      </script>`});
  });
  await page.goto('https://janitorai.com/chats/123');
  await page.evaluate(async()=>{ await (await fetch('/hampter/chats/123')).text(); });
  const ui=page.locator('[data-lens-illustrator]');
  const click=id=>ui.locator('#'+id).click();
  const menu=async name=>{
    await page.locator('[data-lens-add]').click();
    await page.getByRole('menuitem',{name}).click();
  };
  return {page,ui,click,menu};
}

async function illustrate(page,id='26') {
  await page.locator('[data-lens-illustrate]').click();
  await page.locator('[data-message-id="'+id+'"] [data-lens-scene-pick]').click();
  await page.locator('[data-lens-scene-toolbar] #accept').click();
}

test('Illustrate selects nonadjacent messages in story order and remembers the same sources for Reinterpret',async t=>{
  const {page,ui,click,menu}=await open(t,true);
  await page.setViewportSize({width:340,height:700});
  const trigger=page.locator('[data-lens-illustrate]');
  const bar=page.locator('[data-lens-scene-toolbar]');
  const row=id=>page.locator('[data-message-id="'+id+'"]');
  await page.evaluate(()=>{
    localStorage.setItem('janitor-lens:context:2:123',JSON.stringify({excluded:['21']}));
    window.dispatchEvent(new Event('lens-context-changed'));
  });
  await trigger.click();
  assert(await bar.locator('#accept').isDisabled());
  assert.equal(await row(21).locator('[data-lens-scene-pick]').count(),0);
  await row(26).locator('[data-lens-scene-pick]').click();
  await row(20).locator('p').click({modifiers:['Shift']});
  await bar.getByText('4 messages selected').waitFor();
  await row(25).locator('p').click();
  await bar.getByText('3 messages selected').waitFor();
  if (process.env.LENS_ART_SHOT) await page.screenshot({path:process.env.LENS_ART_SHOT+'-selection.png'});
  assert(await bar.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await bar.locator('#accept').click();
  await ui.locator('#total').click();
  assert.equal((await ui.locator('dialog').boundingBox()).width,340);
  assert.ok(await ui.locator('#content').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.ok(await ui.locator('#generate').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
  assert.ok(await ui.locator('#route').evaluate(el=>{
    const rect=el.getBoundingClientRect();
    return rect.top>0 && rect.bottom<=el.getRootNode().getElementById('generate').getBoundingClientRect().top;
  }));
  assert.deepEqual(await ui.locator('#excerpts p').allTextContents(),['The old gate.','A silver key.','A weathered map.']);
  await click('generate');
  await ui.locator('#prompt').waitFor();
  await click('generate');
  await ui.locator('#result[src]').waitFor();
  const snapshot=await page.evaluate(()=>({image:images[0],writer:JSON.parse(writes[0].body.messages[1].content)}));
  assert.deepEqual(snapshot.writer.story.scene.slice(0,-1).map(m=>m.text),['The old gate.','A silver key.']);
  assert.equal(snapshot.writer.story.scene.at(-1).text,'A weathered map.');
  assert.doesNotMatch(JSON.stringify(snapshot.writer),/spoiler|private note|What did|draft/i);
  assert.deepEqual(snapshot.image.sources.map(s=>s.split(':')[0]),['20','22','26']);
  assert.equal(snapshot.image.anchor,snapshot.image.sources.at(-1));
  await click('close');
  await row(26).locator('[data-lens-illustration]').waitFor();
  assert.equal(await page.locator('[data-lens-illustration]').count(),1);
  await menu('Saved images');
  await click('reinterpret');
  await ui.locator('#total').waitFor();
  await click('generate');
  await ui.locator('#prompt').waitFor();
  assert.deepEqual(await page.evaluate(()=>JSON.parse(writes[1].body.messages[1].content).story),snapshot.writer.story);
  await page.evaluate(()=>localStorage.setItem('janitor-lens:context:2:123',JSON.stringify({excluded:['20','21']})));
  await click('generate');
  await ui.getByText(/selected message changed/).waitFor();
  assert.equal(await page.evaluate(()=>renders.length),1);
});

test('Picker cancels cleanly, handles recycled messages, feature toggles and chat changes',async t=>{
  const {page}=await open(t,true);
  const trigger=page.locator('[data-lens-illustrate]');
  const bar=page.locator('[data-lens-scene-toolbar]');
  const row=page.locator('[data-message-id="20"]');
  await trigger.click();
  await row.locator('p').click();
  await row.evaluate(el=>{el.dataset.messageId='27';el.querySelector('p').textContent='Future spoiler.';});
  await page.locator('[data-message-id="27"] [aria-pressed=false]').waitFor();
  await bar.getByText('1 message selected').waitFor();
  await page.keyboard.press('Escape');
  await bar.waitFor({state:'detached'});
  assert.equal(await page.locator('[data-lens-scene-pick]').count(),0);
  assert.equal(await page.locator('textarea._chatTextarea_x').inputValue(),'Keep my draft');
  await page.locator('[data-message-id="22"]').evaluate(el=>el.append(document.createElement('textarea')));
  await trigger.click();
  await page.locator('[data-message-id="21"] p').click();
  await page.locator('[data-message-id="25"] p').click({modifiers:['Shift']});
  await bar.getByText('2 messages selected').waitFor();
  await bar.locator('#cancel').click();
  await trigger.click();
  await page.evaluate(()=>{window.hideImages=true;window.dispatchEvent(new Event('lens-refresh-features'));});
  await trigger.waitFor({state:'detached'});
  await bar.waitFor({state:'detached'});
  await page.evaluate(()=>{window.hideImages=false;window.dispatchEvent(new Event('lens-refresh-features'));});
  await trigger.click();
  await page.evaluate(()=>history.pushState({},'', '/chats/999'));
  await bar.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>renders.length+writes.length),0);
});

test('Review is mandatory after writing and rewriting. Failed requests preserve the draft and never render',async t=>{
  const {page,ui,click}=await open(t);
  await page.evaluate(()=>{
    const store=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    store.chatInfo.character={name:'Nora',description:'A green coat.'};
    store.chatInfo.personas=[{id:42,name:'Noel',appearance:'A red scarf.'}];
    store.messagesStore={messages:[{id:25,persona_id:42}]};
  });
  await illustrate(page);
  assert.equal(await ui.locator('#contextCount').textContent(),'Context · 1');
  assert.match(await ui.locator('#cardNames').textContent(),/Nora, Noel/);
  await click('cardNames');
  await ui.locator('#cards input').last().uncheck();
  assert.equal(await ui.locator('#generate').textContent(),'Write prompt');
  await ui.locator('#generate').dblclick();
  await ui.locator('#prompt').waitFor();
  assert.equal(await ui.locator('#generate').textContent(),'Generate image');
  const request=await page.evaluate(()=>JSON.parse(writes[0].body.messages[1].content));
  assert.deepEqual(request.story.characters,[{role:'character',name:'Nora',description:'A green coat.'}]);
  assert.equal(request.story.context[0].text,'What did you find?');
  await ui.locator('#prompt').fill('Carefully edited draft.');
  await click('rewrite');
  await page.evaluate(()=>window.reply='Error: server unavailable');
  await click('generate');
  await ui.locator('#status.error').waitFor();
  assert.equal(await ui.locator('#generate').textContent(),'Retry');
  assert.equal(await ui.locator('#prompt').inputValue(),'Carefully edited draft.');
  await page.evaluate(()=>window.reply='A revised prompt.');
  await click('generate');
  await ui.locator('#prompt').waitFor();
  assert.equal(await ui.locator('#prompt').inputValue(),'A revised prompt.');
  assert.deepEqual(await page.evaluate(()=>[writes.length,renders.length]),[3,0]);
  await click('generate');
  await ui.locator('#result[src]').waitFor();
  assert.equal(await page.evaluate(()=>renders[0].prompt),'A revised prompt.');
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(renders)),/scarf|coat|find/);
});

test('New scenes remember shape, context size and routing but never requests or one-off references',async t=>{
  const {page,ui,click}=await open(t);
  await page.evaluate(()=>{
    const id=crypto.randomUUID();
    shared.push({id,name:'Sample',role:'Style',image:document.createElement('canvas').toDataURL()});
  });
  await illustrate(page);
  await ui.locator('#contextSize').selectOption('0');
  await ui.locator('#aspect').selectOption('square');
  await ui.locator('#request').fill('One-time description');
  const add=async()=>{
    await click('pickRefs');
    const library=page.locator('[data-lens-references]');
    await library.locator('.photo').click();
    await library.locator('#apply').click();
  };
  await add();
  await ui.locator('#referenceMode').selectOption('both');
  await click('generate');
  await ui.locator('#prompt').waitFor();
  await click('generate');
  await ui.locator('#result[src]').waitFor();
  await click('editPrompt');
  await ui.locator('#aspect').selectOption('landscape');
  await click('close');
  await illustrate(page);
  assert.equal(await ui.locator('#aspect').inputValue(),'square');
  assert.equal(await ui.locator('#contextSize').inputValue(),'0');
  assert.equal(await ui.locator('#request').inputValue(),'');
  assert.equal(await ui.locator('#refList img').count(),0);
  await add();
  assert.equal(await ui.locator('#referenceMode').inputValue(),'both');
});

test('Illustrate previews historical prose, saves presets, edits the final prompt, and regenerates independently',async t=>{
  const {page,ui,click}=await open(t);
  await illustrate(page);
  assert.equal(await ui.locator('#style').inputValue(),'automatic');
  await ui.locator('#subject').selectOption('object');
  await ui.locator('#aspect').selectOption('landscape');
  await ui.locator('#request').fill('Just the map, viewed from above.');
  assert.equal(await ui.locator('#style option').count(),1);
  await ui.locator('#subject').focus();
  if (process.env.LENS_ART_SHOT) await ui.locator('dialog').screenshot({path:process.env.LENS_ART_SHOT+'.png'});
  const viewport=page.viewportSize();
  await page.setViewportSize({width:360,height:640});
  if (process.env.LENS_ART_SHOT) await page.screenshot({path:process.env.LENS_ART_SHOT+'-compact.png'});
  assert.ok(await ui.locator('#content').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.setViewportSize(viewport);
  await click('editStyle');
  await ui.locator('#name').fill('Ink wash');
  await ui.locator('#template').fill('Paint with ink on warm paper.');
  await click('savePreset');
  await ui.getByText('Preset saved on this device.').waitFor();
  await click('generate');
  await ui.locator('#prompt').waitFor();
  assert.equal(await ui.locator('#prompt').inputValue(),'A map on a wooden desk.');
  assert.equal(await ui.locator('#prompt').evaluate(el=>el.getRootNode().activeElement===el),true);
  assert.equal(await page.evaluate(()=>renders.length),0);
  const writer=await page.evaluate(()=>writes[0]);
  assert.equal(writer.auth,'Bearer writer-key');
  assert.match(writer.body.messages[1].content,/ink on warm paper/);
  assert.doesNotMatch(writer.body.messages[0].content,/family-friendly/);
  assert.match(writer.body.messages[1].content,/weathered map/);
  assert.doesNotMatch(JSON.stringify(writer),/spoiler|draft/);
  await ui.locator('#prompt').fill('Draw the map in blue ink.');
  await click('generate');
  await ui.locator('#result[src]').waitFor();
  const image=await page.evaluate(()=>renders[0]);
  assert.equal(image.prompt,'Draw the map in blue ink.');
  assert.equal(image.key,'artist-key');
  assert.equal(image.aspect,'landscape');
  assert.equal(image.model,'illustrator');
  assert.doesNotMatch(JSON.stringify(image),/weathered|family-friendly|spoiler|draft|writer-key/);
  await click('regenerate');
  await ui.getByText('2 / 2').waitFor();
  assert.deepEqual(await page.evaluate(()=>[writes.length,images.length,renders.length]),[1,2,2]);
  await click('previous');
  await click('activate');
  await ui.getByText('Active · Ink wash',{exact:false}).waitFor();
  await click('close');
  await page.locator('[data-lens-illustration] button').click();
  await ui.getByText('1 / 2').waitFor();
  await click('hide');
  await page.locator('[data-lens-illustration]').waitFor({state:'detached'});
  await click('close');
  await page.locator('[data-lens-add]').click();
  await page.getByRole('menuitem',{name:'Saved images'}).click();
  await ui.getByText('Show in chat').waitFor();
  await click('activate');
  await click('previous');
  await ui.locator('#moreActions summary').click();
  await click('download');
  await page.waitForFunction(()=>window.downloaded===images[0].id);
  await click('delete');
  await click('delete');
  await page.waitForFunction(()=>images.length===1);
  await click('close');
  await page.locator('[data-lens-illustration] button').click();
  await click('close');
  assert.equal(await page.locator('textarea._chatTextarea_x').inputValue(),'Keep my draft');
  await page.locator('[data-message-id]').evaluate(n=>n.dataset.messageId='27');
  await page.locator('[data-lens-illustration]').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>images.length),1);
});

test('Standalone exact prompts bypass writing, survive refusal, retry saving without recharging, and reopen from +',async t=>{
  const {page,ui,click,menu}=await open(t);
  await menu('Create image');
  await click('manual');
  await ui.locator('#prompt').fill('Fog over the harbor');
  await click('savePrompt');
  await ui.locator('#name').fill('Harbor');
  await click('savePreset');
  await ui.getByText('Preset saved on this device.').waitFor();
  await click('close');
  await menu('Create image');
  await click('manual');
  await ui.locator('#saved').selectOption({label:'Harbor'});
  await page.evaluate(()=>window.fail=true);
  await click('generate');
  await ui.getByText('Generation declined.').waitFor();
  assert.equal(await ui.locator('#prompt').inputValue(),'Fog over the harbor');
  await page.evaluate(()=>{window.fail=false;window.failSave=true;});
  await click('generate');
  await ui.locator('#retrySave').waitFor();
  await page.evaluate(()=>window.failSave=false);
  await click('retrySave');
  await ui.locator('#result[src]').waitFor();
  assert.deepEqual(await page.evaluate(()=>[images[0].anchor,writes.length,renders.length]),['',0,2]);
  await click('close');
  await menu('Saved images');
  await ui.locator('#result[src]').waitFor();
  assert.equal(await page.locator('[data-lens-illustration]').count(),0);
  await page.evaluate(()=>window.hold=true);
  await click('regenerate');
  await ui.locator('#status[data-lens-busy]').waitFor();
  await click('stop');
  await ui.getByText('Canceled.').waitFor();
  assert.equal(await ui.locator('#status[aria-busy]').count(),0);
  assert.equal(await page.evaluate(()=>window.cancelled===renders.at(-1).id && images.length===1),true);
});

test('Create image keeps drafts when assigning a generator, saves and deletes a custom direction, then waits for explicit confirmation',async t=>{
  const {page,ui,click,menu}=await open(t);
  await page.evaluate(()=>localStorage.removeItem('janitor-lens:models:1:chat:123'));
  await menu('Create image');
  await ui.locator('#request').fill('Pale fog over the forest');
  assert.equal(await ui.locator('#generate').isDisabled(),true);
  await click('setup');
  const settings=page.locator('[data-lens-settings]');
  await settings.getByLabel('Image generation connection').selectOption('art');
  await settings.getByLabel('Image generation model').fill('second-model');
  await settings.locator('#models #save').click();
  await settings.getByRole('button',{name:'Close settings'}).click();
  assert.equal(await ui.locator('#request').inputValue(),'Pale fog over the forest');
  await click('editStyle');
  const original=await ui.locator('#template').inputValue();
  await ui.locator('#name').fill('Blue');
  await ui.locator('#template').fill('Blue only');
  await click('savePreset');
  await click('editStyle');
  assert.equal(await ui.locator('#template').inputValue(),'Blue only');
  await click('removePreset');
  await click('removePreset');
  await click('editStyle');
  assert.equal(await ui.locator('#template').inputValue(),original);
  await click('cancelPreset');
  assert.equal(await ui.locator('#sfw').count(),0);
  await click('generate');
  await ui.locator('#prompt').waitFor();
  await click('generate');
  await ui.locator('#result[src]').waitFor();
  const outcome=await page.evaluate(()=>({writer:writes[0].body,item:images[0],total:renders.length}));
  assert.equal(outcome.item.model,'second-model');
  assert.equal(outcome.item.style,'Automatic');
  assert.equal(outcome.item.request,'Pale fog over the forest');
  assert.equal(outcome.total,1);
  assert.doesNotMatch(JSON.stringify(outcome.writer),/family-friendly|weathered map|draft|spoiler/);
  await click('editPrompt');
  await ui.locator('#prompt').fill('Change color to ochre');
  await click('generate');
  await ui.getByText('2 / 2').waitFor();
  assert.deepEqual(await page.evaluate(()=>[writes.length,images[1].prompt]),[1,'Change color to ochre']);
});

test('Selecting prose and choosing a file from the new menu both leave the composer text intact',async t=>{
  const {page,ui,menu,click}=await open(t);
  const event=page.waitForEvent('filechooser');
  await menu('Attach files');
  await (await event).setFiles([]);
  const prose=page.locator('._messageBody_x p');
  await prose.dblclick({position:{x:40,y:8}});
  await page.getByRole('button',{name:'Illustrate selection'}).click();
  await click('generate');
  await ui.locator('#prompt').waitFor();
  const request=await page.evaluate(()=>JSON.parse(writes[0].body.messages[1].content));
  assert.equal(request.story.focus,'weathered');
  await click('close');
  assert.equal(await page.locator('textarea._chatTextarea_x').inputValue(),'Keep my draft');
});

test('Global preferences, custom directions and references reach only the intended requests, including Reinterpret',async t=>{
  const {page,ui,click}=await open(t);
  const settings=page.locator('[data-lens-settings]');
  const panel=settings.locator('#illustrate');
  const library=page.locator('[data-lens-references]');
  const preferences=()=>page.evaluate(()=>window.dispatchEvent(new CustomEvent('lens-show-settings',{detail:'illustrate'})));
  const capture=async (locator,suffix)=>{
    if (process.env.LENS_ART_SHOT) await locator.screenshot({path:process.env.LENS_ART_SHOT+'-'+suffix+'.png'});
  };
  await preferences();
  await panel.locator('#preferred').fill('Analogue snapshots');
  await panel.locator('#avoid').fill('Shiny surfaces');
  await panel.locator('#save').click();
  await panel.getByText('Saved on this device.').waitFor();
  await capture(settings.locator('dialog'),'preferences');
  await panel.locator('#scope').selectOption('custom');
  await panel.locator('#avoid').fill('Specular highlights');
  await panel.locator('summary').click();
  const standard=await panel.locator('#instructions').inputValue();
  assert.match(standard,/You are an art director/);
  await panel.locator('#instructions').fill('Return one concise image prompt.');
  await panel.locator('#save').click();
  await panel.getByText('Saved on this device.').waitFor();
  await panel.locator('#new').click();
  await ui.locator('#name').fill('Blueprint');
  await ui.locator('#template').fill('Reproduce the construction process.');
  await click('savePreset');
  await ui.waitFor({state:'detached'});
  assert.equal(await panel.locator('#presets option:checked').textContent(),'Blueprint');
  await settings.getByRole('button',{name:'Close settings'}).click();
  await illustrate(page);
  await ui.locator('#style').selectOption({label:'Blueprint'});
  await click('generate');
  await ui.locator('#prompt').waitFor();
  await click('generate');
  await ui.locator('#result[src]').waitFor();
  const request=await page.evaluate(()=>writes[0].body.messages);
  assert.equal(request[0].content,'Return one concise image prompt.');
  assert.equal(JSON.parse(request[1].content).avoid,'Specular highlights');
  assert.equal(JSON.parse(request[1].content).preferred,'Analogue snapshots');
  assert.equal(JSON.parse(request[1].content).artDirection,'Reproduce the construction process.');
  await capture(ui.locator('dialog'),'gallery');
  await ui.locator('#moreActions summary').click();
  await click('addLibrary');
  await library.locator('#name').fill('My reference');
  await library.locator('#role').selectOption('Composition');
  await library.locator('#save').click();
  await library.waitFor({state:'detached'});
  await click('reinterpret');
  await ui.getByText('Reinterpret',{exact:true}).first().waitFor();
  assert.equal(await page.evaluate(()=>writes.length),1);
  await click('editStyle');
  await click('presetRefs');
  await library.locator('.photo').click();
  await library.locator('[data-note="0"]').click();
  await library.locator('#chosen input').fill('Preserve the viewpoint.');
  await capture(library.locator('dialog'),'references');
  await library.locator('#apply').click();
  await click('savePreset');
  await ui.locator('#referenceMode').selectOption('both');
  await capture(ui.locator('dialog'),'selected');
  await click('generate');
  await ui.locator('#prompt').waitFor();
  const parts=await page.evaluate(()=>writes[1].body.messages[1].content);
  const data=JSON.parse(parts[0].text);
  assert.equal(data.previousPrompt,'A map on a wooden desk.');
  assert.match(data.story.scene.at(-1).text,/weathered/);
  assert.equal(data.references[0].role,'Composition');
  assert.equal(data.references[0].note,'Preserve the viewpoint.');
  assert.equal(parts[1].image_url.url,await page.evaluate(()=>shared[0].image));
  await click('generate');
  await ui.getByText('2 / 2').waitFor();
  const payload=await page.evaluate(()=>renders[1]);
  assert.deepEqual(payload.references,[parts[1].image_url.url]);
  assert.doesNotMatch(JSON.stringify(payload),/highlights|story|writing-key|viewpoint/);
  await click('regenerate');
  await ui.getByText('3 / 3').waitFor();
  assert.deepEqual(await page.evaluate(()=>[writes.length,renders[2].references]),[2,payload.references]);
  await click('close');
  await page.locator('[data-lens-add]').click();
  await page.getByRole('menuitem',{name:'Create image'}).click();
  await ui.locator('#refList img[src]').waitFor();
  await ui.locator('#referenceMode').selectOption('writer');
  await ui.locator('#request').fill('Lantern');
  await click('generate');
  await ui.locator('#prompt').waitFor();
  await click('generate');
  await ui.locator('#result[src]').waitFor();
  assert.equal(await page.evaluate(()=>renders[3].references),undefined);
  await click('close');
  await preferences();
  assert.equal(await panel.locator('#scope').inputValue(),'custom');
  await panel.locator('#inherit').click();
  await panel.locator('summary').click();
  await panel.locator('#reset').click();
  assert.equal(await panel.locator('#instructions').inputValue(),standard);
  await panel.locator('#save').click();
  await panel.getByText('Saved on this device.').waitFor();
  assert.deepEqual(await page.evaluate(()=>creative),{defaults:{preferred:'Analogue snapshots',avoid:'Shiny surfaces'},instructions:'',custom:null});
});
