const assert = require('node:assert/strict');
const {test} = require('node:test');
const {integration} = require('./fixtures/integration.cjs');
const {resolve} = require('node:path');
const engine = require('./support/browser.cjs');

async function open(t,doc,{tasks=false,storyTime='',opening,updates=false}={}) {
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1170,height:770}});
  page.setDefaultTimeout(2800);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(()=>assert.deepEqual(errors,[]));
  await page.addInitScript({content:integration()});
  await page.addInitScript(({doc,storyTime,opening,updates})=>{
    window.db=JSON.parse(localStorage.testMap || 'null') || {revision:doc?1:0,document:doc};
    window.calls=[];
    const invoke=async (name,args)=>{
      if(name==='lens_interface')return {theme:'dark',inset:true,sidebar:false};
      if(name==='lens_fetch')calls.push('outbound');
      if(name!=='scene_trackers')return;
      const {chat,op}=args;
      if(op.type==='load')return {entries:opening?[{id:'_inventory_initial',key:'0'.repeat(64),values:opening}]:[],
        settings:storyTime?{enabled:true,story:updates,display:'bar',
        fields:[{id:'datetime',type:'datetime',enabled:true,prompt:'Track story time',name:'Date & Time',
          color:'#bfa8ef',style:'plain',initial:storyTime},
          {id:'participants',type:'list',enabled:true,prompt:'Who is here?',name:'Participants',color:'#9bbbf3',style:'plain'},
          {id:'inventory',type:'inventory',enabled:true,prompt:'Items',name:'Inventory',color:'#e4b578',style:'plain',lookup:false}]}:undefined};
      if(chat!=='123')throw Error('wrong chat');
      if(op.type==='memoryload')return structuredClone(db);
      if(op.type==='memorysave'){
        if(db.revision!==op.revision)throw 'Memory changed in another tab.';
        if(op.sources?.length) throw Error('Map touched the archive');
        localStorage.testMap=JSON.stringify(window.db={revision:db.revision+1,document:structuredClone(op.document)});
        calls.push(op.type);
        return {revision:db.revision};
      }
    };
    window.__TAURI_INTERNALS__={invoke};
    window.__TAURI__={core:{invoke}};
  },{doc,storyTime,opening,updates});
  await page.route('**/*',route=>route.request().isNavigationRequest()?
    route.fulfill({contentType:'text/html',body:`<meta charset="utf-8"><title>JanitorAI</title><style>
    *{box-sizing:border-box} body{margin:0;background:#212121;color:white;font:16px/1.5 system-ui}
    button{color:inherit;background:none;border:none;font:inherit;cursor:pointer}
    [data-chat-header]{display:flex;position:fixed;inset:0 0 auto;flex-direction:column;z-index:11}
    ._headerGrid_x{display:grid} ._menuWrapper_x{display:flex;gap:6px}
    ._customDivider_x{display:flex;position:relative;min-width:80%;height:24px;overflow:hidden}
    textarea{margin-top:100px}
    </style><div id="root">
    <div data-chat-header><div class="_headerGrid_x"><div></div>
      <div class="_menuWrapper_x"><button class="_apiTag_x">using proxy</button><button>☰</button></div></div>
      <div class="_customDivider_x"><span class="_customDividerText_x">Assistant</span></div></div>
    <textarea id="draft">Original draft</textarea>
    </div>`}) :route.abort());
  await page.goto('https://janitorai.com/chats/123');
  const trigger=page.locator(tasks?'#tasks':'#memoryMap');
  const panel=page.locator(tasks?'[data-lens-tasks]':'[data-lens-memory-map]');
  await trigger.click();
  await panel.locator('dialog[open]').waitFor();
  return {page,trigger,panel,get:key=>panel.locator('#'+key)};
}

