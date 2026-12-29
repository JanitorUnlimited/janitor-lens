const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const engine = require('./support/browser.cjs');

const id = 'a01112ea-f736-434a-9e7d-a991421f5412';
const tag = '{{image:' + id + '}}';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const preview = 'button[title="Remove image"]';

async function paste(page, selector, type = 'image/png') {
  return page.locator(selector).evaluate((el, type) => {
    el.focus();
    const clipboardData = new DataTransfer();
    if (type === 'text/plain') clipboardData.setData(type, 'ordinary paste');
    else clipboardData.items.add(new File([Uint8Array.from(atob(window.png), c => c.charCodeAt(0))], 'image', { type }));
    // WebKit's ClipboardEvent constructor may discard the supplied DataTransfer.
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: clipboardData });
    return el.dispatchEvent(event);
  }, type);
}

test('clipboard integration in WebKit (offline, simulated IPC)', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(4000);
  await page.route('**/*', route => route.fulfill({
    contentType: 'text/html',
    body: '<form><textarea placeholder="Type a message..."></textarea><button>Send</button></form>'
      + '<div contenteditable="true">Message</div><article>first ' + tag + ' line</article>'
      + '<script>document.oninput = event => window.draft = event.target.value;</script>'
  }));
  await page.addInitScript(({ id, png }) => {
    window.png = png;
    window.lensOfflinePreview = location.pathname==='/demo.html';
    window.__TAURI_INTERNALS__ = {
      async invoke(action, arg) {
        if (action === 'store_image' && arg instanceof Uint8Array && arg[0] === 137) {
          if (window.hold) await new Promise(resolve => window.resume = resolve);
          return id;
        }
        if (action === 'load_image' && arg.id === id) return 'data:image/png;base64,' + png;
        throw new Error('Bad IPC payload');
      }
    };
  }, { id, png });
  await page.addInitScript({ path: path.resolve(__dirname, '../src-tauri/scripts/composer.js') });

  await page.goto('https://janitorai.com/chats/test');
  await page.waitForFunction(() => document.querySelector('article img')?.naturalWidth === 1);
  assert.equal(await page.textContent('article'), 'first  line');
  await page.evaluate(() => document.querySelector('article').firstChild.data = 'edited');
  assert.equal(await page.textContent('article'), 'edited');

  const editor = page.locator('textarea');
  await editor.fill('Hello world');
  assert.equal(await paste(page, 'textarea', 'text/plain'), true);
  await editor.evaluate(el => el.setSelectionRange(6, 6));
  assert.equal(await paste(page, 'textarea'), false);
  await page.waitForSelector(preview);
  assert.equal(await page.evaluate(() => window.draft), 'Hello ' + tag + 'world');
  await page.click(preview);
  assert.equal(await editor.inputValue(), 'Hello world');
  assert.equal(await page.locator(preview).count(), 0);

  await paste(page, '[contenteditable]');
  await page.waitForSelector(preview);
  assert.ok((await page.textContent('[contenteditable]')).includes(tag));
  await page.click(preview);
  assert.equal(await page.textContent('[contenteditable]'), 'Message');

  await page.evaluate(() => window.hold = true);
  await paste(page, 'textarea');
  await page.waitForFunction(() => !!window.resume);
  await page.evaluate(() => {
    history.pushState({}, '', '/chats/other');
    window.resume();
  });
  await page.waitForSelector('[role=status]');
  assert.equal(await page.getByRole('status').textContent(),'Chat changed. Files were not attached.');
  assert.equal(await editor.inputValue(), 'Hello world');

  await page.goto('http://tauri.localhost/demo.html');
  await paste(page, 'textarea');
  await page.waitForSelector(preview);
  await editor.evaluate(el => el.remove());
  await page.waitForSelector(preview, { state: 'detached' });

  await page.goto('https://example.com/chats/test');
  assert.equal(await paste(page, 'textarea'), true);
  assert.deepEqual(errors, []);
});

