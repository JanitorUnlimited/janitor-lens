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
    window.looks={};
    window.creative={defaults:{preferred:'',avoid:''},instructions:'',appearanceInstructions:'',custom:null};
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
        if (action==='readAppearance'||action==='saveAppearance') {
          const ids=data.map(c=>c.role+':'+c.id);
          if (action==='saveAppearance') {
            if (data.some((c,i)=>(looks[ids[i]]??null)!==c.before)) throw 'Stale update';
            data.forEach((c,i)=>looks[ids[i]]=c.text);
          }
          return ids.map(k=>looks[k]??null);
        }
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
    store.chatInfo.character={id:19,name:'Nora',description:'Introduction'};
    looks['character:19']='A green coat.';
    looks['persona:42']='A scarf.';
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
  await panel.locator('#writerSummary').click();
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
  await panel.locator('#writerSummary').click();
  await panel.locator('#reset').click();
  assert.equal(await panel.locator('#instructions').inputValue(),standard);
  await panel.locator('#save').click();
  await panel.getByText('Saved on this device.').waitFor();
  assert.deepEqual(await page.evaluate(()=>creative),{defaults:{preferred:'Analogue snapshots',avoid:'Shiny surfaces'},instructions:'',appearanceInstructions:'',custom:null});
});

// Stand-in for Janitor's browser-side proxy generation pipeline. A live
// chat submission, native proxy call, or write to the real store must fail.
async function installPreparation(page) {
  await page.evaluate(()=>{
    const store=window.story=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    const chat=store.chatInfo.chat;
    Object.assign(chat,{character_id:store.chatInfo.character.id,user_id:'owner',summary:'Test recap'});
    Object.assign(store.userStore,{isAuth:true,profile:{id:'owner',name:'Developer',profile:'Owner description'}});
    config.proxy_global_prompt='My usual long instructions';
    window.preparations=[];
    window.touchedChat=false;
    const live=()=>{window.touchedChat=true;throw new Error('Touched live chat');};
    class Client {
      abort(){window.cancelledPreparation=true;window.releasePreparation?.();}
      async fetchOpenAIProxyGenerate(){live();}
    }
    class Generator {
      constructor(client){this.nineClient=client;}
      async *generate(params){
        preparations.push(params);
        if(window.delay) await new Promise(resolve=>window.releasePreparation=resolve);
        if(window.serverOnly){yield 'Server reply';return;}
        const response=Response.json(window.prepared ?? {messages:[
          {role:'system',content:params.config.open_ai_jailbreak_prompt},
          {role:'system',content:window.botSource},
          {role:'assistant',content:'Example dialogue'},
          {role:'user',content:params.text}
        ],debug:'Debug data',tools:[{name:'not_a_tool'}]});
        const result=await this.nineClient.fetchOpenAIProxyGenerate(response);
        if(result.body) yield await result.text();
      }
    }
    class Generation {
      constructor(){this.chatGenerateInstance=new Generator(new Client());}
      async getStreamingGenerateResponse(mode,attempt,chatId,characterId,messages,text){
        if(this===store.generationStore) live();
        this.chatStore.summaryStore.onChatChanged();
        this.chatStore.summaryStore.clearStaleServerCompact();
        return this.chatGenerateInstance.generate({mode,chatId,characterId,messages,text,
          chat:this.chatStore.chatInfo.chat,config:this.userStore.config,
          profile:this.userStore.profile,personas:this.userPersonaStore.personas});
      }
    }
    store.generationStore=new Generation();
    store.generationStore.chatGenerateInstance.generate=live;
    store.generationStore.chatGenerateInstance.nineClient.abort=live;
    store.summaryStore={onChatChanged:live,clearStaleServerCompact:live};
  });
}

