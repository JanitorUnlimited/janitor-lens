// An isolated chat with the site's Memory section contract. No site
// account, network or real API key is needed to exercise the full integration.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {integration} = require('./fixtures/integration.cjs');
const engine = require('./support/browser.cjs');

async function open(t) {
  const browser = await engine.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:950,height:740}});
  page.setDefaultTimeout(3500);
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript({content:integration('window.readModelRoutes=()=>new lensModelRoutes.Routes(lensAttachmentChat().id);')});
  await page.addInitScript(()=>{
    const key='journal';
    window.server = JSON.parse(localStorage.server || '{"id":123,"summary":"A previous scene.","summary_chat_id":1}');
    const current = structuredClone(server);
    window.requests = [];
    window.writes = [];
    window.chat = {
      chatStore:{chatInfo:{chat:current,character:{name:'Long card title',chat_name:'Sam'},personas:[{id:7,name:'Alex'}]}},
      settingsStore:{endpoints:{api:{chat:{view:async()=>({chat:structuredClone(server)})}}}},
      userStore:{config:{api:'openai',open_ai_mode:'proxy',selectedProxyConfigId:'b',proxyConfigurations:[
        {id:'a',apiUrl:'https://example.test/v1',apiKey:'other',model:'other'},
        {id:'b',apiUrl:'https://api.rout.my/v1/chat/completions',apiKey:'demo',model:'story-model'}
      ]}},
      messagesToConsider:[
        {id:1,is_bot:true,message:'Already covered'},
        {id:2,is_bot:false,persona_id:7,message:'We arrive. {{image:0aaa0387-bf1d-4818-a3ca-83d9a513012d}}'},
        {id:3,is_bot:true,message:'They agreed to trade.'},
        {id:4,is_bot:false,message:'An excluded turn'},
        {id:5,is_bot:true,message:'Later that evening...'},
      ],
      snapshotMemory(){return {chatId:123,summary:current.summary,summary_chat_id:current.summary_chat_id};},
      async refreshMemoryFromServer(){Object.assign(current,server);},
      restoreMemory(before){this.updateSummary(before.summary);current.summary_chat_id=before.summary_chat_id;},
      updateSummary(text){current.summary=text;},
      async saveSummary({summaryChatId}) {
        writes.push({summary:current.summary,summary_chat_id:summaryChatId});
        if (window.fail) return false;
        current.summary_chat_id=summaryChatId;
        localStorage.server=JSON.stringify(window.server=structuredClone(current));
        return true;
      }
    };
    localStorage.setItem('janitor-lens:context:2:123',JSON.stringify({excluded:['4']}));
    const invoke = async (command,args)=>{
      if (command==='lens_interface') return {theme:'dark'};
      if (command==='scene_trackers') {
        const {op}=args;
        if (args.chat!=='123') throw new Error('Wrong chat');
        if (op.type==='load') {
          const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('They agreed to trade.'));
          const key=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
          const story=localStorage.fixtureTask ? {tasks:[{id:'local-task-id',owner:'Alex',text:'Pay Sam'}],
            completed:[],relations:[]} : undefined;
          return {settings:{enabled:true,story:!!story,display:'bar',fields:[
            {id:'location',name:'Location',enabled:true,type:'text',prompt:'Track',style:'plain',color:'#aabbcc'}
          ]},entries:[{id:'3',key,values:{location:'Market',story}}]};
        }
        const data = JSON.parse(localStorage[key] || '{"revision":0,"document":null}');
        if (op.type==='memoryload') return data;
        if (op.type==='memorydropbranch') {
          if (!data.branchPending || data.revision!==op.revision) throw 'Memory changed.';
          data.branchPending=false;
          data.branchDiscarded=true;
          data.revision++;
          localStorage[key]=JSON.stringify(data);
          return {revision:data.revision};
        }
        if (op.type==='memoryrecall') return data.document?.recall ? data : null;
        const archive = JSON.parse(localStorage.archive || '{}');
        if (op.type==='memorysources') return archive[op.event] || null;
        if (op.type==='memorysave') {
          if (data.revision!==op.revision) throw 'Memory changed in another tab.';
          for (const {event,...source} of op.sources || []) archive[event]=source;
          for (const id of Object.keys(archive)) {
            if (!op.document.archive || !op.document.events.some(e=>e.id===id)) delete archive[id];
          }
          localStorage.archive=JSON.stringify(archive);
          localStorage[key]=JSON.stringify({revision:++data.revision,document:op.document,archived:Object.keys(archive)});
          return {revision:data.revision};
        }
        return;
      }
      if (command==='list_image_models') {
        if (args.url!=='https://example.test/v1/chat/completions' || args.key!=='other') throw 'Wrong image catalog';
        return [{id:'artist-v1',imageOutput:true}];
      }
      if (command==='list_models') {
        if (args.url!=='https://example.test/v1/chat/completions' || args.key!=='other') throw 'Wrong catalog';
        return [{id:'memory-v2',tools:true,vision:false,context:32768},{id:'other'}];
      }
      if (command==='provider_matches') return args.url==='https://api.rout.my/v1/chat/completions' ||
        args.url==='https://example.test/v1' || args.url==='https://example.test/v1/chat/completions';
      if (command==='lens_cancel') { window.cancelled=true; return; }
      if (command!=='lens_fetch') return;
      const request=JSON.parse(args.body);
      if (args.authorization!==('Bearer '+(window.expectOther || args.url.startsWith('https://example.test/') ? 'other':'demo'))) throw 'Wrong proxy';
      (window.calls??=[]).push({url:args.url,model:request.model,auth:args.authorization});
      requests.push(JSON.parse(args.body));
      if (window.hold) return;
      const content = window.fake || JSON.stringify({events:[
        {from:1,to:2,title:'Trade',text:'They reached an agreement.',time:'Sunday',location:'Market',
          participants:['Alex','Sam'],tags:['plan']}
      ],deferredFrom:3});
      const json=JSON.stringify({choices:[window.replies?.shift() || {message:{content},finish_reason:'stop'}]});
      args.channel.send({status:200,contentType:'application/json'});
      args.channel.send({data:btoa(String.fromCharCode(...new TextEncoder().encode(json)))});
      args.channel.send({done:true});
    };
    window.__TAURI_INTERNALS__={invoke};
    window.__TAURI__={core:{invoke,Channel:class{constructor(f){this.send=f;}}}};
  });
  await page.route('**/*',route=>route.request().isNavigationRequest() ? route.fulfill({contentType:'text/html',body:`
    <meta charset="utf-8"><title>Assistant</title>
    <style>body{background:#222;color:white} ._panel_x{height:660px;width:390px;display:flex;flex-direction:column}
      ._body_x{overflow:auto;flex:1}</style>
    <div id="root"><div class="_panel_x" data-section="memory"><div>Settings Memory Customize</div>
      <div class="_body_x"><div class="_docsZone_x"><textarea></textarea><div class="_docsMemoryActions_x">Auto summary</div></div></div>
      <div class="_footer_x"><button>Save</button></div></div></div>
    <script>document.querySelector('._docsZone_x').__reactFiber$test={return:{memoizedProps:{summaryStore:chat}}}</script>`
  }) : route.abort());
  await page.goto('https://janitorai.com/chats/123');
  const panel = page.locator('[data-lens-memory]');
  await panel.waitFor();
  t.after(()=>assert.deepEqual(errors,[]));
  return {page,panel};
}