test('completed drafts are scoped to their editor and chat, with in-flight saves kept alive', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',
    body:'<textarea>Caption</textarea><div contenteditable="true">Unchanged</div>'}));
  await page.goto('https://janitorai.com/chats/111');
  await page.evaluate(({png,id})=>{
    window.png = png;
    window.dropped = [];
    window.__TAURI_INTERNALS__ = {async invoke(command,args) {
      if (command==='store_image') return id;
      if (command==='load_image') return 'data:image/png;base64,'+png;
      if (command==='discard_images') return dropped.push(...args.ids);
      throw Error('Unexpected command');
    }};
    document.querySelector('textarea').oninput=e=>window.sent=e.target.value;
    window.navigate = route=>{
      history.pushState({},'',route);
      window.dispatchEvent(new Event('lens-location'));
    };
  },{png,id});
  await page.addScriptTag({path:path.resolve(__dirname,'../src-tauri/scripts/composer.js')});
  const ready = async selector=>{
    await paste(page,selector);
    await page.locator(preview).waitFor();
  };
  await ready('textarea');
  await page.evaluate(()=>navigate('/chats/111?preview=true'));
  assert.equal(await page.locator(preview).count(),1);
  await page.evaluate(()=>navigate('/chats/222'));
  assert.equal(await page.locator(preview).count(),0);
  assert.equal(await page.inputValue('textarea'),'Caption');
  assert.equal(await page.evaluate(()=>sent),'Caption');
  assert.deepEqual(await page.evaluate(()=>dropped),[id]);

  await ready('[contenteditable]');
  await page.evaluate(()=>navigate('/chats/333'));
  assert.equal(await page.textContent('[contenteditable]'),'Unchanged');
  assert.deepEqual(await page.evaluate(()=>dropped),[id,id]);

  await ready('textarea');
  await page.evaluate(()=>window.dispatchEvent(new Event('lens-attachments-cleared')));
  assert.equal(await page.locator(preview).count(),0);
  assert.equal(await page.inputValue('textarea'),'Caption');
  assert.deepEqual(await page.evaluate(()=>dropped),[id,id,id]);

  await ready('textarea');
  await page.evaluate(()=>document.querySelector('textarea').remove());
  await page.waitForFunction(()=>dropped.length===4);
  await ready('[contenteditable]');
  await page.evaluate(id=>{
    window.finishSave = lensDrafts.hold([id]);
    document.querySelector('[contenteditable]').remove();
  },id);
  await page.locator(preview).waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>dropped.length),4);
  await page.evaluate(()=>finishSave());
  await page.waitForFunction(()=>dropped.length===5);
  assert.deepEqual(errors,[]);
});

test('clearing attachments drops decoded previews and rejects late reads and stale page restores', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(2500);
  await page.route('**/*', route => route.fulfill({ contentType:'text/html', body:'<article>'+tag+'</article>' }));
  await page.goto('https://janitorai.com/chats/123');
  await page.evaluate(png => {
    window.__TAURI_INTERNALS__ = { async invoke(name) {
      if (name !== 'load_image' || window.cleared) throw Error('Unavailable');
      if (window.hold) await new Promise(resolve => window.resume = resolve);
      return 'data:image/png;base64,'+png;
    } };
  },png);
  await page.addScriptTag({path:path.resolve(__dirname, '../src-tauri/scripts/composer.js')});
  await page.waitForFunction(()=>document.querySelector('img')?.naturalWidth === 1);
  await page.evaluate(tag=>{
    window.hold = true;
    const article = document.createElement('article');
    article.textContent = tag;
    document.body.append(article);
  },tag);
  await page.waitForFunction(()=>!!window.resume);
  await page.evaluate(()=>{
    window.cleared = true;
    window.dispatchEvent(new Event('lens-attachments-cleared'));
    window.resume();
  });
  assert.equal(await page.locator('img[src]').count(),0);
  assert.equal(await page.getByAltText('Image unavailable on this device').count(),2);
  await page.evaluate(png=>{
    document.querySelector('img').src = 'data:image/png;base64,'+png;
    const restore = new Event('pageshow');
    Object.defineProperty(restore,'persisted',{value:true});
    window.dispatchEvent(restore);
  },png);
  assert.equal(await page.locator('img[src]').count(),0);
});

