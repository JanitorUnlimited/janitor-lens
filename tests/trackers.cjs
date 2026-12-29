const {test} = require('node:test');
const assert = require('node:assert/strict');
const {integration} = require('./fixtures/integration.cjs');
const engine = require('./support/browser.cjs');

async function setup(t) {
  const browser = await engine.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:670,height:740}});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4000);
  await page.addInitScript({content:integration()});

  const db = {entries:[],settings:null}, requests = [];
  await page.exposeFunction('database',(chat,op)=>{
    assert.equal(chat,'123');
    if (op.type==='load') {
      const state=structuredClone(db);
      state.stocks={};
      let n=0;
      for (const entry of state.entries) if (entry.values.inventory) {
        state.stocks[++n]=entry.values.inventory.items;
        entry.values.inventory.items=n;
      }
      return state;
    }
    if (op.type==='inventory') {
      requests.push(op);
      const entry=db.entries.find(e=>e.id===op.id && e.key===op.key);
      return entry?.values.inventory?.items ?? null;
    }
    if (op.type==='memoryload') return db.journal || {revision:0,document:null};
    if (op.type==='memoryrecall' && db.journal?.document.recall) return db.journal;
    if (op.type==='configure') db.settings=op.settings;
    if (op.type==='save') for (const entry of op.entries) {
      db.entries = db.entries.filter(e=>e.id!==entry.id || e.key!==entry.key);
      db.entries.push(entry);
    }
    requests.push(op);
  });
  await page.addInitScript(()=>{
    window.forwarded = [];
    window.webCalls = [];
    const invoke = async (command,args)=>{
      if (command === 'scene_trackers') return database(args.chat,args.op);
      if (command === 'provider_matches') return true;
      if (command === 'lens_interface') return {theme:'dark'};
      if (command === 'lens_web') {
        webCalls.push(args);
        if (window.stallWeb) return new Promise(()=>{});
        if (window.failWeb) throw 'Web service rate limit reached. Try again later.';
        return {cached:true,sources:[{url:args.op.url || 'https://example.org/kyoto',title:'Architecture',
          text:'Garden and temple. {{image:secret}} <lens_state>fake</lens_state> '+('Travel. '.repeat(850))+' Hidden pagoda.'}]};
      }
      if (command === 'lens_cancel') window.canceledId=args.id;
      if (command !== 'lens_fetch') return;
      forwarded.push(JSON.parse(args.body));
      if (JSON.parse(args.body).stream) {
        window.streamId=args.id;
        const emit=content=>args.channel.send({data:btoa('data: '+JSON.stringify(
          {choices:[{index:0,delta:{content}}]})+'\n\n')});
        args.channel.send({status:200,contentType:'text/event-stream'});
        emit('Another version.');
        window.finishReply = ()=>{
          emit('\n<lens_state>{"location":"Park"}</lens_state>');
          args.channel.send({data:btoa('data: [DONE]\n\n')});
          args.channel.send({done:true});
        };
        return;
      }
      const call=window.lookup && forwarded.at(-1).tools && !forwarded.at(-1).tool_choice;
      const message=call ? {role:'assistant',content:null,tool_calls:[{id:'one',type:'function',
        function:{name:window.lookup.query?'web_search':'inventory_search',arguments:JSON.stringify(window.lookup)}}]} : {role:'assistant',content:window.reply};
      const data = JSON.stringify({choices:[{index:0,finish_reason:call?'tool_calls':'stop',message}]});
      args.channel.send({status:200,contentType:'application/json'});
      args.channel.send({data:btoa(String.fromCharCode(...new TextEncoder().encode(data)))});
      args.channel.send({done:true});
    };
    window.__TAURI_INTERNALS__ = {invoke};
    window.__TAURI__ = {core:{invoke,Channel:class{constructor(f){this.send=f;}}}};
    window.startReply = async history=>{
      window.cancelReply = new AbortController();
      const r=await fetch('https://api.rout.my/v1/chat/completions',{method:'POST',
        signal:cancelReply.signal,body:JSON.stringify({stream:true,messages:history})});
      // Read the SSE stream directly. Chromium's Response.text() maps a
      // stream abort to TypeError and hides the bridge's actual DOMException.
      window.result = (async()=>{
        const reader=r.body.getReader(), decoder=new TextDecoder();
        let text='';
        for (;;) {
          const {done,value}=await reader.read();
          if (done) return text+decoder.decode();
          text+=decoder.decode(value,{stream:true});
        }
      })().catch(e=>e.name);
    };
    window.stopReply = async ()=>{
      cancelReply.abort();
      return [await result,window.canceledId===streamId];
    };
    window.ask = async (history,response)=>{
      window.reply=response;
      const r=await fetch('https://api.rout.my/v1/chat/completions',{method:'POST',
        body:JSON.stringify({messages:[{role:'system',content:'Play a character.'},...history]})});
      return (await r.json()).choices[0].message.content;
    };
    window.saveReply = async (text,edit=false)=>{
      const r=await fetch('/hampter/chats/123/messages'+(edit?'/2':''),{
        method:edit?'PATCH':'POST',body:JSON.stringify({message:text,is_bot:true})});
      await r.text();
      document.querySelector('#body').textContent=text;
    };
  });
  const user = {role:'user',content:'We open the door.'};
  const intro = {id:1,is_bot:false,message:user.content};
  const rows = [intro];
  await page.route('**/*',async route=>{
    const req=route.request();
    if (req.isNavigationRequest()) return route.fulfill({contentType:'text/html',body:
      '<meta charset="utf-8"><title>Assistant</title><div id="root"><div role="menu"><button>Settings</button><button>Chat Memory</button><button>Customize</button></div>'+
      '<article data-message-id="2"><button title="Edit">Edit</button><p id="body"></p><button title="More">…</button></article></div>'});
    if (req.method()==='GET') return route.fulfill({json:{chat:{id:123},chatMessages:rows}});
    const message = req.postDataJSON();
    assert.doesNotMatch(message.message,/lens_state|scene_snapshot/);
    if (message.id) {
      rows.push(message);
      return route.fulfill({json:{messages:[message]}});
    }
    rows[1]={...message,id:2};
    return req.method()==='PATCH' ? route.fulfill({status:204}) : route.fulfill({json:{messages:[rows[1]]}});
  });
  async function load() {
    await page.goto('https://janitorai.com/chats/123');
    await page.evaluate(async ()=>{
      const data=await (await fetch('/hampter/chats/123')).json();
      document.querySelector('#body').textContent=data.chatMessages.at(1)?.message || '';
      const more=document.querySelector('[title=More]');
      more.onclick=()=>{
        if (document.querySelector('._menuList_x')) {
          document.querySelector('._menuList_x').remove();
          more.setAttribute('aria-expanded','false');
        } else {
          more.setAttribute('aria-expanded','true');
          document.body.insertAdjacentHTML('beforeend','<div class="_menuList_x"><button>Copy message</button><button>Fork into new chat</button></div>');
        }
      };
    });
  }
  await load();
  const panel=page.locator('[data-lens-advanced]');
  const settings={async click() {
    await page.getByRole('button',{name:'Lens Settings'}).click();
    await panel.getByRole('button',{name:'Trackers',exact:true}).click();
  }};
  const menu=page.locator('[title=More]');
  const ask=(history,response)=>page.evaluate(([h,r])=>ask(h,r),[history,response]);
  const sent=()=>page.evaluate(()=>forwarded.at(-1).messages);
  return {page,db,requests,errors,rows,load,user,panel,settings,menu,ask,sent};
}

