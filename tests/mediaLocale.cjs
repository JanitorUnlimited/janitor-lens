const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const engine = require('./support/browser.cjs');
const catalog=require('../ui/locales/ru-media.json');
const script=name=>readFileSync(resolve(__dirname,'../src-tauri/scripts/'+name+'.js'),'utf8');

test('Russian media controls keep English protocol IDs, prompts, model names and user data intact',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:360,height:640}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(3000);
  await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:`
    <button id="add">+</button><div id="models"></div><div id="illustrate"></div>
    <form><input id="model"><input id="url" value="https://provider.test/v1">
    <button type="button" id="commit">Сохранить</button></form>`}));
  await page.goto('https://janitorai.com/chats/123');
  await page.evaluate(dict=>{
    window.catalog=dict;
    window.lensAttachmentChat=()=>({id:'123'});
    window.lensContext={read:()=>({persona:true,world:true})};
    window.lensMemorySource={current:()=>({store:{userStore:{config:{
      api:'openai',open_ai_mode:'proxy',selectedProxyConfigId:'direct',
      proxyConfigurations:[{id:'direct',name:'Character',model:'Style',apiUrl:'https://provider.test/v1'}]
    }}}})};
    window.lensWebInvoke=async (cmd,{action})=>{
      if (cmd==='illustration_presets') return [{id:'one',name:'Save',prompt:'Style',direct:false}];
      if (cmd==='illustration_settings') return {defaults:{preferred:'',avoid:''},instructions:'',appearanceInstructions:'',custom:null};
      if (action==='list') return [{id:'ref',role:'Location',name:'Name',note:'Save'}];
      if (action==='read') return document.createElement('canvas').toDataURL();
      throw new Error('Unexpected IPC');
    };
  },catalog);
  await page.addScriptTag({content:[
    script('locale'),"const lensT=lensTranslator({ru:catalog},'test','en');",
    ...['feedback','connection','picker','modelRoutes','modelCapabilities','models','toolkit',
      'illustrationPrompt','illustrationAppearance','illustrationSettings','illustrationReferences','illustrationUI'].map(script)
  ].join('\n')});
  await page.evaluate(()=>{
    new LensProxyEditor(document.querySelector('#model'),document.querySelector('#url'));
    lensToolkit.mount(document.querySelector('#add'));
  });
  await page.getByRole('button',{name:'Toolkit',exact:true}).click();
  await page.evaluate(()=>lensT.set('ru-RU'));
  const tools=page.getByRole('dialog',{name:'Инструменты'});
  await tools.getByRole('switch',{name:'Поиск в интернете'}).waitFor();
  assert.match(await tools.locator('#vision').textContent(),/Распознавание изображений/);
  assert.ok(await tools.evaluate(n=>n.scrollWidth<=n.clientWidth));
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-lens-models] #trigger').textContent().then(s=>s.trim()),'Модели');
  await page.locator('#commit').click();
  assert.equal(await page.locator('#url').inputValue(),'https://provider.test/v1/chat/completions');
  await page.evaluate(()=>{lensModels.mount(document.querySelector('#models'));});
  const row=page.locator('#models [data-role=chat]');
  assert.equal(await row.locator('.resolved').textContent(),'Character · Style');
  await row.getByText('Возможности').click();
  assert.equal(await row.locator('dd').first().textContent(),'Неизвестно');
  assert.equal(await page.locator('#models #save').textContent(),'Сохранить');
  assert.ok(await page.locator('#models #body').evaluate(n=>n.scrollWidth<=n.clientWidth));
  await page.evaluate(async()=>{
    window.editor=new LensIllustrationUI();
    await editor.show();
  });
  const editor=page.locator('[data-lens-illustrator]');
  assert.equal(await editor.locator('#subject').inputValue(),'scene');
  assert.equal(await editor.locator('#subject option[value=scene]').textContent(),'Сцена');
  assert.deepEqual(await editor.locator('#style option').allTextContents(),['Автоматически','Save']);
  assert.match(await page.evaluate(()=>lensIllustrationPrompt.brief),/^You are an art director/);
  assert.ok(await editor.locator('#compose').evaluate(n=>n.scrollWidth<=n.clientWidth));
  await editor.locator('#pickRefs').click();
  const library=page.locator('[data-lens-references]');
  await library.locator('#grid button.photo').click();
  assert.equal(await library.locator('#chosen .name').textContent(),'Name');
  assert.equal(await library.locator('#chosen select').inputValue(),'Location');
  assert.equal(await library.locator('#chosen input').inputValue(),'Save');
  await library.locator('#apply').click();
  // The dialog's close event returns the selection to the editor asynchronously.
  await editor.locator('#refList img[src]').waitFor();
  assert.match(await editor.locator('#refList').textContent(),/Место/);
  assert.deepEqual(await page.evaluate(()=>editor.references),[{id:'ref',role:'Location',note:'Save'}]);
  await editor.locator('#manual').click();
  assert.ok(await editor.locator('#compose').evaluate(n=>n.scrollWidth<=n.clientWidth));
  await page.evaluate(()=>editor.status('Image generation failed (HTTP 503).',true));
  assert.equal(await editor.locator('#status').textContent(),'Ошибка генерации изображения (HTTP 503).');
  await editor.locator('#close').click();
  await page.evaluate(()=>lensIllustrationSettings.mount(document.querySelector('#illustrate'),'123'));
  const prompts=page.locator('#illustrate');
  await prompts.getByText('Системные промпты').waitFor();
  assert.match(await prompts.locator('#writerHint').textContent(),/Написать промпт/);
  assert.match(await prompts.locator('#appearanceHint').textContent(),/Описать внешность/);
  await prompts.locator('#appearanceSummary').click();
  assert.match(await prompts.getByRole('textbox',{name:'Инструкции для описания внешности'}).inputValue(),/^Write a visual description/);
  assert.ok(await prompts.evaluate(n=>n.scrollWidth<=n.clientWidth));
  assert.deepEqual(errors,[]);
});
