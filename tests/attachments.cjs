const assert = require('node:assert/strict');
const { test } = require('node:test');
const { resolve } = require('node:path');
const engine = require('./support/browser.cjs');

const id = 'a01112ea-f736-434a-9e7d-a991421f5412';
const tag = '{{image:' + id + '}}';
const base = '/hampter/chats/';

// No call can leave the offline WebKit fixture. Test the same XHR transport
// used by Janitor and make sure fetch can consume its own response unchanged.
async function fixture(t,setup=()=>{}) {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  let response;
  await page.route('**/*', route => {
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType:'text/html', body:'<title>Assistant</title>' });
    if (response === null) return route.abort();
    return route.fulfill(response);
  });
  await page.goto('https://janitorai.com/chats/789');
  await page.evaluate(() => {
    window.observations = [];
    window.__TAURI_INTERNALS__ = { async invoke(name, {observation}) {
      if (name !== 'observe_attachments') throw Error('Wrong command');
      observations.push(observation);
    } };
    window.xhr = new XMLHttpRequest();
  });
  await page.evaluate(setup);
  await page.addScriptTag({path:resolve(__dirname, '../src-tauri/scripts/chatIdentity.js')});
  await page.addScriptTag({path:resolve(__dirname, '../src-tauri/scripts/attachments.js')});
  return {
    events: () => page.evaluate(() => observations),
    page,
    async request(method, path, body, status = 200, transport = 'xhr', payload) {
      response = status ? {status, contentType:'application/json', body:status === 204 ? '' :
        (typeof body === 'string' ? body : JSON.stringify(body))} : null;
      const result = await page.evaluate(async ({method,path,transport,payload}) => {
        if (transport.startsWith('fetch')) {
          const init = {method, body:payload};
          const response = transport === 'fetch' ? await fetch(new Request(new URL(path,location),init))
            : await fetch(path,init);
          return response.text();
        }
        return new Promise(resolve => {
          xhr.open(method,path);
          xhr.responseType = transport === 'json' ? 'json' : 'text';
          xhr.onloadend = () => resolve(xhr.response);
          xhr.send(payload);
        });
      },{method,path:base+path,transport,payload});
      return result;
    },
  };
}

test('XHR observations attach old markers to the right conversation and its fork without storing text', async t => {
  const f = await fixture(t);
  const payload = {chat:{id:123}, character:{name:'Alice'}, chatMessages:[
    {message:'text to ignore '+tag}, {message:tag}, {message:'{{image:../secret}}'}, {message:null}
  ]};
  assert.deepEqual(await f.request('GET','123?limit=100',payload,200,'json'),payload);
  await f.request('POST','123/fork',{...payload,chat:{id:456}});
  await f.request('GET','999',payload);
  await f.request('GET','123',{chat:{id:123},chatMessages:[]});
  assert.deepEqual(await f.events(),['123','456'].map(idOfChat=>({
    type:'history',chat:{id:idOfChat,title:'Alice'},files:[id]
  })));
});

test('attachment labels keep named chats and otherwise use the character chat name',async t=>{
  const f=await fixture(t);
  const payload={character:{name:'Long card title',chat_name:'Alice'},chatMessages:[{message:tag}]};
  await f.request('GET','123',{...payload,chat:{id:123,name:'Our trip'}});
  await f.request('GET','456',{...payload,chat:{id:456}});
  assert.deepEqual((await f.events()).map(e=>e.chat.title),['Our trip','Alice']);
});

test('only completed chat deletions and the server-confirmed subset of a batch are released', async t => {
  const f = await fixture(t);
  await f.request('DELETE','123',null,204);
  await f.request('DELETE','321',{success:true});
  await f.request('POST','bulk-delete',{deleted_ids:[111,222,222,333,999,null,'invalid',[123]],failed_ids:[333]},
    200,'xhr',JSON.stringify({chat_ids:[111,222,333]}));
  await f.request('GET','444',{chat:{id:444,is_deleted:true}});
  await f.request('GET','555',{chat:{id:555,is_deleted:true}},410);
  assert.deepEqual(await f.events(),[['123'],['321'],['111','222'],['444'],['555']].map(ids=>({type:'deleted',ids})));
});

test('ambiguous results never remove a chat even with HTTP 200 or a missing XHR JSON body',async t=>{
  const f=await fixture(t);
  for (const transport of ['json','fetch']) {
    for (const result of [null,{},'<html>Login</html>',{deleted_count:0},{errors:{message:'Denied'}},
        {chat:{id:456},success:true},{deleted_count:0,deleted:true},{deleted:true,failed_ids:[123]},
        {success:true,chat:{id:123,is_deleted:false}},{success:true,deleted_ids:[456]},
        {deleted:true,status:'pending'},{deleted:true,errors:{message:'Denied'}}]) {
      await f.request('DELETE','123',result,200,transport);
    }
    await f.request('GET','123',{},410,transport);
    await f.request('POST','bulk-delete',{deleted_ids:[123]},200,transport);
    await f.request('POST','bulk-delete',{deleted_ids:[123],deleted_count:0},200,transport,'{"chat_ids":[123]}');
  }
  assert.deepEqual(await f.events(),[]);
});