test('Appearance and writer instructions save separately, use the correct model and reset independently',async t=>{
  const {page,ui,click}=await open(t);
  const settings=page.locator('[data-lens-settings]');
  const panel=settings.locator('#illustrate');
  const show=()=>page.evaluate(()=>window.dispatchEvent(new CustomEvent('lens-show-settings',{detail:'illustrate'})));
  const close=()=>settings.getByRole('button',{name:'Close settings'}).click();
  const save=async()=>{
    await panel.locator('#save').click();
    await panel.getByText('Saved on this device.').waitFor();
  };
  await show();
  await panel.locator('#writerHint').waitFor();
  await panel.locator('#appearanceHint').waitFor();
  await panel.locator('#scope').selectOption('custom');
  await panel.locator('#writerSummary').click();
  await panel.locator('#instructions').fill('Write a landscape prompt.');
  await panel.locator('#appearanceSummary').click();
  const appearance=panel.getByRole('textbox',{name:'Appearance instructions'});
  const standard=await appearance.inputValue();
  assert.match(standard,/^Write a visual description/);
  await appearance.fill('Describe facial features.');
  await save();
  await close();
  assert.deepEqual(await page.evaluate(()=>[creative.custom,writes,renders]),[null,[],[]]);
  await page.evaluate(()=>{
    const store=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    store.chatInfo.character={id:7,name:'Sam',allow_proxy:true};
    store.chatInfo.personas=[{id:2,name:'Lee',description:'Blond hair'}];
    store.chatInfo.chat.persona_id=2;
    window.botSource='Green eyes';
    window.reply='{{char}}:\nGreen eyes.\n\n{{user}}:\nBlond hair.';
  });
  await installPreparation(page);
  await illustrate(page);
  await click('cardNames');
  await ui.locator('#cards input').first().check();
  await ui.locator('#cards input').last().check();
  await click('generate');
  await ui.locator('.lookText').first().waitFor();
  assert.match(await page.evaluate(()=>writes[0].body.messages[0].content),/^Describe facial features\.\n\nFor routing,.*\{\{char\}\}: \{\{user\}\}:/);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(preparations)),/Describe facial features|landscape prompt/);
  await page.evaluate(()=>window.reply='Light hair.');
  await ui.locator('.look').last().getByRole('button',{name:'Regenerate'}).click();
  await ui.locator('.look textarea').waitFor();
  assert.equal(await page.evaluate(()=>writes[1].body.messages[0].content),'Describe facial features.');
  await ui.locator('.look').last().getByRole('button',{name:'Cancel'}).click();
  await click('generate');
  await ui.locator('#prompt').waitFor();
  assert.equal(await page.evaluate(()=>writes[2].body.messages[0].content),'Write a landscape prompt.');
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(writes[2])),/Describe facial features/);
  await click('close');
  await show();
  await panel.locator('#appearanceSummary').click();
  assert.equal(await appearance.inputValue(),'Describe facial features.');
  await panel.locator('#resetAppearance').click();
  assert.equal(await appearance.inputValue(),standard);
  await save();
  assert.deepEqual(await page.evaluate(()=>[creative.instructions,creative.appearanceInstructions,looks,renders]),
    ['Write a landscape prompt.','',{'character:7':'Green eyes.','persona:2':'Blond hair.'},[]]);
});

