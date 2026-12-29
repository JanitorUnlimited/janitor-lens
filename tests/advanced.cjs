const assert = require('node:assert/strict');
const {test} = require('node:test');
const {integration} = require('./fixtures/integration.cjs');
const {resolve} = require('node:path');
const engine = require('./support/browser.cjs');

test('assembled app keeps advanced controls and one-shot context local to the intended generation', async t=>{
  const browser = await engine.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:840,height:680}});
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on('pageerror',e=>{errors.push(e.message); console.error(e.message);});
  await page.addInitScript({content:integration()});
  await page.addInitScript(()=>{
    window.forwarded = [];
    const invoke = async (command,args)=>{
      if (command === 'provider_matches') return true;
      if (command === 'lens_interface') return {theme:'dark'};
      if (command === 'lens_fetch') {
        forwarded.push({body:JSON.parse(args.body),size:args.imageSize});
        args.channel.send({status:200,contentType:'text/event-stream'});
        args.channel.send({done:true});
      }
    };
    window.__TAURI_INTERNALS__ = {invoke};
    window.__TAURI__ = {core:{invoke,Channel:class{constructor(f){this.send=f;}}}};
  });
  const image = i=>'{{image:a01112ea-f736-434a-9e7d-a991421f541'+i+'}}';
  const chat = {chat:{id:123,context_size:80640,history_tokens:4000},chatMessages:[
    {id:1,is_bot:false,message:'Remember '+image(1)},
    {id:2,is_bot:true,message:'A private word'},
    {id:3,is_bot:false,message:'Another '+image(2)},
  ]};
  await page.route('**/*',route=>{
    if (!route.request().isNavigationRequest()) {
      if (route.request().method()==='PATCH') return route.fulfill({status:204});
      return route.fulfill({json:chat});
    }
    return route.fulfill({contentType:'text/html',body:`<meta charset="utf-8"><title>Assistant</title>
      <style>
        body {background:#212121;color:#eee;font:14px system-ui}
        ._chatInputInner_x {position:fixed;bottom:15px;left:15px;right:15px;background:#303030;border-radius:12px;padding:12px}
        ._chatInputInner_x textarea {background:transparent;color:inherit;border:0;width:100%}
        ._controlsLeft_x,._controlsRight_x {display:flex;align-items:center;gap:4px}
        ._controlsLeft_x {float:left} ._controlsRight_x {float:right}
      </style><div id="root">
      <section class="_panel_test"><div class="_header_test">
        <button>Settings</button><button>Memory</button><button>Customize</button>
      </div></section>
      <div role="tablist"><button>Settings</button><button>Chat Memory</button><button>Customize</button></div>
      <div role="menu"><button>Settings</button><button>Chat Memory</button><button>Customize</button></div>
      <main class="_messagesMain_x">
        <li class="_messageDisplayWrapper_x" id="greeting">
          <div class="_messageContent_x">Remember<button title="More" aria-label="More actions">…</button></div>
        </li>
        <li class="_messageDisplayWrapper_x" id="reply">
          <div class="_messageControls_x"><div class="_controlPanel_x"><button title="Edit">Edit</button></div></div>
          <div class="_messageContent_x">A private word
            <div class="_menuTrigger_x" role="button" aria-haspopup="true">
              <button id="actions" title="More" aria-label="More actions">…</button>
            </div>
          </div>
        </li>
        <button id="native" aria-label="Continue generating">»</button>
      </main>
      <div class="_chatInputInner_x"><textarea class="_chatTextarea_x">Draft</textarea>
        <div class="_controlsLeft_x"><span>Developer</span></div><div class="_controlsRight_x"><button aria-label="Send">Send</button></div>
      </div></div>`});
  });
  await page.goto('https://janitorai.com/chats/123');
  await page.locator('#greeting ._messageContent_x').evaluate((node,id)=>{
    const el=document.createElement('img');
    el.dataset.lensAttachment='';
    el.dataset.lensId=id;
    el.alt='Attachment preview';
    el.style.cssText='width:60px;height:60px';
    node.prepend(el);
  },image(1).slice(8,-2));
  await page.evaluate(async ()=>{
    await (await fetch('/hampter/chats/123')).text();
    // The menu is a separate portal. The greeting has neither Edit nor Fork.
    for (const [i,li] of [...document.querySelectorAll('li')].entries()) {
      li.__reactFiber$test = {return:{memoizedProps:{message:{id:i+1}}}};
      const more = li.querySelector('[title=More]');
      more.onclick = ()=>{
        const opened = more.getAttribute('aria-expanded') === 'true';
        more.setAttribute('aria-expanded',String(!opened));
        document.querySelector('._menuList_x')?.remove();
        if (opened) return;
        const item = label=>'<button class="_menuItem_x"><span class="_menuItemIcon_x"></span><span class="_menuItemContent_x">'+label+'</span></button>';
        document.body.insertAdjacentHTML('beforeend','<div class="_menuList_x _compact_x">'+
          item('Copy message')+(i ? item('Fork into new chat') : '')+'</div>');
      };
    }
    window.dispatchEvent(new Event('lens-history-changed'));
  });
  const badge = page.locator('#reply [data-lens-pin]');
  const pin = page.locator('[data-lens-option-chat=pin]');
  const exclude = page.locator('[data-lens-option-chat=exclude]');
  assert.equal(await badge.count(),0);
  await page.locator('#actions').click();
  assert.deepEqual(await page.locator('._menuList_x button').allTextContents(),
    ['Copy message','Pin to context','Exclude from context','Fork into new chat']);
  await pin.click();
  assert.equal(await badge.getAttribute('aria-label'),'Pinned to context');
  assert.equal(await page.locator('._controlPanel_x button').count(),1);
  await page.locator('#greeting [title=More]').click();
  assert.equal(await page.locator('[data-lens-option-chat=files]').count(),1);
  await exclude.click();
  assert.ok(await badge.isVisible());
  const folded=page.locator('#greeting [data-lens-fold]');
  assert.ok(await folded.isVisible());
  assert.ok(await page.locator('#greeting [title=More]').isHidden());
  await folded.getByRole('button',{name:'Excluded from context'}).click();
  const preview=page.locator('#greeting [data-lens-attachment]');
  assert.ok(await preview.isVisible());
  assert.equal(await preview.getAttribute('data-lens-omitted'),'');
  assert.equal(await page.locator('#greeting [data-lens-omission]').count(),0);
  await page.locator('#greeting [title=More]').click();
  assert.equal(await exclude.textContent(),'Include in context');
  await exclude.click();
  assert.equal(await folded.count(),0);
  await page.locator('#actions').click();
  assert.equal(await pin.textContent(),'Unpin from context');
  assert.equal(await page.locator('[data-lens-option-chat=files]').count(),0);
  assert.equal(await exclude.textContent(),'Exclude from context');
  await exclude.click();
  assert.equal(await badge.count(),0);
  assert.doesNotMatch(await page.locator('#reply').textContent(),/Excluded from context/);
  await page.locator('#reply [data-lens-fold]').getByRole('button',{name:'Include in context'}).click();
  assert.equal(await page.locator('#reply [data-lens-fold]').count(),0);
  await page.locator('#actions').click();
  await exclude.click();
  assert.equal(await page.locator('._menuList_x').count(),0);
  assert.equal(await page.locator('._panel_test [data-lens-option-chat], [role=tablist] [data-lens-option-chat]').count(),0);
  assert.equal(await page.locator('._panel_test [data-lens-menu-extended]').count(),0);
  assert.equal(await page.locator('[data-lens-option-chat=advanced]').count(),0);
  await page.getByRole('button',{name:'Lens Settings'}).click();
  const panel = page.locator('[data-lens-advanced]');
  await panel.getByRole('button',{name:'Context',exact:true}).click();
  await panel.locator('#size').selectOption('1024');
  await panel.locator('#recent').press('Home');
  if (process.env.LENS_SETTINGS_SHOT) await page.screenshot({path:process.env.LENS_SETTINGS_SHOT});
  assert.equal(await panel.locator('[role=switch]:visible,#find,#continue').count(),0);
  await panel.locator('#close').click();
  const tools = page.locator('[data-lens-toolkit]');
  const popover = page.locator('[data-lens-toolkit-panel]');
  await tools.click();
  const avatar = popover.getByRole('switch',{name:'Character avatar'});
  await avatar.check();
  if (process.env.LENS_TOOLKIT_SHOT) {
    await page.locator('[data-lens-meter]').hover();
    await page.screenshot({path:process.env.LENS_TOOLKIT_SHOT});
  }
  await page.keyboard.press('Escape');
  assert.equal(await tools.getAttribute('aria-expanded'),'false');
  await tools.click();
  assert.equal(await avatar.isChecked(),true);
  await avatar.uncheck();
  await popover.getByText('Search chat').click();
  assert.equal(await tools.getAttribute('aria-expanded'),'false');
  await panel.locator('#query').fill('remember');
  await panel.locator('.omit').click();
  await page.locator('#greeting [data-lens-omission]').waitFor({state:'attached'});
  assert.equal(await preview.getAttribute('data-lens-omitted'),'');
  assert.equal(await page.locator('#greeting [data-lens-fold]').count(),0);
  await panel.locator('.asset').click();
  await page.locator('#greeting [data-lens-omission]').waitFor({state:'detached'});
  assert.equal(await preview.getAttribute('data-lens-omitted'),null);
  await panel.locator('#close').click();
  const turns = [{role:'system',content:'Original'}, {role:'assistant',content:'A private word'},
    {role:'user',content:'Another '+image(2)},{role:'assistant',content:'Hello'}];
  await page.evaluate(turns=>{
    window.generate = messages=>fetch('https://api.rout.my/v1/chat/completions',{method:'POST',body:JSON.stringify({messages})});
    document.querySelector('#native').onclick=()=>generate(turns);
  },turns);
  await page.locator('#native').click();
  assert.equal(await page.evaluate(()=>forwarded.length),0);
  await page.locator('[data-lens-directions]').getByText('Next action').click();
  await page.waitForFunction(()=>forwarded.length===1);
  const first = await page.evaluate(()=>forwarded[0]);
  assert.equal(first.size,1024);
  const output = first.body.messages;
  assert.match(output[0].content,/^Original[\s\S]+one meaningful action/);
  assert.deepEqual(output.slice(1),[
    {role:'user',content:'[Pinned attachment]\n'+image(1)},
    {role:'user',content:'Another [Earlier image omitted]'},
    {role:'assistant',content:'Hello'}]);
  await page.locator('[data-lens-meter]').click();
  assert.equal(await panel.locator('dialog').isVisible(),false);
  await page.locator('textarea').focus();
  await page.keyboard.press('Meta+f');
  await panel.locator('#query').waitFor();
  await panel.locator('#query').fill('keep this query');
  await page.evaluate(()=>window.dispatchEvent(new Event('lens-search-chat')));
  assert.equal(await panel.locator('#query').inputValue(),'keep this query');
  await panel.locator('#close').click();
  await page.evaluate(()=>window.dispatchEvent(new KeyboardEvent('keydown',{metaKey:true,code:'KeyF',key:'а'})));
  await panel.locator('#query').waitFor();
  await panel.locator('#close').click();
  await page.evaluate(()=>window.dispatchEvent(new Event('lens-search-chat')));
  await panel.locator('#query').waitFor();
  await panel.locator('#query').fill('remember');
  await panel.getByText('Pin to context',{exact:true}).click();
  await panel.locator('#close').click();
  assert.equal(await page.locator('#greeting [data-lens-pin]').getAttribute('aria-label'),'Pinned to context');
  const second=await page.evaluate(async ({turns,last})=>{
    await fetch('/hampter/chats/123/messages/1',{method:'PATCH',body:JSON.stringify({message:'Saved edit'})});
    await generate([...turns,{role:'user',content:last}]);
    return forwarded.at(-1).body.messages;
  },{turns,last:image(3)});
  assert.equal(second[0].content,'Original');
  assert.equal(second[1].content,'Saved edit');
  assert.equal(second.at(-1).content,image(3));
  assert.equal(await page.locator('.'+'_chatTextarea_x').inputValue(),'Draft');
  const other=await page.evaluate(async turns=>{
    history.pushState({},'','/chats/456');
    await generate(turns);
    return [forwarded.at(-1).body.messages,JSON.stringify(localStorage)];
  },turns);
  assert.deepEqual(other[0],turns);
  assert.doesNotMatch(other[1],/Saved edit|Remember|A private word/);
  await tools.click();
  await avatar.check();
  await page.evaluate(()=>history.pushState({},'','/chats/123'));
  assert.equal(await tools.getAttribute('aria-expanded'),'false');
  await tools.click();
  assert.equal(await avatar.isChecked(),false);
  await page.locator('textarea').click();
  assert.equal(await tools.getAttribute('aria-expanded'),'false');
  assert.deepEqual(errors,[]);
});