const link=(from,to,relation)=>({from,to,relation});
const story={
  base:'Intro',baseThrough:'1',remote:'Intro\n\nAlice met Daniel.',remoteThrough:'4',through:'4',archive:true,recall:false,prompt:'',
  events:[{id:'one',from:'2',to:'4',title:'At the market',text:'Alice met Daniel.',time:'Today',location:'Market',
    tags:[],participants:['Alice','Bob','Daniel','Claire','Edgar'],relations:[link('Alice','Bob','trusts'),link('Bob','Alice','admires'),
      link('Alice','Daniel','owes a favor'),link('Claire','Alice','mentor'),link('Alice','Edgar','investigates')]}],
  map:{people:[{name:'Alice',state:'Looking for the ledger'},{name:'Daniel',state:'At the market'}],relations:[]}
};
test('Keep after deleting every message carries the scene into the header, map and task clock',async t=>{
  const opening={datetime:'Day 6',participants:['Daniel']};
  const {page,panel,get}=await open(t,story,{storyTime:'Day 1',opening});
  assert.match(await get('subtitle').textContent(),/In this scene/);
  assert.equal(await get('name').inputValue(),'Daniel');
  assert.equal(await get('editAliases').textContent(),'+ Add alias');
  await get('editAliases').click();
  assert.ok(await get('aliases').evaluate(el=>el.matches(':focus')));
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'detached'});
  await page.locator('[data-lens-scene]').getByText('Day 6',{exact:true}).waitFor();
  await page.locator('#tasks').click();
  await page.locator('[data-lens-tasks]').getByText('Story time · Day 6',{exact:true}).waitFor();
});

test('header edits an empty map with trackers off, restores and cancels without changing the composer',async t=>{
  const {page,trigger,panel,get}=await open(t,null);
  assert.ok(await get('results').isHidden());
  await get('name').fill('Alice');
  await get('aliases').fill('Al');
  await panel.getByText('Add to map').click();
  assert.match(await get('editAliases').textContent(),/^Al/);
  await get('editAliases').click();
  assert.equal(await get('aliases').inputValue(),'Al');
  await get('editName').click();
  await get('addTask').click();
  await get('entryText').fill('Look for the key');
  await get('done').click();
  await panel.getByText('1 open task',{exact:true}).waitFor();
  await get('addLink').click();
  await get('to').fill('Bob');
  await get('relation').fill('friend');
  await get('both').check();
  await get('locked').check();
  await get('done').click();
  assert.equal(await panel.locator('.edge').count(),2);
  await get('recall').check();
  await get('save').click();
  await panel.waitFor({state:'detached'});
  const data=await page.evaluate(()=>({calls,db}));
  assert.deepEqual(data.calls,['memorysave']);
  assert.equal(data.db.document.mapOnly,true);
  assert.equal(data.db.document.recall,true);
  assert.deepEqual(data.db.document.events,[]);
  assert.deepEqual(data.db.document.map.relations,[link('Alice','Bob','friend'),link('Bob','Alice','friend')]);
  await page.reload();
  await trigger.click();
  await get('query').fill('Al');
  await page.keyboard.press('Enter');
  await panel.getByText('Look for the key',{exact:true}).click();
  assert.equal(await get('entryText').inputValue(),'Look for the key');
  await get('entryText').fill('Has the key');
  await page.keyboard.press('Escape');
  await get('yes').click();
  assert.equal(await page.locator('#draft').inputValue(),'Original draft');
  assert.equal(await page.evaluate(()=>db.document.map.entries[0].text),'Look for the key');
  await trigger.click();
  await get('addNote').click();
  await get('entryText').fill('Another draft');
  await page.evaluate(()=>db.revision++);
  await get('save').click();
  await get('notice').getByText(/Another tab/).waitFor();
  await page.evaluate(()=>{history.pushState(null,'','/chats/456');window.dispatchEvent(new Event('lens-location'));});
  await panel.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>calls.length),0);
});