test('large batch deletion processes only requested successes once, in native-sized chunks',async t=>{
  const f=await fixture(t);
  const ids=Array.from({length:102},(_,i)=>String(i+100));
  await f.request('POST','bulk-delete',{deleted_ids:[...ids,'100','900'],failed_ids:['201']},
    200,'fetch',JSON.stringify({ids}));
  assert.deepEqual(await f.events(),[{type:'deleted',ids:ids.slice(0,100)},{type:'deleted',ids:['200']}]);
});

test('local delete failure keeps preferences, surfaces a warning and never repeats a server operation',async t=>{
  const f=await fixture(t,()=>{
    window.forgotten=[];
    window.notices=[];
    window.lensFeedback={notify:msg=>notices.push(msg)};
    window.lensHistory={deleted:ids=>forgotten.push(...ids)};
    window.__TAURI_INTERNALS__.invoke=async (_,args)=>{
      observations.push(args.observation);
      if (observations.length===1) throw Error('disk full');
    };
  });
  await f.request('DELETE','123',{success:true});
  assert.deepEqual(await f.page.evaluate(()=>[forgotten,notices.length]),[[],1]);
  await f.request('DELETE','321',{deleted_count:1});
  assert.deepEqual(await f.page.evaluate(()=>[forgotten,observations.length]),[['321'],2]);
});

test('fork with only an ID registers its selected prefix, then links confirmed older pages to the child only',async t=>{
  const f=await fixture(t);
  await f.page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/transcript.js')});
  const file='662057cb-dcc2-45b3-809c-2dbad33bd204';
  const other='{{file:'+file+'}}';
  const parent=[{id:1,message:tag},{id:2,message:'boundary'},{id:3,message:other}];
  await f.request('GET','789',{chat:{id:789},chatMessages:parent});
  await f.request('POST','789/fork',{chat_id:123},200,'fetch','{"message_id":2}');
  await f.request('GET','123/messages',{messages:[{message:tag,chat_id:789},{message:other,chat_id:123}]});
  await f.request('GET','123/messages',{chat:{id:789},messages:parent});
  await f.request('GET','123/messages',[{message:tag,deleted:true}]);
  await f.request('GET','123/messages',[{message:other,is_deleted:true}]);
  assert.deepEqual(await f.events(),[
    {type:'history',chat:{id:'789',title:''},files:[id,file]},
    {type:'history',chat:{id:'123',title:''},files:[id]},
    {type:'history',chat:{id:'123',title:''},files:[file]},
  ]);
});

test('stale responses cannot recreate a deleted chat and later requests still work',async t=>{
  const f=await fixture(t);
  let notify;
  const pending=new Promise(resolve=>{notify=resolve;});
  await f.page.route('**/789?pending',route=>notify(route));
  const old=f.page.evaluate(()=>fetch('/hampter/chats/789?pending').then(r=>r.text()));
  const route=await pending;
  await f.page.evaluate(()=>window.dispatchEvent(new CustomEvent('lens-chat-deleted',{detail:{ids:['789']}})));
  const data={chat:{id:789},chatMessages:[{message:tag}]};
  await route.fulfill({json:data});
  await old;
  assert.deepEqual(await f.events(),[]);
  await f.request('GET','789',data);
  assert.deepEqual(await f.events(),[{type:'history',chat:{id:'789',title:''},files:[id]}]);
});

test('a parent cleanup waits for pending native registration of the fork',async t=>{
  const f=await fixture(t,()=>{
    window.__TAURI_INTERNALS__.invoke=async (_,args)=>{
      observations.push(args.observation);
      if (args.observation.type==='history') await new Promise(resolve=>window.finishIndex=resolve);
    };
  });
  await f.request('POST','789/fork',{chat:{id:123},chatMessages:[{message:tag}]});
  await f.request('DELETE','789',null,204);
  assert.deepEqual((await f.events()).map(e=>e.type),['history']);
  await f.page.evaluate(()=>finishIndex());
  await f.page.waitForFunction(()=>observations.length===2,null,{timeout:1800});
  assert.deepEqual((await f.events())[1],{type:'deleted',ids:['789']});
});

