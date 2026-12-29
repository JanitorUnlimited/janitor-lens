// The message ID distinguishes swipes and the fingerprint distinguishes edits.
// The gallery stays accessible even if a source message is no longer loaded.
const lensIllustrations = (() => {
  const t=typeof lensT==='function' ? lensT : ((text,values)=>text.replace(/\{(\w+)\}/g,(_,key)=>values?.[key] ?? _));
  const selector='[data-lens-illustration]';
  const chat=()=>lensAttachmentChat()?.id;
  const enabled=()=>typeof lensFeatures==='undefined' || lensFeatures.on('images');
  const picker=new LensIllustrationSelection(enabled,rows=>open(rows.at(-1),'',null,false,rows));
  let store, editor, popup, queued=false;

  class Store {
    constructor(chat) {
      this.chat=chat;
      this.items=[];
      this.revision=0;
    }
    call(action,data=null,epoch=null) {
      if (this.chat.id!==chat()) throw new Error(t('Reopen the original chat.'));
      return lensWebInvoke('illustrations',{chat:this.chat,action,data,epoch});
    }
    async refresh() {
      const revision=++this.revision;
      try {
        const items=await this.call('list');
        if (revision!==this.revision || this!==store) return;
        this.items=Array.isArray(items) ? items : [];
        if (editor?.item && !editor.job && !this.items.some(i=>i.id===editor.item.id)) editor.close();
        else editor?.syncChoice();
        schedule();
      } catch { if (this===store) lensContext.notify(t('Could not load saved illustrations.')); }
    }
    async save(data,epoch) {
      if (this!==store) throw new Error(t('Reopen the original chat.'));
      const item=await this.call('save',data,epoch);
      if (!item?.id) throw new Error(t('Could not save this image.'));
      if (item.anchor) {
        for (const old of this.items) if (old.anchor===item.anchor) old.active=false;
      }
      this.items=this.items.filter(i=>i.id!==item.id).concat(item);
      schedule();
      this.refresh();
      return item;
    }
    read(id) { return this.call('read',{id}); }
    export(id) { return this.call('export',{id}); }
    async choose(id,hide) {
      const items=await this.call(hide ? 'hide':'activate',{id});
      if (store!==this) return;
      this.revision++;
      this.items=items;
      editor?.syncChoice();
      schedule();
    }
    async remove(id) {
      await this.call('delete',{id});
      this.revision++;
      this.items=this.items.filter(i=>i.id!==id);
      schedule();
      await this.refresh();
    }
  }

  function sync() {
    const current=enabled() ? lensAttachmentChat() : null;
    if (current?.id!==store?.chat.id) {
      picker.stop(false);
      editor?.close();
      editor=null;
      popup?.();
      store=current ? new Store(current) : null;
      store?.refresh();
    }
    schedule();
  }
  function open(row,selection='',item=null,group=false,selected=null) {
    sync();
    if (!store || editor?.dialog.open) return;
    if (row && (!lensHistory.list().includes(row) || lensTrackers.replacing(row))) {
      return lensContext.notify(t('Select a finished message first.'));
    }
    picker.stop();
    editor=new LensIllustrationUI(store,row,selection,selected);
    const active=editor;
    active.dialog.addEventListener('close',()=>{ if (editor===active) editor=null; },{once:true});
    active.show(item,group).catch(()=>active.status(t('Could not open this illustration.'),true));
  }

  const paths={
    file:'M20 11 11 20a6 6 0 0 1-8-8l9-9a4 4 0 0 1 6 6l-9 9a2 2 0 1 1-3-3l8-8',
    create:'M4 20 17 7l-3-3L1 17zM12 6l3 3M5 2v5M2.5 4.5h5M19 12v8M15 16h8',
    saved:'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15 8h1'
  };
  function menu(button,file) {
    if (popup) return popup();
    sync();
    if (!store) return file();
    const host=document.createElement('div');
    host.dataset.lensCreateMenu='';
    const root=host.attachShadow({mode:'open'});
    root.innerHTML=`<style>
      :host { position:fixed; z-index:2147483640; background:var(--lens-surface,#303137); padding:5px;
        border:1px solid var(--lens-line,#ffffff24); border-radius:14px; box-shadow:0 6px 24px #0005;
        color:var(--lens-text,#f4f3fa); min-width:min(208px,85vw) }
      button { display:flex; align-items:center; gap:11px; font:14px system-ui; padding:10px 12px;
        cursor:pointer; border:none; width:100%; background:none; color:inherit; border-radius:9px }
      button:hover,button:focus-visible { background:var(--lens-raised,#ffffff12) }
      @media(pointer:coarse) { button { min-height:44px } }
      @media(prefers-reduced-motion:no-preference) {
        :host { animation:appear .14s ease-out }
        @keyframes appear { from { opacity:0; transform:translateY(4px) } }
      }
      svg { color:var(--lens-muted,#ccc); width:18px; height:18px; stroke-linecap:round; stroke-linejoin:round;
        stroke-width:1.75; stroke:currentColor; fill:none }
    </style><div role="menu"></div>`;
    const listeners=new AbortController();
    const close=popup=()=>{
      listeners.abort();
      host.remove();
      button.setAttribute('aria-expanded','false');
      popup=null;
    };
    const add=(icon,name,run)=>{
      const option=document.createElement('button');
      option.setAttribute('role','menuitem');
      option.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[icon]+'"/></svg>';
      option.append(name);
      option.onclick=e=>{ if (e.isTrusted) { close(); run(); } };
      root.querySelector('div').append(option);
    };
    add('file',t('Attach files'),file);
    add('create',t('Create image'),()=>open());
    if (store.items.length) add('saved',t('Saved images'),()=>open(null,'',store.items.at(-1)));
    document.body.append(host);
    const rect=button.getBoundingClientRect();
    host.style.left=Math.max(6,Math.min(rect.left,innerWidth-host.offsetWidth-6))+'px';
    host.style.top=Math.max(6,rect.top-host.offsetHeight-7)+'px';
    button.setAttribute('aria-expanded','true');
    const on=(type,fn)=>window.addEventListener(type,fn,{capture:true,signal:listeners.signal});
    on('pointerdown',e=>{ if (!e.composedPath().some(n=>n===host || n===button)) close(); });
    on('resize',close);
    on('scroll',close);
    on('keydown',e=>{
      if (e.key==='Escape') { e.preventDefault(); e.stopPropagation(); close(); button.focus(); }
      if (e.key==='Tab') close();
      if (e.key==='ArrowDown' || e.key==='ArrowUp') {
        e.preventDefault();
        const items=[...root.querySelectorAll('button')], i=items.indexOf(root.activeElement);
        items[(i+items.length+(e.key==='ArrowDown'?1:-1))%items.length].focus();
      }
    });
    root.querySelector('button').focus({preventScroll:true});
  }

  // Decode the original only while the card is near the viewport. Keep it
  // inside a shadow root so copying a paragraph never copies an image URL.
  const cards=new WeakMap();
  const mounted=new Set();
  const visible=new IntersectionObserver(entries=>{
    for (const {target,isIntersecting} of entries) {
      const info=cards.get(target);
      if (!info || !target.isConnected || !store || store.chat.id!==chat()) continue;
      info.visible=isIntersecting;
      const img=target.shadowRoot.querySelector('img');
      if (!isIntersecting) { img.removeAttribute('src'); continue; }
      if (img.hasAttribute('src') || info.loading) continue;
      info.loading=true;
      store.read(info.item.id).then(url=>{
        if (target.isConnected && info.visible) img.src=url;
      }).catch(()=>{img.alt=t('Open illustration');}).finally(()=>{info.loading=false;});
    }
  },{rootMargin:'320px'});
  function card(row,item,count) {
    const host=document.createElement('div');
    host.dataset.lensIllustration='';
    cards.set(host,{row,item,count,locale:t.locale});
    mounted.add(host);
    const root=host.attachShadow({mode:'open'});
    root.innerHTML=(t.html || (markup=>markup))(`<style>
      :host { display:block; margin:12px 0 5px; max-width:100%; width:fit-content }
      button { display:block; position:relative; border:none; padding:0; border-radius:14px; overflow:hidden;
        background:var(--lens-raised,#ffffff0d); cursor:zoom-in; color:var(--lens-text,#fff) }
      img { display:block; min-height:68px; max-height:min(340px,45vh); max-width:min(100%,440px,65vw); object-fit:contain }
      span { position:absolute; right:9px; bottom:9px; font:12px system-ui; background:#0009; color:#fff; padding:4px 8px; border-radius:16px }
    </style><button aria-label="View illustration"><img alt="Illustration"></button>`);
    const button=root.querySelector('button');
    if (count>1) {
      const badge=document.createElement('span');
      badge.textContent=t('{count} images',{count});
      button.append(badge);
    }
    button.onclick=e=>{
      e.stopPropagation();
      if (e.isTrusted && lensHistory.identify(host)?.row===row) open(row,'',item,true);
    };
    visible.observe(host);
    return host;
  }

  function schedule() {
    if (queued) return;
    queued=true;
    requestAnimationFrame(render);
  }
  const message=lensHistory.messageSelector;
  const observer=new MutationObserver(records=>{
    for (const r of records) {
      if (r.type==='attributes' || r.target.closest?.(message) || r.target.parentElement?.closest(message)
        || [...r.addedNodes].some(n=>n.matches?.(message) || n.querySelector?.(message))
        || [...r.removedNodes].some(n=>n.matches?.(selector) || n.querySelector?.(selector))) return schedule();
    }
  });
  const anchors=new WeakMap();
  function render() {
    queued=false;
    observer.disconnect();
    // Virtualized rows may already be detached and absent from the document.
    const stale=new Set(mounted);
    if (store?.items.some(i=>i.anchor) && store.chat.id===chat()) {
      const groups=new Map(), ids=new Set();
      for (const item of store.items) {
        if (!item.anchor) continue;
        ids.add(item.anchor.split(':')[0]);
        if (!groups.has(item.anchor)) groups.set(item.anchor,[]);
        groups.get(item.anchor).push(item);
      }
      for (const wrapper of document.querySelectorAll(message)) {
        if (wrapper.querySelector(message+',textarea,[contenteditable=true]')) continue;
        const row=lensHistory.identify(wrapper)?.row;
        if (!row || !ids.has(row.id) || lensHistory.hidden(row.id) || lensTrackers.replacing(row)) continue;
        if (!anchors.has(row)) {
          anchors.set(row,null);
          lensIllustrationPrompt.anchor(row).then(value=>{ anchors.set(row,value); schedule(); });
          continue;
        }
        const items=groups.get(anchors.get(row));
        if (!items) continue;
        const active=items.find(i=>i.active);
        if (!active) continue;
        const existing=wrapper.querySelector(selector);
        const info=cards.get(existing);
        if (info?.row===row && info.item.id===active.id && info.count===items.length && info.locale===t.locale) {
          stale.delete(existing);
          continue;
        }
        const node=card(row,active,items.length);
        const footer=wrapper.querySelector('[class*="_messageFooter_"]');
        if (footer) footer.before(node);
        else (wrapper.querySelector('[class*="_messageBody_"]') || wrapper).append(node);
      }
      observer.observe(document.body,{subtree:true,childList:true,characterData:true,
        attributeFilter:['data-message-id','data-chat-message-id','data-index']});
    }
    for (const node of stale) {
      visible.unobserve(node);
      mounted.delete(node);
      node.remove();
    }
  }

  // Offer a single contextual action only for a selection within one message.
  let action;
  const clear=()=>{ action?.remove(); action=null; };
  window.addEventListener('pointerdown',e=>{ if (!action?.contains(e.target)) clear(); },true);
  window.addEventListener('scroll',clear,true);
  window.addEventListener('mouseup',e=>{
    if (!enabled() || picker.active || !e.isTrusted || e.button!==0 || !chat() || action) return;
    const selection=window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const range=selection.getRangeAt(0);
    const owner=range.startContainer.parentElement?.closest(message);
    if (!owner || !owner.contains(range.endContainer) || owner.querySelector('textarea,[contenteditable=true]')) return;
    const row=lensHistory.identify(owner)?.row;
    const text=selection.toString().trim().slice(0,4000);
    if (!row || !text || lensTrackers.replacing(row) || lensHistory.hidden(row.id) ||
        lensContext.read(chat()).excluded.has(row.id)) return;
    const rect=range.getBoundingClientRect();
    action=document.createElement('button');
    action.type='button';
    action.textContent=t('Illustrate selection');
    action.style.cssText='position:fixed;z-index:2147483640;border-radius:10px;background:var(--lens-surface,#303137);color:var(--lens-text,#fff);border:1px solid var(--lens-line,#ffffff24);padding:7px 10px;box-shadow:0 3px 15px #0005;font:13px system-ui;cursor:pointer';
    action.style.top=Math.max(6,rect.top>48 ? rect.top-44 : rect.bottom+6)+'px';
    action.style.left=Math.max(6,Math.min(innerWidth-158,e.clientX-70))+'px';
    action.onmousedown=event=>event.preventDefault();
    action.onclick=()=>{ clear(); open(row,text); };
    document.body.append(action);
  });
  document.addEventListener('selectionchange',()=>{ if (window.getSelection()?.isCollapsed) clear(); });
  window.addEventListener('keydown',e=>{ if (e.key==='Escape') clear(); });
  window.addEventListener('lens-location',()=>{ clear(); sync(); });
  window.addEventListener('lens-features-changed',()=>{
    clear();
    if (!enabled()) { picker.stop(false); picker.button.remove(); }
    sync();
  });
  window.addEventListener('lens-history-changed',sync);
  window.addEventListener('lens-locale',schedule);
  window.addEventListener('lens-tracker-visibility',schedule);
  window.addEventListener('lens-models-changed',()=>{ if (!editor?.job) editor?.models(); });
  window.addEventListener('lens-illustrations-changed',()=>store?.refresh());
  window.addEventListener('lens-attachments-cleared',()=>{ editor?.close(); popup?.(); store?.refresh(); });
  window.addEventListener('pageshow',e=>{ if (e.persisted) { sync(); store?.refresh(); } });
  queueMicrotask(sync);
  return {menu,mountSelector:(container,after)=>picker.mount(container,after)};
})();
