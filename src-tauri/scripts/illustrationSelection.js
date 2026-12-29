// A selection follows the loaded branch, independent of which virtual rows
// Janitor currently has on screen. An edit or swipe invalidates the old row.
const selectionText=typeof lensT==='function' ? lensT : ((text,values)=>text.replace(/\{(\w+)\}/g,(_,key)=>values?.[key] ?? _));
class LensIllustrationSelection {
  constructor(enabled,accept) {
    this.enabled=enabled;
    this.accept=accept;
    this.button=document.createElement('button');
    this.button.type='button';
    this.button.dataset.lensIllustrate='';
    this.button.title=selectionText('Illustrate messages');
    this.button.setAttribute('aria-label',this.button.title);
    this.button.setAttribute('aria-pressed','false');
    this.button.innerHTML='<svg viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m3 17 5-5 4 4 4-5 5 6"/><circle cx="9" cy="9" r="1.2"/></svg>';
    this.button.onclick=e=>{
      e.stopPropagation();
      if (e.isTrusted && this.enabled()) this.start();
    };
    this.toolbar=document.createElement('div');
    this.toolbar.dataset.lensSceneToolbar='';
    const root=this.toolbar.attachShadow({mode:'open'});
    root.innerHTML=(selectionText.html || (markup=>markup))(`
      <style>
        :host { width:100%; min-width:0; color:var(--lens-text,#f0eff4); font:14px/1.35 system-ui,sans-serif }
        div { display:flex; align-items:center; gap:6px; padding:4px 0 }
        span { flex:1; padding-inline:6px; font-variant-numeric:tabular-nums }
        button { font:inherit; font-weight:550; border:none; cursor:pointer; color:inherit;
          min-height:36px; background:transparent; border-radius:10px; padding:8px 12px }
        button:enabled:hover { background:#ffffff10 }
        button:focus-visible { outline:2px solid var(--lens-accent,#d5bcff); outline-offset:1px }
        #accept { background:var(--lens-accent,#d5bcff); color:#24222a }
        #accept:enabled:hover { filter:brightness(1.06) }
        #accept:disabled { opacity:.48; cursor:default }
        @media(max-width:480px),(pointer:coarse) {
          div { gap:2px }
          span { padding:0 4px }
          button { padding:8px; min-height:44px }
          :host { font-size:13px }
        }
      </style>
      <div role="group" aria-label="Illustrate messages">
        <span role="status"></span>
        <button type="button" id="cancel">Cancel</button>
        <button type="button" id="accept" disabled>Illustrate</button>
      </div>`);
    this.counter=root.querySelector('span');
    this.counter.title=selectionText('Click messages to select them. Shift-click to select a range.');
    this.acceptButton=root.getElementById('accept');
    this.acceptButton.onclick=e=>{
      if (!e.isTrusted || !this.active) return;
      // Never silently substitute an edited message or move the attachment
      // to a different anchor when the last selected message disappears.
      const count=this.selected.size;
      const rows=this.refresh();
      if (!rows?.length || count!==rows.length) return;
      this.stop();
      this.accept(rows);
    };
    this.cancel=root.getElementById('cancel');
    this.cancel.onclick=()=>this.stop();
    this.style=document.createElement('style');
    this.style.textContent=LensIllustrationSelection.style;
    this.marks=new Map();
    this.selected=new Set();
    window.addEventListener('lens-locale',()=>{
      this.button.title=selectionText('Illustrate messages');
      this.button.setAttribute('aria-label',this.button.title);
      root.querySelector('[role=group]').setAttribute('aria-label',this.button.title);
      this.counter.title=selectionText('Click messages to select them. Shift-click to select a range.');
      this.acceptButton.textContent=selectionText('Illustrate');
      this.cancel.textContent=selectionText('Cancel');
      if (this.active) this.refresh();
    });
  }