test('Memory generates a draft for new turns, saves only prose and coverage, then resumes after reload',async t=>{
  const {page,panel}=await open(t);
  assert.equal(await page.locator('._footer_x').isVisible(),false);
  assert.equal(await panel.locator('#base').inputValue(),'A previous scene.');
  assert.match(await panel.locator('#source').innerText(),/3 new messages/);
  assert.equal(await page.evaluate(()=>requests.length),0);
  await panel.locator('#style').click();
  await panel.locator('#prompt').fill('Write in third person.');
  await panel.locator('#generate').click();
  await panel.locator('[data-event] > summary').click();
  assert.equal(await panel.locator('[name=location]').inputValue(),'Market');
  const request = await page.evaluate(()=>requests[0]);
  assert.equal(request.model,'story-model');
  assert.match(request.messages[0].content,/Write in third person/);
  assert.doesNotMatch(JSON.stringify(request),/Long card title|Already covered|excluded turn|image:|lens_state|inventory_search/);
  const {previous,turns}=JSON.parse(request.messages[1].content);
  assert.equal(previous,'A previous scene.');
  assert.equal(turns.length,3);
  assert.deepEqual(turns.map(t=>t.speaker),['Alex','Sam','Sam']);
  assert.equal(turns[1].scene.Location,'Market');
  assert.equal(await page.evaluate(()=>writes.length),0);
  await panel.locator('[name=text]').fill('The two agreed to trade.');
  await panel.locator('#save').click();
  await panel.getByText('Saved in Lens and Janitor.').waitFor();
  const saved = await page.evaluate(()=>({writes,local:localStorage.journal}));
  assert.deepEqual(saved.writes,[{summary:'A previous scene.\n\nThe two agreed to trade.',summary_chat_id:3}]);
  assert.doesNotMatch(saved.local,/Bearer|apiKey|demo|Already covered|We arrive/);
  const memory=JSON.parse(saved.local).document;
  assert.equal(memory.events[0].from,'2');
  assert.deepEqual(memory.events[0].tags,['plan']);
  await page.reload();
  await panel.locator('[data-event]').waitFor();
  assert.match(await panel.locator('#source').innerText(),/1 new message/);
  await panel.locator('[data-event] > summary').click();
  await panel.locator('[name=tags]').fill('promise, plan');
  await panel.locator('#save').click();
  await panel.getByText(/Saved in Lens\./).waitFor();
  assert.equal(await page.evaluate(()=>writes.length),0);
  await panel.locator('[data-remove]').click();
  await panel.locator('[data-confirm]').click();
  assert.equal(await panel.locator('[data-event]').count(),0);
  await panel.locator('#undo').click();
  assert.equal(await panel.locator('[data-event]').count(),1);
  await page.evaluate(()=>document.querySelector('._panel_x').dataset.section='api');
  await panel.waitFor({state:'detached'});
  assert.equal(await page.locator('._footer_x').isVisible(),true);
});

