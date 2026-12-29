const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { test } = require('node:test');
const engine = require('./support/browser.cjs');

async function editor(t, profile = {}) {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 325, height: 525 } });
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.setContent('<style>body{width:305px;margin:10px;background:#303137}</style><form></form>');
  for (const script of ['picker','connection']) {
    await page.addScriptTag({ path:resolve(__dirname, '../src-tauri/scripts/' + script + '.js') });
  }
  await page.evaluate(initial => {
    window.calls = [];
    window.catalogs = [];
    window.lensCapabilities = {catalog:(url,records)=>catalogs.push({url,records})};
    window.__TAURI__ = { core: { async invoke(cmd,{url,key}) {
      window.calls.push([cmd,url,key]);
      if (window.stall) return new Promise(resolve=>window.finish=resolve);
      return [{id:'vendor/vision',vision:true}, {id:'vendor/chat'}];
    }}};
    window.draft = {name:'',url:'',key:'',model:'',...initial};
    const fields = {};
    const form = document.querySelector('form');
    form.oninput = e => { window.draft[e.target.name] = e.target.value; };
    for (const [name,value] of Object.entries(window.draft)) {
      const field = document.createElement('input');
      field.name=name;
      field.id='proxy-'+name;
      field.value=value;
      if (name==='key') field.type='password';
      // React's controlled input tracker would miss a direct .value assignment.
      Object.defineProperty(field, 'value', {
        get: Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').get,
        set() { throw new Error('Bypassed React input tracking'); },
      });
      form.append(field);
      fields[name]=field;
    }
    const save=document.createElement('button');
    save.type='button';
    save.textContent='Save';
    save.onclick=()=>window.saved={...draft};
    form.append(save);
    window.editor=new LensProxyEditor(fields.model,fields.url,fields.key);
  },profile);
  return page;
}

test('React receives the normalized URL and selected ID without duplicated fields or submission', async t=>{
  const page=await editor(t);
  assert.equal(await page.locator('form').evaluate(el=>el.scrollWidth),305);
  await page.fill('#proxy-name','Personal');
  await page.fill('#proxy-url','https://openrouter.ai/api/v1/');
  await page.fill('#proxy-key',' token ');
  assert.equal(await page.locator('input[type=password]').count(),1);
  assert.deepEqual(await page.evaluate(()=>calls),[]);
  await page.click('#trigger');
  await page.getByRole('combobox').fill('vision');
  await page.getByRole('combobox').press('Enter');
  const url='https://openrouter.ai/api/v1/chat/completions';
  assert.deepEqual(await page.evaluate(()=>calls),[['list_models',url,'token']]);
  assert.deepEqual(await page.evaluate(()=>catalogs),[{url,records:[{id:'vendor/vision',vision:true},{id:'vendor/chat'}]}]);
  assert.equal(await page.evaluate(()=>window.saved),undefined);
  await page.getByRole('button',{name:'Save'}).click();
  assert.deepEqual(await page.evaluate(()=>saved),{name:'Personal',url,key:' token ',model:'vendor/vision'});
  await page.evaluate(()=>window.editor.destroy());
  assert.equal(await page.locator('#trigger').count(),0);
  assert.equal(await page.locator('#proxy-model').count(),1);
});

test('equivalent URLs retain the key, changing providers requires a newly entered key', async t=>{
  const url='https://api.rout.my/v1/chat/completions';
  const page=await editor(t,{url,key:'stored',model:'manual'});
  const choose=async()=>{
    await page.click('#trigger');
    await page.getByRole('option',{name:'vendor/chat'}).click();
  };
  await page.fill('#proxy-url','https://api.rout.my/v1/');
  await choose();
  assert.equal(await page.evaluate(()=>draft.key),'stored');
  await page.fill('#proxy-url','https://api.rout.my/custom');
  assert.equal(await page.evaluate(()=>draft.key),'');
  await page.getByText('URL changed.',{exact:false}).waitFor();
  await choose();
  await page.fill('#proxy-key','replacement');
  await choose();
  await page.fill('#proxy-url','https://api.deepseek.com');
  assert.equal(await page.inputValue('#proxy-key'),'');
  // Simulate the site restoring the previous draft during a React re-render.
  await page.evaluate(()=>{
    const field=document.querySelector('#proxy-key');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'stored');
    field.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await choose();
  assert.deepEqual(await page.evaluate(()=>calls),[
    ['list_models',url,'stored'],
    ['list_models','https://api.rout.my/custom/chat/completions',null],
    ['list_models','https://api.rout.my/custom/chat/completions','replacement'],
    ['list_models','https://api.deepseek.com/chat/completions',null],
  ]);
  await page.getByRole('button',{name:'Save'}).click();
  assert.equal(await page.evaluate(()=>saved.key),'');
});

test('unsupported catalog endpoints stay local and manual model IDs still work with base URLs', async t=>{
  const page=await editor(t);
  for (const address of [
    'http://example.org/v1','https://example.org/v1?x=abc','https://user@example.org/v1',
    'http://localhost.example.org:8000/v1','https://example.org/chat/completions/chat/completions',
    'https://127.0.0.1/v1','http://localhost:8765/v1','http://127.0.0.1:8766/v1','https://192.168.1.1:8000/v1',
  ]) {
    assert.equal(await page.evaluate(a=>lensProxyEndpoint(a),address),null);
  }
  await page.fill('#proxy-url','https://user@example.org/v1');
  await page.click('#trigger');
  await page.locator('#status.error').waitFor();
  assert.deepEqual(await page.evaluate(()=>calls),[]);
  await page.getByRole('combobox').press('Escape');
  await page.fill('#proxy-model','local-vision');
  for (const base of ['https://example.org/custom/api/v1','https://api.deepseek.com/v1',
    'http://localhost:9000/v1','http://127.0.0.1:8000/v1']) {
    const url=base+'/chat/completions';
    for (const address of [url+'/',base]) {
      await page.fill('#proxy-url',address);
      await page.getByRole('button',{name:'Save'}).click();
      assert.equal(await page.evaluate(()=>saved.url),url);
      assert.equal(await page.evaluate(()=>saved.model),'local-vision');
    }
  }
});

test('editing the provider discards any pending model list',async t=>{
  const page=await editor(t,{url:'https://example.org/v1',key:'secret',model:'manual'});
  await page.evaluate(()=>window.stall=true);
  await page.click('#trigger');
  await page.waitForFunction(()=>window.finish);
  await page.fill('#proxy-url','https://new.example.org/v1');
  await page.evaluate(()=>finish(['stale']));
  assert.equal(await page.locator('#panel').isVisible(),false);
  assert.deepEqual(await page.evaluate(()=>catalogs),[]);
  assert.equal(await page.inputValue('#proxy-model'),'manual');
  assert.equal(await page.inputValue('#proxy-key'),'');
});
