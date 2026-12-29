const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const engine = require('./support/browser.cjs');
const catalog=require('../ui/locales/ru-story.json');
const source=name=>readFileSync(resolve(__dirname,'../src-tauri/scripts/'+name+'.js'),'utf8');

test('Story locale leaves built-in model fields, authored labels and inventory diagnostics intact',()=>{
  const code=['inventory','trackers'].map(source).join('\n');
  const inspect=Function('catalog',source('locale')+`
    const lensT=lensTranslator({ru:catalog},'test','ru');
    const lensAttachmentChat=()=>null,window={addEventListener(){}},BroadcastChannel=undefined;
    ${code}
    const settings=lensTrackers.settings();
    const raw=lensInventory.resolve(null,{changes:[{action:'remove',quantity:2,name:'X',category:'food'}]});
    return {fields:settings.fields.map(f=>[f.name,lensTrackers.displayName(f)]),
      custom:lensTrackers.displayName({id:'t_user',name:'Inventory'}),
      renamed:lensTrackers.displayName({id:'location',name:'Inventory'}),
      raw,translated:lensInventory.describeError(raw.error),request:lensInventory.context(raw)};
  `);
  const {fields,custom,renamed,raw,translated,request}=inspect(catalog);
  assert.deepEqual(fields,[['Date & Time','Дата и время'],['Location','Место'],['Participants','Участники'],['Inventory','Инвентарь']]);
  assert.equal(custom,'Inventory');
  assert.equal(renamed,'Inventory');
  assert.match(raw.error,/No inventory changes/);
  assert.equal(request.error,raw.error);
  assert.match(translated,/Инвентарь не изменился/);
});

test('Russian map, tasks and memory preserve user words matching a translated label',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:720}});
  page.setDefaultTimeout(2500);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  t.after(()=>assert.deepEqual(errors,[]));
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<style>body{margin:0}</style><div id="journal"></div>'}));
  await page.goto('https://lens.test/');
  await page.addScriptTag({content:source('locale')+`
    const lensT=lensTranslator({ru:${JSON.stringify(catalog)}},'test','en');
    const lensMemoryPanel={session(){}},lensAttachmentChat=()=>({id:'chat'});
    const lensTrackers={async ready(){},settings:()=>({enabled:false}),story:()=>undefined};
    const lensContext={notify(msg){window.lastNotice=msg;}};
    window.__TAURI_INTERNALS__={invoke:async (cmd,args)=>{
      if(cmd!=='scene_trackers')throw Error(cmd);
      if(args.op.type==='memoryload')return {revision:0};
      if(args.op.type==='memorysave')window.saved=args.op.document;
      return {revision:1};
    }};
  `});
  for(const name of ['memoryGraph','memorySchedule','story','memoryJournal','memoryMapModel','memoryMapView','memoryMapEntries',
    'memoryCanvas','memoryMap','memoryTasks','memoryViews','memoryUI'])await page.addScriptTag({content:source(name)});
  await page.evaluate(()=>{lensT.set('ru-RU');return lensMemoryMap.open();});
  const dialog=page.locator('dialog[open]');
  assert.equal(await dialog.locator('#mapTitle').textContent(),'Карта памяти');
  await dialog.locator('#name').fill('Location');
  await dialog.getByText('Добавить на карту').click();
  await dialog.locator('#addNote').click();
  await dialog.locator('#entryText').fill('Inventory');
  await dialog.locator('#done').click();
  await dialog.locator('#save').click();
  await dialog.waitFor({state:'detached'}).catch(async e=>assert.fail(await dialog.locator('#notice').textContent()||e.message));
  const entry=await page.evaluate(()=>saved.map.entries[0]);
  assert.equal(entry.owner,'Location');
  assert.equal(entry.text,'Inventory');
  assert.equal(entry.kind,'note');
  await page.evaluate(()=>lensMemoryTasks.open());
  assert.equal(await dialog.locator('#mapTitle').textContent(),'Задачи');
  await dialog.locator('#new').click();
  assert.equal(await dialog.locator('#entryText').getAttribute('placeholder'),'Купить воды и принести её в лагерь.');
  await dialog.locator('#close').click();
  await page.evaluate(()=>{
    const draft={document:{events:[],base:'Inventory',prompt:''},defaultPrompt:'Keep prompts in English.',summary:'Inventory'};
    window.view=createLensMemoryUI(document.getElementById('journal'),draft);
  });
  const journal=page.locator('#journal');
  assert.equal(await journal.locator('#base').inputValue(),'Inventory');
  assert.equal(await journal.locator('#prompt').inputValue(),'Keep prompts in English.');
  assert.equal(await journal.locator('#save').textContent(),'Сохранить в Janitor');
  assert.equal(await page.evaluate(()=>document.body.scrollWidth),390);
});
