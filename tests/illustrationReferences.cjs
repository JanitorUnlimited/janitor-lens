const assert=require('node:assert/strict');
const {test}=require('node:test');
const engine = require('./support/browser.cjs');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const source=readFileSync(resolve(__dirname,'../src-tauri/scripts/illustrationReferences.js'),'utf8');

async function open(t) {
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:360,height:640}});
  page.setDefaultTimeout(3500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(()=>assert.deepEqual(errors,[]));
  await page.setContent('<dialog>Image editor</dialog><script>document.querySelector("dialog").showModal()</script>');
  await page.evaluate(()=>{
    window.images=new Map();
    window.saved=[];
    window.calls=[];
    window.pixel=document.createElement('canvas').toDataURL();
    window.lensWebInvoke=async(cmd,{action,data})=>{
      if(cmd!=='illustration_library') throw new Error('Unexpected command');
      calls.push(action);
      if(action==='list') return structuredClone(saved);
      if(action==='read') return images.get(data.id);
      if(action==='save') {
        const {image,...meta}=data;
        meta.id=String(saved.length+1);
        images.set(meta.id,image);
        saved.push(meta);
        return structuredClone(meta);
      }
      if(action==='edit') {
        saved[saved.findIndex(e=>e.id===data.id)]=structuredClone(data);
        return data;
      }
      if(action==='delete') {
        saved=saved.filter(e=>e.id!==data.id);
        images.delete(data.id);
      }
    };
  });
  await page.addScriptTag({content:source+'\nwindow.library=lensIllustrationReferences;'});
  const ui=page.locator('[data-lens-references]');
  const click=id=>ui.locator('#'+id).click();
  const pick=(initial=[],manage=false)=>page.evaluate(({initial,manage})=>{
    window.result=library.pick(initial,{manage,avatars:async()=>{
      window.requested=true;
      return [{name:'Knight',role:'Persona',image:pixel},{name:'Merchant',role:'Character',image:pixel}];
    }});
  },{initial,manage});
  const done=async()=>{
    await ui.waitFor({state:'detached'});
    return page.evaluate(()=>result);
  };
  return {page,ui,click,pick,done};
}

