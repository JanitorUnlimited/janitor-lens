const assert = require('node:assert/strict');
const {test} = require('node:test');
const {integration} = require('./fixtures/integration.cjs');
const {resolve} = require('node:path');
const engine = require('./support/browser.cjs');

function pageHTML() {
  const turn = (id,name,body)=>`<div data-index="${id}" style="width:100%">
    <li data-message-id="${id}" class="_messageDisplayWrapper_x">
      <div class="_messageControls_x"><div class="_controlPanel_x"><button title="Edit">✎</button></div></div>
      <div class="_messageContent_x">
        <div class="_messageAvatarContainer_x"><div class="_messageAvatarImage_x"></div></div>
        <div class="_messageBody_x">
          <div class="_messageNameContainerEditing_x"><b>${name}</b></div>
          <div><p>${body}</p></div>
          <div class="_messageFooter_x ${id===4?'_messageFooterWithRating_x':''}">
            ${id===4?'<span>☆☆☆☆☆</span>':''}<button title="More">…</button>
          </div>
        </div>
      </div>
    </li>
  </div>`;
  return `<!doctype html><meta charset="utf-8"><title>Assistant</title><style>
    *{box-sizing:border-box} body{margin:0;background:#212121;color:#eee;font:16px/1.5 system-ui}
    button{color:inherit;background:none;border:none;font:inherit;cursor:pointer}
    [data-chat-header]{display:flex;position:fixed;inset:0 0 auto;flex-direction:column;z-index:11}
    ._headerGrid_x{display:grid} ._menuWrapper_x{display:flex;gap:6px}
    ._customDivider_x{display:flex;position:relative;min-width:80%;height:24px;overflow:hidden}
    ._messagesMain_x{margin:auto;max-width:42rem;height:100vh}
    ._scroller_x{height:100%;overflow:auto;padding-top:74px}
    ._messageDisplayWrapper_x{width:100%;padding:12px 12px 48px;position:relative;list-style:none}
    ._messageControls_x{position:absolute;top:2px;right:0;z-index:10}
    ._messageContent_x{display:flex;gap:12px;width:100%;position:relative}
    ._messageAvatarImage_x{width:65px;height:65px;background:#a993aa;border-radius:8px}
    ._messageBody_x{flex:1;min-width:0;position:relative}
    ._messageNameContainerEditing_x{padding-right:40px}
    ._messageFooter_x{position:absolute;bottom:-22px}
    ._chatInputContainer_x{position:fixed;bottom:0;width:100%}
    ._chatInputWrapper_x{display:flex;justify-content:center;padding-bottom:24px}
    ._chatInputInner_x{width:100%;max-width:42rem;border-radius:10px;padding:8px;background:#383838}
    textarea{width:100%;background:none;color:inherit;border:none}
    p{margin:4px 0 16px}
  </style><div id="root">
    <div data-chat-header><div class="_headerGrid_x"><div></div>
      <div class="_menuWrapper_x"><button class="_apiTag_x">using proxy</button><button>☰</button></div></div>
      <div class="_customDivider_x"><span class="_customDividerText_x">Assistant</span></div></div>
    <main class="_messagesMain_x"><div class="_scroller_x"><div>
      ${turn(1,'Developer','We arrive on a Sunday. How much does a fresh fish cost at this shop?')}
      ${turn(2,'Assistant','A fresh fish will cost you 5 catnip today. Would you like to buy one?')}
      ${turn(3,'Developer','Yes, please.')}
      ${turn(4,'Assistant','Here you go. You have 3 catnip left.')}
    </div><div style="height:10rem"></div></div></main>
    <div class="_chatInputContainer_x"><div class="_chatInputWrapper_x"><div class="_chatInputInner_x">
      <textarea>Draft</textarea></div></div></div>
    <div role="menu"><button>Settings</button><button>Chat Memory</button><button>Customize</button></div>
  </div>`;
}