test('Illustrate separates a multi-character bot from its persona, edits and refreshes the two caches independently',async t=>{
  const {page,ui,click}=await open(t);
  await page.setViewportSize({width:340,height:705});
  await page.evaluate(()=>{
    const store=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    store.chatInfo.character={id:7,name:'Assistant',show_definition:false,allow_proxy:true,bio:'Public advertising'};
    store.chatInfo.personas=[{id:7,name:'Developer',description:'Private biography and green eyes'}];
    store.chatInfo.chat.persona_id=7;
    store.messagesStore={messages:[{id:25,persona_id:7}]};
    window.botSource='A very long profile '.repeat(4000)+'two knights';
    window.reply='{{char}}:\nA tall knight.\n\nA short knight.\n\n{{user}}:\nA green-eyed cat.';
  });
  await installPreparation(page);
  const requests=[];
  page.on('request',req=>requests.push(req.url()));
  const cards=ui.locator('.look');
  const role=(i,action)=>cards.nth(i).getByRole('button',{name:action,exact:true});
  await illustrate(page);
  await click('cardNames');
  assert.deepEqual(requests,[]);
  assert.deepEqual(await page.evaluate(()=>[preparations,writes,renders]),[[],[],[]]);
  await cards.first().getByRole('checkbox').check();
  await cards.last().getByRole('checkbox').check();
  assert.equal(await ui.locator('#generate').textContent(),'Describe appearance');
  assert.equal(await page.evaluate(()=>writes.length),0);
  assert.doesNotMatch(await ui.locator('#cards').textContent(),/Private biography|Custom prompt|very long/);
  await click('generate');
  await role(0,'Regenerate').waitFor();
  assert.equal(await ui.locator('#generate').textContent(),'Write prompt');
  assert.deepEqual(await page.evaluate(()=>looks),{'character:7':'A tall knight.\n\nA short knight.','persona:7':'A green-eyed cat.'});
  const prep=await page.evaluate(()=>preparations);
  assert.equal(prep.length,1);
  assert.deepEqual(prep[0].messages,[{
    chat_id:123,character_id:7,is_main:true,is_bot:false,message:prep[0].text
  }]);
  assert.deepEqual(prep[0].personas,[]);
  assert.equal(prep[0].chat.summary,'');
  assert.equal(prep[0].chatId,123);
  assert.equal(prep[0].characterId,7);
  assert.doesNotMatch(JSON.stringify(prep),/Test recap|weathered map|usual long|Owner description|writer-key|Private biography/);
  assert.deepEqual(await page.evaluate(()=>[story.chatInfo.chat.summary,touchedChat]),['Test recap',false]);
  assert.equal(await page.locator('._chatTextarea_x').inputValue(),'Keep my draft');
  assert.equal(await page.evaluate(()=>writes.length),1);
  assert.match(await page.evaluate(()=>writes[0].body.messages[0].content),/^Write a visual description/);
  assert.ok(await page.evaluate(()=>writes[0].body.messages[1].content==='{{char}}: '+botSource+'\n\n{{user}}: Private biography and green eyes'));
  assert.ok(await ui.locator('#content').evaluate(n=>n.scrollWidth<=n.clientWidth));
  if (process.env.LENS_ART_SHOT) await page.screenshot({path:process.env.LENS_ART_SHOT+'-looks.png'});
  await role(0,'Edit').click();
  await cards.first().locator('textarea').fill('Knight A.\n\nKnight B.');
  await role(0,'Save').click();
  await page.evaluate(()=>{
    document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore.chatInfo.personas[0].description='New green fur';
    window.reply='A green cat.';
  });
  await role(1,'Regenerate').click();
  await cards.last().locator('textarea').waitFor();
  assert.equal(await page.evaluate(()=>writes[1].body.messages[1].content),'{{user}}: New green fur');
  assert.equal(await page.evaluate(()=>looks['persona:7']),'A green-eyed cat.');
  await role(1,'Save').click();
  await cards.last().getByText('A green cat.').waitFor();
  await click('close');
  await illustrate(page);
  await click('cardNames');
  await cards.first().getByText(/Knight A/).waitFor();
  await page.evaluate(()=>window.reply='Final prompt.');
  await click('generate');
  await ui.locator('#prompt').waitFor();
  assert.deepEqual(await page.evaluate(()=>[writes.length,renders.length]),[3,0]);
  const sent=await page.evaluate(()=>JSON.parse(writes[2].body.messages[1].content));
  assert.deepEqual(sent.story.characters,[
    {role:'character',name:'Assistant',description:'Knight A.\n\nKnight B.'},
    {role:'persona',name:'Developer',description:'A green cat.'}
  ]);
  assert.doesNotMatch(JSON.stringify(sent),/green fur|biography|advertising|profile|Custom prompt/);
});