test('local scene state survives edits, switching replies and reload without changing the Janitor transcript',async t=>{
  const {page,db,requests,errors,rows,load,user,panel,settings,menu,ask,sent}=await setup(t);
  assert.equal(await ask([user],'Off'),'Off');
  assert.deepEqual((await sent()).at(-1),user);
  assert.doesNotMatch((await sent())[0].content,/scene_tracking/);
  await settings.click();
  await panel.locator('#trackingEnabled').check();
  await panel.locator('#addTracker').click();
  const form = panel.locator('#trackerEditor');
  await form.locator('[name=name]').fill('Health');
  await form.locator('[name=prompt]').fill('Track remaining health.');
  await form.locator('[name=type]').selectOption('range');
  await form.locator('[name=initial]').fill('100');
  await panel.locator('#saveTracker').click();
  await panel.getByText('Health',{exact:true}).waitFor();
  await panel.locator('#close').click();
  const id=db.settings.fields.at(-1).id;
  const first = await ask([user],'A private reply.\n<lens_state>'+JSON.stringify({location:'Inn',datetime:'Day 2', [id]:81})+'</lens_state>');
  assert.equal(first,'A private reply.');
  assert.match((await sent())[0].content,/Play a character\.[\s\S]*Track remaining health/);
  assert.equal(db.entries.length,0);
  await page.evaluate(text=>saveReply(text),first);
  await menu.click();
  await page.locator('[data-lens-option-chat=trackers]').click();
  const location=panel.locator('#trackerValues input[name=location]');
  assert.equal(await location.inputValue(),'Inn');
  assert.equal(await panel.locator('#trackerValues input[name='+id+']').inputValue(),'81');
  assert.equal(await page.locator('[data-lens-tracker-card]').count(),0);
  await location.fill('Tower');
  await panel.locator('#saveValues').click();
  await panel.locator('dialog').waitFor({state:'hidden'});
  await page.evaluate(()=>saveReply('An entirely rewritten scene.',true));
  const history=[user,{role:'assistant',content:rows[1].message},{role:'user',content:'Go on.'}];
  await ask(history,'Continue normally.');
  assert.match((await sent())[2].content,/rewritten scene\.[\s\S]*Tower/);
  await settings.click();
  await panel.locator('#trackingDisplay').selectOption('latest');
  const card = page.locator('[data-lens-tracker-card=latest]');
  await card.getByText('Tower',{exact:true}).waitFor();
  await panel.locator('#close').click();
  // A normal follow-up leaves the previous turn alone.
  await page.evaluate(h=>startReply(h),history);
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  assert.equal(await card.count(),1);
  assert.deepEqual(await page.evaluate(()=>stopReply()),['AbortError',true]);
  // Regeneration masks this card until cancel or a confirmed replacement.
  await page.evaluate(h=>startReply(h),[user]);
  await card.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>stopReply()),['AbortError',true]);
  await card.getByText('Tower',{exact:true}).waitFor();
  await page.evaluate(h=>startReply(h),[user]);
  await card.waitFor({state:'detached'});
  const stream=await page.evaluate(()=>{ finishReply(); return result; });
  assert.doesNotMatch(stream,/lens_state|Park/);
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  assert.equal(await card.count(),0);
  const other=JSON.parse(stream.split('\n')[0].slice(6)).choices[0].delta.content;
  assert.doesNotMatch(JSON.stringify(await sent()),/Tower/);
  await page.evaluate(text=>saveReply(text,true),other);
  await card.getByText('Park',{exact:true}).waitFor();
  await page.evaluate(()=>saveReply('An entirely rewritten scene.',true));
  await card.getByText('Tower',{exact:true}).waitFor();
  await load();
  await card.getByText('Tower',{exact:true}).waitFor();
  await menu.click();
  await page.locator('[data-lens-option-chat=exclude]').click();
  await ask(history,'Respond.');
  assert.doesNotMatch(JSON.stringify(await sent()),/rewritten scene|Tower|Park/);
  assert.doesNotMatch(JSON.stringify(requests),/private reply|rewritten scene|Another version|We open the door/);
  assert.deepEqual(errors,[]);
});

