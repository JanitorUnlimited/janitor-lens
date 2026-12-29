// Keep the provider's source titles, URLs and queries outside Janitor's
// message text, including when a virtualized row is reused for another reply.
const lensWebUI = (() => {
  const t=typeof lensT==='function' ? lensT : ((text,values)=>text.replace(/\{(\w+)\}/g,(_,key)=>values?.[key] ?? _));
  const chat = () => lensAttachmentChat()?.id;
  const message = lensHistory.messageSelector;
  const selector = '[data-lens-web-sources]';
  const cards = new WeakMap();
  const globe = '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M2.5 12h19"/></svg>';
  const colors = `
    :host { --muted:var(--lens-muted,#bcbec9); --accent:var(--lens-accent,#d8bbff);
      --line:var(--lens-line,#ffffff24); color:var(--muted);
      font:13px/1.45 system-ui,sans-serif; text-align:left }
    svg { width:15px; height:15px; stroke:currentColor; fill:none; flex:none;
      stroke-width:1.75; stroke-linecap:round; stroke-linejoin:round }`;
  const style = colors + `
    :host { display:block; margin:6px 0 2px; max-width:540px; overflow-wrap:anywhere }
    summary,button { display:flex; align-items:center; gap:7px; cursor:pointer; padding:4px 0;
      border-radius:6px; color:inherit; font:inherit; text-align:inherit }
    summary { width:fit-content; list-style:none; user-select:none; -webkit-user-select:none }
    summary::-webkit-details-marker { display:none }
    summary:hover,button:hover { color:var(--lens-text,#f4f3fa) }
    summary:focus-visible,button:focus-visible { outline:2px solid var(--accent); outline-offset:2px }
    summary svg:last-child { width:12px; height:12px }
    details[open] summary svg:last-child { transform:rotate(90deg) }
    section { padding-left:13px; margin:4px 0 10px 7px; border-left:1px solid var(--line) }
    p { margin:5px 0 }
    button { border:0; background:none; width:100%; min-width:0; justify-content:space-between }
    button:hover { background:#ffffff0a }
    button svg { margin-right:6px; width:13px; height:13px }
    span { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0 }
    strong { font-weight:500; color:var(--lens-text,#f4f3fa) }
    small { display:block; font-size:12px; color:var(--muted) }`;
  function element(tag,text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }
  function source(item,id) {
    let url;
    try { url = new URL(item.url); } catch { return; }
    if (url.protocol !== 'https:' || url.username || url.password) return;
    const link = element('button');
    link.type = 'button';
    link.title = t('Open in browser')+'\n'+url.href;
    link.innerHTML = '<span dir="auto"></span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 18 18 6M6 6h12v12"/></svg>';
    const label = link.firstElementChild;
    label.append(element('strong',item.title || url.hostname));
    if (item.title) {
      const domain = element('small',url.hostname);
      domain.dir = 'ltr';
      label.append(domain);
    }
    link.onclick = async event => {
      if (!event.isTrusted || id !== chat() || !link.isConnected) return;
      try { await lensWeb.open(url.href); }
      catch { if (id === chat()) lensContext.notify(t('Could not open this source.')); }
    };
    return link;
  }
  function card({provider,searches=[],sources=[],errors=[]},id) {
    const host = element('div');
    host.dataset.lensWebSources = '';
    const root = host.attachShadow({mode:'open'});
    const details = element('details'), summary = element('summary'), list = element('section');
    const links = sources.map(item=>source(item,id)).filter(Boolean);
    const count = links.length;
    const activity = searches.length ? t('Searched the web') : t('Read links');
    const result = count ? t(count===1?'{count} source':'{count} sources',{count}) : errors.length?t('Unavailable'):t('No results');
    summary.innerHTML = globe+'<span></span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="m6 3 5 5-5 5"/></svg>';
    summary.querySelector('span').textContent = activity+' · '+result;
    const service = provider==='tavily' ? 'Tavily' : 'Keenable';
    for (const {query,cached} of searches) {
      const label=query==='Query omitted' && !count && errors.length ? t('Query omitted') : query;
      list.append(element('p',service+(cached?' · '+t('Cached')+' · ':' · ')+label));
    }
    list.append(...links);
    for (const error of errors) list.append(element('p',t(error)));
    if (!list.childElementCount) list.append(element('p',t('No readable pages were returned.')));
    if (!searches.length) list.prepend(element('p',t('Read with {service}',{service})));
    details.append(summary,list);
    root.append(element('style',style),details);
    host.onclick = e=>e.stopPropagation();
    return host;
  }

  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(refresh);
  }
  const observer = new MutationObserver(records=>{
    for (const r of records) {
      if (r.type==='attributes' || r.target.closest?.(message) || r.target.parentElement?.closest(message)
          || [...r.addedNodes].some(n=>n.matches?.(message) || n.querySelector?.(message))) return schedule();
    }
  });
  function refresh() {
    queued = false;
    observer.disconnect();
    const id = chat();
    const stale = new Set(document.querySelectorAll(selector));
    if (id && (typeof lensFeatures==='undefined' || lensFeatures.on('web')) && lensHistory.list().some(row=>lensTrackers.values(row)?.web)) {
      for (const wrapper of document.querySelectorAll(message)) {
        if (wrapper.closest('[data-lens-collapsed]') || wrapper.querySelector(message+',textarea,[contenteditable=true]')) continue;
        const row = lensHistory.identify(wrapper)?.row;
        if (!row || row.role!=='assistant' || lensHistory.hidden(row.id) || lensTrackers.replacing(row)) continue;
        const web = lensTrackers.values(row)?.web;
        if (!web) continue;
        const existing = wrapper.querySelector(selector);
        const rendered=existing && cards.get(existing);
        if (rendered?.web===web && rendered.locale===t.locale) {
          stale.delete(existing);
          continue;
        }
        const host = card(web,id);
        cards.set(host,{web,locale:t.locale});
        const footer = wrapper.querySelector('[class*="_messageFooter_"]');
        if (footer) footer.before(host);
        else (wrapper.querySelector('[class*="_messageBody_"]') || wrapper).append(host);
      }
      observer.observe(document.body,{subtree:true,childList:true,characterData:true,
        attributeFilter:['data-lens-collapsed','data-message-id','data-chat-message-id','data-index']});
    }
    for (const el of stale) el.remove();
  }
  for (const event of ['lens-features-changed','lens-trackers-changed','lens-tracker-visibility','lens-history-changed','lens-location','lens-locale'])
    window.addEventListener(event,schedule);
  schedule();

  // Float above the composer so a lookup does not move the message list.
  let dismiss;
  function progress(id,label) {
    if (!id || id !== chat()) return ()=>{};
    dismiss?.();
    const host = element('div');
    host.dataset.lensWebProgress = '';
    const root = host.attachShadow({mode:'open'});
    const status = element('div');
    status.setAttribute('role','status');
    status.innerHTML = globe;
    status.append(label);
    root.append(element('style',colors+`
      :host { position:fixed; z-index:2000; pointer-events:none; max-width:calc(100vw - 24px) }
      div { display:flex; align-items:center; gap:7px; background:var(--lens-raised,#34353d);
        padding:6px 12px; border:1px solid var(--line); border-radius:18px; box-shadow:0 2px 6px #0002 }
      svg { color:var(--accent) }
      @media (prefers-reduced-motion:no-preference) { svg { animation:pulse .85s infinite alternate } }
      @keyframes pulse { from { opacity:.4 } to { opacity:1 } }`),status);
    document.body.append(host);
    const composer = document.querySelector('[class*="_chatInputInner_"]');
    function position() {
      const box = composer?.getBoundingClientRect();
      host.style.left = Math.max(12,Math.min(box?.left ?? 12,innerWidth-host.offsetWidth-12))+'px';
      host.style.bottom = Math.min(innerHeight-host.offsetHeight-8,box?.height ? innerHeight-box.top+8 : 24)+'px';
    }
    const resize = new ResizeObserver(position);
    if (composer) resize.observe(composer);
    position();
    window.addEventListener('resize',position);
    window.addEventListener('lens-location',close);
    function close() {
      resize.disconnect();
      window.removeEventListener('resize',position);
      window.removeEventListener('lens-location',close);
      host.remove();
      if (dismiss === close) dismiss = null;
    }
    dismiss = close;
    return close;
  }
  return {progress};
})();