test('Timeline counts prose only and removes a range in one undoable edit with an explicit restart point',async t=>{
  const {page,panel}=await open(t);
  const draft=[
    {from:1,to:1,title:'Arrival',text:'They arrived.'},
    {from:2,to:2,title:'Trade',text:'They shook hands.',relations:[{from:'Sam',to:'Alex',relation:'friend'}]},
    {from:3,to:3,title:'Evening',text:'Наступил вечер.'}
  ];
  await page.evaluate(events=>window.fake=JSON.stringify({events}),draft);
  const control=id=>panel.locator('#'+id);
  const confirm=panel.locator('[data-confirm]');
  const count=async(...events)=>{
    const text=['A previous scene.',...events.map(e=>e.text)].join('\n\n');
    assert.equal(await control('tokens').innerText(),'≈ '+Math.ceil(Buffer.byteLength(text)/4)+' tokens');
  };
  await count();
  await control('generate').click();
  await panel.locator('[data-event]').first().waitFor();
  await count(...draft);
  await panel.locator('[data-event] > summary').first().click();
  await panel.locator('[name=tags]').fill('meeting, extremely long metadata excluded from count');
  await count(...draft);
  draft[2].text+=' The bar closed.';
  await panel.locator('[name=text]').fill(draft[2].text);
  await count(...draft);
  await control('save').click();
  await panel.getByText('Saved in Lens and Janitor.').waitFor();
  // The actual server queue can drop already covered turns.
  await page.evaluate(()=>{
    chat.chatStore.messagesStore={messages:chat.messagesToConsider};
    chat.messagesToConsider=[];
  });
  const choices=panel.locator('#choices button');
  await control('select').click();
  await choices.nth(1).click();
  await control('deleteSelection').click();
  assert.match(await control('question').innerText(),/Relationships affected · 1.*same point/s);
  await confirm.click();
  await count(draft[0],draft[2]);
  assert.ok(await control('generate').isDisabled());
  await control('undo').click();
  await count(...draft);
  await control('select').click();
  await choices.first().click();
  await choices.nth(1).click({modifiers:['Shift']});
  assert.equal(await control('deleteSelection').innerText(),'Delete (2)');
  await control('deleteSelection').click();
  assert.match(await control('question').innerText(),/resume after message 2/);
  await control('back').click();
  await control('deleteSelection').click();
  await confirm.click();
  await count(draft[0]);
  assert.match(await control('source').innerText(),/2 new messages/);
  await control('undo').click();
  await count(...draft);
  await control('select').click();
  await control('all').click();
  await control('deleteSelection').click();
  await confirm.click();
  await count();
  assert.equal(await panel.locator('[data-event]').count(),0);
  assert.equal(await page.evaluate(()=>writes.length),1);
  await control('save').click();
  await panel.getByText('Saved in Lens and Janitor.').waitFor();
  assert.deepEqual(await page.evaluate(()=>writes.at(-1)),{summary:'A previous scene.',summary_chat_id:1});
  assert.equal(await page.evaluate(()=>chat.chatStore.messagesStore.messages.length),5);
  assert.match(await control('source').innerText(),/3 new messages/);
});

test('Memory attaches a recorded task to its original turn while a new commitment stays in the scene',async t=>{
  const {page,panel}=await open(t);
  await page.evaluate(()=>localStorage.fixtureTask='yes');
  await page.reload();
  await panel.locator('#generate').waitFor();
  await page.evaluate(()=>{
    window.fake=JSON.stringify({events:[{from:1,to:2,title:'Market',text:'They struck a bargain.',
      pending:['Pay Sam','Visit the pier']}],deferredFrom:3});
  });
  await panel.locator('#generate').click();
  await panel.locator('#save').click();
  await panel.getByText('Saved in Lens and Janitor.').waitFor();
  const result=await page.evaluate(()=>({
    input:requests[0].messages[1].content,
    scene:JSON.parse(localStorage.journal).document.events[0],prose:writes[0].summary
  }));
  assert.doesNotMatch(result.input,/local-task-id/);
  assert.deepEqual(JSON.parse(result.input).turns[1].taskChanges,[{ref:'T1',action:'add',owner:'Alex',text:'Pay Sam'}]);
  assert.ok(result.scene.taskRefs.includes('local-task-id'));
  assert.deepEqual(result.scene.pending,['Visit the pier']);
  assert.equal(result.prose,'A previous scene.\n\nThey struck a bargain.');
});

test('Failed sync restores Janitor, keeps a retryable draft and detects remote conflicts',async t=>{
  const {page,panel}=await open(t);
  await panel.locator('#base').fill('Edited summary');
  await page.evaluate(()=>window.fail=true);
  await panel.locator('#save').click();
  await panel.getByText(/Saved locally/).waitFor();
  assert.equal(await page.evaluate(()=>chat.snapshotMemory().summary),'A previous scene.');
  await page.reload();
  await panel.getByText(/Local draft restored/).waitFor();
  assert.equal(await panel.locator('#base').inputValue(),'Edited summary');
  await panel.locator('#save').click();
  await panel.getByText('Saved in Lens and Janitor.').waitFor();
  await page.evaluate(()=>server.summary='An external edit.');
  await panel.locator('#base').fill('More edits');
  await panel.locator('#save').click();
  await panel.locator('#importRemote').waitFor();
  assert.equal(await page.evaluate(()=>writes.length),1);
  await panel.locator('#importRemote').click();
  await panel.locator('[data-confirm]').click();
  assert.equal(await panel.locator('#base').inputValue(),'An external edit.');
  await panel.locator('#save').click();
  await panel.getByText(/Saved in Lens\./).waitFor();
  assert.equal(await page.evaluate(()=>writes.length),1);
  assert.equal(await page.evaluate(()=>chat.snapshotMemory().summary),'An external edit.');
});