  mount(container,after) {
    if (!this.enabled()) {
      this.stop(false);
      this.button.remove();
      return;
    }
    if (!this.style.isConnected) document.head.append(this.style);
    // Janitor may briefly have two composers while navigating. Never bounce
    // a shared control between their mutation observers or a hidden Toolkit.
    if (this.button.isConnected && this.button.parentElement!==container) return;
    if (after?.nextElementSibling?.matches('[data-lens-toolkit]')) after=after.nextElementSibling;
    if (after?.parentElement===container && after.nextElementSibling!==this.button) after.after(this.button);
    if (this.active && !this.composer.isConnected) this.stop(false);
  }

  start() {
    if (this.active) return;
    const container=this.button.closest('[class*="_chatInputInner_"]');
    if (!container || !lensAttachmentChat()) return;
    this.active=lensAttachmentChat().id;
    this.composer=container;
    container.dataset.lensPicking='';
    container.append(this.toolbar);
    this.button.setAttribute('aria-pressed','true');
    this.listeners=new AbortController();
    const on=(type,fn,capture=false)=>window.addEventListener(type,fn,{capture,signal:this.listeners.signal});
    for (const event of ['lens-history-changed','lens-tracker-visibility','lens-context-changed','storage']) {
      on(event,()=>this.schedule());
    }
    on('keydown',e=>{
      if (e.key!=='Escape' || document.querySelector(':modal')) return;
      e.stopPropagation();
      e.preventDefault();
      this.stop();
    },true);
    on('click',e=>{
      const wrapper=e.target.closest?.('[data-lens-scene-selectable]');
      if (!e.isTrusted || !wrapper || !this.marks.has(wrapper)) return;
      if (e.target.closest('a,button,[role=button],input,summary,textarea,[contenteditable=true]') &&
          !e.target.closest('[data-lens-scene-pick]')) return;
      e.stopPropagation();
      e.preventDefault();
      const row=lensHistory.identify(wrapper)?.row;
      const path=this.path();
      const index=path.indexOf(row);
      if (index<0) return this.refresh();
      const start=e.shiftKey ? path.indexOf(this.previous) : -1;
      if (start>=0) {
        for (const item of path.slice(Math.min(index,start),Math.max(index,start)+1)) this.selected.add(item);
      } else if (!this.selected.delete(row)) this.selected.add(row);
      this.previous=row;
      this.refresh();
    },true);
    this.observer=new MutationObserver(()=>this.schedule());
    this.refresh();
    this.cancel.focus({preventScroll:true});
  }

  stop(restore=true) {
    if (!this.active) return;
    this.active=null;
    this.previous=null;
    this.listeners.abort();
    this.observer.disconnect();
    this.selected.clear();
    for (const node of this.marks.keys()) this.unmark(node);
    this.toolbar.remove();
    this.composer.removeAttribute('data-lens-picking');
    this.composer=null;
    this.button.setAttribute('aria-pressed','false');
    if (restore) this.button.focus({preventScroll:true});
  }