test('an early editor reset hands its draft to the pending provider request', async t => {
  const browser = await engine.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<textarea></textarea>'}));
  await page.goto('https://janitorai.com/chats/111');
  await page.evaluate(({png,id})=>{
    window.png = png;
    window.calls = [];
    window.__TAURI_INTERNALS__ = {async invoke(command,args) {
      if (command==='store_image') return id;
      if (command==='load_image') return 'data:image/png;base64,'+png;
      if (command==='discard_images') return calls.push('discard');
      throw Error('Unexpected command');
    }};
    window.__TAURI__ = {core:{
      Channel: class {constructor(fn){this.send=fn;}},
      async invoke(name,{channel}) {
        if (name!=='lens_fetch') throw Error('Unexpected command');
        calls.push('fetch');
        await new Promise(resolve=>window.end=resolve);
        calls.push('accepted');
        channel.send({status:204});
        channel.send({done:true});
      }
    }};
  },{png,id});
  for (const file of ['bridge','composer']) {
    await page.addScriptTag({path:path.resolve(__dirname,'../src-tauri/scripts/'+file+'.js')});
  }
  await paste(page,'textarea');
  await page.locator(preview).waitFor();
  await page.evaluate(()=>{
    const editor=document.querySelector('textarea');
    const body=editor.value;
    editor.value='';
    window.result=fetch('http://127.0.0.1:8765/00000000-0000-4000-8000-000000000001/v1/chat/completions',
      {method:'POST',body});
    history.pushState({},'','/chats/222');
    window.dispatchEvent(new Event('lens-location'));
  });
  await page.waitForFunction(()=>!!window.end);
  assert.deepEqual(await page.evaluate(()=>calls),['fetch']);
  await page.evaluate(async()=>{end();await result;});
  await page.waitForFunction(()=>calls.includes('discard'));
  assert.deepEqual(await page.evaluate(()=>calls),['fetch','accepted','discard']);
});

test('history registration restores missing fork previews and ignores older read failures', async t=>{
  const browser = await engine.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<article>'+tag+'</article>'}));
  await page.goto('https://janitorai.com/chats/222');
  await page.evaluate(({png,id})=>{
    window.__TAURI_INTERNALS__={async invoke(command, args){
      if (command!=='load_image' || args.id!==id) throw Error('Unexpected read');
      if (!window.retry) return new Promise((_,reject)=>window.retry=reject);
      return 'data:image/png;base64,'+png;
    }};
  },{png,id});
  await page.addScriptTag({path:path.resolve(__dirname,'../src-tauri/scripts/composer.js')});
  await page.waitForFunction(()=>!!window.retry);
  await page.evaluate(id=>window.dispatchEvent(new CustomEvent('lens-files-indexed',{detail:{ids:[id]}})),id);
  await page.waitForFunction(()=>document.querySelector('article img')?.naturalWidth===1);
  await page.evaluate(()=>retry(Error('Stale lookup')));
  assert.equal(await page.locator('article img[src]').count(),1);
});

test('native text stays clean through paste, replacement, typing, editing and a site-driven reset', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:500,height:640}});
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const nextId = 'c01112ea-f736-434a-9e7d-a991421f5412';
  await page.route('**/*', route => route.fulfill({ contentType:'text/html', body:`
    <style>body{margin:0}.box{display:flex;flex-direction:column}textarea{width:100%;box-sizing:border-box;}</style>
    <div class="_chatInputContainer_x"><div class="_chatInputInner_x box">
      <textarea class="_chatTextarea_x"></textarea><button disabled aria-label="Send">Send</button>
    </div></div>
    <div class="history"></div>` }));
  await page.goto('https://janitorai.com/chats/555');
  await page.evaluate(({png,ids}) => {
    window.png = png;
    window.dropped = [];
    window.__TAURI_INTERNALS__ = {async invoke(command,args) {
      if (command === 'store_image') return ids.shift();
      if (command === 'load_image') return 'data:image/png;base64,'+png;
      if (command === 'discard_images') return dropped.push(...args.ids);
      throw Error('Unexpected command');
    }};
    const el = document.querySelector('textarea');
    const native = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value');
    window.plain = element => native.get.call(element);
    // Model a controlled field with a framework-owned value descriptor.
    Object.defineProperty(el,'value',{get:native.get,set:native.set,configurable:true});
    el.oninput = () => {
      window.outgoing = el.value;
      document.querySelector('[aria-label=Send]').disabled = !outgoing.trim();
      el.value = outgoing;
    };
  },{png,ids:[id,nextId]});
  await page.addScriptTag({path:path.resolve(__dirname,'../src-tauri/scripts/composer.js')});
  const editor = page.locator('textarea').first();
  const caption = () => editor.evaluate(el=>window.plain(el));
  const send = page.locator('[aria-label=Send]');
  await paste(page,'textarea');
  await page.waitForSelector('[data-lens-tray] img');
  assert.equal(await caption(),'');
  assert.equal(await send.isEnabled(),true);
  assert.equal(await page.evaluate(()=>outgoing),tag);
  await page.click(preview);
  assert.equal(await send.isEnabled(),false);
  assert.deepEqual(await page.evaluate(()=>dropped),[id]);
  await paste(page,'textarea');
  await page.waitForSelector('[data-lens-tray] img');
  await page.keyboard.type('New question');
  assert.equal(await caption(),'New question');
  assert.equal(await page.evaluate(()=>outgoing),'{{image:'+nextId+'}}New question');
  assert.ok(await page.evaluate(()=>{
    const tray=document.querySelector('[data-lens-tray]').getBoundingClientRect();
    const text=document.querySelector('textarea').getBoundingClientRect();
    return tray.bottom <= text.top && tray.left >= 0 && tray.right <= innerWidth;
  }));
  await editor.evaluate(el=>{el.value='';});
  assert.equal(await page.locator(preview).count(),0);
  assert.equal(await caption(),'');
  await page.evaluate(tag=>{
    const edit = document.createElement('textarea');
    edit.id = 'edit';
    edit.value = tag+'Saved question';
    document.querySelector('.history').append(edit);
  },tag);
  await page.waitForSelector('.history [data-lens-tray] img');
  assert.equal(await page.locator('#edit').evaluate(el=>plain(el)),'Saved question');
  await page.click('.history '+preview);
  assert.equal(await page.locator('#edit').inputValue(),'Saved question');
});