test('Appearance never guesses ambiguous groups, saves errors or sends a deselected role',async t=>{
  const {page,ui,click}=await open(t);
  await page.evaluate(()=>{
    const store=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    store.chatInfo.character={id:15,name:'Crew',allow_proxy:true};
    window.botSource='Two people. Internal instructions.';
    store.chatInfo.personas=[{id:5,name:'Fox',description:'White hair'}];
    store.messagesStore={messages:[{id:25,persona_id:5}]};
    window.reply='One.\n\nTwo.\n\nThree.';
  });
  await installPreparation(page);
  await illustrate(page);
  await click('cardNames');
  const boxes=ui.locator('#cards input');
  await boxes.first().check();
  await boxes.last().check();
  await click('generate');
  await ui.locator('#status.error').waitFor();
  assert.deepEqual(await page.evaluate(()=>looks),{});
  await boxes.last().uncheck();
  await page.evaluate(()=>window.reply='Error: bad response');
  await click('generate');
  await ui.locator('#status.error').waitFor();
  assert.deepEqual(await page.evaluate(()=>looks),{});
  await page.evaluate(()=>window.reply='One.\n\nTwo.');
  await click('generate');
  await ui.locator('.lookText').waitFor();
  assert.deepEqual(await page.evaluate(()=>looks),{'character:15':'One.\n\nTwo.'});
  assert.equal(await page.evaluate(()=>writes.at(-1).body.messages[1].content),'{{char}}: Two people. Internal instructions.');
  await ui.locator('.look').first().getByRole('button',{name:'Edit'}).click();
  await ui.locator('.look').first().getByRole('button',{name:'Clear'}).click();
  await ui.locator('.lookText').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>looks['character:15']),null);
  assert.equal(await page.evaluate(()=>renders.length),0);
});

test('Appearance uses only the verified chat route and only reviewed text reaches a separate prompt model',async t=>{
  const {page,ui,click}=await open(t);
  await page.evaluate(async()=>{
    const store=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    store.chatInfo.character={id:20,name:'Sam',show_definition:false,allow_proxy:true};
    store.chatInfo.personas=[{id:42,name:'Noel',description:'Raw persona'}];
    store.messagesStore={messages:[{id:25,persona_id:42}]};
    const key='janitor-lens:models:1:chat:123';
    const settings=JSON.parse(localStorage.getItem(key));
    settings.prompt={id:'chat',origin:'https://writer.test',model:'other-writer'};
    localStorage.setItem(key,JSON.stringify(settings));
    window.botSource='Mixed author instructions and physical traits.';
    window.reply='A tall traveler.';
  });
  await installPreparation(page);
  await illustrate(page);
  await click('cardNames');
  await ui.locator('#cards input').first().check();
  await click('generate');
  await ui.locator('.lookText').waitFor();
  const first=await page.evaluate(()=>writes[0].body);
  assert.equal(first.model,'story');
  assert.equal(first.messages[1].content,'{{char}}: Mixed author instructions and physical traits.');
  await click('generate');
  await ui.locator('#prompt').waitFor();
  const second=await page.evaluate(()=>writes[1].body);
  assert.equal(second.model,'other-writer');
  assert.deepEqual(JSON.parse(second.messages[1].content).story.characters,[{role:'character',name:'Sam',description:'A tall traveler.'}]);
  assert.doesNotMatch(JSON.stringify(second),/Mixed author|Raw persona|Memory: old/);
  assert.equal(await page.evaluate(()=>renders.length),0);
});