test('failed branch registration keeps the parent local without blocking unrelated cleanup',async t=>{
  const f=await fixture(t,()=>{
    window.__TAURI_INTERNALS__.invoke=async (_,args)=>{
      const event=args.observation;
      if (event.type==='history') throw Error('disk full');
      observations.push(event);
    };
  });
  await f.request('POST','789/fork',{chat:{id:123},chatMessages:[{message:tag}]});
  await f.request('POST','bulk-delete',{deleted_ids:[789,321]},200,'fetch','{"chat_ids":[789,321]}');
  assert.deepEqual(await f.events(),[{type:'deleted',ids:['321']}]);
});

test('file cleanup blocks stale links only for that chat and leaves the transcript available',async t=>{
  const f=await fixture(t,()=>{
    window.historyLoaded=[];
    window.lensHistory={load:id=>historyLoaded.push(id)};
  });
  let notify;
  const pending=new Promise(resolve=>{notify=resolve;});
  await f.page.route('**/789?pending',route=>notify(route));
  const old=f.page.evaluate(()=>fetch('/hampter/chats/789?pending').then(r=>r.text()));
  const route=await pending;
  await f.page.evaluate(()=>window.dispatchEvent(new CustomEvent('lens-files-cleared',{detail:{ids:['789']}})));
  await route.fulfill({json:{chat:{id:789},chatMessages:[{message:tag}]}});
  await old;
  assert.deepEqual(await f.events(),[]);
  await f.request('GET','123',{chat:{id:123},chatMessages:[{message:tag}]});
  assert.deepEqual(await f.page.evaluate(()=>historyLoaded),['789','123']);
  assert.deepEqual(await f.events(),[{type:'history',chat:{id:'123',title:''},files:[id]}]);
});

test('attachments stay held through storage confirmation and release on failed sends',async t=>{
  const f=await fixture(t,()=>{
    window.lensDrafts={hold:files=>{
      observations.push(['held',files]);
      return ()=>observations.push(['released',files]);
    }};
    window.__TAURI_INTERNALS__.invoke=async ()=>{
      await new Promise(resolve=>window.finishSave=resolve);
    };
  });
  const body=JSON.stringify({message:tag});
  const pair=[['held',[id]],['released',[id]]];
  await f.request('POST','789/messages',{saved:true},201,'xhr',body);
  assert.deepEqual(await f.events(),[pair[0]]);
  await f.page.evaluate(()=>finishSave());
  await f.page.waitForFunction(()=>observations.length===2,null,{timeout:1800});
  for (const transport of ['fetch','xhr']) {
    await f.request('POST','789/messages',{saved:false},200,transport,body);
  }
  await f.request('POST','789/messages',null,0,'xhr',body);
  assert.deepEqual(await f.events(),[...pair,...pair,...pair,...pair]);
});

test('failed actions, message or folder removal, access loss and unrelated responses preserve attachments', async t => {
  const f = await fixture(t);
  for (const [verb, path, body, status] of [
    ['DELETE','321/messages',{success:true}],['DELETE','folders/321',{}],['DELETE','321/publish',{}],
    ['DELETE','321',{success:false}],['DELETE','321',{error:'Failed'}],['DELETE','321',{chat_id:555}],
    ['DELETE','321','<html>Login</html>'],['DELETE','321',null,403],['DELETE','321',null,0],
    ['DELETE','321',null,202],['GET','321',null,404],['GET','321',null,500],
    ['GET','list',{chats:[]}],['POST','bulk-delete',{chat_ids:[321]}],['POST','bulk-delete',{deleted_ids:[321]},503],
  ]) await f.request(verb,path,body,status);
  assert.deepEqual(await f.events(),[]);
});

test('fetch leaves replies intact and never interprets another origin as a Janitor event', async t => {
  const f = await fixture(t);
  const payload = {deleted_ids:[12,34]};
  const text = await f.request('POST','bulk-delete',payload,200,'fetch','{"chat_ids":[12,34]}');
  assert.deepEqual(JSON.parse(text),payload);
  await f.page.waitForFunction(()=>observations.length === 1,null,{timeout:2000});
  assert.deepEqual(await f.events(),[{type:'deleted',ids:['12','34']}]);
  await f.page.evaluate(async () => {
    try { await fetch('https://unrelated.invalid/hampter/chats/12',{method:'DELETE'}); } catch {}
  });
  assert.equal((await f.events()).length,1);
});

