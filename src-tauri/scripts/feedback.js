// Shared by Lens shadow roots. Never style a native Janitor dialog.
const lensFeedback = (() => {
  const rules=`
    @media (prefers-reduced-motion:no-preference) {
      dialog[open] { animation:lens-appear 180ms ease-out }
      @keyframes lens-fade { from { opacity:.25 } }
      button,input[type=checkbox],input[type=checkbox]::after { transition:background-color 130ms,color 130ms,left 130ms,opacity 130ms }
      [data-lens-busy]::before { animation:lens-spin .85s linear infinite }
      @keyframes lens-appear { from { opacity:.25; translate:0 4px } }
      @keyframes lens-spin { to { transform:rotate(1turn) } }
    }
    [data-lens-busy]::before { content:''; display:inline-block; box-sizing:border-box; width:13px; height:13px;
      border:1.6px solid currentColor; border-right-color:transparent; border-radius:50%; vertical-align:-2px; margin-right:7px }
    @media(pointer:coarse) {
      button:not([hidden]),label.row { min-height:44px }
      textarea,input[type=text],input[type=search] { font-size:16px }
    }
  `;
  function style(root) {
    const css=document.createElement('style');
    css.textContent=rules;
    root.append(css);
  }
  const waits=new WeakMap();
  function busy(node,active) {
    if (!node || waits.has(node)===!!active) return;
    if (active) {
      node.setAttribute('aria-busy','true');
      waits.set(node,setTimeout(()=>node.setAttribute('data-lens-busy',''),180));
    } else {
      clearTimeout(waits.get(node));
      waits.delete(node);
      node.removeAttribute('data-lens-busy');
      node.removeAttribute('aria-busy');
    }
  }

  // One floating status region follows a growing composer and the on-screen
  // keyboard. Activity never scrolls or resizes the transcript.
  const host=document.createElement('div');
  host.dataset.lensStatus='';
  const root=host.attachShadow({mode:'open'});
  root.innerHTML=`<style>
    :host { display:grid; justify-items:center; position:fixed; z-index:2147483646; pointer-events:none;
      inset-inline:10px; gap:6px; font:13px/1.45 system-ui,sans-serif; text-align:center; color:var(--lens-text,#efeff5) }
    div { padding:8px 14px; max-width:min(470px,95%); overflow-wrap:anywhere; border-radius:14px;
      background:var(--lens-raised,#34353d); border:1px solid var(--lens-line,#ffffff21); box-shadow:0 6px 24px #0003 }
    @media (prefers-reduced-motion:no-preference) { div { animation:lens-appear .14s ease-out } }
  </style>`;
  style(root);
  const viewport=window.visualViewport;
  let composer;
  function place() {
    const bottom=viewport ? viewport.height+viewport.offsetTop : innerHeight;
    const bounds=composer?.getBoundingClientRect();
    const edge=bounds?.height && bounds.top>host.offsetHeight+12 ? Math.min(bottom,bounds.top) : bottom;
    host.style.bottom=Math.max(8,innerHeight-edge+10)+'px';
  }
  const resize=new ResizeObserver(place);
  const messages=new Set();
  function show(text,loading=false) {
    const node=document.createElement('div');
    node.setAttribute('role','status');
    node.textContent=text;
    if (loading) node.dataset.lensBusy='';
    messages.add(node);
    root.append(node);
    if (!host.isConnected) {
      document.body.append(host);
      composer=document.querySelector('[class*="_chatInputInner_"]');
      if (composer) resize.observe(composer);
      viewport?.addEventListener('resize',place);
      viewport?.addEventListener('scroll',place);
      window.addEventListener('resize',place);
    }
    place();
    return ()=>{
      if (!messages.delete(node)) return;
      node.remove();
      if (messages.size) return;
      host.remove();
      resize.disconnect();
      composer=null;
      viewport?.removeEventListener('resize',place);
      viewport?.removeEventListener('scroll',place);
      window.removeEventListener('resize',place);
    };
  }
  let dismiss,timer;
  function clearNotice() {
    dismiss?.();
    dismiss=null;
    clearTimeout(timer);
  }
  window.addEventListener('lens-location',clearNotice);
  function notify(text) {
    clearNotice();
    dismiss=show(text);
    timer=setTimeout(clearNotice,4200);
  }
  function progress(text,signal) {
    let remove;
    const delay=setTimeout(()=>{remove=show(text,true);},200);
    const done=()=>{
      clearTimeout(delay);
      remove?.();
      window.removeEventListener('lens-location',done);
      signal?.removeEventListener('abort',done);
    };
    if (signal?.aborted) done();
    else {
      signal?.addEventListener('abort',done,{once:true});
      window.addEventListener('lens-location',done,{once:true});
    }
    return done;
  }
  return {style,busy,progress,notify};
})();