test('manual directional override, restore and narrow view preserve saved prose, scene changes and archive',async t=>{
  const {page,trigger,panel,get}=await open(t,story);
  assert.ok(await get('results').isHidden());
  if(process.env.MAP_PREVIEW) {
    await get('addTask').click();
    await get('entryText').fill('Ask Bob about the missing page.');
    await get('done').click();
    await panel.locator('dialog').screenshot({path:resolve(__dirname,'../docs/screenshots/memory-map.png')});
    await get('undo').click();
  }
  await panel.locator('.edge').getByText('trusts',{exact:true}).click();
  await get('relation').fill('distrusts');
  await get('save').click();
  await panel.waitFor({state:'detached'});
  const saved=await page.evaluate(()=>db.document);
  assert.deepEqual(saved.events,story.events);
  assert.equal(saved.remote,story.remote);
  assert.equal(saved.through,story.through);
  assert.equal(saved.archive,true);
  assert.ok(saved.map.relations[0].editId);
  assert.deepEqual(saved.map.relations.map(({editId,...edge})=>edge),[link('Alice','Bob','distrusts')]);
  await trigger.click();
  await panel.locator('.edge').getByText('distrusts',{exact:true}).click();
  await panel.getByText('Use scene relationship').click();
  await panel.locator('.edge').getByText('trusts',{exact:true}).waitFor();
  await page.setViewportSize({width:490,height:662});
  await panel.locator('[data-character="Bob"]').click();
  assert.equal(await get('name').inputValue(),'Bob');
  assert.ok(await panel.locator('dialog').evaluate(el=>el.clientWidth>=el.scrollWidth));
  await get('save').click();
  await panel.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>db.document.map.relations),[]);
});

test('shared map memories, private notes and tasks are editable before any chat messages',async t=>{
  const {page,trigger,panel,get}=await open(t,null);
  await get('name').fill('Wiscus');
  await panel.getByText('Add to map').click();
  await get('addMemory').click();
  await get('entryText').fill('The court stripped him of his title.');
  await get('entryTime').fill('Five years ago');
  await get('entryLocation').fill('Capital');
  await get('entryPeople').fill('Judge');
  await get('entryVisibility').selectOption('selected');
  await get('done').click();
  await get('notice').getByText(/at least one/).waitFor();
  await get('audienceNames').getByRole('button',{name:'Wiscus'}).click();
  await get('done').click();
  await panel.locator('[data-character="Judge"]').click();
  await panel.getByText('The court stripped him of his title.').click();
  await get('entryText').fill('The court revoked his title.');
  await get('done').click();
  await page.setViewportSize({width:390,height:680});
  await get('addNote').click();
  await get('entryVisibility').selectOption('hidden');
  await get('entryText').fill('<img src=x> His title is a secret.');
  assert.ok(await panel.locator('dialog').evaluate(el=>el.clientWidth>=el.scrollWidth));
  await get('done').click();
  assert.equal(await panel.locator('img').count(),0);
  await get('addTask').click();
  await get('entryText').fill('Buy water');
  await get('otherPeople').locator('summary').click();
  await get('otherPeople').getByRole('button',{name:'Wiscus'}).click();
  await get('done').click();
  const task=panel.getByRole('checkbox',{name:/Complete task/});
  await task.click();
  await panel.getByText('Completed tasks · 1').click();
  await panel.getByRole('checkbox',{name:/Reopen task/}).click();
  await task.click();
  await get('save').click();
  await panel.waitFor({state:'detached'});
  const data=await page.evaluate(()=>db.document);
  assert.equal(data.remote,'');
  assert.equal(data.through,null);
  assert.deepEqual(data.events,[]);
  const [event,note,work]=data.map.entries;
  assert.equal(data.map.entries.length,3);
  assert.deepEqual(event,{id:event.id,kind:'memory',owner:'Wiscus',text:'The court revoked his title.',time:'Five years ago',
    location:'Capital',participants:['Judge'],visibility:'selected',knownBy:['Wiscus'],done:false});
  assert.equal(note.visibility,'hidden');
  assert.equal(note.owner,'Judge');
  assert.equal(work.done,true);
  assert.deepEqual(work.participants,['Wiscus']);
  await page.reload();
  await page.getByRole('button',{name:'Story tools'}).click();
  await trigger.click();
  await panel.getByText('The court revoked his title.').click();
  assert.equal(await get('entryVisibility').inputValue(),'selected');
  await get('removeEntry').click();
  await get('yes').click();
  assert.equal(await panel.getByText('The court revoked his title.').count(),0);
  await get('undo').click();
  await panel.getByText('The court revoked his title.').waitFor();
  assert.deepEqual(await page.evaluate(()=>calls),[]);
});

