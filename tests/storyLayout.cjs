const assert = require('node:assert/strict');
const {test} = require('node:test');
const {resolve} = require('node:path');
const engine = require('./support/browser.cjs');

async function story(t,touch=false) {
  const browser = await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:touch?320:1350,height:680},hasTouch:touch});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(()=>assert.deepEqual(errors,[]));
  page.setDefaultTimeout(3000);
  const row=id=>`<li data-message-id="${id}">
    <div class="_messageControls_x"><button title="Delete">×</button><button title="Edit">✎</button></div>
    <div class="_messageContent_x ${id===3?'_hasDecoration_x':''}">
      <div class="_messageAvatarContainer_x"><div class="_messageAvatarImage_x"></div></div>
      <div class="_messageBody_x">
        <div class="_messageNameContainer_x"><b>${id%2?'Player':'Narrator'}</b></div>
        <p>(OOC: leave the map here.)</p><p>(He points to the map.)</p>
        <blockquote>The river bends to the east.</blockquote>
        <div class="_messageFooter_x _messageFooterWithRating_x">
          <span class="_rating_x"><button aria-label="Rate 1">☆</button></span><span role="separator">|</span>
          <button title="More">…</button><button title="Continue">»</button><button title="Regenerate">↻</button>
        </div>
      </div>
    </div>
  </li>`;
  await page.setContent(`<!doctype html><style>
    *{box-sizing:border-box}body{margin:0;color:#efdbc3;background:#302010;font:18px/1.5 Georgia}
    ._scroller_x{height:100vh;overflow:auto}
    ._messageContent_x{display:flex;position:relative}
    ._messageAvatarImage_x{width:64px;height:64px}
    ._messageBody_x{flex:1;position:relative}
    ._messageControls_x{position:absolute;right:0;top:0;z-index:1}
    ._messageFooter_x{position:absolute;display:flex}
    li{list-style:none}
    </style>
    <main class="_messagesMain_x"><div class="_scroller_x">
    ${Array.from({length:15},(_,i)=>row(i+1)).join('')}
    </div></main>`);
  await page.evaluate(()=>{
    window.lensAttachmentChat=()=>({id:'123'});
    window.lensContext={read:()=>({adaptive:true})};
    window.lensHistory={messageSelector:'[data-message-id]',identify:el=>({row:{role:el.dataset.messageId%2?'user':'assistant'}})};
    window.settings={reading:true,markdown:true,narrow:false};
    window.lensFeatures={on:key=>settings[key],narrow:()=>settings.narrow};
    window.apply=patch=>{Object.assign(settings,patch); window.dispatchEvent(new Event('lens-features-changed'));};
  });
  await page.addScriptTag({path:resolve(__dirname,'../src-tauri/scripts/chatLayout.js')});
  return page;
}

test('Story preserves Customize, supports the optional narrower column and keeps a reading anchor',async t=>{
  const page=await story(t);
  const first=page.locator('li').first();
  const p=first.locator('p').first();
  assert.deepEqual(await p.evaluate(el=>{
    const s=getComputedStyle(el);
    return [s.fontFamily,s.fontSize,s.color,el.textContent];
  }),['Georgia','18px','rgb(239, 219, 195)','(OOC: leave the map here.)']);
  assert.equal(await first.locator('[data-lens-ooc]').count(),1);
  assert.equal(await first.locator('blockquote').evaluate(el=>getComputedStyle(el).borderLeftWidth),'3px');
  assert.equal((await first.locator('._messageAvatarImage_x').boundingBox()).width,38);
  assert.equal((await page.locator('li').nth(2).locator('._messageAvatarImage_x').boundingBox()).width,64);
  assert.equal(await first.locator('[role=separator]').isVisible(),false);
  assert.equal(await first.locator('button:visible').count(),5);
  await first.locator('._rating_x').evaluate(el=>{
    el.removeAttribute('class');
    el.removeAttribute('data-lens-stars');
    el.innerHTML='<button><svg><path d="M0 1L2 3"/></svg></button>'.repeat(5);
    el.parentElement.insertAdjacentHTML('beforeend','<button aria-label="Stop generating">■</button>');
  });
  await first.locator('[data-lens-stars]').waitFor({state:'attached'});
  assert.equal(await first.locator('button:visible').count(),6);
  assert.equal(await first.locator('[aria-label="Stop generating"]').isVisible(),true);
  const wide=await p.boundingBox();
  await page.evaluate(()=>apply({narrow:true}));
  assert.ok((await p.boundingBox()).width < wide.width-100);
  await page.evaluate(()=>apply({markdown:false}));
  await p.evaluate(el=>el.firstChild.data='(OOC: new text while Markdown is off)');
  assert.equal(await page.locator('[data-lens-ooc]').count(),0);
  assert.notEqual(await first.locator('blockquote').evaluate(el=>getComputedStyle(el).borderLeftWidth),'3px');
  const item=page.locator('li').nth(6);
  await item.evaluate(row=>row.scrollIntoView({block:'start'}));
  const ticks=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  await ticks();
  const top=(await item.boundingBox()).y;
  await first.evaluate(el=>el.style.minHeight='600px');
  await ticks();
  assert.ok(Math.abs((await item.boundingBox()).y-top)<1);
  await page.evaluate(()=>apply({reading:false}));
  assert.equal(await page.locator('[data-lens-speaker],[data-lens-stars]').count(),0);
  assert.equal(await first.locator('[role=separator]').isVisible(),true);
});

