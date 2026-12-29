// Small chat actions live beside the attachment picker. Reuse the same
// per-chat settings as the provider bridge so existing choices carry over.
const lensToolkit = (() => {
  const t=typeof lensT==='function' ? lensT : ((text,values)=>text.replace(/\{(\w+)\}/g,(_,key)=>values?.[key] ?? _));
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.dataset.lensToolkit = '';
  trigger.title = t('Toolkit');
  trigger.setAttribute('aria-label',t('Toolkit'));
  trigger.setAttribute('aria-haspopup','dialog');
  trigger.setAttribute('aria-expanded','false');
  trigger.innerHTML = `<svg width="18" height="18" fill="none" stroke="currentColor"
    viewBox="0 0 24 24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M21 5.8a6.1 6.1 0 0 1-7.9 7.9L6 20.8a2.1 2.1 0 0 1-3-3l7.2-7.1a6.1 6.1 0 0 1 7.9-7.9L14 6.9l.5 2.5 2.5.5Z"/>
  </svg>`;
  const host = document.createElement('div');
  host.dataset.lensToolkitPanel = '';
  const root = host.attachShadow({mode:'open'});
  root.innerHTML = `
    <style>
      * { box-sizing:border-box }
      [hidden] { display:none !important }
      dialog { position:fixed; inset:auto; margin:0; width:min(300px,100vw - 20px);
        max-height:calc(100vh - 20px); z-index:2147483640; overflow:auto; overscroll-behavior:contain;
        --accent:var(--lens-accent,#d8bbff); --muted:var(--lens-muted,#bcbec9);
        border:1px solid var(--lens-line,#50515b); border-radius:15px; padding:6px;
        background:var(--lens-raised,#34353d); color:var(--lens-text,#f4f3fa);
        font:14px/1.4 system-ui,sans-serif; text-align:left; color-scheme:dark;
        box-shadow:0 10px 38px #0005,0 2px 6px #0002 }
      label,button { display:flex; align-items:center; gap:11px; min-height:40px;
        width:100%; padding:8px 10px; font:inherit; border:0; color:inherit; cursor:pointer;
        background:transparent; border-radius:9px; user-select:none; -webkit-user-select:none }
      svg { width:18px; height:18px; stroke:currentColor; stroke-width:1.75;
        fill:none; stroke-linecap:round; stroke-linejoin:round }
      button:hover,label:hover { background:#ffffff0e }
      label:has(input:disabled) { opacity:.55; cursor:default }
      button:focus-visible,select:focus-visible,label:has(:focus-visible) { outline:2px solid var(--accent); outline-offset:-2px }
      kbd { margin-left:auto; color:var(--muted); font:12px system-ui }
      header,#avatarTitle { display:flex; align-items:center; gap:6px }
      #avatarTitle { justify-content:space-between; flex-wrap:wrap }
      #dismiss { display:none }
      small { display:block; font-size:12px; color:var(--muted) }
      [data-ok] { color:#90d9bd }
      [data-unlisted] { color:#efbd8b }
      div { margin:5px 7px 1px; border-top:1px solid var(--lens-line,#50515b);
        padding:10px 3px 4px; font-size:12px; color:var(--muted) }
      .web { display:flex; align-items:center; gap:5px; padding-block:5px 0 }
      select { font:inherit; color:inherit; background:transparent; border:none; border-radius:6px;
        margin-left:auto; padding:4px; cursor:pointer }
      select:hover { background:#ffffff0e }
      option { background:var(--lens-raised,#34353d) }
      #clear { width:28px; min-height:28px; padding:6px; margin-right:-5px }
      #clear:hover { color:var(--lens-text,#f4f3fa) }
      #clear:disabled { opacity:.5; cursor:wait }
      p,#capHint { font-size:12px; color:var(--muted); margin:3px 10px 7px }
      input { cursor:pointer; flex:none; appearance:none; margin:0 0 0 auto; position:relative;
        background:var(--lens-line,#62636c); border-radius:12px; width:32px; height:19px; outline:none }
      input::after { content:''; position:absolute; border-radius:50%; width:13px; height:13px;
        left:3px; top:3px; background:#fff }
      input:checked { background:var(--accent) }
      input:checked::after { left:16px; background:#272130 }
      @media (pointer:coarse),(max-width:520px) {
        dialog label,dialog button,dialog select { min-height:44px }
        #dismiss,#clear { display:flex; flex:none; justify-content:center; width:44px; min-height:44px }
        kbd { display:none }
      }
      @media (pointer:coarse) { select { font-size:16px } }
    </style>
    <dialog aria-label="Toolkit">
      <header>
        <button type="button">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/></svg>
          Search chat <kbd></kbd>
        </button>
        <button id="dismiss" type="button" aria-label="Close Toolkit">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
        </button>
      </header>
      <div id="avatarTitle">Every request <small id="vision" hidden></small></div>
      <label>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="15" rx="4"/>
          <path d="M12 6V3H9m-1 9v1m8-1v1m-6 4h4"/></svg>
        Character avatar<input type="checkbox" role="switch" name="character" aria-describedby="avatarTitle">
      </label>
      <label>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/>
          <path d="M4 21v-1a8 5 0 0 1 16 0v1"/></svg>
        Persona avatar<input type="checkbox" role="switch" name="persona" aria-describedby="avatarTitle">
      </label>
      <div class="web">Web
        <select name="webProvider" aria-label="Web provider">
          <option value="keenable">Keenable</option>
          <option value="tavily">Tavily</option>
        </select>
        <button id="clear" type="button" aria-label="Clear web cache for this chat"
          title="Clear web cache for this chat. Saved source lists stay available.">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15M10 10v7m4-7v7"/></svg>
        </button>
      </div>
      <label title="Let the model search for background details when useful. Requires tool calling.">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/>
          <ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M2.5 12h19"/></svg>
        <span>World Knowledge<small id="tools" hidden></small></span>
        <input type="checkbox" role="switch" name="world" aria-label="World Knowledge" aria-describedby="tools webHint">
      </label>
      <label title="Read public HTTPS links in your latest message before generating a reply.">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 15l6-6m-5-2 2-2a5 5 0 0 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2"/></svg>
        Read Links<input type="checkbox" role="switch" name="links" aria-describedby="webHint">
      </label>
      <p id="webHint"></p>
      <small id="capHint" hidden></small>
    </dialog>`;
  if (typeof lensFeedback!=='undefined') lensFeedback.style(root);
  const enabled=key=>typeof lensFeatures==='undefined' || lensFeatures.on(key);
  const panel = root.querySelector('dialog');
  const search = root.querySelector('button');
  const provider = root.querySelector('select');
  root.querySelector('kbd').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘F' : 'Ctrl F';
  const chat = () => lensAttachmentChat()?.id;
  let active;
  function capabilities(avatars,web,limited) {
    if (typeof lensCapabilities==='undefined' || typeof lensModelRoutes==='undefined') return;
    const routes=!limited && new lensModelRoutes.Routes(active);
    const target=routes?.chatTarget;
    const missing=routes?.missingChat;
    const warning=(missing || web) && routes?.toolWarning;
    const details=lensCapabilities.describe(target);
    let uncertain=false;
    for (const [field,visible] of [['vision',avatars],['tools',web && !warning]]) {
      const node=root.getElementById(field);
      node.hidden=!visible || limited || !!missing;
      node.textContent='';
      if (node.hidden) continue;
      const detail=details.find(d=>d.field===field);
      lensCapabilities.indicate(node,detail,true);
      uncertain ||= detail.state==='Unknown' || detail.state==='Not listed';
    }
    const hint=root.getElementById('capHint');
    hint.textContent=warning || (uncertain ? t('Check model support in Lens Settings → Models.') : '');
    hint.hidden=!hint.textContent;
  }
  function refresh(opening=false) {
    active = chat();
    const avatars=enabled('avatars'), web=enabled('web');
    trigger.hidden = !active || !(avatars || web);
    root.getElementById('avatarTitle').hidden=!avatars;
    root.querySelector('.web').hidden=!web;
    const prefs = lensContext.read(active);
    const limited=typeof lensModels!=='undefined' && lensModels.limited();
    trigger.toggleAttribute('data-enabled',!limited && ((avatars && (prefs.character || prefs.persona)) || (web && (prefs.world || prefs.links))));
    for (const input of root.querySelectorAll('input')) {
      input.checked = prefs[input.name];
      input.closest('label').hidden=['world','links'].includes(input.name) ? !web : !avatars;
      input.disabled = limited || input.closest('label').hidden;
    }
    provider.disabled = limited;
    provider.value = prefs.webProvider === 'tavily' ? 'tavily' : 'keenable';
    if (panel.open || opening) capabilities(avatars,web,limited);
    root.getElementById('webHint').hidden=!web && !limited;
    root.getElementById('webHint').textContent = limited ?
      t('Choose Proxy in Janitor to use these tools. Your settings are saved.') :
      t('{provider} receives model queries and up to two public HTTPS links when enabled. Avoid private links.',
        {provider:provider.selectedOptions[0].textContent});
    position();
  }
  const viewport=window.visualViewport;
  function position() {
    if (!panel.open) return;
    if (!trigger.isConnected || active !== chat()) return close();
    const rect = trigger.getBoundingClientRect();
    const height=viewport?.height ?? innerHeight, width=viewport?.width ?? innerWidth;
    const x=viewport?.offsetLeft ?? 0, y=viewport?.offsetTop ?? 0;
    const above=rect.top-y, below=y+height-rect.bottom;
    const available=Math.max(above,below);
    const detached=available<260 || available>height;
    panel.style.maxWidth=Math.max(0,width-20)+'px';
    panel.style.maxHeight=Math.max(0,(detached ? height : available)-20)+'px';
    const top=detached ? y+(height-panel.offsetHeight)/2 :
      above>=below ? rect.top-panel.offsetHeight-9 : rect.bottom+9;
    panel.style.left=Math.max(x+10,Math.min(rect.left-6,x+width-panel.offsetWidth-10))+'px';
    panel.style.top=top+'px';
  }
  function outside(e) {
    if (e.composedPath().includes(host) || e.composedPath().includes(trigger)) return;
    close();
  }
  function close() {
    if (!panel.open) return;
    document.removeEventListener('pointerdown',outside,true);
    document.removeEventListener('focusin',outside,true);
    window.removeEventListener('resize',position);
    viewport?.removeEventListener('resize',position);
    viewport?.removeEventListener('scroll',position);
    window.removeEventListener('blur',close);
    trigger.setAttribute('aria-expanded','false');
    panel.close();
  }
  trigger.onclick = e => {
    e.stopPropagation();
    if (panel.open) return close();
    if (!chat()) return;
    if (!host.isConnected) {
      document.body.append(host);
      // Register only the original static labels, before adding model details.
      if (Object.hasOwn(t,'bind')) t.bind(root);
    }
    refresh(true);
    trigger.setAttribute('aria-expanded','true');
    panel.show();
    position();
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
    window.addEventListener('resize',position);
    viewport?.addEventListener('resize',position);
    viewport?.addEventListener('scroll',position);
    window.addEventListener('blur',close);
  };
  function dismiss() {
    close();
    trigger.focus({preventScroll:true});
  }
  root.getElementById('dismiss').onclick=dismiss;
  panel.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      dismiss();
    }
  };
  panel.onchange = e => {
    if (active !== chat()) return close();
    const prefs = lensContext.read(active);
    if (e.target === provider) prefs.webProvider = provider.value;
    else prefs[e.target.name] = e.target.checked;
    lensContext.save(active,prefs);
    refresh();
  };
  search.onclick = () => {
    close();
    lensAdvanced.search();
  };
  const clear = root.getElementById('clear');
  clear.onclick = async () => {
    const id = active;
    if (!id || id !== chat()) return close();
    clear.disabled = true;
    if (typeof lensFeedback!=='undefined') lensFeedback.busy(clear,true);
    try {
      await lensWeb.clear(id);
      if (id === chat()) lensContext.notify(t('Web cache cleared for this chat.'));
    } catch {
      if (id === chat()) lensContext.notify(t('Could not clear the web cache.'));
    } finally {
      clear.disabled = false;
      if (typeof lensFeedback!=='undefined') lensFeedback.busy(clear,false);
    }
  };
  (typeof lensAccount!=='undefined' && lensAccount.onStorage || (fn=>window.addEventListener('storage',fn)))(e=>{
    if (e.key?.startsWith('janitor-lens:context:')) refresh();
  });
  window.addEventListener('lens-capabilities-changed',()=>{ if (panel.open) refresh(); });
  window.addEventListener('lens-locale',()=>{
    trigger.title=t('Toolkit');
    trigger.setAttribute('aria-label',trigger.title);
    if (panel.open) refresh();
  });
  window.addEventListener('lens-models-changed',()=>{ if (trigger.isConnected) refresh(); });
  window.addEventListener('lens-location',()=>{
    close();
    if (trigger.isConnected) refresh();
  });
  window.addEventListener('lens-features-changed',()=>{
    close();
    refresh();
  });
  function mount(picker) {
    if (!chat() || (!enabled('avatars') && !enabled('web'))) {
      trigger.remove();
      return null;
    }
    if (trigger.isConnected && trigger.parentElement !== picker.parentElement) return;
    if (active !== chat() || !trigger.isConnected) {
      close();
      refresh();
    }
    if (picker.nextElementSibling !== trigger) picker.after(trigger);
    return trigger.hidden ? null : trigger;
  }
  return {mount,close};
})();