test('more text fits as the window grows, and the composer only reserves its actual height',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1206,height:828}});
  page.setDefaultTimeout(3000);
  await page.setContent(pageHTML());
  await page.evaluate(()=>{
    window.lensAttachmentChat=()=>({id:'123'});
    window.lensContext={read:()=>({adaptive:true})};
    window.lensHistory={messageSelector:'li',identify:li=>({row:{role:li.dataset.messageId%2?'user':'assistant'}})};
  });
  await page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/chatLayout.js')});
  const first=page.locator('li').first();
  const more=first.locator('[title=More]');
  const edit=await first.locator('[title=Edit]').boundingBox();
  const menu=await more.boundingBox();
  const text=await first.locator('p').boundingBox();
  assert.ok(menu.y>=text.y+text.height && edit.y<menu.y);
  assert.equal(await first.locator('._messageContent_x').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
  await more.click({trial:true});
  const last=page.locator('li').last();
  const prose=await last.locator('p').boundingBox();
  assert.equal(await last.locator('._messageFooterWithRating_x span').isVisible(),false);
  assert.equal(prose.x,text.x);
  assert.equal(prose.width,text.width);
  assert.ok((await last.locator('._messageFooterWithRating_x').boundingBox()).y>=prose.y+prose.height);
  await page.evaluate(()=>{
    for (const p of document.querySelectorAll('li p')) p.textContent=(p.textContent+' ').repeat(35);
  });
  let previous;
  for (const width of [920,1206,1470,1800]) {
    await page.setViewportSize({width,height:828});
    const lines=await page.locator('li p').evaluateAll(nodes=>nodes.slice(0,2).map(p=>{
      const text=document.createRange();
      text.selectNodeContents(p);
      return text.getClientRects().length;
    }));
    t.diagnostic(width+'px — user and assistant lines '+lines.join(', '));
    if (previous) assert.ok(lines.every((count,i)=>count<previous[i]));
    previous=lines;
    assert.equal(await first.locator('p').evaluate(p=>getComputedStyle(p).fontSize),'16px');
  }
  const list=page.locator('._scroller_x');
  await list.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await page.locator('textarea').evaluate(el=>{el.style.height='190px';});
  await page.waitForFunction(()=>document.querySelector('[data-lens-input-space]').offsetHeight>190);
  const row=await last.boundingBox(), composer=await page.locator('._chatInputContainer_x').boundingBox();
  assert.ok(Math.abs(composer.y-row.y-row.height-8)<2);
  await list.evaluate(el=>{el.scrollTop=100;});
  await page.locator('textarea').evaluate(el=>{el.style.height='36px';});
  await page.waitForFunction(()=>document.querySelector('[data-lens-input-space]').offsetHeight<100);
  assert.equal(await list.evaluate(el=>el.scrollTop),100);
});