test('Default persona with a sparse chat record loads from Janitor only when expanded, historical use is opt-in',async t=>{
  const {page,ui,click}=await open(t,true);
  await page.evaluate(()=>{
    const store=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    store.chatInfo.character={id:77,name:'Assistant',show_definition:false,allow_proxy:true};
    store.chatInfo.personas=[{id:2,name:'Developer',is_default:true,appearance:null}];
    window.profileReads=0;
    store.userPersonaStore={personas:[],async getPersonas(){
      profileReads++;
      this.personas=[{id:1,name:'Developer',appearance:'Wrong account character'},
        {id:2,name:'Developer',appearance:'Mauve stripes'}];
    }};
    window.reply='A purple cat.';
  });
  await illustrate(page);
  await ui.getByText('Character appearance · Assistant, Developer').waitFor();
  assert.equal(await page.evaluate(()=>profileReads),0);
  await click('cardNames');
  await ui.locator('#cards input').last().check();
  await click('generate');
  await ui.locator('.lookText').waitFor();
  assert.deepEqual(await page.evaluate(()=>[profileReads,writes[0].body.messages[1].content]),[1,'{{user}}: Mauve stripes']);
  await click('close');
  await illustrate(page,'21');
  await click('cardNames');
  await ui.getByText('Current persona · Developer').waitFor();
  assert.equal(await ui.locator('#cards input').last().isChecked(),false);
  await click('generate');
  await ui.locator('#prompt').waitFor();
  assert.deepEqual(await page.evaluate(()=>JSON.parse(writes[1].body.messages[1].content).story.characters),[]);
});

test('Default persona comes from the signed-in owner without opening Edit Persona or preparing a character',async t=>{
  const {page,ui,click}=await open(t);
  await page.evaluate(()=>{
    const store=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    store.chatInfo.character={id:77,name:'Assistant',show_definition:false,allow_proxy:true};
    store.chatInfo.personas=[{id:2,name:'Developer',is_default:true,appearance:null}];
    window.reply='A purple cat.';
  });
  await installPreparation(page);
  await illustrate(page);
  await click('cardNames');
  await ui.locator('#cards input').last().check();
  await click('generate');
  await ui.locator('.lookText').waitFor();
  assert.equal(await page.evaluate(()=>writes[0].body.messages[1].content),'{{user}}: Owner description');
  assert.deepEqual(await page.evaluate(()=>[looks,preparations]),[{'persona:2':'A purple cat.'},[]]);
});

test('Regenerate reads the updated Janitor profile, independently of selection, with a review before saving',async t=>{
  const {page,ui,click}=await open(t,true);
  await page.evaluate(()=>{
    const store=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    store.chatInfo.character={id:77,name:'Assistant',allow_proxy:true};
    store.chatInfo.personas=[{id:2,name:'Developer',is_default:true,appearance:'Old text in chat'}];
    store.userPersonaStore={personas:[{id:2,appearance:'Old entry in list'}]};
    looks['character:77']='A machine.';
    looks['persona:2']='A knight.';
  });
  await installPreparation(page);
  await page.evaluate(()=>{
    window.refreshes=[];
    window.fresh={id:'owner',profile:'New black coat',config:{secret:'Other settings'}};
    story.userStore.profile.profile='';
    story.userStore.endpoints={api:{profile:{my:async (_,options)=>{
      refreshes.push(options);
      return fresh;
    }}}};
    window.reply='A black cat.';
  });
  await illustrate(page);
  await click('cardNames');
  const card=ui.locator('.look').last();
  const button=name=>card.getByRole('button',{name,exact:true});
  const box=card.getByRole('checkbox');
  // The old reply has no persona ID. The current persona is explicitly optional.
  await card.getByText('A knight.').waitFor();
  assert.equal(await box.isChecked(),false);
  await box.check();
  assert.deepEqual(await page.evaluate(()=>[refreshes,preparations,writes]),[[],[],[]]);
  await button('Regenerate').click();
  await card.locator('textarea').waitFor();
  assert.deepEqual(await page.evaluate(()=>refreshes),[{cached:false,expectedAuthUserId:'owner'}]);
  assert.deepEqual(await page.evaluate(()=>writes.map(w=>w.body.messages[1].content)),['{{user}}: New black coat']);
  assert.deepEqual(await page.evaluate(()=>looks),{'character:77':'A machine.','persona:2':'A knight.'});
  await button('Cancel').click();
  await box.uncheck();
  await button('Regenerate').click();
  await button('Save').click();
  await card.getByText('A black cat.').waitFor();
  assert.equal(await box.isChecked(),false);
  assert.deepEqual(await page.evaluate(()=>looks),{'character:77':'A machine.','persona:2':'A black cat.'});
  await page.evaluate(()=>window.fresh={id:'another owner',profile:'Wrong persona'});
  await button('Regenerate').click();
  await ui.locator('#status.error').waitFor();
  assert.deepEqual(await page.evaluate(()=>[writes.length,preparations.length,renders.length]),[2,0,0]);
  assert.equal(await page.evaluate(()=>looks['persona:2']),'A black cat.');
});

