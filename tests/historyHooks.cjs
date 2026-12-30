const assert = require('node:assert/strict');
const {test} = require('node:test');
const {resolve} = require('node:path');
const engine = require('./support/browser.cjs');

// All requests, including the initial navigation, terminate in this fixture.
// The log contains only message IDs, hook order and matching decisions.
async function open(t) {
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const errors=[], sent=[];
  page.on('pageerror',err=>errors.push(err.message));
  t.after(()=>assert.deepEqual(errors,[]));
  page.setDefaultTimeout(2800);
  let result={status:204};
  await page.route('**/*',route=>{
    const req=route.request();
    if (req.isNavigationRequest()) return route.fulfill({contentType:'text/html',body:'<title>Assistant</title>'});
    sent.push([req.method(),new URL(req.url()).pathname,req.postData()]);
    return result ? route.fulfill({contentType:'application/json',...result}) : route.abort();
  });
  await page.goto('https://janitorai.com/chats/123');
  await page.evaluate(()=>{
    window.__TAURI_INTERNALS__={invoke:async()=>{}};
    window.log=[];
    window.lensHistory={
      list:()=>[1,2,3,4].map(id=>({id:String(id),text:'turn '+id})),
      remove:(chat,id)=>log.push(['remove',chat,id]),
      load:chat=>log.push(['history',chat]),page:chat=>log.push(['page',chat])
    };
    window.lensTrackers={
      removed:(chat,id)=>log.push(['tracker',chat,id]),
      fork:(chat,next,ids,observer,rows)=>log.push(['fork',chat,next,ids,rows?.map(r=>r.id)])
    };
    window.lensMemoryBranch={history:chat=>log.push(['branch',chat])};
    window.lensMemoryChanges={
      beforeDelete:(chat,ids)=>{
        log.push(['ask',chat,ids]);
        return window.wait ? new Promise(resolve=>window.decide=resolve) : {decision:'keep'};
      },
      failedDelete:(plan,ids)=>log.push(['failed',plan.decision,ids]),
      afterDelete:(chat,ids,plan)=>log.push(['apply',chat,ids,plan.decision]),
      observe:(chat,item)=>log.push(['summary',chat,item.summary])
    };
    window.execute=(transport,path='2',payload,method='DELETE')=>{
      const url='/hampter/chats/123/messages'+(path?'/'+path:'');
      const body=payload?JSON.stringify(payload):undefined;
      if (transport==='fetch') {
        return fetch(new Request(new URL(url,location),{method,body})).then(r=>r.text()).catch(e=>e.name);
      }
      return new Promise(resolve=>{
        const req=window.req=new XMLHttpRequest();
        req.open(method,url);
        req.responseType=transport==='json'?'json':'text';
        req.onload=()=>resolve(req.response);
        req.onabort=()=>resolve('aborted');
        req.onerror=()=>resolve('error');
        req.send(body);
      });
    };
  });
  await page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/chatIdentity.js')});
  await page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/attachments.js')});
  return {
    page,sent,log:()=>page.evaluate(()=>log),reply:next=>{result=next;},
    run:(...args)=>page.evaluate(args=>execute(...args),args),
    pending:async transport=>{
      await page.evaluate(transport=>{
        window.wait=true;
        window.decide=null;
        window.response=execute(transport);
      },transport);
      await page.waitForFunction(()=>!!window.decide);
    },
    decide:choice=>page.evaluate(choice=>{decide(choice);return response;},choice)
  };
}

test('deletion preview blocks XHR and fetch until consent and cancellation sends nothing',async t=>{
  const f=await open(t);
  for (const transport of ['xhr','fetch']) {
    await f.pending(transport);
    assert.equal(f.sent.length,0);
    assert.equal(await f.decide(false),transport==='xhr'?'aborted':'AbortError');
  }
  assert.equal(f.sent.length,0);
  assert.deepEqual(await f.log(),[['ask','123',['2']],['ask','123',['2']]]);
  for (const transport of ['xhr','fetch']) {
    await f.pending(transport);
    await f.decide({decision:'rewind'});
    assert.deepEqual((await f.log()).slice(-2),[['ask','123',['2']],['apply','123',['2'],'rewind']]);
  }
  assert.equal(f.sent.length,2);
});

test('abort, navigation and XHR reuse while confirming discard the pending request',async t=>{
  const f=await open(t);
  await f.pending('xhr');
  await f.page.evaluate(()=>req.abort());
  assert.equal(await f.decide({decision:'rewind'}),'aborted');
  await f.pending('xhr');
  await f.page.evaluate(()=>{ req.open('GET','/hampter/chats/123/messages');req.send(); });
  await f.decide({decision:'rewind'});
  await f.pending('fetch');
  await f.page.evaluate(()=>history.pushState(null,'','/chats/987'));
  assert.equal(await f.decide({decision:'rewind'}),'AbortError');
  assert.equal(f.sent.length,1);
  assert.equal(f.sent[0][0],'GET');
  const log=await f.log();
  assert.equal(log.filter(v=>v[0]==='failed').length,3);
  assert.equal(log.filter(v=>v[0]==='apply').length,0);
});