test('A summary with no watermark can be anchored, and survives removal of the local database',async t=>{
  const {page,panel}=await open(t);
  await page.evaluate(()=>{
    server.summary_chat_id=null;
    localStorage.server=JSON.stringify(server);
  });
  await page.reload();
  await panel.locator('#anchor').click();
  await panel.locator('[data-confirm]').click();
  assert.equal(await panel.locator('#generate').isDisabled(),true);
  await panel.locator('#save').click();
  await panel.getByText('Saved in Lens and Janitor.').waitFor();
  assert.deepEqual(await page.evaluate(()=>writes),[{summary:'A previous scene.',summary_chat_id:5}]);
  // Only test-local state is cleared. Janitor still owns the portable copy.
  await page.evaluate(()=>localStorage.removeItem('journal'));
  await page.reload();
  await panel.waitFor();
  assert.equal(await panel.locator('#base').inputValue(),'A previous scene.');
  assert.match(await panel.locator('#source').innerText(),/0 new messages/);
  assert.equal(await page.evaluate(()=>requests.length),0);
});

test('Invalid output, cancellation and another tab never write an unreviewed summary',async t=>{
  const {page,panel}=await open(t);
  await page.evaluate(()=>window.fake='malformed');
  await panel.locator('#generate').click();
  await panel.locator('#error').waitFor();
  assert.equal(await panel.locator('[data-event]').count(),0);
  await page.evaluate(()=>window.hold=true);
  await panel.locator('#generate').click();
  await page.waitForFunction(()=>requests.length===2);
  await panel.locator('#cancel').click();
  await page.waitForFunction(()=>window.cancelled);
  await panel.locator('#base').fill('New text');
  await page.evaluate(()=>localStorage.journal='{"revision":7}');
  await panel.locator('#save').click();
  await panel.getByText(/Another tab/).waitFor();
  assert.equal(await page.evaluate(()=>writes.length),0);
});

test('Regenerate reviews one archived scene without changing its neighbors, ID or watermark',async t=>{
  const {page,panel}=await open(t);
  const draft = [
    {from:1,to:1,title:'Arrival',text:'They arrived.'},
    {from:2,to:2,title:'Trade',text:'Sam agreed to trade.',tags:['plan'],knownBy:['Sam']},
    {from:3,to:3,title:'Evening',text:'Evening fell.'}
  ];
  await page.evaluate(events=>window.fake=JSON.stringify({events}),draft);
  await panel.locator('#generate').click();
  await panel.locator('#save').click();
  await panel.getByText('Saved in Lens and Janitor.').waitFor();
  await page.reload();
  await panel.locator('[data-event]').first().waitFor();
  const before=await page.evaluate(()=>JSON.parse(localStorage.journal).document);
  assert.equal(await panel.locator('#generate').isDisabled(),true);
  const entry=panel.locator('[data-event]').nth(1);
  await entry.locator('summary').click();
  const replacement={from:1,to:1,title:'A deal',text:'Sam accepted the offer.',tags:['agreement'],location:'Market'};
  await page.evaluate(event=>{
    // The site can remove archived messages from the summary queue.
    chat.chatStore.messagesStore={messages:chat.messagesToConsider};
    chat.messagesToConsider=[];
    window.fake=JSON.stringify({events:[event],deferredFrom:null});
  },replacement);
  await entry.locator('[data-regenerate]').click();
  await panel.locator('#review').waitFor();
  assert.equal(await panel.locator('#original .prose').textContent(),draft[1].text);
  assert.equal(await panel.locator('#revision .prose').textContent(),replacement.text);
  assert.match(await panel.locator('#revision .meta').textContent(),/Known by Sam/);
  const request = await page.evaluate(()=>requests[0]);
  assert.match(request.messages[0].content,/exactly one event/);
  assert.match(request.messages[0].content,/never reveal hidden tracker names/i);
  const {previous,turns}=JSON.parse(request.messages[1].content);
  assert.equal(previous,'A previous scene.\n\nThey arrived.');
  assert.deepEqual(turns.map(t=>t.text),['They agreed to trade.']);
  assert.equal(turns[0].scene.Location,'Market');
  assert.doesNotMatch(request.messages[1].content,/Sam agreed|Evening/);
  await panel.locator('#discard').click();
  assert.equal(await entry.locator('[name=text]').inputValue(),draft[1].text);
  assert.equal(await panel.locator('#save').isDisabled(),true);
  await entry.locator('[data-regenerate]').click();
  await panel.locator('#accept').click();
  assert.equal(await entry.locator('[name=text]').inputValue(),replacement.text);
  assert.equal(await page.evaluate(()=>writes.length),0);
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.journal).document),before);
  await panel.locator('#save').click();
  await panel.getByText('Saved in Lens and Janitor.').waitFor();
  const after=await page.evaluate(()=>JSON.parse(localStorage.journal).document);
  assert.equal(after.through,before.through);
  assert.deepEqual(after.events,[before.events[0],{...before.events[1],...replacement,from:'3',to:'3'},before.events[2]]);
  assert.deepEqual(await page.evaluate(()=>writes),[{
    summary:'A previous scene.\n\nThey arrived.\n\nSam accepted the offer.\n\nEvening fell.',summary_chat_id:5
  }]);
});

test('Regenerate rejects incomplete coverage, unavailable messages and changed replies',async t=>{
  const {page,panel}=await open(t);
  await panel.locator('#generate').click();
  const entry=panel.locator('[data-event]');
  await entry.locator('summary').click();
  const rewrite=entry.locator('[data-regenerate]');
  await page.evaluate(()=>window.fake=JSON.stringify({events:[{from:1,to:1,title:'A',text:'Partial.'}],deferredFrom:2}));
  await rewrite.click();
  await panel.getByText(/one complete scene/).waitFor();
  await page.evaluate(()=>{
    const [a,b,c,...rest]=chat.messagesToConsider;
    chat.chatStore.messagesStore={messages:[a,b,[{...c,is_main:false},{...c,id:9,message:'Another answer',is_main:false}]],lastMessageIndex:0};
    window.fake=JSON.stringify({events:[{from:1,to:2,title:'Rewritten',text:'A new agreement.'}]});
  });
  await rewrite.click();
  await panel.locator('#review').waitFor();
  await page.evaluate(()=>chat.chatStore.messagesStore.lastMessageIndex=1);
  await panel.locator('#accept').click();
  await panel.getByText(/Could not find the original scene/).waitFor();
  assert.equal(await entry.locator('[name=text]').inputValue(),'They reached an agreement.');
  await rewrite.click();
  await panel.getByText(/Could not find the original scene/).waitFor();
  assert.equal(await page.evaluate(()=>requests.length),3);
  assert.equal(await page.evaluate(()=>writes.length),0);
});

