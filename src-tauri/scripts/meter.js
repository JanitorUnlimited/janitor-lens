// Display Janitor's conversation window only. Provider usage also includes
// instructions and attachments, so never use it to populate this indicator.
const lensMeter = (() => {
  const t = typeof lensT === 'function' ? lensT : (key, values) => key.replace(/\{(\w+)\}/g, (_,name) => values?.[name] ?? _);
  const chats = new Map();
  const storageKey = id => 'janitor-lens:context-size:' + id;
  const number = value => {
    const n = typeof value === 'string' ? Number(value.replace(/[,\s]/g, '')) : value;
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  };
  function state(id) {
    if (!chats.has(id)) {
      let limit;
      try { limit = number(localStorage.getItem(storageKey(id))); } catch {}
      chats.set(id, {limit, cached:!!limit});
    }
    return chats.get(id);
  }

  function setLimit(id, limit) {
    if (!limit) return;
    const chat = state(id);
    if (chat.limit !== limit) {
      chat.limit = limit;
      try { localStorage.setItem(storageKey(id), String(limit)); } catch {}
    }
    chat.cached = false;
  }

  // Read only explicitly named fields. A generic token count may refer to a
  // summary, a character card or the entire API request.
  function update(id, data) {
    const chat = state(id);
    const record = data?.chat;
    const settings = [record, record?.settings, record?.generation_settings,
      record?.chat_settings, data?.settings, data?.chatSettings, data];
    for (const item of settings) {
      const limit = number(item?.context_size ?? item?.contextSize);
      if (limit) {
        setLimit(id, limit);
        break;
      }
    }
    chat.used = null;
    for (const item of [record, data, record?.memory, data?.memory]) {
      chat.used = number(item?.history_tokens ?? item?.historyTokens ??
        item?.conversation_tokens ?? item?.conversationTokens ??
        item?.context_token_count ?? item?.contextTokenCount ??
        item?.context_tokens ?? item?.contextTokens);
      if (chat.used != null) break;
    }
    chat.fresh = true;
    schedule();
  }

  const encoder = new TextEncoder();
  function history(id, rows) {
    const chat = state(id);
    // Keep only an estimate of the loaded turns. Never inspect the composer.
    let bytes = 0;
    for (const row of rows) {
      if ((row.role == null || row.role === 'user' || row.role === 'assistant') && typeof row.text === 'string') {
        bytes += encoder.encode(row.text).length;
      }
    }
    chat.estimate = Math.ceil(bytes / 4);
    if (!chat.fresh) chat.used = null;
    chat.fresh = false;
    schedule();
  }

  const panels = '[class*="_panel_"],.chakra-modal__content,[role=dialog]';
  const sizeControl = 'input[type=number],input[inputmode=numeric],input[type=text],input:not([type]),[role=spinbutton]';
  const count = /^(?:(?:current|used|chat)\s+)?(?:context|conversation|chat history|history)(?:\s+(?:usage|used|tokens?(?: used)?|token count|length))?\s*[:\-]?\s*([\d,]+)(?:\s*\/\s*([\d,]+))?\s*(?:tokens?)?$/i;
  const countRu = /^(?:контекст|история (?:чата|диалога)|использовано (?:контекста|токенов контекста)|токены контекста)(?:\s*\(токены\))?\s*[:\-]?\s*([\d,\s]+?)(?:\s*\/\s*([\d,\s]+?))?\s*(?:токен(?:а|ов)?)?$/i;
  const readings = new WeakMap();
  function readPanel(id, panel) {
    if (!panel.getClientRects().length) return;
    const named = panel.querySelector('input[aria-label="Context size" i],input[aria-label="Размер контекста"],input[aria-label="Размер контекстного окна"],input[name="context_size"],input[name=contextSize]');
    if (named) setLimit(id, number(named.value));
    for (const node of panel.querySelectorAll('label,span,p,div,strong,output')) {
      if (node.childElementCount > 4 || node.closest('textarea,[contenteditable=true]')) continue;
      const label = node.textContent.trim();
      if (label.length > 100) continue;
      if (/^(?:context size|размер (?:контекста|контекстного окна)):?$/i.test(label)) {
        let group = node;
        for (let depth = 0; group && depth < 5; depth++, group = group.parentElement) {
          const field = group.querySelector(sizeControl) || group.querySelector('input[type=range],[role=slider]');
          const limit = field && number(field.value ?? field.getAttribute('aria-valuenow'));
          // A slider may expose a normalized position instead of the token count.
          if (limit && (!field.matches('input[type=range],[role=slider]') || limit > 100)) {
            setLimit(id, limit);
            break;
          }
          if (group === panel) break;
        }
      }
      const match = label.match(count) || label.match(countRu);
      if (match && readings.get(node) !== label) {
        readings.set(node, label);
        state(id).used = number(match[1]);
        setLimit(id, number(match[2]));
      }
    }
  }

  const css = document.createElement('style');
  css.textContent = `
    [data-lens-meter] {
      appearance:none; border:0; background:transparent; color:var(--lens-muted,#c4c6cc);
      display:grid; place-items:center; box-sizing:border-box; width:28px; height:28px;
      padding:0; flex:0 0 28px; cursor:default;
    }
    [data-lens-meter]::before {
      content:''; width:15px; height:15px; border-radius:50%;
      background:conic-gradient(var(--fill,currentColor) var(--used,0%),#ffffff30 0);
      -webkit-mask:radial-gradient(closest-side,transparent 65%,#000 73%);
      mask:radial-gradient(closest-side,transparent 65%,#000 73%);
    }
    [data-lens-meter][data-unknown]::before {
      background:none; box-sizing:border-box; border:2px dashed #ffffff60;
    }
    [data-lens-meter]:focus-visible {
      outline:2px solid var(--lens-accent,#cebaff); outline-offset:-2px; border-radius:9px;
    }
    @media (pointer:coarse) {
      [data-lens-meter] { width:44px; height:44px; flex-basis:44px; touch-action:manipulation }
    }
    [data-lens-meter-tip] {
      position:fixed; z-index:2147483640; pointer-events:none; padding:9px 12px;
      font:12px/1.5 system-ui,sans-serif; font-variant-numeric:tabular-nums;
      color:var(--lens-text,#ececf1); background:var(--lens-field,#25262c);
      border:1px solid var(--lens-line,#494b53); box-shadow:0 4px 14px #0004;
      max-width:calc(100vw - 16px); box-sizing:border-box; border-radius:13px; text-align:center;
    }
    @media (prefers-reduced-motion:no-preference) {
      [data-lens-meter-tip] { animation:lens-meter-in .15s ease-out }
      @keyframes lens-meter-in { from { opacity:0; transform:translateY(3px) } }
    }
    [data-lens-meter-tip] span {
      display:block; color:var(--lens-muted,#bcbec9);
    }
    [data-lens-meter-tip] strong { font-size:13px; font-weight:500; }
    [data-lens-meter-tip] strong:empty { display:none; }`;
  document.head.append(css);
  const ring = document.createElement('span');
  ring.setAttribute('role','img');
  ring.tabIndex=0;
  ring.dataset.lensMeter = '';
  const tip = document.createElement('div');
  tip.dataset.lensMeterTip = '';
  tip.setAttribute('role','tooltip');
  tip.innerHTML = '<span>Context window</span><span></span><strong></strong>';
  function show() {
    if (!tip.isConnected) document.body.append(tip);
    const rect = ring.getBoundingClientRect();
    const left = rect.left + (rect.width-tip.offsetWidth)/2;
    tip.style.left = Math.max(8, Math.min(innerWidth-tip.offsetWidth-8,left)) + 'px';
    const top=rect.top-tip.offsetHeight-6;
    tip.style.top=Math.max(8,top>=8?top:Math.min(rect.bottom+6,innerHeight-tip.offsetHeight-8))+'px';
  }
  const hide = () => tip.remove();
  ring.onpointerenter = e=>{ if (e.pointerType==='mouse') show(); };
  ring.onpointerleave = e=>{ if (e.pointerType==='mouse') hide(); };
  ring.onfocus = ()=>{ if (ring.matches(':focus-visible')) show(); };
  ring.onblur = hide;
  ring.onpointerup = e=>{
    if (e.pointerType==='touch' || e.pointerType==='pen') tip.isConnected ? hide() : show();
  };
  document.addEventListener('pointerdown',e=>{ if (e.target!==ring) hide(); },true);
  window.addEventListener('blur',hide);
  window.addEventListener('resize',hide);
  window.addEventListener('keydown',e=>{ if (e.key === 'Escape') hide(); });

  const format = n => n.toLocaleString(t.locale==='ru' ? 'ru-RU' : 'en-US');
  const short = n => n < 10000 ? format(n) : format(+(n/1000).toFixed(1)) + (t.locale==='ru' ? ' тыс.' : 'k');
  function render() {
    const id = lensAttachmentChat()?.id;
    const controls = id && document.querySelector('[class*="_chatInputInner_"] [class*="_controlsRight_"]');
    if (!controls || (typeof lensFeatures!=='undefined' && !lensFeatures.on('context'))) {
      ring.remove();
      hide();
      return;
    }
    if (ring.parentNode !== controls) controls.prepend(ring);
    for (const panel of document.querySelectorAll(panels)) readPanel(id, panel);
    const {used, estimate, limit, cached} = state(id);
    const total = used ?? estimate;
    const unknown = total == null || !limit;
    const progress = unknown ? 0 : Math.min(100, 100 * total / limit);
    const prefix = used == null || cached ? '≈' : '';
    const value = used == null && limit ? Math.min(total, limit) : total;
    const percent = !limit ? t('Open Settings to read Context size') : total == null ?
      t('Usage unavailable') : t('{n}% full',{n:prefix + Math.round(progress)});
    const usage = formatter => total == null ? '' : t('{n} tokens used',{
      n:(used == null ? '≈' : '') + formatter(value) + (limit ? ' / ' + formatter(limit) : '')
    });
    const label = [t('Context window'),percent,usage(format)].filter(Boolean).join(', ');
    if (ring.getAttribute('aria-label') !== label) {
      ring.toggleAttribute('data-unknown', unknown);
      ring.style.setProperty('--used', progress + '%');
      ring.style.setProperty('--fill',progress >= 95 ? '#ff8989' : progress >= 80 ? '#eaba71' : 'currentColor');
      ring.setAttribute('aria-label',label);
      tip.children[0].textContent = t('Context window');
      tip.children[1].textContent = percent;
      tip.lastElementChild.textContent = usage(short);
      if (tip.isConnected) show();
    }
  }
  window.addEventListener('lens-locale',render);
  let timer;
  function schedule() {
    timer ??= setTimeout(() => { timer = null; render(); }, 80);
  }
  new MutationObserver(schedule).observe(document.body, {subtree:true, childList:true, characterData:true});
  for (const event of ['input','change']) document.addEventListener(event, e => {
    if (e.target.closest?.(panels)) schedule();
  }, true);
  window.addEventListener('popstate', schedule);
  window.addEventListener('lens-features-changed',render);
  window.addEventListener('lens-location',()=>{ hide(); schedule(); });
  render();
  return {update, history, clear(id) {
    chats.delete(id);
    try { localStorage.removeItem(storageKey(id)); } catch {}
    schedule();
  }};
})();