test('adaptive chat, live scene shortcuts and inventory work across widths and SPA navigation',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1180,height:760}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4000);
  await page.addInitScript({content:integration()});
  await page.addInitScript(()=>{
    window.geometry={theme:'dark',inset:true,sidebar:false};
    const base={enabled:true,initial:'',max:100,min:0,prompt:'Remember',style:'plain',color:'#9ddcde'};
    const settings={enabled:true,display:'compact',fields:[
      {...base,id:'datetime',type:'datetime',name:'Date & Time'},
      {...base,id:'location',type:'text',name:'Location'},
      {...base,id:'t_0123456789ab',name:'Silliness',type:'range',style:'bar'},
      {...base,id:'participants',name:'Participants',type:'list'},
      {...base,id:'inventory',name:'Inventory',type:'inventory',lookup:true},
    ]};
    const values={datetime:'Sunday',location:'Shop',participants:['Developer','Assistant'],
      t_0123456789ab:'85',inventory:{items:[{id:'fish',name:'Fish',owner:'user',category:'food',tags:['fresh'],quantity:1}],
      show:[],prepare:[],error:'',lookups:[]}};
    window.db={settings,entries:[{id:'4',key:'a'.repeat(64),values}]};
    const invoke=async (name,args)=>{
      if(name==='lens_interface')return geometry;
      if(name!=='scene_trackers')return;
      const {chat,op}=args;
      if(op.type==='load')return chat==='123'?structuredClone(db):{entries:[]};
      if(op.type==='configure')db.settings=op.settings;
      if(op.type==='save')db.entries=op.entries;
    };
    window.__TAURI_INTERNALS__={invoke};
    window.__TAURI__={core:{invoke}};
  });
  await page.route('**/*',route=>route.request().isNavigationRequest()?
    route.fulfill({contentType:'text/html',body:pageHTML()}):
    route.fulfill({json:{chat:{id:123},chatMessages:[1,2,3,4].map(id=>({id,is_bot:id%2===0,message:'message '+id}))}}));
  await page.goto('https://janitorai.com/chats/123');
  await page.evaluate(async()=>{ await (await fetch('/hampter/chats/123')).text(); });
  const bar=page.locator('[data-lens-scene]');
  const map=bar.getByRole('button',{name:'Memory map',exact:true});
  const panel=page.locator('[data-lens-advanced]');
  await bar.getByText('Sunday',{exact:true}).waitFor();
  assert.equal(await map.getAttribute('title'),'Memory map');
  assert.equal(await map.locator('svg path').count(),1);
  await page.locator('[data-lens-speaker=user]').first().waitFor();
  const footer=page.locator('._messageFooterWithRating_x');
  const moreCounts=()=>page.locator('[data-message-id]').evaluateAll(turns=>
    turns.map(turn=>turn.querySelectorAll('button[title="More"],button[aria-label="More actions"]').length));
  assert.equal(await footer.getByText('☆☆☆☆☆').isHidden(),true);
  assert.equal(await footer.getByTitle('More').isVisible(),true);
  assert.deepEqual(await moreCounts(),[1,1,1,1]);
  assert.equal(await page.locator('main [data-lens-tracker-card]').count(),0);
  assert.equal(await page.locator('[data-lens-speaker=user]').count(),2);
  assert.equal(await page.locator('[data-lens-speaker=assistant]').count(),2);
  const rect=selector=>page.locator(selector).first().boundingBox();
  assert.ok((await rect('._messagesMain_x')).width>1000);
  assert.ok((await rect('._chatInputInner_x')).width>800);
  const a=await rect('[data-lens-speaker=assistant]'),u=await rect('[data-lens-speaker=user]');
  assert.equal(a.x,u.x);
  assert.equal(a.width,u.width);
  await bar.locator('#scene').click();
  await bar.getByText('Silliness').waitFor();
  await bar.getByText('85 / 100').waitFor();
  await page.keyboard.press('Escape');
  await bar.locator('#sheet').waitFor({state:'hidden'});
  await bar.getByRole('button',{name:'Participants'}).click();
  await bar.locator('#people').getByText('Developer').waitFor();
  await bar.getByRole('button',{name:'Inventory'}).click();
  await panel.getByText('Fish',{exact:true}).click();
  await panel.locator('[name=quantity]').fill('2');
  await panel.locator('#saveItem').click();
  await panel.getByText('× 2').waitFor();
  await panel.getByRole('button',{name:'Fish, quantity 2, owner You'}).waitFor();
  assert.equal(await panel.locator('#inventoryOptions').isVisible(),false);
  assert.equal(await panel.locator('#back').isVisible(),false);
  await panel.locator('#close').click();
  assert.equal(await page.evaluate(()=>db.entries[0].values.inventory.items[0].quantity),2);
  await page.evaluate(()=>{
    document.querySelector('._customDividerText_x').textContent='A very long title '.repeat(5);
    document.querySelector('li p').textContent='x'.repeat(250);
    document.querySelector('li p').style.fontSize='15px';
  });
  for (const [width,sidebar] of [[1180,true],[760,false],[500,true],[500,false]]) {
    await page.setViewportSize({width,height:700});
    await page.evaluate(sidebar=>{
      Object.assign(geometry,{sidebar,inset:!sidebar});
      dispatchEvent(new Event('lens-layout'));
    },sidebar);
    await page.waitForFunction(flag=>document.documentElement.hasAttribute('data-lens-sidebar')===flag,sidebar);
    const title=await rect('._customDividerText_x'), menu=await rect('._menuWrapper_x');
    const ordered=sidebar?[]:[await rect('#lens-navigation')];
    ordered.push(await rect('#scene'));
    if (width>=600) ordered.push(await rect('#participants'),await rect('#inventory'));
    ordered.push(title,...await bar.locator('#shortcuts button').evaluateAll(nodes=>nodes.map(button=>{
      const {x,width}=button.getBoundingClientRect();
      return {x,width};
    })),menu);
    assert.ok(ordered.every((r,i)=>r.width>0 && (!i || ordered[i-1].x+ordered[i-1].width<=r.x)));
    if (width<600) {
      assert.equal(await bar.locator('#leading #inventory').count(),0);
      await bar.locator('#scene').click();
      await bar.locator('#sheet #participants').click({trial:true});
      await bar.locator('#sheet #inventory').click({trial:true});
    }
    await map.click({trial:true});
    if (width<600) await page.keyboard.press('Escape');
    assert.ok(await page.evaluate(()=>document.querySelector('._scroller_x').scrollWidth<=innerWidth));
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('li p')].map(p=>getComputedStyle(p).fontSize)),
      ['15px','16px','16px','16px']);
  }
  await bar.getByRole('button',{name:'Lens Settings'}).click();
  await panel.locator('#category').selectOption('appearance');
  await panel.locator('#adaptiveLayout').uncheck();
  await page.locator('html[data-lens-adaptive]').waitFor({state:'detached'});
  assert.equal(await page.locator('[data-lens-input-space],[data-lens-speaker],[data-lens-stars]').count(),0);
  assert.equal(await footer.getByText('☆☆☆☆☆').isVisible(),true);
  assert.equal(await footer.getByTitle('More').isVisible(),true);
  assert.deepEqual(await moreCounts(),[1,1,1,1]);
  assert.equal((await rect('._scroller_x > div:last-child')).height,160);
  await panel.locator('#category').selectOption('trackers');
  if (process.env.LENS_TRACKER_SETTINGS_SHOT) {
    await page.setViewportSize({width:980,height:700});
    await page.screenshot({path:process.env.LENS_TRACKER_SETTINGS_SHOT});
    await page.setViewportSize({width:500,height:700});
  }
  await panel.locator('#trackingDisplay').selectOption('compact');
  const card=page.locator('main [data-lens-tracker-card=compact]');
  await card.waitFor({state:'attached'});
  await panel.locator('#close').click();
  await card.press('Enter');
  assert.equal(await panel.locator('[name=location]').inputValue(),'Shop');
  await panel.locator('#close').click();
  await page.evaluate(()=>history.pushState({},'','/chats/456'));
  await bar.locator('#inventory').waitFor({state:'detached'});
  assert.ok(await bar.locator('#participants').isHidden());
  if (!await map.isVisible()) await bar.getByRole('button',{name:'Story tools'}).click();
  await map.click({trial:true});
  await page.locator('html[data-lens-adaptive]').waitFor();
  assert.equal(await page.locator('textarea').inputValue(),'Draft');
  await page.evaluate(()=>history.pushState({},'','/'));
  await bar.waitFor({state:'detached'});
  assert.equal(await page.locator('html[data-lens-adaptive]').count(),0);
  assert.deepEqual(errors,[]);
});