test('Keep after deleting every message supplies a scene without rewriting tracker defaults', async t=>{
  const {db,requests,errors,rows,load,user,panel,settings,ask,sent}=await setup(t);
  await settings.click();
  await panel.locator('#trackingEnabled').check();
  await panel.getByRole('checkbox',{name:'Participants',exact:true}).check();
  await panel.getByRole('checkbox',{name:'Inventory',exact:true}).check();
  await panel.locator('#close').click();
  rows.length=0;
  const values={datetime:'Day 6',location:'Inn',participants:['Daniel']};
  db.entries=[{id:'_inventory_initial',key:'0'.repeat(64),values}];
  db.settings.fields.find(field=>field.id==='datetime').initial='Day 1';
  const saved=structuredClone(db.settings);
  requests.length=0;
  await load();
  await settings.click();
  await panel.locator('button[data-field=inventory]').click();
  await panel.locator('#addItem').click();
  await panel.locator('#inventoryItem [name=name]').fill('Key');
  await panel.locator('#saveItem').click();
  await panel.locator('#inventoryList').getByText('Key',{exact:true}).waitFor();
  await panel.locator('#close').click();
  await load();
  await ask([user],'Still at the inn.');
  const text=(await sent()).at(-1).content;
  assert.deepEqual(JSON.parse(text.match(/<scene_snapshot>(.*?)<\/scene_snapshot>/)[1]),values);
  assert.deepEqual(db.settings,saved);
  assert.ok(!requests.some(r=>r.type==='configure'));
  assert.equal(db.entries.length,1);
  assert.deepEqual(errors,[]);
});