test('story updates opt in per chat and message inspection renders only the selected delta as text',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:360,height:640}});
  page.setDefaultTimeout(2500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.evaluate(()=>{
    const root=document.body.attachShadow({mode:'open'});
    root.innerHTML='<dialog open><div id="tracking"></div></dialog>';
    let chat='a';
    const settings=new Map();
    window.lensAttachmentChat=()=>({id:chat});
    window.lensTrackers={
      settings:()=>structuredClone(settings.get(chat) || {enabled:false,fields:[],display:'bar'}),
      configure:async value=>settings.set(chat,value),
      storyChanges:row=>row.changes,
      values:row=>row.changes.length ? {story:{}} : null
    };
    window.lensHistory={messageSelector:'[data-message-id]'};
    window.lensInventoryUI=()=>({});
    window.lensAdvanced={installTrackers:create=>{
      const {render}=create({
        get:id=>root.getElementById(id),icon:()=>'',dialog:root.querySelector('dialog')
      });
      window.choose=id=>{chat=id;render('settings');};
      window.inspect=changes=>render('values',{changes});
      choose(chat);
    }};
  });
  await page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/trackerUI.js')});
  const enabled=page.locator('#trackingEnabled');
  const story=page.getByRole('checkbox',{name:'Story updates'});
  assert.equal(await story.count(),0);
  await enabled.check();
  assert.equal(await story.isChecked(),false);
  await story.check();
  assert.equal(await page.evaluate(()=>lensTrackers.settings().story),true);
  await enabled.uncheck();
  assert.equal(await story.count(),0);
  await page.evaluate(()=>choose('b'));
  await enabled.check();
  assert.equal(await story.isChecked(),false);
  await page.evaluate(()=>choose('a'));
  await enabled.check();
  assert.equal(await story.isChecked(),true);
  const changes=['New task · <b>Find water</b>','Alice → Bob · friends'];
  await page.evaluate(list=>inspect(list),changes);
  assert.deepEqual(await page.locator('#storyChanges li').allTextContents(),changes);
  assert.equal(await page.locator('#storyChanges b').count(),0);
  assert.equal(await page.locator('#saveValues').count(),0);
  await page.evaluate(()=>inspect([]));
  assert.equal(await page.locator('#storyChanges').count(),0);
  assert.deepEqual(errors,[]);
});