test('Enhanced Markdown keeps literal breaks, rendered br and paragraph gaps distinct',async t=>{
  const page=await story(t);
  const layout=await page.locator('li').first().locator('._messageBody_x').evaluate(el=>{
    const markup='<p>One\nTwo</p><p>One\n\nThree</p><p>One<br>\nTwo</p>'+
      '<blockquote><p>One\nTwo</p></blockquote><ul><li><p>One\nTwo</p></li></ul><pre>One\nTwo</pre>';
    el.innerHTML=markup;
    const inspect=()=>{
      const blocks=Array.from(el.querySelectorAll('p,pre'));
      const rects=blocks.map(p=>p.getBoundingClientRect());
      const lines=blocks.map((p,i)=>{
        const s=getComputedStyle(p);
        const height=rects[i].height-parseFloat(s.paddingTop)-parseFloat(s.paddingBottom);
        return Math.round(height/parseFloat(s.lineHeight));
      });
      return {lines,gap:rects[1].top-rects[0].bottom};
    };
    const before=el.innerHTML, on=inspect();
    window.apply({markdown:false});
    return {on,off:inspect(),same:before===el.innerHTML};
  });
  assert.deepEqual(layout.on.lines,[2,3,2,1,1,2]);
  assert.ok(layout.on.gap>=18);
  assert.equal(layout.off.lines[0],1);
  assert.ok(layout.same);
});

test('dialogue stays inside both paragraph edges after a line break or inline formatting',async t=>{
  const page=await story(t);
  for (const width of [1250,340]) {
    await page.setViewportSize({width,height:680});
    const bounds=await page.locator('li').nth(1).locator('p').first().evaluate(p=>{
      const measurements=[];
      for (const [start,end] of [['"','"'],['“','”'],['«','»']]) {
        const speech=start+'Here you go.'+end;
        for (const markup of [speech,'He nods.<br><span>'+speech+'</span>']) {
          p.innerHTML=markup;
          p.style.width='max-content';
          const box=p.getBoundingClientRect();
          const range=new Range();
          range.selectNodeContents(p.querySelector('span') || p);
          const line=range.getBoundingClientRect();
          measurements.push([line.left-box.left,box.right-line.right]);
        }
      }
      return measurements;
    });
    for (const [left,right] of bounds) {
      assert.ok(left>=-0.5 && right>=-0.5,'Quotation overhang at '+width+'px: '+[left,right]);
    }
  }
});

test('touch Story keeps native controls accessible and prose full width without horizontal overflow',async t=>{
  const page=await story(t,true);
  const first=page.locator('li').first();
  for (const width of [320,390]) {
    await page.setViewportSize({width,height:680});
    const avatar=await first.locator('._messageAvatarContainer_x').boundingBox();
    const author=await first.locator('b').boundingBox();
    const text=await first.locator('p').first().boundingBox();
    assert.ok(author.x>=avatar.x+avatar.width && avatar.y+avatar.height<=text.y);
    assert.ok(text.width>width-45);
    for (const label of ['Edit','Delete','More','Continue','Regenerate']) {
      const button=first.locator('[title="'+label+'"]');
      const box=await button.boundingBox();
      assert.ok(box.width>=44 && box.height>=44);
      assert.ok(box.x>=0 && box.x+box.width<=width);
      if (label==='Delete') assert.ok(box.x>=author.x+author.width);
      await button.tap({trial:true});
    }
    assert.equal(await page.locator('._scroller_x').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  }
});