test('archived scenes retain their selected sources and tracker changes; search and read stay off the transcript',async t=>{
  const {page,panel}=await open(t);
  await page.evaluate(()=>window.fake=JSON.stringify({events:[
    {from:1,to:2,title:'Trade',text:'They reached an agreement.',time:'Sunday',location:'Market',
     participants:['Alex','Sam'],tags:['plan'],relations:[{from:'Alex',to:'Sam',relation:'trusts'}],pending:['Meet Sam tomorrow']}
  ],deferredFrom:3}));
  await panel.locator('#style').click();
  for (const id of ['recall','lookups','archive']) await panel.locator('#'+id).check();
  await panel.locator('#generate').click();
  await panel.locator('[data-event] > summary').click();
  await panel.locator('[data-sources]').click();
  await panel.getByText('Chat history',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>localStorage.archive),undefined);
  await panel.locator('#save').click();
  await panel.getByText('Saved in Lens and Janitor.').waitFor();
  const saved = await page.evaluate(()=>({archive:JSON.parse(localStorage.archive),writes}));
  const [id] = Object.keys(saved.archive);
  assert.deepEqual(saved.archive[id].rows.map(r=>r.id),['2','3']);
  assert.deepEqual(saved.archive[id].rows.map(r=>r.speaker),['Alex','Sam']);
  // Simulate an archive saved before the chat-name fix.
  await page.evaluate(id=>{
    const archive=JSON.parse(localStorage.archive);
    archive[id].rows[1].speaker='Long card title';
    localStorage.archive=JSON.stringify(archive);
  },id);
  assert.doesNotMatch(JSON.stringify(saved.archive),/image:|Already covered|excluded turn|Later that evening/);
  assert.deepEqual(saved.writes,[{summary:'A previous scene.\n\nThey reached an agreement.',summary_chat_id:3}]);
  await page.reload();
  await page.evaluate(()=>chat.messagesToConsider.splice(0,3));
  await panel.locator('[data-event] > summary').click();
  await panel.locator('[data-sources]').click();
  await panel.getByText('Local archive').waitFor();
  assert.match(await panel.locator('.inspection').innerText(),/We arrive.*Attachment omitted/);
  assert.match(await panel.locator('.inspection').innerText(),/Sam · 3/);
  await panel.locator('[data-changes]').click();
  await panel.getByText('Location',{exact:true}).last().waitFor();
  assert.match(await panel.locator('.inspection').innerText(),/→ Market/);
  const trace = await page.evaluate(async id=>{
    function call(name,args){
      return {message:{role:'assistant',content:null,tool_calls:[
        {id:name,type:'function',function:{name,arguments:JSON.stringify(args)}}
      ]},finish_reason:'tool_calls'};
    }
    window.replies=[call('memory_search',{characters:['Alex','Sam']}),call('memory_read',{event:id}),
      {message:{role:'assistant',content:'He agreed.\n<lens_state>{"location":"Inn"}</lens_state>'},finish_reason:'stop'}];
    const response=await fetch('https://api.rout.my/v1/chat/completions',{
      method:'POST',headers:{Authorization:'Bearer demo'},
      body:JSON.stringify({model:'story-model',messages:[
        {role:'system',content:'Earlier events:\n'+server.summary+'\nStay in character.'},
        {role:'user',content:'What happened with Sam at the market?'}
      ]})
    });
    return {answer:await response.text(),requests,writes};
  },id);
  assert.equal(trace.requests.length,3);
  assert.equal(trace.writes.length,0);
  const [first,second,final]=trace.requests;
  assert.deepEqual(first.tools.map(t=>t.function.name),['memory_search','memory_read']);
  const system=first.messages[0].content;
  assert.match(system,/A previous scene\./);
  assert.match(system,/Stay in character\./);
  assert.match(system,/trusts/);
  assert.equal(system.split('They reached an agreement.').length,2);
  assert.doesNotMatch(system,/We arrive|They agreed to trade/);
  assert.equal(second.tools[0].function.name,'memory_read');
  assert.equal(JSON.parse(second.messages.at(-1).content).scenes[0].id,id);
  assert.equal(final.tool_choice,'none');
  const result = JSON.parse(final.messages.at(-1).content);
  assert.deepEqual(result.turns.map(r=>r.id),['2','3']);
  assert.deepEqual(result.turns.map(r=>r.speaker),['Alex','Sam']);
  assert.equal(await page.evaluate(id=>JSON.parse(localStorage.archive)[id].rows[1].speaker,id),'Long card title');
  assert.doesNotMatch(JSON.stringify(result),/key|image:|excluded turn/);
  assert.match(trace.answer,/He agreed/);
  assert.doesNotMatch(trace.answer,/lens_state|memory_read|We arrive/);
  await panel.locator('#style').click();
  await panel.locator('#archive').uncheck();
  await panel.locator('#save').click();
  await panel.locator('[data-confirm]').click();
  await panel.getByText(/Saved in Lens\./).waitFor();
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.archive)),{});
});