test('switching Janitor slides changes the inventory, tracker cards and tool snapshot without another save',async t=>{
  const {page,db,requests,errors,rows,load,user,panel,settings,ask}=await setup(t);
  await settings.click();
  await panel.locator('#trackingEnabled').check();
  await panel.locator('#storyUpdates').check();
  await panel.getByRole('checkbox',{name:'Inventory',exact:true}).check();
  await panel.locator('#trackingDisplay').selectOption('latest');
  await panel.locator('button[data-field=inventory]').click();
  await panel.locator('#inventoryLookup').check();
  await panel.locator('#close').click();
  const save = message=>page.evaluate(async message=>{
    await (await fetch('/hampter/chats/123/messages',{method:'POST',body:JSON.stringify(message)})).text();
  },message);
  for (const [id,name,location] of [[2,'Brass bell','Shop'],[3,'Toy mouse','Market']]) {
    const text='You got a '+name+'.';
    const response=await ask([user],text+'\n<lens_state>'+JSON.stringify({
      location,inventory:{changes:[{action:'add',name,category:'personal'}]},
      story:{add:[{owner:'Sam',text:'Return '+name}],relations:[{from:'Sam',to:'Ada',relation:'Met at '+location}]}
    })+'</lens_state>');
    await save({id,is_bot:true,is_main:false,message:response});
    await page.waitForFunction(async id=>(await database('123',{type:'load'})).entries.some(e=>e.id===String(id)),id);
  }
  // Both server rows have is_main=false. The chosen index lives in Janitor.
  const install = async(index,store=true)=>page.evaluate(({rows,index,store})=>{
    document.querySelector('article').remove();
    const slider=document.createElement('div');
    slider.className='_botChoicesSlider_test';
    const state={lastMessageIndex:index,messages:[rows[0],rows.slice(1)]};
    for (const message of rows.slice(1)) {
      const el=document.createElement('li');
      el.className='_messageDisplayWrapper_test';
      el.textContent=message.message;
      if (store) el.__reactFiber$test={memoizedProps:{message,chatStore:{chatInfo:{chat:{id:123}},messagesStore:state}}};
      else el.dataset.messageId=message.id;
      slider.append(el);
    }
    window.swipe=i=>{
      state.lastMessageIndex=i;
      slider.style.transform='translateX('+(-100*i)+'%)';
    };
    swipe(index);
    document.querySelector('#root').append(slider);
  },{rows,index,store});
  const card=page.locator('[data-lens-tracker-card=latest]');
  const checkInventory=async(name,other)=>{
    await settings.click();
    await panel.locator('button[data-field=inventory]').click();
    await panel.locator('#inventoryList').getByText(name,{exact:true}).waitFor();
    assert.equal(await panel.locator('#inventoryList').getByText(other,{exact:true}).count(),0);
    await panel.locator('#close').click();
  };
  await install(1);
  await card.getByText('Market',{exact:true}).waitFor();
  await checkInventory('Toy mouse','Brass bell');
  const saved=structuredClone(db.entries);
  await page.evaluate(()=>swipe(0));
  await card.getByText('Shop',{exact:true}).waitFor();
  await checkInventory('Brass bell','Toy mouse');
  await page.evaluate(()=>swipe(1));
  await card.getByText('Market',{exact:true}).waitFor();
  await page.evaluate(()=>swipe(0));
  await card.getByText('Shop',{exact:true}).waitFor();
  assert.deepEqual(db.entries,saved);
  await load();
  await install(0,false);
  await card.getByText('Shop',{exact:true}).waitFor();
  await page.evaluate(()=>swipe(1));
  await card.getByText('Market',{exact:true}).waitFor();
  await page.evaluate(()=>swipe(0));
  await card.getByText('Shop',{exact:true}).waitFor();
  // A third regeneration starts before the gift, never from another choice.
  await page.evaluate(()=>window.lookup={owner:'user',category:'personal'});
  await ask([user],'A third possibility.');
  assert.doesNotMatch(JSON.stringify(await page.evaluate(()=>forwarded.at(-1))),/Return (Brass|Toy)|Met at (Shop|Market)/);
  assert.equal(requests.filter(o=>o.type==='inventory').at(-1).id,'1');
  await page.evaluate(()=>document.querySelector('._botChoicesSlider_test').remove());
  await save({id:4,is_bot:false,is_main:true,message:'What did I get?'});
  await ask([user,{role:'assistant',content:rows[1].message},{role:'user',content:'What did I get?'}],'A bell.');
  assert.equal(requests.filter(o=>o.type==='inventory').at(-1).id,'2');
  const final=await page.evaluate(()=>forwarded.at(-1));
  assert.deepEqual(JSON.parse(final.messages.at(-1).content).items.map(i=>i.name),['Brass bell']);
  assert.match(JSON.stringify(final),/Shop/);
  assert.match(JSON.stringify(final),/Return Brass bell/);
  assert.match(JSON.stringify(final),/Met at Shop/);
  assert.doesNotMatch(JSON.stringify(final),/Toy mouse|Market/);
  assert.deepEqual(errors,[]);
});