test('filter a busy character card and reopen a shared task from the other character',async t=>{
  const entries=Array.from({length:6},(_,i)=>({id:'entry-'+i,kind:i?'note':'task',text:i?'Note '+i:'Buy water',
    time:'',location:'',knownBy:[],visibility:'context',owner:'Alice',participants:i?[]:['Bob'],done:false}));
  const {panel,get}=await open(t,{...story,map:{people:[],relations:[],entries}});
  await panel.getByRole('button',{name:'Tasks',exact:true}).click();
  await panel.getByRole('checkbox',{name:/Complete task/}).click();
  await panel.locator('[data-character="Bob"]').click();
  await panel.getByText('Completed tasks · 1').click();
  await panel.getByRole('checkbox',{name:/Reopen task/}).click();
  assert.equal(await panel.locator('.caption').getByText('1 open task').count(),2);
  await panel.getByText('Buy water',{exact:true}).click();
  assert.equal(await get('entryOwner').textContent(),'Alice');
  await get('entryText').fill('Bring water');
  await get('done').click();
  await panel.locator('[data-character="Alice"]').click();
  await panel.getByRole('button',{name:'Tasks',exact:true}).click();
  await panel.getByText('Bring water',{exact:true}).waitFor();
});

test('chat tasks work without scene tracking, reuse map entries, and reject stale edits',async t=>{
  const {page,trigger,panel,get}=await open(t,null,{tasks:true});
  await panel.getByText('No tasks yet').waitFor();
  await get('new').click();
  await get('entryText').fill('Return the key');
  await get('assignee').fill('Alice');
  await get('schedule').locator('summary').click();
  await get('deferUntil').fill('Day 5');
  await get('completeAt').fill('Day 4');
  await get('done').click();
  await get('notice').getByText(/same calendar/).waitFor();
  await get('completeAt').fill('Day 6 18:30');
  await get('done').click();
  await panel.getByText(/Waiting for story time/).waitFor();
  await get('save').click();
  await panel.waitFor({state:'detached'});
  const data=await page.evaluate(()=>db.document);
  assert.equal(data.map.entries[0].owner,'Alice');
  assert.equal(data.map.entries[0].deferUntil,'Day 5');
  assert.equal(data.map.entries[0].completeAt,'Day 6 18:30');
  assert.equal(data.mapOnly,true);
  await page.locator('#memoryMap').click();
  const map=page.locator('[data-lens-memory-map]');
  await map.getByText('Return the key',{exact:true}).click();
  assert.equal(await map.locator('#completeAt').inputValue(),'Day 6 18:30');
  await map.locator('#deferUntil').fill('');
  await map.locator('#completeAt').fill('');
  await map.locator('#save').click();
  await map.waitFor({state:'detached'});
  await trigger.click();
  await panel.getByText('Return the key',{exact:true}).click();
  await get('entryText').fill('Return the letter');
  await page.evaluate(()=>db.revision++);
  await get('save').click();
  await get('notice').getByText(/Another tab/).waitFor();
  assert.equal(await page.evaluate(()=>db.document.map.entries[0].text),'Return the key');
  await page.keyboard.press('Escape');
  await get('yes').click();
  assert.equal(await page.locator('#draft').inputValue(),'Original draft');
  assert.deepEqual(await page.evaluate(()=>calls),['memorysave','memorysave']);
});
test('task list uses the story clock and lets users complete saved commitments alongside authored tasks',async t=>{
  const task=(id,fields={})=>({id,kind:'task',owner:'Alice',participants:['Bob'],text:'Task '+id,
    time:'',location:'',knownBy:[],visibility:'context',done:false,...fields});
  const entries=[task('water',{text:'Buy water'}),task('missive',{owner:'Claire',text:'Send the letter',completeAt:'Day 6 08:00'}),
    task('journey',{text:'Visit the palace',deferUntil:'Day 6',completeAt:'Day 8'}),
    task('book',{text:'Deliver the book',completeAt:'Day 5 09:00'}),
    task('box',{text:'Return box',done:true,completeAt:'Day 4 22:00'})];
  const doc={...story,map:{...story.map,entries},events:[{...story.events[0],pending:['Resolve the dispute']}]};
  const {page,panel,get}=await open(t,doc,{tasks:true,storyTime:'Day 5 12:00'});
  assert.ok(await get('storyHint').isVisible());
  assert.equal(await get('counts').textContent(),'Story time · Day 5 12:00');
  for (const name of ['open','deferred','scheduled','completed']) {
    assert.equal(await get('taskList').locator('.entry-row.'+(name==='completed'?'done':name)).count(),['open','completed'].includes(name)?2:1);
  }
  assert.equal(await get('threads').count(),0);
  await panel.getByText('Resolve the dispute',{exact:true}).click();
  await get('taskSource').getByText('From At the market').click();
  await get('taskSource').getByText('Alice met Daniel.').waitFor();
  await get('back').click();
  await get('taskQuery').fill('Claire');
  assert.equal(await get('taskList').locator('.entry-row').count(),2);
  await get('taskQuery').fill('');
  await panel.getByRole('checkbox',{name:/Complete task.*Resolve the dispute/}).click();
  if (process.env.TASK_PREVIEW) await panel.locator('dialog').screenshot({path:process.env.TASK_PREVIEW});
  await get('taskQuery').fill('Send the letter');
  assert.equal(await get('taskList').locator('.entry-row').count(),1);
  await get('taskQuery').fill('');
  await get('taskFilter').getByRole('button',{name:/Completed/}).click();
  await panel.getByRole('checkbox',{name:/Reopen task.*Return box/}).click();
  await panel.getByRole('checkbox',{name:/Reopen task.*Deliver the book/}).click();
  await get('taskFilter').getByRole('button',{name:/Open/}).click();
  await panel.getByText('Deliver the book',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:660});
  assert.ok(await panel.locator('dialog').evaluate(el=>el.clientWidth>=el.scrollWidth));
  await panel.getByText('Buy water',{exact:true}).click();
  await get('entryText').fill('Bring drinking water');
  await get('done').click();
  await get('save').click();
  await panel.waitFor({state:'detached'});
  const saved=await page.evaluate(()=>db.document);
  assert.deepEqual(saved.events,doc.events);
  assert.equal(saved.remote,story.remote);
  assert.equal(saved.map.entries[0].text,'Bring drinking water');
  assert.equal(saved.map.entries.find(e=>e.text==='Resolve the dispute').done,true);
  assert.ok(!('completeAt' in saved.map.entries[3]));
  assert.ok(!saved.map.entries[4].done && !saved.map.entries[4].completeAt);
  for (const width of [500,760,1170]) {
    await page.setViewportSize({width,height:720});
    await page.waitForFunction(()=> {
      const scene=document.querySelector('[data-lens-scene]').shadowRoot;
      const items=[document.querySelector('#lens-navigation'),...scene.querySelectorAll('#leading button:not([hidden])'),
        document.querySelector('._customDividerText_x'),...scene.querySelectorAll('#shortcuts button'),
        document.querySelector('._menuWrapper_x')].map(e=>e.getBoundingClientRect());
      return items.every((r,i)=>r.width>0 && (!i || r.left>=items[i-1].right));
    });
    const folded=await page.locator('#leading #inventory').count()===0;
    if (folded) await page.locator('#scene').click();
    for (const id of ['inventory','tasks','memoryMap']) await page.locator('#'+id).click({trial:true});
    if (folded) await page.keyboard.press('Escape');
  }
});