test('a pending branch can skip inheritance without losing drafts or changing Janitor',async t=>{
  const {page,panel}=await open(t);
  await page.evaluate(()=>{
    const document={mapOnly:true,remote:'',base:'',through:null,baseThrough:null,remoteThrough:null,
      prompt:'',events:[],map:{people:[{name:'Ada',state:''}],relations:[]}};
    localStorage.journal=JSON.stringify({revision:1,document,branch:true,branchPending:true,branchSummary:server.summary});
  });
  await page.reload();
  await panel.locator('#skipImport').waitFor();
  assert.equal(await panel.locator('#generate').isDisabled(),true);
  await panel.locator('#base').fill('My branch opening.');
  assert.equal(await panel.locator('#save').isDisabled(),true);
  await panel.locator('#skipImport').click();
  await panel.locator('#back').click();
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.journal).branchPending),true);
  await panel.locator('#skipImport').click();
  await panel.locator('[data-confirm]').click();
  await panel.getByText(/Import skipped/).waitFor();
  assert.equal(await panel.locator('#base').inputValue(),'My branch opening.');
  assert.equal(await panel.locator('#generate').isEnabled(),true);
  assert.equal(await panel.locator('#save').isEnabled(),true);
  const snapshot=await page.evaluate(()=>({writes,journal:JSON.parse(localStorage.journal)}));
  assert.deepEqual(snapshot.writes,[]);
  assert.equal(snapshot.journal.branchDiscarded,true);
  assert.equal(snapshot.journal.document.map.people[0].name,'Ada');
  await page.reload();
  await panel.getByText(/Import skipped/).waitFor();
  assert.equal(await panel.locator('#base').inputValue(),'');
  assert.deepEqual(await page.evaluate(()=>writes),[]);
});

test('first opening Memory after a map save adopts Janitor prose, and draft edits remain local until review',async t=>{
  const {page,panel}=await open(t);
  await page.evaluate(()=>{
    const document={mapOnly:true,remote:'',base:'',through:null,baseThrough:null,remoteThrough:null,
      prompt:'',events:[],map:{people:[{name:'Ada',state:'At the gate'}],relations:[]}};
    localStorage.journal=JSON.stringify({revision:1,document});
  });
  await page.reload();
  await panel.locator('#base').waitFor();
  assert.equal(await panel.locator('#base').inputValue(),'A previous scene.');
  await panel.locator('#base').fill('Revised opening.');
  await page.evaluate(()=>{
    document.querySelector('#root').insertAdjacentHTML('beforeend',
      '<div data-chat-header style="position:fixed;inset:0 0 auto"><div class="_headerGrid_x"><div></div><div class="_menuWrapper_x"><button class="_apiTag_x">using proxy</button><button>☰</button></div></div><div class="_customDivider_x"><span class="_customDividerText_x">Assistant</span></div></div>');
  });
  await page.locator('#memoryMap').click();
  const map=page.locator('[data-lens-memory-map]');
  await map.getByText('At the gate',{exact:true}).click();
  assert.equal(await map.locator('#entryText').inputValue(),'At the gate');
  await map.locator('#entryText').fill('Walking into town');
  await map.getByText('Apply to draft',{exact:true}).click();
  await map.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.journal).document.map.people[0].state),'At the gate');
  assert.equal(await panel.locator('#base').inputValue(),'Revised opening.');
  await panel.locator('#save').click();
  await panel.getByText('Saved in Lens and Janitor.').waitFor();
  const {document,writes}=await page.evaluate(()=>({document:JSON.parse(localStorage.journal).document,writes}));
  assert.equal(document.mapOnly,undefined);
  assert.equal(document.map.people[0].state,'');
  assert.equal(document.map.entries[0].kind,'note');
  assert.equal(document.map.entries[0].text,'Walking into town');
  assert.deepEqual(writes,[{summary:'Revised opening.',summary_chat_id:1}]);
});

async function modelsPanel(page) {
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('lens-show-settings',{detail:'models'})));
  const panel=page.locator('[data-lens-settings]');
  await panel.locator('[data-role=memory]').waitFor();
  return panel;
}
async function applyModels(panel) {
  await panel.locator('#models #save').click();
  await panel.getByText('Saved. New requests will use these models.').waitFor();
  await panel.getByRole('button',{name:'Close settings'}).click();
}
async function sendChat(page) {
  return page.evaluate(async ()=>{
    const config=chat.userStore.config;
    const active=config.proxyConfigurations.find(p=>p.id===config.selectedProxyConfigId);
    const messages=[{role:'system',content:'Global style.\nPrivate profile prompt.'},{role:'user',content:'At the gate.'}];
    const r=await fetch(active.apiUrl,{method:'POST',headers:{Authorization:'Bearer '+active.apiKey},body:JSON.stringify({model:active.model,messages})});
    await r.text();
    return {messages,sent:requests.at(-1),route:calls.at(-1),selected:config.selectedProxyConfigId};
  });
}