test('only explicit message ranges and confirmed bulk IDs are applied',async t=>{
  const f=await open(t);
  f.reply({json:{deleted_ids:[1,3,9],failed_ids:[2]}});
  const payload={message_ids:[1,2,3,3]};
  assert.deepEqual(JSON.parse(await f.run('fetch','bulk-delete',payload,'POST')),{deleted_ids:[1,3,9],failed_ids:[2]});
  assert.equal(f.sent[0][2],JSON.stringify(payload));
  assert.deepEqual(await f.log(),[['ask','123',['1','2','3']],['failed','keep',['2']],['apply','123',['1','3'],'keep']]);
  f.reply({json:{success:true}});
  await f.run('json','2?delete_following=true');
  assert.deepEqual((await f.log()).slice(-2),[['ask','123',['2','3','4']],['apply','123',['2','3','4'],'keep']]);
  await f.run('xhr','',{from_message_id:1,to_message_id:3});
  assert.deepEqual((await f.log()).slice(-2),[['ask','123',['1','2','3']],['apply','123',['1','2','3'],'keep']]);
  await f.run('fetch','2?other=true');
  assert.deepEqual((await f.log()).at(-1),['apply','123',['2'],'keep']);
});

test('errors and mismatching responses settle only the planned rows without removing anything',async t=>{
  const f=await open(t);
  for (const transport of ['json','fetch']) {
    for (const response of [null,{status:500},{status:202,json:{success:true}},{json:{success:false}},
      {json:{chat_id:124}},{json:{message_id:4}},{json:{deleted:false}},{json:{errors:['failed']}},
      {body:'<html>login</html>'},{json:{deleted_ids:[1]}},{json:{failed_ids:[2]}}]) {
      f.reply(response);
      await f.run(transport);
      assert.deepEqual((await f.log()).slice(-2),[['ask','123',['2']],['failed','keep',['2']]]);
    }
  }
  assert.equal((await f.log()).filter(v=>v[0]==='apply').length,0);
});

test('history and fork observers retain selected source rows, with original cleanup when no plan exists',async t=>{
  const f=await open(t);
  f.reply({json:{chatMessages:[],chat:{id:123,summary:'Act I'}}});
  await f.page.evaluate(async()=>await (await fetch('/hampter/chats/123')).json());
  assert.deepEqual(await f.log(),[['summary','123','Act I'],['history','123'],['branch','123']]);
  f.reply({json:{chat_id:987}});
  await f.page.evaluate(async()=>await fetch('/hampter/chats/123/fork',{method:'POST',body:'{"message_id":3}'}));
  assert.deepEqual((await f.log()).at(-1),['fork','123','987',['1','2','3'],['1','2','3']]);
  await f.page.evaluate(()=>{lensMemoryChanges.beforeDelete=()=>undefined;});
  f.reply({status:204});
  await f.run('xhr','3');
  assert.deepEqual((await f.log()).slice(-2),[['remove','123','3'],['tracker','123','3']]);
});

test('resubmitting the same XHR after load keeps each message decision separate',async t=>{
  const f=await open(t);
  await f.page.evaluate(()=>new Promise((resolve,reject)=>{
    const req=new XMLHttpRequest();
    const timeout=setTimeout(()=>reject(Error("second request didn't finish")),1800);
    const send=id=>{
      req.open('DELETE','/hampter/chats/123/messages/'+id);
      req.onload=()=>{
        if(id===1) send(2);
        else {clearTimeout(timeout);resolve();}
      };
      req.send();
    };
    send(1);
  }));
  assert.deepEqual(await f.log(),[
    ['ask','123',['1']],['apply','123',['1'],'keep'],
    ['ask','123',['2']],['apply','123',['2'],'keep']
  ]);
});

test('mutable query bodies are snapshotted for consent and confirmed deletes remain bound to the source chat',async t=>{
  const f=await open(t);
  await f.page.evaluate(async()=>{
    const params=new URLSearchParams('ids=1&ids=2');
    const req=new XMLHttpRequest();
    req.open('DELETE','/hampter/chats/123/messages');
    const result=new Promise(resolve=>req.onloadend=resolve);
    req.send(params);
    params.append('ids','4');
    await result;
  });
  assert.equal(f.sent[0][2],'ids=1&ids=2');
  assert.deepEqual((await f.log()).at(-1),['apply','123',['1','2'],'keep']);
  await f.page.route('**/123/messages/3',async route=>{
    await f.page.evaluate(()=>history.pushState(null,'','/chats/456'));
    await route.fulfill({status:204});
  });
  await f.run('fetch','3');
  assert.deepEqual((await f.log()).at(-1),['apply','123',['3'],'keep']);
});

test('fetch does not send an unapproved bulk request when the active chat changes during body read',async t=>{
  const f=await open(t);
  const result=await f.page.evaluate(()=>{
    const req=execute('fetch','bulk-delete',{message_ids:[1,2]},'POST');
    history.pushState(null,'','/chats/987');
    return req;
  });
  assert.equal(result,'AbortError');
  assert.equal(f.sent.length,0);
  assert.deepEqual(await f.log(),[]);
});