test('automatic tasks and links are shared across cards, survive manual edits and support restore',async t=>{
  const task={id:'auto-abc',owner:'Alice',text:'Bring the ledger'};
  const opening={story:{tasks:[task],completed:[],relations:[link('Alice','Bob','distrusts')]}};
  const {page,panel,get,trigger}=await open(t,story,{tasks:true,storyTime:'Day 2',opening,updates:true});
  assert.ok(await get('storyHint').isHidden());
  assert.match(await get('recallRow').getAttribute('title'),/Story updates stay on/);
  await panel.getByRole('checkbox',{name:/Complete task.*ledger/}).click();
  await get('save').click();
  await panel.waitFor({state:'detached'});
  const map=page.locator('[data-lens-memory-map]');
  await page.locator('#memoryMap').click();
  await map.getByText('Completed tasks · 1',{exact:true}).click();
  await map.getByText('Bring the ledger',{exact:true}).click();
  await map.locator('#restoreTask').click();
  await map.locator('#yes').click();
  await map.getByRole('checkbox',{name:/Complete task.*ledger/}).waitFor();
  await map.locator('#inspector').getByText('distrusts',{exact:true}).click();
  await map.getByText('Model · distrusts',{exact:true}).waitFor();
  await map.locator('#relation').fill('protects');
  await map.locator('#locked').check();
  await map.locator('#done').click();
  await map.locator('#save').click();
  await map.waitFor({state:'detached'});
  const saved=await page.evaluate(()=>db.document);
  assert.deepEqual(saved.map.relations,[link('Alice','Bob','protects')]);
  assert.deepEqual(saved.events,story.events);
  assert.ok(!saved.map.entries.some(e=>e.id===task.id));
  await trigger.click();
  await panel.getByText('Bring the ledger',{exact:true}).click();
  await get('removeEntry').click();
  await get('yes').click();
  await get('save').click();
  await panel.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>db.document.map.dismissed),[task.id]);
  await page.reload();
  await trigger.click();
  await get('dismissed').locator('summary').click();
  await get('dismissed').getByRole('button',{name:/Restore task/}).click();
  await panel.getByRole('checkbox',{name:/Complete task.*ledger/}).waitFor();
  await get('save').click();
  await panel.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>db.document.map.dismissed),undefined);
});

