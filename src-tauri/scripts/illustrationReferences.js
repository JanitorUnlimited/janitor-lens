// Library images are independent of a chat. A selection stores only IDs and
// per-use instructions. Changing these instructions leaves the originals alone.
const lensIllustrationReferences = (() => {
  const t=typeof lensT==='function' ? lensT : ((text,values)=>text.replace(/\{(\w+)\}/g,(_,key)=>values?.[key] ?? _));
  const roles=['Character','Persona','Style','Location','Object','Composition'];
  const avatarInstruction="Use this image as a guide to the character's appearance. Let the scene determine the pose, movement, expression and camera angle.";
  const limit=4, maxBytes=4*1024*1024;
  const invoke=(action,data=null)=>lensWebInvoke('illustration_library',{action,data});
  const list=()=>invoke('list');
  const local=url=>typeof url==='string' && /^data:image\/(png|jpeg|webp);base64,/i.test(url);
  async function read(id) {
    const url=await invoke('read',{id});
    if (!local(url)) throw new Error(t('This reference is unavailable.'));
    return url;
  }
  function readFile(file) {
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type) || file.size>32*1024*1024)
      throw new Error(t('Choose a PNG, JPEG or WebP image up to 32 MB.'));
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(new Error(t('Could not open this file.')));
      reader.readAsDataURL(file);
    });
  }
  // Re-encode imports locally to strip embedded metadata and bound payloads.
  // Preserve transparency for PNG or WebP and never stretch the original.
  async function prepare(url,edge=3072) {
    if (!local(url)) throw new Error(t('Choose a PNG, JPEG or WebP image.'));
    const image=new Image();
    image.src=url;
    try { await image.decode(); } catch { throw new Error(t('Could not decode this image.')); }
    const w=image.naturalWidth, h=image.naturalHeight;
    if (!w || !h) throw new Error(t('The image has no visible pixels.'));
    let scale=Math.min(1,edge/Math.max(w,h));
    const canvas=document.createElement('canvas');
    const format=url.startsWith('data:image/jpeg;') ? 'image/jpeg' : 'image/png';
    try {
      for (let attempt=0;attempt<5;attempt++) {
        canvas.width=Math.max(1,Math.round(w*scale));
        canvas.height=Math.max(1,Math.round(h*scale));
        const ctx=canvas.getContext('2d');
        if (!ctx) break;
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        const result=canvas.toDataURL(format,.94);
        if (!local(result)) break;
        if (result.length*.75<=maxBytes) return result;
        scale*=Math.min(.85,Math.sqrt(maxBytes/(result.length*.75))*.95);
      }
    } finally { canvas.width=canvas.height=0; }
    throw new Error(t('Could not resize this image. Try a smaller file.'));
  }

  function fillRoles(select,role) {
    for (const value of roles) select.add(new Option(t(value),value));
    select.value=roles.includes(role) ? role : 'Style';
  }
  const use=({id,role,note})=>({id,role,note:note || ''});

  class Picker {
    constructor(initial,options) {
      this.options=options;
      this.selected=initial.map(use);
      this.items=[];
      this.host=document.createElement('div');
      this.host.dataset.lensReferences='';
      const root=this.host.attachShadow({mode:'open'});
      root.innerHTML=(t.html || (markup=>markup))(template);
      if (typeof lensFeedback!=='undefined') lensFeedback.style(root);
      const get=this.get=id=>root.getElementById(id);
      const dialog=this.dialog=root.querySelector('dialog');
      fillRoles(get('role'),'Style');
      get('avatars').hidden=!options.avatars;
      get('apply').hidden=!!options.manage;
      get('cancel').textContent=options.manage ? t('Done') : t('Cancel');
      get('search').oninput=()=>this.gallery();
      get('file').onchange=e=>{
        const file=e.target.files[0];
        e.target.value='';
        if (file) this.work(async()=>{
          const image=await readFile(file);
          await this.edit({name:file.name.replace(/\.[^.]+$/,'').slice(0,64),role:'Style',image});
        });
      };
      dialog.addEventListener('keydown',e=>e.stopPropagation());
      dialog.onclick=e=>{
        e.stopPropagation();
        const button=e.target.closest('button');
        if (e.isTrusted && button && !this.busy) this.work(()=>this.action(button));
      };
      dialog.oninput=()=>this.status();
      dialog.oncancel=e=>{
        if (this.busy || this.editing && !options.single) {
          e.preventDefault();
          if (!this.busy) this.browse();
        }
      };
      // Decode at most two full images at once. Only small previews are retained.
      this.queue=new Set();
      this.thumbnails=new Map();
      this.loading=0;
      this.previews=new IntersectionObserver(entries=>{
        for (const {target,isIntersecting} of entries) {
          if (!target.isConnected) continue;
          if (!isIntersecting) { target.removeAttribute('src'); this.queue.delete(target); }
          else this.queue.add(target);
        }
        this.loadThumbnails();
      },{root:get('scroller'),rootMargin:'60px'});
    }
    async loadThumbnails() {
      while (this.queue.size && this.loading<2 && this.dialog.open) {
        const target=this.queue.values().next().value;
        this.queue.delete(target);
        const id=target.dataset.id;
        this.loading++;
        try {
          if (!this.thumbnails.has(id)) {
            const preview=await prepare(await read(id),224);
            if (this.thumbnails.size>=40) this.thumbnails.delete(this.thumbnails.keys().next().value);
            this.thumbnails.set(id,preview);
          }
          if (target.isConnected) target.src=this.thumbnails.get(id);
        } catch { target.alt=t('Unavailable'); }
        finally { this.loading--; }
      }
    }
    open() {
      return new Promise(resolve=>{
        const close=()=>this.dialog.close();
        const closeDisabled=()=>{ if (typeof lensFeatures!=='undefined' && !lensFeatures.on('images')) close(); };
        window.addEventListener('lens-location',close);
        window.addEventListener('lens-features-changed',closeDisabled);
        this.dialog.onclose=()=>{
          window.removeEventListener('lens-location',close);
          window.removeEventListener('lens-features-changed',closeDisabled);
          this.previews.disconnect();
          this.host.remove();
          resolve(this.result ?? null);
        };
        document.body.append(this.host);
        this.dialog.showModal();
        this.work(async()=>{
          if (this.options.single) return this.edit(this.options.single);
          this.items=await list();
          this.browse();
        });
      });
    }
    status(text='') {
      this.get('status').textContent=text;
      this.get('delete').textContent=t('Delete');
      this.confirming=false;
    }
    async work(fn) {
      if (this.busy) return;
      this.busy=true;
      this.get('body').inert=true;
      if (typeof lensFeedback!=='undefined') lensFeedback.busy(this.get('title'),true);
      try { await fn(); }
      catch(e) { this.status(typeof e==='string' ? t(e) : e.message || t('Reference unavailable.')); }
      finally {
        this.busy=false;
        this.get('body').inert=false;
        if (typeof lensFeedback!=='undefined') lensFeedback.busy(this.get('title'),false);
      }
    }
    browse() {
      const {get}=this;
      this.editing=null;
      this.status();
      get('title').textContent=t('Reference Library');
      get('edit').hidden=true;
      get('browse').hidden=false;
      get('preview').removeAttribute('src');
      get('avatarList').hidden=true;
      get('avatarList').replaceChildren();
      this.avatars=null;
      this.gallery();
    }
    gallery() {
      const {get,selected,options}=this;
      this.previews.disconnect();
      this.queue.clear();
      const rows=get('chosen');
      rows.replaceChildren();
      let missing=false;
      for (const [i,ref] of selected.entries()) {
        const item=this.items.find(r=>r.id===ref.id);
        const row=document.createElement('div');
        row.className='chosen';
        row.innerHTML=(t.html || (markup=>markup))('<div class="row"><span class="number"></span><span class="name"></span><select></select><button class="ghost">Note</button><button class="ghost icon">×</button></div><input maxlength="500" placeholder="What should the model use from this image?" dir="auto">');
        row.querySelector('.number').textContent=i+1;
        const name=row.querySelector('.name');
        name.textContent=item?.name || t('Missing image');
        name.dir='auto';
        if (!item) { missing=true; row.classList.add('error'); }
        const select=row.querySelector('select');
        fillRoles(select,ref.role);
        select.setAttribute('aria-label',t('Role for {name}',{name:name.textContent}));
        select.onchange=()=>{ref.role=select.value;};
        const note=row.querySelector('input');
        note.value=ref.note;
        note.hidden=!ref.note || ref.note===avatarInstruction;
        note.setAttribute('aria-label',t('Instruction for {name}',{name:name.textContent}));
        note.oninput=()=>{ref.note=note.value;};
        const [toggle,remove]=row.querySelectorAll('button');
        toggle.dataset.note=i;
        toggle.setAttribute('aria-expanded',String(!note.hidden));
        remove.dataset.remove=i;
        remove.setAttribute('aria-label',t('Remove {name}',{name:name.textContent}));
        rows.append(row);
      }
      get('apply').disabled=missing || selected.length>limit;
      get('warning').textContent=missing ? t('Remove missing images before applying.') : '';
      get('total').textContent=options.manage ? '' : t('{count} of {total} selected',{count:selected.length,total:limit});
      get('search').hidden=this.items.length<8 && !get('search').value;
      const query=get('search').value.trim().toLowerCase();
      const grid=get('grid');
      grid.replaceChildren();
      for (const item of this.items) {
        if (query && !(item.name+' '+item.role+' '+t(item.role)).toLowerCase().includes(query)) continue;
        const tile=document.createElement('div');
        tile.className='tile';
        tile.innerHTML='<button class="photo"><img alt=""><span dir="auto"></span><small></small></button>';
        const button=tile.firstChild;
        const index=selected.findIndex(r=>r.id===item.id);
        button.dataset.id=item.id;
        button.querySelector('span').textContent=item.name;
        button.querySelector('small').textContent=t(item.role);
        button.title=item.name;
        if (!options.manage) {
          button.setAttribute('aria-pressed',String(index>=0));
          button.disabled=index<0 && selected.length>=limit;
          if (index>=0) button.dataset.order=index+1;
          const edit=document.createElement('button');
          edit.className='edit';
          edit.dataset.edit=item.id;
          edit.setAttribute('aria-label',t('Edit {name}',{name:item.name}));
          edit.innerHTML='<svg viewBox="0 0 24 24"><path d="m15 5 4 4M4 20l4-1L21 6l-3-3L5 16z"/></svg>';
          tile.append(edit);
        }
        const img=button.querySelector('img');
        img.dataset.id=item.id;
        grid.append(tile);
        this.previews.observe(img);
      }
      get('empty').textContent=grid.childElementCount ? '' : this.items.length ? t('No matching references.') :
        t('Import an image to use it as a reference.');
    }
    async edit(item) {
      const {get}=this;
      this.status();
      let url;
      if (item.id) {
        try { url=await read(item.id); }
        catch { this.status(t('Preview unavailable. You can still delete this reference.')); }
      } else url=await prepare(item.image);
      if (!this.dialog.open) return;
      this.editing=item;
      get('edit').hidden=false;
      get('browse').hidden=true;
      get('title').textContent=item.id ? t('Edit reference') : t('Save to library');
      get('preview').hidden=!url;
      if (url) get('preview').src=url;
      get('name').value=item.name.slice(0,64);
      get('role').value=roles.includes(item.role) ? item.role : 'Style';
      get('note').value=item.note || '';
      get('note').rows=item.note?.length>80 ? 4 : 2;
      get('delete').hidden=!item.id;
      get('save').textContent=item.id || this.options.single || this.options.manage ||
        this.selected.length>=limit ? t('Save') : t('Save & select');
    }
    async action({id,dataset}) {
      const {get,selected,options,editing}=this;
      if (id!=='delete') this.status();
      if (id==='close' || id==='cancel') return this.dialog.close();
      if (id==='back') return options.single ? this.dialog.close() : this.browse();
      if (id==='apply') {
        this.result=selected;
        return this.dialog.close();
      }
      if (id==='import') return get('file').click();
      if (id==='avatars') {
        const box=get('avatarList');
        if (!box.hidden) { box.hidden=true; box.replaceChildren(); return; }
        this.avatars=(await options.avatars()).filter(a=>local(a.image));
        if (!this.avatars.length) return this.status(t('No chat avatars available.'));
        for (const [i,avatar] of this.avatars.entries()) {
          const button=document.createElement('button');
          button.dataset.avatar=i;
          button.innerHTML='<img alt="">';
          button.firstChild.src=avatar.image;
          button.append(t(avatar.name));
          box.append(button);
        }
        box.hidden=false;
        return;
      }
      if (dataset.avatar!==undefined) {
        // Seed the import draft once. A cleared note must stay empty on reuse.
        return this.edit({note:avatarInstruction,...this.avatars[dataset.avatar]});
      }
      if (dataset.note!==undefined) {
        const row=get('chosen').children[dataset.note];
        const field=row.querySelector('input');
        field.hidden=!field.hidden;
        row.querySelector('button').setAttribute('aria-expanded',String(!field.hidden));
        if (!field.hidden) requestAnimationFrame(()=>field.focus());
        return;
      }
      if (dataset.id || dataset.edit || dataset.remove!==undefined) {
        const key=dataset.edit || dataset.id || selected[dataset.remove].id;
        const item=this.items.find(r=>r.id===key);
        if (dataset.edit || options.manage) return this.edit(item);
        const index=selected.findIndex(r=>r.id===key);
        if (index>=0) selected.splice(index,1);
        else if (selected.length<limit) selected.push(use(item));
        return this.gallery();
      }
      if (id==='delete') {
        if (!this.confirming) {
          this.status(t('Delete this library image? Any presets that use it will lose the reference.'));
          this.confirming=true;
          get('delete').textContent=t('Confirm delete');
          return;
        }
        await invoke('delete',{id:editing.id});
        this.items=this.items.filter(r=>r.id!==editing.id);
        this.selected=selected.filter(r=>r.id!==editing.id);
        return this.browse();
      }
      if (id==='save') {
        const data={name:get('name').value.trim(),role:get('role').value,note:get('note').value.trim()};
        if (!data.name) return this.status(t('Enter a name for the reference.'));
        const item=editing.id ? await invoke('edit',{...data,id:editing.id}) :
          await invoke('save',{...data,image:get('preview').src});
        if (options.single) { this.result=item; return this.dialog.close(); }
        this.items=[item,...this.items.filter(i=>i.id!==item.id)];
        const previous=selected.find(r=>r.id===item.id);
        if (previous) {
          for (const k of ['role','note']) if (previous[k]===editing[k]) previous[k]=item[k];
        } else if (!editing.id && !options.manage && selected.length<limit) selected.push(use(item));
        get('search').value='';
        this.browse();
      }
    }
  }
  const template=`
<style>
  * { box-sizing:border-box }
  [hidden] { display:none !important }
  dialog { --line:var(--lens-line,#ffffff24); --accent:var(--lens-accent,#d5bcff);
    --muted:var(--lens-muted,#bcbec9); --field:var(--lens-field,#25262c);
    color-scheme:dark; color:var(--lens-text,#f4f3fa); background:var(--lens-surface,#303137);
    width:min(520px,100vw - 24px); max-width:none; padding:0; max-height:calc(100dvh - 26px);
    margin:auto; border-radius:20px; border:1px solid var(--line); font:14px/1.45 system-ui,sans-serif;
    box-shadow:0 20px 80px #0006; overflow:hidden; text-align:left }
  :is(dialog[open],#body,section) { display:flex; flex-direction:column; min-height:0 }
  dialog::backdrop { background:#08090da8 }
  header,.row,footer { display:flex; gap:8px; align-items:center; min-width:0 }
  header { padding:11px 16px 11px 20px; border-bottom:1px solid var(--line) }
  #title { font-weight:620; font-size:17px; flex:1 }
  #scroller,#editor { min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin;
    padding:15px 20px }
  #scroller { max-height:65dvh }
  .tools { flex-wrap:wrap }
  footer { padding:12px 20px; border-top:1px solid var(--line); justify-content:flex-end; flex-wrap:wrap }
  button,select,input,textarea { font:13px/1.4 system-ui; padding:8px 10px; min-width:0;
    border:1px solid transparent; border-radius:10px; background:var(--field); color:inherit }
  button,select { cursor:pointer }
  button { font-weight:550 }
  button:hover { background:#ffffff19 }
  button:disabled { opacity:.48; cursor:default }
  :is(button,select,input,textarea):focus-visible { outline:2px solid var(--accent); outline-offset:1px }
  input,textarea,select { display:block; width:100%; border-color:var(--line) }
  textarea { resize:vertical; min-height:64px; max-height:25dvh }
  label { display:block; font-size:13px; font-weight:550; margin-top:12px }
  label > * { margin-top:5px }
  #search { flex:1 0 120px }
  p,small,#total { color:var(--muted); font-size:12px; margin:8px 0 0; overflow-wrap:anywhere }
  :is(p,span):empty { display:none }
  .accent { background:var(--accent); color:#252331; min-width:94px }
  .accent:hover { background:var(--accent); filter:brightness(1.07) }
  .ghost { background:none; color:var(--muted); padding-inline:6px }
  button.icon { width:30px; height:30px; padding:0; font-size:20px; line-height:1 }
  #total,#delete { margin:0 auto 0 0 }
  .error,#delete,#warning,#status { color:#ffb5bd }
  #status { padding:0 20px 12px }
  #grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(96px,1fr)); gap:10px; margin-top:14px }
  .tile { position:relative; min-width:0 }
  .photo { width:100%; text-align:left; display:block; padding:3px; border-radius:12px; background:none }
  .photo img { display:block; width:100%; aspect-ratio:1; object-fit:cover; background:var(--field); border-radius:8px }
  .photo span,small,.name { overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  .photo span,small { display:block; margin:4px 3px 1px }
  .photo small { font-weight:400; margin-top:1px }
  .photo[aria-pressed=true] { border-color:var(--accent); background:#bf98ff17 }
  .photo[data-order]::after,.number { content:attr(data-order); display:grid; place-items:center;
    border-radius:50%; font-size:11px; font-weight:650; background:var(--accent); color:#252331; width:19px; height:19px }
  .photo[data-order]::after { position:absolute; left:8px; top:8px }
  .edit { position:absolute; top:8px; right:8px; display:grid; place-items:center; width:26px; height:26px;
    background:#111c; color:white; border-radius:50%; padding:0 }
  .edit:hover { background:#111 }
  svg { width:14px; height:14px; stroke:currentColor; stroke-width:1.8; fill:none; stroke-linejoin:round }
  .chosen { margin-top:9px }
  .name { flex:1; font-size:13px }
  .chosen select { width:auto; padding:6px 8px }
  .chosen input { margin-top:5px }
  #empty { margin:20px 0; text-align:center }
  #preview { width:100%; max-height:28dvh; display:block; object-fit:contain; border-radius:10px }
  #avatarList { margin-top:10px; flex-wrap:wrap }
  #avatarList button { display:flex; gap:7px; align-items:center; overflow-wrap:anywhere }
  #avatarList img { width:30px; height:30px; object-fit:cover; border-radius:7px }
  @media(pointer:coarse) {
    button.icon,.edit { width:44px; height:44px }
    select,input { min-height:44px; font-size:16px }
  }
  @media(max-width:420px) {
    #scroller,#editor,footer { padding:12px }
    .row { gap:5px }
    .chosen select { width:95px; padding-inline:3px }
  }
</style>
<dialog aria-labelledby="title">
  <header><span id="title">Reference Library</span><button class="icon ghost" id="close" aria-label="Close library">×</button></header>
  <div id="body">
    <section id="browse" hidden>
      <div id="scroller">
        <div class="row tools">
          <input id="file" type="file" accept="image/png,image/jpeg,image/webp" hidden>
          <button id="import">+ Import image</button><button id="avatars">Chat avatars</button>
          <input id="search" type="search" placeholder="Search library" aria-label="Search library" hidden>
        </div>
        <p>Shared across chats on this device. Clearing a chat leaves the library intact.</p>
        <div class="row" id="avatarList" hidden></div>
        <div id="chosen"></div><p id="warning"></p>
        <div id="grid"></div><p id="empty"></p>
      </div>
      <footer><span id="total"></span><button id="cancel" class="ghost">Cancel</button>
        <button id="apply" class="accent">Apply</button></footer>
    </section>
    <section id="edit" hidden>
      <div id="editor">
        <img alt="Reference preview" id="preview">
        <label>Name<input maxlength="64" autocomplete="off" id="name" dir="auto"></label>
        <label>Default role<select id="role"></select></label>
        <label>Default instruction (optional)<textarea maxlength="500" id="note" rows="2" dir="auto"
          placeholder="What should the model use from this image?"></textarea></label>
        <p>Saved to this device’s library for all chats.</p>
      </div>
      <footer><button id="delete" class="ghost">Delete</button><button id="back" class="ghost">Cancel</button>
        <button id="save" class="accent">Save</button></footer>
    </section>
  </div>
  <p id="status" role="status"></p>
</dialog>`;
  return {
    list,read,
    pick:(initial=[],options={})=>new Picker(initial,options).open(),
    add:(image,name=t('Illustration'),role='Style')=>new Picker([],{single:{name,role,image}}).open(),
  };
})();