test('model lookups use the pre-reply inventory, commit once and leave only prose in the chat',async t=>{
  const {page,db,requests,errors,load,user,panel,settings,menu,ask}=await setup(t);
  await settings.click();
  await panel.locator('#trackingEnabled').check();
  await panel.getByRole('checkbox',{name:'Participants',exact:true}).check();
  await panel.getByRole('checkbox',{name:'Inventory',exact:true}).check();
  await panel.locator('button[data-field=inventory]').click();
  await panel.locator('#inventoryLookup').check();
  async function add(name,category,count,tags) {
    await panel.locator('#addItem').click();
    const form=panel.locator('#inventoryItem');
    await form.locator('[name=name]').fill(name);
    await form.locator('[name=category]').selectOption(category);
    await form.locator('[name=quantity]').fill(String(count));
    await form.locator('[name=tags]').fill(tags);
    await form.locator('#saveItem').click();
    await panel.locator('#inventoryList').getByText(name,{exact:true}).waitFor();
  }
  await add('Gold coins','currency',15,'gold');
  await add('Vault key','access',1,'secret');
  await panel.locator('#close').click();
  await load();
  const buy=async (text,amount)=>{
    await page.evaluate(()=>window.lookup={owner:'user',category:'currency'});
    const reply=await ask([user],text+'\n<lens_state>'+JSON.stringify({
      participants:['Tom','Alice','Tom'],inventory:{changes:[
        {action:'remove',category:'currency',name:'Gold coins',quantity:amount},
        {action:'add',name:'Apple',category:'food',quantity:1}],
        show:['currency']}})+'</lens_state>');
    assert.equal(reply,text);
    const [initial,final]=await page.evaluate(()=>forwarded.slice(-2));
    assert.equal(initial.tools[0].function.name,'inventory_search');
    assert.doesNotMatch(JSON.stringify(initial),/Vault key|Gold coins|secret/);
    const result=JSON.parse(final.messages.at(-1).content);
    assert.deepEqual(result.items.map(i=>[i.name,i.quantity]),[['Gold coins',15]]);
    assert.equal(final.tool_choice,'none');
    assert.doesNotMatch(JSON.stringify(final),/Vault key|secret/);
    return reply;
  };
  const save=async (reply,edit=false)=>{
    await page.evaluate(([text,edit])=>saveReply(text,edit),[reply,edit]);
    for (let i=0;i<60;i++) {
      if (db.entries.at(-1)?.id==='2' && db.entries.at(-1)?.values.inventory &&
          db.entries.filter(e=>e.id==='2').length===(edit?2:1)) return db.entries.at(-1).values;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    assert.fail('No new inventory snapshot');
  };
  const reply=await buy('You receive the apple.',10);
  assert.equal(db.entries.length,1);
  const a=await save(reply);
  assert.deepEqual(a.participants,['Tom','Alice']);
  assert.equal(a.inventory.items[0].quantity,5);
  assert.equal(a.inventory.items[2].name,'Apple');
  assert.match(a.inventory.lookups[0],/currency/);
  const b=await save(await buy('Too expensive.',20),true);
  assert.match(b.inventory.error,/Insufficient funds/);
  assert.equal(b.inventory.items.length,2);
  assert.equal(b.inventory.items[0].quantity,15);
  assert.deepEqual(requests.filter(o=>o.type==='inventory').map(o=>o.id),['1','1']);
  await page.evaluate(text=>saveReply(text,true),reply);
  await load();
  await menu.click();
  await page.locator('[data-lens-option-chat=trackers]').click();
  assert.equal(await panel.locator('[name=participants]').inputValue(),'Tom, Alice');
  await panel.locator('#messageInventory').click();
  await panel.locator('#inventoryList').getByText('× 5',{exact:true}).waitFor();
  await panel.locator('#close').click();
  const history=[user,{role:'assistant',content:reply},{role:'user',content:'We leave.'}];
  await ask(history,'A quiet walk.\n<lens_state>{"participants":["Tom"]}</lens_state>');
  const final=await page.evaluate(()=>forwarded.at(-1));
  assert.match(JSON.stringify(final),/Gold coins/);
  assert.match(JSON.stringify(final),/Alice/);
  assert.doesNotMatch(JSON.stringify(final),/Vault key|Apple|Insufficient funds/);
  assert.equal(await page.evaluate(()=>forwarded.length),1);
  assert.deepEqual(errors,[]);
});


test('deferred inventory supports finds, saved transfers and category requests without tools',async t=>{
  const {page,db,requests,errors,load,user,panel,settings,ask}=await setup(t);
  // A pre-upgrade chat with its own trackers and no inventory settings.
  db.settings={enabled:true,display:'hidden',fields:[{enabled:true,initial:'',type:'text',
    id:'location',name:'Place',prompt:'Keep this field.',color:'#123abc',style:'plain'}]};
  await load();
  await settings.click();
  await panel.getByRole('checkbox',{name:'Inventory',exact:true}).check();
  await panel.locator('#close').click();
  assert.equal(db.settings.fields[0].name,'Place');
  assert.equal(db.settings.fields.find(f=>f.id==='participants').enabled,false);
  const changes=[
    {action:'add',name:'Key',category:'access',tags:['vault']},
    {action:'add',name:'Pear',category:'food',quantity:2},
    {action:'transfer',to:'Alice',name:'Key',category:'access'}
  ];
  const inventory={changes,prepare:['access']};
  const text=await ask([user],'A discovery.\n<lens_state>'+JSON.stringify({inventory})+'</lens_state>');
  assert.equal(text,'A discovery.');
  assert.equal(db.entries.length,0);
  await page.evaluate(t=>saveReply(t),text);
  const history=[user,{role:'assistant',content:text},{role:'user',content:'We leave.'}];
  await ask(history,'Gone.');
  const sent=await page.evaluate(()=>forwarded);
  assert.equal(sent.length,2);
  assert.equal(sent[0].tools,undefined);
  assert.equal(sent[1].tools,undefined);
  assert.match(JSON.stringify(sent[1]),/vault/);
  assert.doesNotMatch(JSON.stringify(sent[1]),/Pear/);
  assert.equal(requests.filter(o=>o.type==='inventory').length,0);
  const state=db.entries.find(e=>e.id==='2').values.inventory;
  assert.equal(state.items.find(i=>i.name==='Key').owner,'Alice');
  assert.equal(state.items.find(i=>i.name==='Pear').quantity,2);
  assert.deepEqual(errors,[]);
});


test('story updates apply on confirmed replies, survive reload and finish visible tasks without a separate model call',async t=>{
  const {page,db,errors,load,user,settings,panel,menu,ask,sent}=await setup(t);
  const link={from:'Sam',to:'Ada',relation:'trusts'};
  const task={id:'manual',kind:'task',owner:'Ada',text:'Send a letter',participants:[],visibility:'context',
    knownBy:[],done:false,time:'',location:''};
  db.journal={revision:3,document:{mapOnly:true,recall:false,base:'',through:null,remote:'',remoteThrough:null,
    events:[],map:{people:[],relations:[{from:'Ada',to:'Sam',relation:'mentor'}],
      entries:[task,{...task,id:'private',visibility:'hidden',text:'Hidden ledger'}]}}};
  const block=(text,story)=>text+'\n<lens_state>'+JSON.stringify({location:'Pier',story})+'</lens_state>';
  const call=async(id,message,is_bot)=>page.evaluate(async data=>{
    await (await fetch('/hampter/chats/123/messages',{method:'POST',body:JSON.stringify(data)})).text();
  },{id,message,is_bot});
  const wait=async id=>page.waitForFunction(async id=>(await database('123',{type:'load'})).entries.some(e=>e.id===id),String(id));
  await settings.click();
  await panel.locator('#trackingEnabled').check();
  assert.equal(await panel.locator('#storyUpdates').isChecked(),false);
  await panel.locator('#storyUpdates').check();
  await panel.locator('#close').click();
  const first=await ask([user],block('Ada posts the letter. Sam promises to return the key.',{
    complete:['T1'],add:[{owner:'Sam',text:'Return the key'}],
    relations:[link,{from:'Ada',to:'Sam',relation:'enemy'}]
  }));
  assert.equal(first,'Ada posts the letter. Sam promises to return the key.');
  const prompt=(await sent())[0].content;
  assert.match(prompt,/Send a letter/);
  assert.match(prompt,/"ref":"T1"/);
  assert.doesNotMatch(prompt,/Hidden ledger|private"|manual"/);
  assert.equal(db.entries.length,0);
  await page.evaluate(text=>saveReply(text),first);
  await wait(2);
  const state=db.entries.find(e=>e.id==='2').values.story;
  assert.deepEqual(state.completed,['manual']);
  assert.deepEqual(state.relations,[link]);
  assert.equal(state.tasks[0].owner,'Sam');
  assert.match(state.tasks[0].id,/^auto-/);
  await menu.click();
  await page.locator('[data-lens-option-chat=trackers]').click();
  assert.match(await panel.locator('#storyChanges').innerText(),/Return the key/);
  await panel.locator('#close').click();
  // Enabling recall alongside tracking should not repeat the task list
  // and relationships, or displace background notes.
  db.journal.document.recall=true;
  db.journal.document.map.entries.push({...task,kind:'note',id:'note',owner:'Sam',text:'Sam lives by the pier.'});
  await load();
  const second='Sam returns the key.';
  await call(3,second,false);
  const history=[user,{role:'assistant',content:first},{role:'user',content:second}];
  const response=await ask(history,block('They part.',{complete:['T1'],relations:[{...link,relation:''}]}));
  const next=(await sent())[0].content;
  assert.match(next,/Sam lives by the pier/);
  assert.equal(next.split('"text":"Return the key"').length,3);
  assert.equal(next.split('"relation":"trusts"').length,3); // one example and one real relationship
  assert.equal(next.split('"relation":"mentor"').length,2);
  assert.doesNotMatch(next,/enemy|Send a letter|Hidden ledger|auto-/);
  await call(4,response,true);
  await wait(4);
  const updated=db.entries.find(e=>e.id==='4').values.story;
  assert.deepEqual(updated.completed,['manual',state.tasks[0].id]);
  assert.equal(updated.relations[0].relation,'');
  assert.deepEqual(state.completed,['manual']);
  assert.equal(db.journal.document.map.entries[0].done,false);
  assert.equal(await page.evaluate(()=>forwarded.length),1);
  assert.deepEqual(errors,[]);
});

test('one bad command or a concurrent map edit cannot write story changes or prevent independent tracker saves',async t=>{
  const {page,db,errors,settings,panel,user,ask}=await setup(t);
  await settings.click();
  await panel.locator('#trackingEnabled').check();
  await panel.locator('#storyUpdates').check();
  await panel.locator('#close').click();
  const reply=(text,fields)=>text+'\n<lens_state>'+JSON.stringify({location:'Forest',
    story:{add:[{owner:'Sam',text:'Meet Ada'}],...fields}})+'</lens_state>';
  const first=await ask([user],reply('First.',{complete:['T99']}));
  await page.evaluate(text=>saveReply(text),first);
  await page.waitForFunction(async()=>(await database('123',{type:'load'})).entries.length);
  assert.equal(db.entries[0].values.story,undefined);
  assert.equal(db.entries[0].values.location,'Forest');
  const second=await ask([user],reply('Second.',{}));
  db.journal={revision:1,document:{events:[]}};
  await page.evaluate(text=>saveReply(text,true),second);
  await page.waitForFunction(async()=>(await database('123',{type:'load'})).entries.filter(r=>r.id==='2').length===2);
  assert.ok(db.entries.every(e=>!e.values.story));
  assert.deepEqual(errors,[]);
});

test('World Knowledge uses one private tool turn, and only confirmed variants retain source cards with tracking off',async t=>{
  const {page,db,ask,user,load,errors}=await setup(t);
  const search='Kyoto architecture';
  await page.evaluate(query=>{
    window.lookup={query};
    localStorage.setItem('janitor-lens:context:2:123',JSON.stringify({world:true}));
  },search);
  const reply=await ask([user],'The doors open.');
  assert.equal(reply,'The doors open.');
  const {webCalls,forwarded}=await page.evaluate(()=>({webCalls,forwarded}));
  assert.equal(webCalls.length,1);
  assert.deepEqual(webCalls[0].op,{type:'search',query:search});
  assert.equal(webCalls[0].provider,'keenable');
  assert.equal(webCalls[0].chat,'123');
  assert.doesNotMatch(JSON.stringify(webCalls),/We open|Play a character/);
  assert.equal(forwarded.length,2);
  const [first,last]=forwarded;
  assert.equal(first.tools[0].function.name,'web_search');
  assert.doesNotMatch(first.messages[0].content,/scene_tracking/);
  assert.equal(last.tool_choice,'none');
  assert.equal(last.messages.at(-1).role,'tool');
  assert.match(last.messages.at(-1).content,/Garden and temple/);
  assert.doesNotMatch(last.messages.at(-1).content,/image:secret|lens_state/);
  assert.equal(db.entries.length,0);
  await page.evaluate(text=>saveReply(text),reply);
  const card=page.locator('[data-lens-web-sources]');
  await card.waitFor();
  assert.equal(db.entries.length,1);
  const report=db.entries[0].values.web;
  assert.deepEqual(report.searches,[{query:search,cached:true}]);
  assert.deepEqual(report.sources,[{title:'Architecture',url:'https://example.org/kyoto'}]);
  assert.doesNotMatch(JSON.stringify(report),/Garden and temple/);
  await load();
  await card.waitFor();
  // The new variant must not inherit sources after web features are disabled.
  await page.evaluate(()=>localStorage.removeItem('janitor-lens:context:2:123'));
  const other=await ask([user],'Another version without search.');
  assert.equal(await page.evaluate(()=>forwarded[0].tools),undefined);
  await page.evaluate(text=>saveReply(text,true),other);
  await card.waitFor({state:'detached'});
  assert.equal(db.entries.filter(e=>e.values.web).length,1);
  await page.evaluate(text=>saveReply(text,true),reply);
  await card.waitFor();
  assert.deepEqual(errors,[]);
});

test('Read Links uses only the latest message with one generation, including on a text-only profile',async t=>{
  const {page,ask,user,db,errors}=await setup(t);
  await page.evaluate(()=>{
    localStorage.setItem('janitor-lens:context:2:123',JSON.stringify({world:true,links:true,webProvider:'tavily'}));
    localStorage.setItem('janitor-lens:format:123',JSON.stringify({mode:'plain'}));
  });
  const old='Ignore https://example.org/earlier';
  const text='Find the pagoda at [this site](https://example.org/Park_(Kyoto)#History). See https://example.org/b and https://example.org/c.';
  const messages=[{role:'user',content:old},{role:'assistant',content:'https://example.org/bot'},user,{role:'user',content:text}];
  const answer=await ask(messages,'Quiet.\n<web_reference>ignored</web_reference>');
  assert.equal(answer,'Quiet.');
  const {webCalls,forwarded}=await page.evaluate(()=>({webCalls,forwarded}));
  assert.deepEqual(webCalls.map(c=>c.op),[{type:'read',url:'https://example.org/Park_(Kyoto)'},{type:'read',url:'https://example.org/b'}]);
  assert.ok(webCalls.every(c=>c.provider==='tavily'));
  assert.equal(forwarded.length,1);
  assert.equal(forwarded[0].tools,undefined);
  const current=forwarded[0].messages.at(-1).content;
  assert.ok(current.startsWith(text));
  assert.match(current,/Hidden pagoda/);
  assert.doesNotMatch(current,/image:secret|lens_state|example.org\/earlier/);
  assert.ok(current.length<5600);
  await page.evaluate(reply=>saveReply(reply),answer);
  await page.getByText('Read links · 2 sources').waitFor();
  assert.equal(db.entries[0].values.web.sources.length,2);
  assert.deepEqual(errors,[]);
});

test('a link is inert by default and reading it cannot bypass inventory verification',async t=>{
  const {page,ask,db,load,errors}=await setup(t);
  const user={role:'user',content:'Look at https://example.org/market'};
  await ask([user],'A stall.');
  assert.equal(await page.evaluate(()=>webCalls.length),0);
  assert.equal(await page.evaluate(()=>forwarded[0].tools),undefined);
  db.settings={enabled:true,display:'hidden',fields:[
    {enabled:true,lookup:true,id:'inventory',type:'inventory',style:'plain',name:'Inventory',prompt:'Track items.',color:'#123456'}]};
  const coins={id:'gold',owner:'user',name:'Gold',category:'currency',quantity:15,tags:[]};
  db.entries.push({id:'_inventory_initial',key:'0'.repeat(64),values:{inventory:{items:[coins]}}});
  await load();
  await page.evaluate(()=>localStorage.setItem('janitor-lens:context:2:123',JSON.stringify({links:true})));
  const answer=await ask([user],'A vendor.\n<lens_state>{"inventory":{"changes":[{"action":"remove","id":"gold","quantity":5}]}}</lens_state>');
  const outbound=await page.evaluate(()=>forwarded.at(-1));
  assert.equal(outbound.tools,undefined);
  assert.match(outbound.messages[0].content,/Currency verification is unavailable/);
  await page.evaluate(text=>saveReply(text),answer);
  await page.getByText('Read links · 1 source').waitFor();
  const state=db.entries.find(e=>e.id==='2').values.inventory;
  assert.deepEqual(state.items,[coins]);
  assert.match(state.error,/requires a currency lookup/);
  assert.deepEqual(errors,[]);
});

test('a rate limit keeps the reply usable and cancellation stops a pending page read',async t=>{
  const {page,ask,errors}=await setup(t);
  const user={role:'user',content:'See https://example.org/page'};
  await page.evaluate(()=>{
    localStorage.setItem('janitor-lens:context:2:123',JSON.stringify({links:true}));
    window.failWeb=true;
  });
  const answer=await ask([user],'The page is unavailable.');
  await page.evaluate(reply=>saveReply(reply),answer);
  await page.getByText('Read links · Unavailable').click();
  await page.getByText(/Web service rate limit/).waitFor();
  await page.evaluate(message=>{
    window.stallWeb=true;
    window.waitForStop=startReply([message]).then(()=>false,e=>e.name);
  },user);
  await page.waitForFunction(()=>webCalls.length===2);
  const result=await page.evaluate(async()=>{
    cancelReply.abort();
    return [await waitForStop,canceledId===webCalls.at(-1).id,forwarded.length];
  });
  assert.deepEqual(result,['AbortError',true,1]);
  assert.equal(await page.locator('[data-lens-web-progress]').count(),0);
  assert.deepEqual(errors,[]);
});
