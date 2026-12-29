// Exercise the narrow Memory panel with a local draft and synthetic sources.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const engine = require('./support/browser.cjs');

test('Relationships, aliases, recall and originals share one editable draft',async t=>{
  const browser = await engine.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:320,height:750}});
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on('pageerror',err=>errors.push(err.message));
  await page.setContent('<style>body{margin:0;background:#222}</style><div id="host"></div>');
  for (const script of ['memoryGraph','memorySchedule','story','memoryViews','memoryUI']) {
    await page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/'+script+'.js')});
  }
  await page.evaluate(()=>{
    const events = Array.from({length:14},(_,index)=>({
      id:'e'+index,from:String(index+1),to:String(index+1),title:'Scene '+index,text:'Story',
      participants:['Bob','Alice'],tags:[]
    }));
    events[0].relations = [{from:'Al',to:'Bob',relation:'friend'}];
    events[0].pending = ['Return key'];
    window.draft = {
      document:{base:'',events},newIds:new Set(),summary:'Story',defaultPrompt:'Retell.',calls:0,
      changed(){this.dirty=true;},
      async inspect(){
        this.calls++;
        return {origin:'archive',rows:[{id:'14',speaker:'Alice',text:'<img src=x> A key!'}],
          changes:[{id:'14',label:'Keys',before:'1',after:'2'}]};
      }
    };
    window.view = createLensMemoryUI(document.getElementById('host'),draft);
  });
  const control = selector=>page.locator('#host').locator(selector);
  const fits = async ()=>assert.equal(await page.evaluate(()=>document.body.scrollWidth),320);
  await control('#style').click();
  assert.ok(await control('#lookups').isDisabled());
  await control('#recall').check();
  await control('#lookups').check();
  await control('#archive').check();
  await control('#recall').uncheck();
  assert.deepEqual(await page.evaluate(()=>[draft.document.archive,draft.document.lookups,draft.dirty]),[true,false,true]);
  await fits();
  await control('#style').click();

  const scene = control('[data-event=e13]');
  await scene.locator('summary').click();
  assert.equal(await page.evaluate(()=>draft.calls),0);
  await scene.locator('[data-sources]').click();
  assert.match(await scene.locator('.inspection').textContent(),/Local archive.*<img src=x>/);
  assert.equal(await scene.locator('img').count(),0);
  await scene.locator('[data-changes]').click();
  assert.match(await scene.locator('.inspection').textContent(),/Keys1 → 2/);
  await scene.locator('.story-toggle').click();
  await scene.locator('[name=knownBy]').fill('Bob, Alice');
  await scene.locator('[name=pending]').fill('Leave town');
  await scene.locator('[data-clear]').click();
  assert.deepEqual(await page.evaluate(()=>draft.document.events.at(-1).pending),[]);
  await scene.locator('[data-inherit]').click();
  await scene.locator('[data-add-relation]').click();
  await scene.locator('[name=from]').fill('Bob');
  await scene.locator('[name=to]').fill('Alice');
  await scene.locator('[name=relation]').fill('trusts');
  await fits();
  const last = await page.evaluate(()=>draft.document.events.at(-1));
  assert.deepEqual(last.knownBy,['Bob','Alice']);
  assert.deepEqual(last.relations,[{from:'Bob',to:'Alice',relation:'trusts'}]);
  assert.ok(!('pending' in last));

  await control('#charactersTab').click();
  await control('#aliases summary').click();
  await control('#addAlias').click();
  await control('[name=character]').fill('Alice');
  await control('[name=aliases]').fill('Al, Ali');
  assert.match(await control('#threads').textContent(),/Return key/);
  await control('#characterFilter').selectOption('Alice');
  assert.equal(await control('#relationships button').count(),2);
  assert.match(await control('#relationships').textContent(),/Alice → Bobfriend/);
  assert.ok(!await control('#network').isVisible());
  await control('#relationshipMap summary').click();
  await control('#network [data-character=Bob]').waitFor();
  // Two directed edges share a single connector with a tip at each end.
  assert.equal((await control('#network path').getAttribute('d')).match(/ M/g).length,2);
  await control('#network [data-character=Bob]').click();
  assert.equal(await control('#characterFilter').inputValue(),'Bob');
  await control('#network [data-character=Alice]').click();
  assert.equal(await control('#characterFilter').inputValue(),'Alice');
  await page.evaluate(()=>{
    draft.document.events[8].relations = Array.from({length:8},(_,index)=>({
      from:'Alice',to:index ? 'Peer '+index : '<img>'+('x'.repeat(120)),relation:'knows'
    }));
    view.refresh();
  });
  assert.equal(await control('#network button').count(),7);
  assert.equal(await control('#network path').count(),6);
  assert.equal(await control('#network img').count(),0);
  assert.ok(await control('#network').evaluate(network=>{
    const boxes = [...network.querySelectorAll('button,svg')];
    return boxes.every((el,i)=>{
      const rect = el.getBoundingClientRect();
      return el.scrollWidth<=el.clientWidth+1 && boxes.slice(0,i).every(other=>{
        const peer = other.getBoundingClientRect();
        return rect.left>=peer.right || rect.right<=peer.left || rect.top>=peer.bottom || rect.bottom<=peer.top;
      });
    });
  }));
  await control('#nextLinks').click();
  assert.equal(await control('#network button').count(),4);
  await control('#prevLinks').click();
  await fits();
  await control('#relationships button').first().click();
  // The scene editor is built lazily on the details element's toggle event.
  await control('[data-event=e0] [name=text]').waitFor({state:'visible'});
  await page.evaluate(()=>{
    draft.wasArchiving = true;
    draft.canSave = true;
    draft.save = ()=>{ draft.saved = true; };
    view.refresh();
  });
  await control('#style').click();
  await control('#archive').uncheck();
  await control('#save').click();
  assert.ok(await control('#confirm').isVisible());
  assert.ok(!await page.evaluate(()=>draft.saved));
  await control('[data-confirm]').click();
  assert.ok(await page.evaluate(()=>draft.saved));
  assert.deepEqual(errors,[]);
});