test('file chooser, external drops, mixed previews and plain-text document safety', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(4000);
  const fileId = 'c01112ea-f736-434a-9e7d-a991421f5412';
  const file = '{{file:' + fileId + '}}';
  await page.route('**/*', route => route.fulfill({ contentType:'text/html', body:`
    <div class="_chatInputInner_x">
      <textarea class="_chatTextarea_x">Question</textarea>
      <div class="_controlsLeft_x"><button>Persona</button></div>
    </div><article></article>` }));
  await page.goto('https://janitorai.com/chats/1234');
  await page.evaluate(({png,id,fileId}) => {
    window.png = png;
    window.dropped = [];
    window.__TAURI_INTERNALS__ = {async invoke(command,args) {
      if (command === 'store_text') { window.staged = args; return fileId; }
      if (command === 'read_text' && args.id === fileId) return window.staged;
      if (command === 'store_image' && args[0] === 137) return id;
      if (command === 'load_image') return 'data:image/png;base64,'+png;
      if (command === 'discard_images') return dropped.push(...args.ids);
      throw Error('Unexpected command');
    }};
    document.querySelector('textarea').oninput = event => window.draft = event.target.value;
  },{png,id,fileId});
  await page.addScriptTag({path:path.resolve(__dirname,'../src-tauri/scripts/composer.js')});
  const data = {name:'notes.md',text:'# Résumé\n<img src=x> '+tag};
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-lens-add]');
  await (await chooser).setFiles({name:data.name,mimeType:'text/markdown',buffer:Buffer.from(data.text)});
  await page.getByText('notes.md').click();
  assert.deepEqual(await page.evaluate(()=>window.staged),data);
  assert.equal(await page.locator('dialog pre').textContent(),data.text);
  assert.equal(await page.locator('img').count(),0);
  await page.keyboard.press('Escape');
  await page.locator('[data-lens-viewer]').waitFor({state:'detached'});
  await page.evaluate(()=>{
    const dataTransfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(window.png), c => c.charCodeAt(0));
    dataTransfer.items.add(new File([bytes],'picture.png'));
    for (const type of ['dragover','drop']) {
      const event = new Event(type, { bubbles:true, cancelable:true });
      Object.defineProperty(event,'dataTransfer',{value:dataTransfer});
      document.body.dispatchEvent(event);
    }
  });
  await page.click('[data-lens-tray] img');
  assert.equal(await page.locator('dialog img').count(),1);
  await page.getByRole('button',{name:'Close preview'}).click();
  assert.equal(await page.evaluate(()=>window.draft),file+tag+'Question');
  await page.click('button[title="Remove file"]');
  assert.equal(await page.evaluate(()=>window.draft),tag+'Question');
  assert.deepEqual(await page.evaluate(()=>window.dropped),[fileId]);
  await page.evaluate(file=>document.querySelector('article').textContent = 'Saved '+file,file);
  await page.locator('article').getByText('notes.md').waitFor();
  assert.equal(await page.locator('article [data-lens-kind=file]').getAttribute('data-lens-id'),fileId);
  assert.deepEqual(errors,[]);
});