  schedule() {
    if (this.frame) return;
    this.frame=requestAnimationFrame(()=>{ this.frame=null; this.refresh(); });
  }
  unmark(node) {
    this.marks.get(node).remove();
    this.marks.delete(node);
    node.removeAttribute('data-lens-scene-selectable');
    node.removeAttribute('data-lens-scene-picked');
  }
  path() {
    const {excluded}=lensContext.read(this.active);
    const editing=new Set();
    for (const editor of document.querySelectorAll('textarea,[contenteditable=true]')) {
      const wrapper=editor.closest(lensHistory.messageSelector);
      if (wrapper) editing.add(lensHistory.identify(wrapper)?.row);
    }
    return lensHistory.list().filter(row=>row.text.trim() && !excluded.has(row.id) &&
      !editing.has(row) && !lensTrackers.replacing(row));
  }
  refresh() {
    if (!this.active) return;
    if (!this.enabled() || this.active!==lensAttachmentChat()?.id || !this.toolbar.isConnected) return this.stop(false);
    this.observer.disconnect();
    const path=this.path();
    const available=new Set(path);
    const message=lensHistory.messageSelector;
    const stale=new Set(this.marks.keys());
    for (const wrapper of document.querySelectorAll(message)) {
      if (wrapper.querySelector(message+',textarea,[contenteditable=true]')) continue;
      const row=lensHistory.identify(wrapper)?.row;
      if (!available.has(row)) continue;
      stale.delete(wrapper);
      let mark=this.marks.get(wrapper);
      if (!mark) {
        mark=document.createElement('button');
        mark.type='button';
        mark.dataset.lensScenePick='';
        mark.setAttribute('aria-label',selectionText('Select message for illustration'));
        mark.innerHTML='<svg width="19" height="19" viewBox="0 0 22 22" stroke="currentColor" stroke-width="1.6" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="9"/><path stroke-linecap="round" stroke-linejoin="round" d="m7 11 3 3 5-6"/></svg>';
        this.marks.set(wrapper,mark);
      }
      if (mark.parentNode!==wrapper) wrapper.append(mark);
      const selected=this.selected.has(row);
      wrapper.toggleAttribute('data-lens-scene-selectable',true);
      wrapper.toggleAttribute('data-lens-scene-picked',selected);
      mark.setAttribute('aria-pressed',String(selected));
    }
    for (const node of stale) this.unmark(node);
    const picked=path.filter(row=>this.selected.has(row));
    if (picked.length!==this.selected.size) {
      this.selected=new Set(picked);
      lensContext.notify(selectionText('The selection changed. Review the remaining messages.'));
    }
    const label=picked.length ? selectionText(picked.length===1?'{count} message selected':'{count} messages selected',{count:picked.length}) : selectionText('Select messages');
    if (this.counter.textContent!==label) this.counter.textContent=label;
    this.acceptButton.disabled=!picked.length;
    this.observer.observe(document.body,{subtree:true,childList:true,characterData:true,
      attributeFilter:['data-message-id','data-chat-message-id','data-index','contenteditable']});
    return picked;
  }
}

LensIllustrationSelection.style=`
  button[data-lens-illustrate] {
    display:grid; place-items:center; box-sizing:border-box; width:30px; height:30px; min-height:0;
    border-radius:9px; border:none; background:none; padding:0; flex:0 0 auto;
    color:var(--lens-text,#e3e3e9); cursor:pointer;
  }
  button[data-lens-illustrate]:hover { background:#ffffff10 }
  :is(button[data-lens-illustrate],button[data-lens-scene-pick]):focus-visible {
    outline:2px solid var(--lens-accent,#d5bcff); outline-offset:1px }
  [data-lens-picking] > :not([data-lens-scene-toolbar]) { display:none !important }
  [data-lens-scene-selectable] {
    position:relative; cursor:pointer; user-select:none; -webkit-user-select:none }
  [data-lens-scene-selectable] :is([class*="_messageControls_"],[class*="_messageFooter_"]) { visibility:hidden }
  [data-lens-scene-selectable]::after { content:""; position:absolute; inset:1px; border-radius:11px; pointer-events:none }
  [data-lens-scene-selectable]:hover::after { background:#ffffff06 }
  [data-lens-scene-selectable][data-lens-scene-picked]::after {
    background:color-mix(in srgb,var(--lens-accent,#d5bcff) 8%,transparent);
    box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--lens-accent,#d5bcff) 42%,transparent) }
  button[data-lens-scene-pick] {
    position:absolute; z-index:2; right:1px; top:1px; display:grid; place-items:center; border:none;
    width:34px; height:34px; padding:0; border-radius:10px; cursor:pointer;
    background:var(--lens-surface,#303137); color:var(--lens-muted,#c9cad3) }
  [data-lens-scene-pick][aria-pressed=false] path { display:none }
  [data-lens-scene-pick][aria-pressed=true] circle { fill:var(--lens-accent,#d5bcff); stroke:var(--lens-accent,#d5bcff) }
  [data-lens-scene-pick][aria-pressed=true] path { stroke:#262332 }
  @media(pointer:coarse) {
    button[data-lens-illustrate],button[data-lens-scene-pick] { width:44px; height:44px }
  }
  @media(prefers-reduced-motion:no-preference) {
    [data-lens-scene-selectable]::after { transition:background .12s,box-shadow .12s }
  }`;
