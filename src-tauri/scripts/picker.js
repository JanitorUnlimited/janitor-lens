function lensCatalogError(error) {
  if (typeof lensT!=='function' || typeof error!=='string') return error;
  const status=/^The model list is unavailable \(HTTP (\d{3})\)\. Enter the model ID manually\.$/.exec(error);
  return status ? lensT('The model list is unavailable (HTTP {code}). Enter the model ID manually.',{code:status[1]}) : lensT(error);
}

// The host stays inside JanitorAI's modal for focus containment. The popover
// renders above scroll containers, and its controls never submit the site form.
function createLensPicker({ anchor, load, select, current, onCatalog }) {
  const t=typeof lensT==='function' ? lensT : ((text,values)=>text.replace(/\{(\w+)\}/g,(_,key)=>values?.[key] ?? _));
  const root = anchor.shadowRoot || anchor.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host { display:inline-flex; vertical-align:middle; }
      * { box-sizing:border-box; }
      button, input, #panel { font:13px/1.4 system-ui, sans-serif; letter-spacing:normal; }
      button { display:flex; align-items:center; justify-content:center; cursor:pointer; padding:0; border:0; }
      button:focus-visible { outline:2px solid var(--lens-accent, #ccb5ff); outline-offset:2px; }
      svg { width:16px; height:16px; fill:none; stroke:currentColor; stroke-width:1.6; stroke-linecap:round; stroke-linejoin:round; }
      #trigger { color:var(--lens-accent, #e0d1ff); background:var(--lens-raised, #b994ff14); border:1px solid var(--lens-line, #c5a5ff55);
        height:26px; padding:0 7px 0 10px; gap:4px; font-size:12px; font-weight:550; border-radius:8px; }
      #trigger:hover, #trigger[aria-expanded=true] { background:#bc99ff30; border-color:var(--lens-accent, #c5a5ff99); }
      #trigger[aria-expanded=true] svg { transform:rotate(180deg); }
      #panel { position:fixed; z-index:2147483646; inset:auto; margin:0; width:min(354px, 100vw - 20px);
        background:var(--lens-surface, #292a32); color:var(--lens-text, #f7f5fc); border:1px solid var(--lens-line, #565560); border-radius:14px; padding:8px;
        box-shadow:0 12px 42px #0006; overflow:hidden; color-scheme:dark; text-align:left; }
      #panel:not([hidden]) { display:flex; flex-direction:column; gap:6px; }
      #panel[hidden] { display:none; }
      #tools { display:flex; flex:none; align-items:center; color:var(--lens-muted, #bab8c6); height:36px; border-radius:8px;
        border:1px solid var(--lens-line, #555561); background:var(--lens-field, #1e1f26); padding:0 3px 0 9px; gap:7px; }
      #tools:focus-within { border-color:var(--lens-accent, #bd9bec); }
      input { flex:1; min-width:0; background:none; border:none; padding:0; outline:none; color:var(--lens-text, #f5f4fb); }
      input::placeholder { color:var(--lens-muted, #a3a2af); }
      #refresh { flex:none; height:28px; width:28px; color:inherit; background:transparent; border-radius:6px; }
      #refresh:hover { color:var(--lens-text, white); background:#fff1; }
      #refresh:disabled { opacity:.5; cursor:progress; }
      #filters { display:flex; flex:none; gap:4px; white-space:nowrap; overflow:auto; scrollbar-width:none; }
      #filters[hidden], #filters button[hidden] { display:none; }
      #filters button { font:500 12px system-ui,sans-serif; color:var(--lens-muted,#bab8c6); gap:4px;
        background:none; border-radius:7px; padding:5px 8px; }
      #filters button:hover { background:#ffffff0b; }
      #filters button[aria-pressed=true] { color:var(--lens-accent,#ddc6ff); background:#be9aff22; }
      #filters svg { width:13px; height:13px; }
      #list { overflow:auto; overscroll-behavior:contain; min-height:0; scrollbar-width:thin; }
      #list:empty { display:none; }
      .row { display:flex; align-items:center; border-radius:7px; }
      .row:has(.active) { background:var(--lens-raised, #c2a3ff23); }
      [role=option] { flex:1; min-width:0; padding:8px 6px 8px 9px; color:var(--lens-text, #e5e3ed);
        cursor:pointer; font:12.5px/1.45 ui-monospace, monospace; }
      [role=option].active { color:var(--lens-accent, #f4ebff); }
      .name,.id { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .name { font:550 13px/1.45 system-ui, sans-serif; }
      .name + .id { color:var(--lens-muted,#b6b3c2); font-size:11px; }
      .meta { font:11.5px/1.45 system-ui,sans-serif; color:var(--lens-muted,#b6b3c2); display:block; margin-top:3px; }
      [aria-selected=true]::before { float:right; margin:0 0 0 5px; content:'✓'; color:var(--lens-accent, #d5b6ff); font-weight:700; }
      .star { color:var(--lens-muted,#b6b3c2); font:18px system-ui,sans-serif; border-radius:7px;
        background:none; width:28px; height:28px; margin-right:3px; }
      .star::before { content:'☆'; }
      .star[aria-pressed=true]::before { content:'★'; color:var(--lens-accent,#d5b6ff); }
      .star:hover { background:#ffffff14; }
      @media (hover:hover) { .row:not(:hover,:has(.active)) .star[aria-pressed=false] { opacity:0; } }
      #status { flex:none; max-height:72px; color:var(--lens-muted, #b6b3c2); font-size:12px; padding:3px 8px; overflow:auto; overflow-wrap:anywhere; }
      #status.error { color:#ffb8bf; }
      @media (pointer:coarse) {
        #tools { height:46px; }
        #refresh,.star { height:44px; width:44px; }
        #trigger,[role=option],#filters button { min-height:44px; }
        input { font-size:16px; }
      }
    </style>
    <button id="trigger" type="button" aria-haspopup="dialog" aria-controls="panel" aria-expanded="false">
      Models<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 8 5 5 5-5"/></svg>
    </button>
    <div id="panel" role="dialog" aria-label="Choose a model" popover="manual" hidden>
      <div id="tools">
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="6"/><path d="m13 13 4.5 4.5"/></svg>
        <input role="combobox" aria-label="Search models" aria-autocomplete="list" aria-expanded="true"
          aria-controls="list" autocomplete="off" spellcheck="false" placeholder="Search by model name">
        <button id="refresh" type="button" title="Refresh models" aria-label="Refresh models">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M17 9a7 7 0 1 0-1.6 5.5M17 4v5h-5"/></svg>
        </button>
      </div>
      <div id="filters" role="group" aria-label="Filter models" hidden>
        <button type="button" aria-pressed="false" data-filter="favorites">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 2l3 6.5 7 1-5 5 1.2 7-6.2-3.4-6.2 3.4 1.2-7-5-5 7-1z"/></svg>Favorites
        </button>
        <button type="button" aria-pressed="false" data-filter="vision">Vision</button>
        <button type="button" aria-pressed="false" data-filter="tools">Tools</button>
      </div>
      <div id="list" role="listbox" aria-label="Available models"></div>
      <div id="status" role="status"></div>
    </div>`;
  if (Object.hasOwn(t,'bind')) t.bind(root);
  const feedback=typeof lensFeedback!=='undefined' ? lensFeedback : null;
  feedback?.style(root);
  const trigger = root.getElementById('trigger');
  const panel = root.getElementById('panel');
  const input = root.querySelector('input');
  const refresh = root.getElementById('refresh');
  const list = root.getElementById('list');
  const status = root.getElementById('status');
  const filters = root.getElementById('filters');
  const favoriteKey = 'janitor-lens:model-favorites';
  let favorites = new Set();
  function readFavorites() {
    try {
      const saved = JSON.parse(localStorage.getItem(favoriteKey) || '[]');
      if (Array.isArray(saved)) favorites = new Set(saved.filter(id => typeof id === 'string'));
    } catch { /* Still usable if local storage is unavailable. */ }
  }

  let catalog = null;
  let active;
  let generation = 0;
  let destroyed = false;

  const viewport = window.visualViewport;
  function position() {
    if (panel.hidden) return;
    const rect = trigger.getBoundingClientRect();
    const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
    const height = viewport?.height ?? innerHeight, width = viewport?.width ?? innerWidth;
    const below = y + height - rect.bottom;
    const above = below < 390 && rect.top - y > below;
    const space = Math.max(0,height-20);
    panel.style.maxWidth = Math.max(0,width-20) + 'px';
    panel.style.maxHeight = Math.min(390,space,Math.max(216,(above ? rect.top-y : below)-16)) + 'px';
    const left = Math.max(x+10, Math.min(rect.right - panel.offsetWidth, x+width-panel.offsetWidth-10));
    panel.style.left = left + 'px';
    const top = above ? rect.top - panel.offsetHeight - 6 : rect.bottom + 6;
    panel.style.top = Math.max(y+10,Math.min(top,y+height-panel.offsetHeight-10)) + 'px';
  }

  function highlight(option, scroll = false) {
    active?.classList.remove('active');
    active = option;
    input.removeAttribute('aria-activedescendant');
    if (!active) return;
    active.classList.add('active');
    input.setAttribute('aria-activedescendant', active.id);
    if (scroll) active.scrollIntoView({ block: 'nearest' });
  }

  const enabled = key => filters.querySelector('[data-filter='+key+']').getAttribute('aria-pressed') === 'true';
  const recordFor = option => catalog.get(option.dataset.id);
  const compactSize=()=>new Intl.NumberFormat(t.locale || 'en', {notation:'compact', maximumFractionDigits:1});
  let contextSize=compactSize();
  const localeChanged=()=>{
    contextSize=compactSize();
    if (!panel.hidden) render();
  };
  window.addEventListener('lens-locale',localeChanged);

  function star(button,id) {
    const saved = favorites.has(id);
    button.setAttribute('aria-pressed',String(saved));
    button.setAttribute('aria-label',t('Favorite {id}',{id}));
    button.title = (saved ? t('Remove from favorites') : t('Add to favorites')) + ' (Alt+F)';
  }
  function toggleFavorite(option) {
    const {id} = recordFor(option);
    readFavorites();
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);
    try { localStorage.setItem(favoriteKey,JSON.stringify([...favorites])); } catch {}
    if (enabled('favorites')) render();
    else star(option.nextElementSibling,id);
  }

  function addLine(parent,kind,text) {
    const node = document.createElement('span');
    node.className = kind;
    node.textContent = text;
    parent.append(node);
  }

  function render() {
    if (!catalog) return;
    const selected = current();
    const words = input.value.toLowerCase().trim().split(/\s+/);
    const rows = document.createDocumentFragment();
    const onlyFavorites = enabled('favorites'), vision = enabled('vision'), tools = enabled('tools');
    let count = 0;
    for (const record of catalog.values()) {
      const {id,name} = record;
      if ((onlyFavorites && !favorites.has(id)) || (vision && !record.vision) || (tools && !record.tools)) continue;
      const lower = (id+' '+(name || '')).toLowerCase();
      if (!words.every(word => lower.includes(word))) continue;
      const row = document.createElement('div');
      row.className = 'row';
      row.setAttribute('role','presentation');
      const option = document.createElement('div');
      option.id = 'model-' + count++;
      option.dataset.id = id;
      option.title = id;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-label', id);
      option.setAttribute('aria-selected', String(id === selected));
      if (typeof name === 'string' && name.trim() && name !== id) addLine(option,'name',name);
      addLine(option,'id',id);
      const labels = [record.vision && t('Vision'), record.tools && t('Tools'), record.imageOutput && t('Image output'),
        record.structured && t('Structured output'), record.context && t('{size} context',{size:contextSize.format(record.context)})].filter(Boolean);
      if (labels.length) addLine(option,'meta',labels.join(' · '));
      option.setAttribute('aria-description',[name,...labels].filter(Boolean).join(', '));
      const favorite = document.createElement('button');
      favorite.type = 'button';
      favorite.tabIndex = -1;
      favorite.className = 'star';
      star(favorite,id);
      row.append(option,favorite);
      rows.append(row);
    }
    list.replaceChildren(rows);
    status.textContent = count ? t('Models · {count} of {total}',{count,total:catalog.size})
      : onlyFavorites && !favorites.size ? t('Select the star beside a model to save it.')
      : catalog.size ? t('No matches. Try another search or clear the filters.') : t('The provider returned no models.');
    position();
    list.scrollTop = 0;
    const saved = !input.value && list.querySelector('[aria-selected=true]');
    highlight(saved || list.firstElementChild?.firstElementChild, true);
  }

  async function reload() {
    const version = ++generation;
    catalog = null;
    filters.hidden = true;
    highlight(null);
    list.replaceChildren();
    refresh.disabled = true;
    status.classList.remove('error');
    status.textContent = t('Loading models…');
    feedback?.busy(status,true);
    position();
    try {
      const items = await load();
      if (version !== generation || !anchor.isConnected) return;
      catalog = new Map();
      for (const item of items) {
        const record = typeof item === 'string' ? {id:item} : item;
        if (typeof record?.id==='string' && record.id.trim() && !catalog.has(record.id)) catalog.set(record.id,record);
      }
      const records = [...catalog.values()];
      filters.hidden = !catalog.size;
      for (const button of filters.children) {
        const kind = button.dataset.filter;
        button.hidden = kind!=='favorites' && !records.some(record => record[kind]===true);
        if (button.hidden) button.setAttribute('aria-pressed','false');
      }
      onCatalog?.(records);
      render();
    } catch (error) {
      if (version !== generation || !anchor.isConnected) return;
      status.classList.add('error');
      status.textContent = String(lensCatalogError(error) || t('Could not load models.'));
      position();
    } finally {
      if (version === generation) {
        refresh.disabled = false;
        feedback?.busy(status,false);
      }
    }
  }

  function choose(option) {
    if (!option) return;
    const record = recordFor(option);
    close();
    select(record.id,record);
  }

  function keydown(event) {
    if (!event.composedPath().includes(anchor) || event.isComposing) return;
    const key = event.key;
    if (key === 'Escape') close();
    else if (root.activeElement !== input) return;
    else if (key === 'Enter') choose(active);
    else if (active && event.altKey && event.code === 'KeyF') toggleFavorite(active);
    else if (key === 'ArrowDown') highlight((active?.parentElement.nextElementSibling || list.firstElementChild)?.firstElementChild, true);
    else if (key === 'ArrowUp') highlight((active?.parentElement.previousElementSibling || list.lastElementChild)?.firstElementChild, true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function outside(event) {
    if (!event.composedPath().includes(anchor)) close(false);
  }

  function open() {
    if (destroyed || !panel.hidden || !anchor.isConnected) return;
    trigger.setAttribute('aria-expanded', 'true');
    panel.hidden = false;
    panel.showPopover?.();
    input.value = '';
    readFavorites();
    for (const button of filters.children) button.setAttribute('aria-pressed','false');
    input.focus({ preventScroll: true });
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    window.addEventListener('keydown', keydown, true);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    if (catalog) render();
    else return reload();
  }

  function close(restore = true) {
    if (panel.hidden) return;
    ++generation;
    feedback?.busy(status,false);
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('focusin', outside, true);
    window.removeEventListener('keydown', keydown, true);
    window.removeEventListener('resize', position);
    window.removeEventListener('scroll', position, true);
    viewport?.removeEventListener('resize', position);
    viewport?.removeEventListener('scroll', position);
    trigger.setAttribute('aria-expanded', 'false');
    panel.hidePopover?.();
    panel.hidden = true;
    highlight(null);
    list.replaceChildren();
    if (restore) trigger.focus({ preventScroll: true });
  }

  function invalidate() {
    close(false);
    catalog = null;
    status.textContent = '';
  }

  function destroy() {
    destroyed = true;
    window.removeEventListener('lens-locale',localeChanged);
    observer.disconnect();
    invalidate();
    root.replaceChildren();
  }

  const observer = new MutationObserver(() => { if (!anchor.isConnected) destroy(); });
  observer.observe(document, { childList: true, subtree: true });
  if (anchor.getRootNode() !== document) observer.observe(anchor.getRootNode(), { childList:true, subtree:true });
  trigger.onclick = () => panel.hidden ? open() : close();
  input.oninput = render;
  refresh.onclick = () => { input.focus(); reload(); };
  filters.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    button.setAttribute('aria-pressed', String(!enabled(button.dataset.filter)));
    input.focus({preventScroll:true});
    render();
  };
  list.onpointermove = event => {
    const option = event.target.closest('.row')?.firstElementChild;
    if (option && option !== active) highlight(option);
  };
  list.onclick = event => {
    const option = event.target.closest('.row')?.firstElementChild;
    if (!option) return;
    if (event.target.closest('.star')) toggleFavorite(option);
    else choose(option);
  };
  // A click on a non-input can otherwise move focus to the containing
  // dialog before WebKit has delivered the click to the item.
  for (const element of [trigger, panel]) {
    element.addEventListener('mousedown', event => {
      if (event.target !== input) event.preventDefault();
    });
    element.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); });
  }
  return { open, close, invalidate, destroy };
}