test('Import and pick references across chats with independent role and note overrides',async t=>{
  const {page,ui,click,pick,done}=await open(t);
  await pick();
  assert.equal(await page.evaluate(()=>!!window.requested),false);
  const opened=page.waitForEvent('filechooser');
  await click('import');
  const picker=await opened;
  const png=await page.evaluate(()=>pixel.split(',')[1]);
  await picker.setFiles({name:'Market.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await ui.locator('#preview[src]').waitFor();
  assert.equal(await ui.locator('#name').inputValue(),'Market');
  await ui.locator('#role').selectOption('Location');
  await click('save');
  await click('avatars');
  await ui.locator('#avatarList button').filter({hasText:'Knight'}).click();
  // The hidden editor still holds the previous draft while the avatar decodes.
  await ui.locator('#note').waitFor();
  assert.match(await ui.locator('#note').inputValue(),/appearance/);
  await ui.locator('#note').fill('Keep the helmet.');
  await click('save');
  await ui.locator('#chosen select').first().selectOption('Composition');
  await ui.locator('[data-note="0"]').click();
  await ui.locator('#chosen input').first().fill('Use the camera angle.');
  await ui.locator('#grid img[src]').first().waitFor();
  assert.ok(await ui.locator('#scroller').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await click('apply');
  const refs=await done();
  assert.deepEqual(refs,[{id:'1',role:'Composition',note:'Use the camera angle.'},{id:'2',role:'Persona',note:'Keep the helmet.'}]);
  assert.equal(await page.evaluate(()=>saved[0].role),'Location');
  assert.equal(await page.evaluate(()=>saved[0].note),'');
  assert.equal(await page.evaluate(()=>document.querySelector('dialog').open),true);
  await pick(refs);
  await ui.locator('[data-remove="0"]').click();
  await page.keyboard.press('Escape');
  assert.equal(await done(),null);
});

test('Chat avatar imports suggest an editable identity note once for either role',async t=>{
  const {page,ui,click,pick,done}=await open(t);
  await pick();
  const note=ui.locator('#note');
  const select=async name=>{
    await click('avatars');
    await ui.locator('#avatarList button').filter({hasText:name}).click();
    await note.waitFor();
  };
  await select('Merchant');
  const instruction=await note.inputValue();
  assert.match(instruction,/appearance.*pose.*movement.*expression.*camera angle/);
  assert.ok(await note.evaluate(el=>el.scrollHeight<=el.clientHeight+1));
  await click('save');
  await select('Knight');
  assert.equal(await note.inputValue(),instruction);
  await note.fill('');
  await click('save');
  await ui.locator('[data-note="0"]').click();
  assert.equal(await ui.locator('#chosen input').first().inputValue(),instruction);
  await click('apply');
  assert.deepEqual(await done(),[
    {id:'1',role:'Character',note:instruction},{id:'2',role:'Persona',note:''}
  ]);
  await pick([],true);
  await ui.getByText('Knight',{exact:true}).click();
  assert.equal(await note.inputValue(),'');
  assert.equal(await page.evaluate(()=>saved[0].note),instruction);
  await click('close');
  await done();
});

test('Gallery import, management, delete confirmation, and missing references',async t=>{
  const {page,ui,click,pick,done}=await open(t);
  await page.evaluate(()=>{window.result=library.add(pixel,'Painting');});
  await ui.locator('#save').evaluate(el=>el.click());
  assert.equal(await page.evaluate(()=>saved.length),0);
  await click('save');
  const ref=await done();
  assert.equal(ref.role,'Style');
  assert.equal(ref.note,'');
  await pick([],true);
  await ui.locator('.photo').click();
  await ui.locator('#name').fill('Window');
  await click('save');
  await ui.getByText('Window').click();
  await click('delete');
  assert.equal(await page.evaluate(()=>saved.length),1);
  await click('delete');
  await click('cancel');
  assert.equal(await done(),null);
  await pick([ref]);
  await ui.getByText('Missing image',{exact:true}).waitFor();
  assert.equal(await ui.locator('#apply').isDisabled(),true);
  await ui.locator('[data-remove="0"]').click();
  await click('apply');
  assert.deepEqual(await done(),[]);
});

test('Only visible images are loaded and at most four can be selected',async t=>{
  const {page,ui,click,pick,done}=await open(t);
  await page.evaluate(()=>{
    for (let i=0;i<40;i++) {
      const id=String(i);
      saved.push({id,name:'Image '+i,role:'Style',note:''});
      images.set(id,pixel);
    }
  });
  await pick();
  await ui.locator('#grid img[src]').first().waitFor();
  assert.ok(await page.evaluate(()=>calls.filter(x=>x==='read').length<saved.length));
  for (let i=0;i<4;i++) await ui.locator('.photo').nth(i).click();
  assert.equal(await ui.locator('.photo').nth(4).isDisabled(),true);
  await click('apply');
  assert.equal((await done()).length,4);
});

test('Large imports stay within the transport limit and retain their aspect ratio',async t=>{
  const {page,ui,click,done}=await open(t);
  const inputLength=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.width=2000;
    canvas.height=1000;
    const context=canvas.getContext('2d');
    const data=context.createImageData(canvas.width,canvas.height);
    for (let i=0;i<data.data.length;i+=65536) crypto.getRandomValues(data.data.subarray(i,i+65536));
    for (let i=3;i<data.data.length;i+=4) data.data[i]=255;
    context.putImageData(data,0,0);
    const image=canvas.toDataURL();
    window.result=library.add(image,'Grain');
    return image.length;
  });
  assert.ok(inputLength*.75>4*1024*1024);
  await ui.locator('#preview[src]').waitFor({timeout:10000});
  await click('save');
  const ref=await done();
  const [bytes,aspect]=await page.evaluate(async id=>{
    const img=new Image();
    img.src=images.get(id);
    await img.decode();
    return [atob(img.src.split(',')[1]).length,img.naturalWidth/img.naturalHeight];
  },ref.id);
  assert.ok(bytes<=4*1024*1024);
  assert.ok(Math.abs(aspect-2)<.01);
});