test('Clearing a persona after a Janitor edit keeps Regenerate available without redoing the character',async t=>{
  const {page,ui,click}=await open(t,true);
  await page.evaluate(()=>{
    const store=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    store.chatInfo.character={id:77,name:'Assistant',allow_proxy:true};
    store.chatInfo.personas=[{id:2,name:'Developer',is_default:true,appearance:'Stale profile text'}];
    looks['character:77']='A machine.';
    looks['persona:2']='A knight.';
  });
  await installPreparation(page);
  await page.evaluate(()=>{
    story.userStore.profile.profile='Revised profile text';
    window.reply='A cat in chainmail.';
  });
  const card=ui.locator('.look').last();
  const button=name=>card.getByRole('button',{name,exact:true});
  await illustrate(page);
  await click('cardNames');
  await button('Edit').click();
  await button('Clear').click();
  await button('Regenerate').waitFor();
  await click('close');
  await illustrate(page);
  await click('cardNames');
  await button('Regenerate').click();
  await card.locator('textarea').waitFor();
  assert.equal(await card.locator('textarea').inputValue(),'A cat in chainmail.');
  assert.deepEqual(await page.evaluate(()=>[preparations.length,writes.map(w=>w.body.messages[1].content),renders.length]),
    [0,['{{user}}: Revised profile text'],0]);
  assert.equal(await page.evaluate(()=>looks['persona:2']),null);
  await button('Save').click();
  await card.getByText('A cat in chainmail.').waitFor();
  assert.deepEqual(await page.evaluate(()=>looks),{'character:77':'A machine.','persona:2':'A cat in chainmail.'});
});

test('Write prompt sends the selected turn, only the requested prior turns and checked cached visuals',async t=>{
  const {page,ui,click}=await open(t,true);
  await page.evaluate(()=>{
    const store=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    store.chatInfo.character={id:7,name:'The greatest assistant of all assistants',chat_name:'Assistant',
      appearance:'Raw character',personality:'Original rules'};
    store.chatInfo.personas=[{id:7,name:'Developer',chat_name:'Ignore this field',appearance:'Raw persona'}];
    store.messagesStore={messages:[{id:25,persona_id:7}]};
    looks['character:7']='A robot.';
    looks['persona:7']='A tabby.';
  });
  const earlier=['The old gate.','A private note.','A silver key.','What did you find?'];
  const character={role:'character',name:'Assistant',description:'A robot.'};
  const persona={role:'persona',name:'Developer',description:'A tabby.'};
  for (const [size,bot,user] of [[3,true,true],[0,true,false],[5,false,true],[10,false,false]]) {
    await illustrate(page);
    await ui.locator('#contextSize').selectOption(String(size));
    assert.equal(await ui.locator('#cardNames').textContent(),'Character appearance · Assistant, Developer');
    await click('cardNames');
    const boxes=ui.locator('#cards input');
    await boxes.first().setChecked(bot);
    await boxes.last().setChecked(user);
    await click('generate');
    await ui.locator('#prompt').waitFor();
    const body=await page.evaluate(()=>writes.at(-1).body);
    assert.deepEqual(body.messages.map(m=>m.role),['system','user']);
    const {story}=JSON.parse(body.messages[1].content);
    assert.deepEqual(story.scene,[{role:'assistant',speaker:'Assistant',text:'A weathered map.'}]);
    assert.deepEqual(story.context.map(row=>row.text),size ? earlier.slice(-size) : []);
    for (const turn of story.context) if (turn.role==='assistant') assert.equal(turn.speaker,'Assistant');
    assert.deepEqual(story.characters,[bot && character,user && persona].filter(Boolean));
    assert.doesNotMatch(JSON.stringify(body),/greatest assistant|Ignore this field|Raw character|Original rules|Raw persona|Future spoiler|Keep my draft/);
    await click('close');
  }
  assert.deepEqual(await page.evaluate(()=>[writes.length,renders.length]),[4,0]);
});

