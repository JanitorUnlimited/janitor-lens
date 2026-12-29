const {test} = require('node:test');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const engine = require('./support/browser.cjs');

test('memory canvas selects people, edits both directions and keeps isolated characters reachable',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:625,height:500}});
  page.setDefaultTimeout(2500);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.setContent('<style>body{margin:0;background:#222}main{position:absolute;inset:0;overflow:hidden}</style><main></main>');
  await page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/memoryCanvas.js')});
  await page.evaluate(()=>{
    window.trace=[];
    window.canvas=createLensMemoryCanvas(document.querySelector('main'),{
      select:name=>trace.push(['select',name]),editLink:(a,b)=>trace.push(['edit',a,b]),
      connect:(a,b)=>trace.push(['connect',a,b])});
    window.graph={characters:['Alice','Bob','Celia','Dana','Edward','Finn','George'],
      states:[{name:'Alice',state:'<img src=x>'}],
      relations:[{from:'Alice',to:'Bob',relation:'Knows'},{from:'Bob',to:'Alice',relation:'Trusts'}]};
    canvas.draw({characters:[],relations:[]},null);
    canvas.draw(graph,'Alice',{present:['Alice']});
  });
  const locate=selector=>page.locator(selector);
  const alice=locate('[data-character="Alice"]'), bob=locate('[data-character="Bob"]');
  assert.equal(await alice.getAttribute('aria-pressed'),'true');
  assert.equal(await locate('img').count(),0);
  await bob.click();
  await page.getByText('Knows',{exact:true}).click();
  await page.getByText('Trusts',{exact:true}).click();
  await alice.dragTo(bob);
  assert.deepEqual(await page.evaluate(()=>trace),[
    ['select','Bob'],['edit','Alice','Bob'],['edit','Bob','Alice'],['connect','Alice','Bob']]);
  const rect=await alice.boundingBox();
  await locate('[aria-label="Zoom in"]').click();
  assert.ok((await alice.boundingBox()).width>rect.width);
  await locate('[aria-label="Fit map"]').click();
  assert.equal((await alice.boundingBox()).width,rect.width);
  await locate('[aria-label="Next group"]').click();
  await locate('[data-character="George"]').click();
  await page.setViewportSize({width:290,height:285});
  await page.evaluate(()=>canvas.draw(graph,'Bob'));
  await page.waitForFunction(()=>document.querySelector('[data-memory-canvas]').shadowRoot.querySelectorAll('.person').length===3);
  for (const el of await locate('.person,.edge,.caption,nav').all()) {
    const {x,y,width,height}=await el.boundingBox();
    assert.ok(x>=0 && y>=0 && x+width<=290 && y+height<=285);
  }
  await page.evaluate(()=>canvas.destroy());
  assert.equal(await locate('[data-memory-canvas]').count(),0);
  assert.deepEqual(errors,[]);
});