test('Models assigns two roles without a model selector in Memory or editing Janitor prompts and keys',async t=>{
  const {page,panel}=await open(t);
  const settings=await modelsPanel(page);
  const memory=settings.locator('[data-role=memory]');
  await settings.getByLabel('Chat connection').selectOption('b');
  await settings.getByLabel('Chat model',{exact:true}).fill('narrator');
  await memory.locator('select').selectOption('a');
  await memory.getByRole('button',{name:'Models',exact:true}).click();
  await memory.getByRole('option',{name:'memory-v2'}).click();
  await memory.locator('summary').click();
  // Capabilities are populated by the asynchronous details toggle event.
  await memory.locator('dl dd').first().waitFor();
  assert.match(await memory.locator('dl').innerText(),/Supported/);
  assert.match(await memory.locator('dl').innerText(),/32,768/);
  await memory.locator('summary').click();
  const shot=process.env.LENS_MODELS_SHOT;
  if (shot) await settings.locator('dialog').screenshot({path:shot+'.png'});
  await page.setViewportSize({width:360,height:640});
  assert.equal(await settings.locator('#models').evaluate(el=>el.scrollWidth>el.clientWidth),false);
  if (shot) await page.screenshot({path:shot+'-compact.png'});
  await page.setViewportSize({width:950,height:740});
  await applyModels(settings);
  assert.equal(await panel.locator('[data-role=memory],select[aria-label*="model" i]').count(),0);
  assert.match(await panel.locator('#source').innerText(),/memory-v2/);
  const answer=await sendChat(page);
  assert.equal(answer.sent.messages[0].role,'system');
  assert.ok(answer.sent.messages[0].content.startsWith(answer.messages[0].content+'\n\n<scene_tracking>'));
  assert.equal(answer.sent.messages[0].content.split('Private profile prompt.').length,2);
  assert.deepEqual(answer.sent.messages.slice(1),answer.messages.slice(1));
  assert.equal(answer.selected,'b');
  assert.equal(answer.route.model,'narrator');
  assert.equal(answer.route.auth,'Bearer demo');
  await page.reload();
  await panel.locator('#generate').click();
  await panel.locator('[data-event]').waitFor();
  const result=await page.evaluate(()=>({calls,body:requests[0],local:JSON.stringify(localStorage)}));
  assert.deepEqual(result.calls,[{url:'https://example.test/v1/chat/completions',auth:'Bearer other',model:'memory-v2'}]);
  assert.doesNotMatch(result.local,/apiKey|Bearer|demo|"other"/);
  assert.doesNotMatch(JSON.stringify(result.body),/Private profile prompt/);
  assert.equal((await sendChat(page)).route.model,'narrator');
});

test('Illustrations require their own model, inherit chat for prompts, and use only their saved profiles',async t=>{
  const {page}=await open(t);
  const targets=()=>page.evaluate(()=>{
    const r=readModelRoutes();
    return [r.chatTarget,r.memoryTarget,r.promptTarget,r.imageTarget].map(p=>p?.model || null);
  });
  assert.deepEqual(await targets(),['story-model','story-model','story-model',null]);
  const settings=await modelsPanel(page);
  const image=settings.locator('[data-role=image]');
  const model=image.getByLabel('Image generation model');
  await image.locator('select').selectOption('a');
  assert.equal(await model.inputValue(),'');
  await settings.locator('#models #save').click();
  await settings.getByText('Choose a model or enter its ID.').waitFor();
  await image.getByRole('button',{name:'Models',exact:true}).click();
  await image.getByRole('option',{name:'artist-v1'}).click();
  assert.equal(await model.inputValue(),'artist-v1');
  assert.equal(await image.locator('summary').isVisible(),false);
  await settings.getByLabel('Image prompt connection').selectOption('b');
  await settings.getByLabel('Image prompt model').fill('director');
  if (process.env.LENS_ROLES_SHOT) {
    await settings.locator('dialog').screenshot({path:process.env.LENS_ROLES_SHOT+'.png'});
  }
  await page.setViewportSize({width:360,height:640});
  await model.scrollIntoViewIfNeeded();
  assert.equal(await settings.locator('#models').evaluate(el=>el.scrollWidth>el.clientWidth),false);
  if (process.env.LENS_ROLES_SHOT) {
    await settings.locator('dialog').screenshot({path:process.env.LENS_ROLES_SHOT+'-compact.png'});
  }
  await applyModels(settings);
  await page.reload();
  await modelsPanel(page);
  assert.deepEqual(await targets(),['story-model','story-model','director','artist-v1']);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/apiKey|Bearer|demo|"other"/);
  assert.equal(await page.evaluate(()=>requests.length),0);
  await page.evaluate(()=>chat.userStore.config.proxyConfigurations[0].apiKey='new-key');
  await model.fill('artist-v2');
  await settings.locator('#models #save').click();
  await settings.getByText(/This proxy changed/).waitFor();
  await page.evaluate(()=>chat.userStore.config.proxyConfigurations.shift());
  assert.deepEqual(await targets(),['story-model','story-model','director',null]);
});

test('Image model defaults are bound to the active chat proxy and support manual IDs',async t=>{
  const {page}=await open(t);
  const settings=await modelsPanel(page);
  await settings.getByLabel('Image generation connection').selectOption('b');
  await settings.getByLabel('Image generation model').fill('manual-id');
  await settings.getByLabel('Chat connection').selectOption('b');
  await settings.getByLabel('Chat model',{exact:true}).fill('narrator');
  await settings.locator('#share').check();
  await applyModels(settings);
  await page.evaluate(()=>{
    history.pushState(null,'','/chats/456');
    chat.chatStore.chatInfo.chat.id=456;
  });
  assert.deepEqual(await page.evaluate(()=>{
    const {promptTarget,imageTarget}=readModelRoutes();
    return [promptTarget.model,imageTarget.model];
  }),['narrator','manual-id']);
  await page.evaluate(()=>chat.userStore.config.selectedProxyConfigId='a');
  assert.equal(await page.evaluate(()=>readModelRoutes().imageTarget),null);
});