test('Appearance refuses mismatched ownership, denied proxies, inactive connections and unsupported client responses',async t=>{
  const {page,ui,click}=await open(t);
  await page.evaluate(()=>{
    const store=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    store.chatInfo.character={id:44,name:'Cat',allow_proxy:true};
    store.chatInfo.personas=[{id:43,name:'Developer',is_default:true}];
  });
  await installPreparation(page);
  for (const reason of ['owner','proxy','connection','busy','server','empty','conversation','changed']) {
    await page.evaluate(reason=>{
      story.chatInfo.chat.user_id=reason==='owner'?'other':'owner';
      story.chatInfo.character.allow_proxy=reason!=='proxy';
      config.open_ai_mode=reason==='connection'?'other':'proxy';
      story.generationStore.isGenerationProcessing=reason==='busy';
      window.serverOnly=reason==='server';
      window.prepared=reason==='conversation'?{messages:[{role:'user',content:'Never send'}]}:{};
      window.delay=reason==='changed';
    },reason);
    await illustrate(page);
    if (reason==='connection') await click('describe');
    await click('cardNames');
    const boxes=ui.locator('#cards input');
    if (['owner','proxy','connection'].includes(reason)) {
      await boxes.first().waitFor();
      assert.equal(await boxes.first().isDisabled(),true,reason);
      if (reason==='owner') assert.equal(await boxes.last().isDisabled(),true);
    } else {
      await boxes.first().check();
      await click('generate');
      if(reason==='changed') {
        await page.waitForFunction(()=>window.releasePreparation);
        await page.evaluate(()=>{story.chatInfo.character.id=45;releasePreparation();});
      }
      await ui.locator('#status.error').waitFor();
    }
    await click('close');
    assert.deepEqual(await page.evaluate(()=>[writes,renders,looks,touchedChat]),[[],[],{},false],reason);
  }
  assert.equal(await page.evaluate(()=>preparations.length),4);
});

test('Stopping appearance preparation leaves the original client and all caches untouched',async t=>{
  const {page,ui,click}=await open(t);
  await page.evaluate(()=>{
    const store=document.querySelector('textarea').__reactFiber$test.memoizedProps.chatStore;
    store.chatInfo.character={id:44,name:'Cat',allow_proxy:true};
    window.botSource='Brown cat';
    window.delay=true;
  });
  await installPreparation(page);
  await illustrate(page);
  await click('cardNames');
  await ui.locator('#cards input').first().check();
  await click('generate');
  await page.waitForFunction(()=>window.releasePreparation);
  await click('stop');
  await ui.getByText('Canceled.').waitFor();
  assert.deepEqual(await page.evaluate(()=>[writes,renders,looks,touchedChat,cancelledPreparation]),[[],[],{},false,true]);
});