test('only the submitted JSON message markers reach the cache on confirmed XHR creation and edit', async t => {
  const f = await fixture(t);
  const second = '04e720b1-91de-4b16-b9d0-4cae7246b3e3';
  const other = '{{image:97469158-7805-4a67-80b8-65e606ce9359}}';
  const payload = JSON.stringify({
    messages:[
      {message:'private text ' + tag + tag, token:other},
      {message:'{{image:../x}}{{image:' + second + '}}'}, {content:other},
    ],
    metadata:{message:other}, key:'never forward',
  });
  const result = {chat_id:789, message:other, deleted:false};
  assert.deepEqual(await f.request('POST','789/messages',result,201,'json',payload),result);
  await f.request('PATCH','789/messages/42?edit=true',null,204,'json',JSON.stringify({message:tag}));
  await f.request('POST','123/messages/','',200,'xhr',JSON.stringify([{message:tag}]));
  assert.deepEqual(await f.events(),[
    {type:'sent',chat:{id:'789',title:'Assistant'},files:[id,second]},
    {type:'sent',chat:{id:'789',title:'Assistant'},files:[id]},
    {type:'sent',chat:{id:'123',title:''},files:[id]},
  ]);
});

test('fetch snapshots the original chat and preserves Request bodies, init overrides and responses', async t => {
  const f = await fixture(t);
  const path = base + '789/messages';
  const payload = JSON.stringify({messages:[{message:'unmodified ' + tag}]});
  let captured;
  await f.page.route('**' + path, async route => {
    captured = route.request().postData();
    return route.fulfill({status:201, contentType:'application/json',body:'{"saved":true}'});
  });
  const result = await f.page.evaluate(async ({path,payload}) => {
    document.title = 'Old chat | JanitorAI';
    const request = new Request(new URL(path,location),{method:'POST',body:payload});
    const response = fetch(request);
    const beforeConfirmation = observations.length;
    history.pushState({},'', '/chats/123');
    document.title = 'Other chat';
    return [beforeConfirmation, await (await response).json()];
  },{path,payload});
  assert.deepEqual(result,[0,{saved:true}]);
  assert.equal(captured,payload);
  await f.page.waitForFunction(() => observations.length === 1,null,{timeout:2000});
  await f.request('PATCH','123/messages/83',null,204,'fetch-init',JSON.stringify({message:tag}));
  await f.page.waitForFunction(() => observations.length === 2,null,{timeout:2000});
  await f.page.evaluate(async ({path,payload}) => {
    const original = new Request(new URL(path,location),{method:'POST',body:payload});
    await fetch(original,{body:JSON.stringify({message:'no attachments'})});
  },{path,payload});
  assert.equal(captured,'{"message":"no attachments"}');
  assert.deepEqual(await f.events(),[
    {type:'sent',chat:{id:'789',title:'Old chat'},files:[id]},
    {type:'sent',chat:{id:'123',title:'Other chat'},files:[id]},
  ]);
});

test('drafts, generation, failed saves, unrelated endpoints and redirects never confirm a send', async t => {
  const f = await fixture(t);
  const payload = JSON.stringify({message:tag});
  for (const [method, path, body, status, transport] of [
    ['POST','789/messages',{success:false}],['POST','789/messages',{status:'pending'}],
    ['PATCH','789/messages/42',{saved:false}],['POST','789/messages',{error:'rejected'}],
    ['POST','789/messages',{errors:['bad request']}],['POST','789/messages',{chat_id:123}],
    ['POST','789/messages',{errors:{message:'Invalid'}}],['POST','789/messages',{messages:[{saved:false}]}],
    ['POST','789/messages','<html>Sign in</html>',200,'json'],['POST','789/messages',{},202],
    ['POST','789/messages',{},403],['POST','789/messages',{},0],
    ['PATCH','789/messages/42',{},500,'fetch'],['POST','789/messages',{ok:false},200,'fetch-init'],
    ['POST','789/messages/42',{}],['PATCH','789/messages',{}],['POST','new/messages',{}],
    ['POST','789/messages/generate',{}],['POST','789/draft',{}],['DELETE','789/messages/42',{}],
  ]) await f.request(method,path,body,status,transport,payload);
  await f.request('POST','789/messages',{message:tag},200,'xhr',JSON.stringify({notes:tag}));
  await f.request('POST','789/messages',{},200,'xhr','not JSON ' + tag);
  await f.page.evaluate(async payload => {
    await fetch('/v1/chat/completions',{method:'POST',body:payload});
    await fetch('https://other.invalid/hampter/chats/789/messages',{method:'POST',body:payload}).catch(()=>{});
    // Playwright route.fulfill disallows 3xx responses. Simulate each
    // transport's final redirect metadata on an otherwise successful reply.
    Object.defineProperty(xhr, 'responseURL', {value:location.origin + '/sign-in'});
    Object.defineProperty(Response.prototype, 'redirected', {get:() => true});
  }, payload);
  for (const transport of ['xhr','fetch']) {
    await f.request('POST','789/messages',{success:true},200,transport,payload);
  }
  assert.deepEqual(await f.events(),[]);
});