test('Chat route replaces credentials even on the same host, inherited memories follow, missing profiles never fall back',async t=>{
  const {page,panel}=await open(t);
  await page.evaluate(()=>{
    const c=chat.userStore.config;
    c.proxyConfigurations[0].apiUrl=c.proxyConfigurations[1].apiUrl;
    window.expectOther=true;
  });
  const settings=await modelsPanel(page);
  await settings.getByLabel('Chat connection').selectOption('a');
  await settings.getByLabel('Chat model',{exact:true}).fill('writer');
  await applyModels(settings);
  assert.equal((await sendChat(page)).route.model,'writer');
  await panel.locator('#generate').click();
  await panel.locator('[data-event]').waitFor();
  assert.deepEqual(await page.evaluate(()=>requests.map(r=>r.model)),['writer','writer']);
  await page.evaluate(()=>chat.userStore.config.proxyConfigurations.shift());
  await assert.rejects(sendChat(page),/proxy changed/);
  assert.equal(await page.evaluate(()=>requests.length),2);
  await modelsPanel(page);
  await settings.getByText(/This saved proxy was removed/).first().waitFor();
  await settings.getByLabel('Chat connection').selectOption('');
  await applyModels(settings);
  assert.match(await panel.locator('#source').innerText(),/story-model/);
});

test('A default works with Memory closed, only for the matching proxy, and fails closed during a remount',async t=>{
  const {page}=await open(t);
  const settings=await modelsPanel(page);
  await settings.getByLabel('Chat connection').selectOption('a');
  await settings.getByLabel('Chat model',{exact:true}).fill('writer');
  await settings.locator('#share').check();
  await applyModels(settings);
  await page.evaluate(()=>{
    document.querySelector('._panel_x').remove();
    history.pushState(null,'','/chats/456');
    chat.chatStore.chatInfo.chat.id=456;
    const header=document.createElement('header');
    header.dataset.chatHeader='';
    header.__reactFiber$test={memoizedProps:{chatStore:{...chat.chatStore,userStore:chat.userStore}}};
    document.body.append(header);
    chat.userStore.config.proxyConfigurations[1].apiKey='';
  });
  const {route}=await sendChat(page);
  assert.equal(route.model,'writer');
  assert.equal(route.auth,'Bearer other');
  await page.evaluate(()=>chat.userStore.config.selectedProxyConfigId='a');
  assert.equal((await sendChat(page)).route.model,'other');
  await page.evaluate(()=>{
    chat.userStore.config.selectedProxyConfigId='b';
    document.querySelector('[data-chat-header]').remove();
  });
  await assert.rejects(sendChat(page),/proxy changed/);
  assert.equal(await page.evaluate(()=>requests.length),2);
});

test('JLLM keeps independent proxy memory generation and does not change the Janitor chat provider',async t=>{
  const {page,panel}=await open(t);
  await page.evaluate(()=>chat.userStore.config.api='janitor');
  const settings=await modelsPanel(page);
  await settings.getByText(/Limited Lens support/).waitFor();
  assert.ok(await settings.getByLabel('Chat connection').isDisabled());
  await settings.getByLabel('Memory generation connection').selectOption('b');
  await settings.getByLabel('Memory generation model').fill('summarizer');
  await applyModels(settings);
  await panel.locator('#generate').click();
  await panel.locator('[data-event]').waitFor();
  assert.deepEqual(await page.evaluate(()=>[chat.userStore.config.api,requests[0].model]),['janitor','summarizer']);
});

test('Capability tests use only synthetic data and verify only a correct result',async t=>{
  const {page}=await open(t);
  const settings=await modelsPanel(page);
  const card=settings.locator('[data-role=chat]');
  await card.locator('summary').click();
  await page.evaluate(()=>{
    const invoke=__TAURI__.core.invoke;
    __TAURI__.core.invoke=(cmd,args)=>{
      if (cmd==='lens_fetch') {
        const body=JSON.parse(args.body);
        if (body.tools) {
          const code=body.messages[0].content.match(/[0-9a-f]{8}/)[0];
          window.replies=[{message:{tool_calls:[{type:'function',function:{name:'echo_code',
            arguments:JSON.stringify({code})}}]},finish_reason:'tool_calls'}];
        } else window.fake='I do not know';
      }
      return invoke(cmd,args);
    };
  });
  assert.equal(await page.evaluate(()=>requests.length),0);
  await card.getByRole('button',{name:'Test tools'}).click();
  await card.getByText('Tool calling verified.').waitFor();
  await card.getByRole('button',{name:'Test vision'}).click();
  await card.getByText(/Inconclusive/).waitFor();
  assert.equal(await card.locator('dd[data-ok]').count(),1);
  const bodies=await page.evaluate(()=>requests);
  assert.equal(bodies.length,2);
  for (const body of bodies) {
    assert.equal(body.model,'story-model');
    assert.equal(body.messages.length,1);
    assert.equal(body.messages[0].role,'user');
    assert.equal(body.stream,false);
    assert.doesNotMatch(JSON.stringify(body),/scene_tracking|memory_search|Alex|Sam|Private profile/);
  }
  assert.match(bodies[1].messages[0].content[1].image_url.url,/^data:image\/png;base64,/);
  await card.locator('select').selectOption('a');
  await card.locator('summary').click();
  await card.locator('dd[data-ok]').waitFor({state:'detached'});
  await card.locator('dl dd').first().waitFor();
  assert.equal(await card.locator('dd[data-ok]').count(),0);
});