test('reopening a task completed by the model survives a reload on the same reply',async t=>{
  const task={id:'water',kind:'task',owner:'Alice',text:'Bring water',participants:[],time:'',location:'',
    knownBy:[],visibility:'context',done:false};
  const doc={...story,map:{...story.map,entries:[task]}};
  const opening={story:{tasks:[],completed:[task.id],relations:[]}};
  const {page,panel,get,trigger}=await open(t,doc,{tasks:true,storyTime:'Day 2',opening});
  await panel.getByText('Alice · Completed by model',{exact:true}).waitFor();
  await panel.getByRole('checkbox',{name:/Reopen task.*water/}).click();
  await get('save').click();
  await panel.waitFor({state:'detached'});
  const manual=await page.evaluate(()=>db.document.map.entries[0]);
  assert.ok(manual.version);
  assert.equal(manual.done,false);
  await page.reload();
  await trigger.click();
  await panel.getByRole('checkbox',{name:/Complete task.*water/}).waitFor();
  assert.equal(await panel.locator('.entry-row').count(),1);
  assert.deepEqual(await page.evaluate(()=>calls),[]);
});

test('suggested aliases can be reviewed and a linked task exposes saved progress and scene',async t=>{
  const doc=structuredClone(story);
  doc.events[0].aliases=[{name:'Alice',alias:'Ally'}];
  doc.events[0].taskRefs=['auto-abc'];
  const opening={story:{tasks:[{id:'auto-abc',owner:'Alice',text:'Find the ledger'}],completed:[],relations:[],
    updates:[{ref:'auto-abc',description:'Found a map',due:'Next week'}]}};
  const {page,panel,get}=await open(t,doc,{opening,storyTime:'Day 2',updates:true});
  await panel.getByText('+ Ally',{exact:true}).click();
  assert.equal(await get('aliases').inputValue(),'Ally');
  await get('options').getByRole('button',{name:'Done'}).click();
  await panel.getByText('Find the ledger',{exact:true}).click();
  assert.equal(await get('progressText').inputValue(),'Found a map');
  await panel.getByText('Task history').click();
  await panel.getByText('At the market',{exact:true}).click();
  await panel.getByText('Alice met Daniel.',{exact:true}).waitFor();
  await get('progressText').fill('Crossed the marsh');
  await get('save').click();
  await panel.waitFor({state:'detached'});
  const saved=await page.evaluate(()=>db.document);
  assert.equal(saved.aliases[0].aliases[0],'Ally');
  assert.equal(saved.map.entries.find(e=>e.id==='auto-abc').description,'Crossed the marsh');
});
