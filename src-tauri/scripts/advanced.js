// Shared settings shell. Message inspection and search reuse the editor without navigation.
const lensAdvanced = (() => {
  const t = typeof lensT === 'function' ? lensT : (key, values) => key.replace(/\{(\w+)\}/g, (_,name) => values?.[name] ?? _);
  const paths = {
    about:'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18M12 11v5M12 8v.1',
    features:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6m-3-3h6',
    illustrate:'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 17l5-5 4 4 4-5 5 6M16 7a1 1 0 1 0 0 2 1 1 0 1 0 0-2',
    settings:'M3 7h3m6 0h9M3 17h9m6 0h3 M12 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M18 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    appearance:'M20 14a9 9 0 1 1-10-11 7.5 7.5 0 0 0 10 11z M17 3v6m-3-3h6',
    models:'M7 6h10a3 3 0 0 1 3 3v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a3 3 0 0 1 3-3M12 6V3H9M9 12v2m6-2v2M2 12v2m20-2v2',
    storage:'M4 6a8 3 0 1 1 16 0 8 3 0 1 1-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
    context:'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3V6z M8 9h8m-8 4h5',
    memory:'M12 6Q8 3 3 5v14q5-2 9 1 4-3 9-1V5q-5-2-9 1v14z',
    tools:'M21 5.8a6.1 6.1 0 0 1-7.9 7.9L6 20.8a2.1 2.1 0 0 1-3-3l7.2-7.1a6.1 6.1 0 0 1 7.9-7.9L14 6.9l.5 2.5 2.5.5Z',
    close:'M6 6l12 12M18 6 6 18',back:'M19 12H5m7-7-7 7 7 7', right:'m9 6 6 6-6 6',
    pin:'M14 3l7 7-3 1-4 5v4l-10-10h4l5-4z M9 15l-6 6',
    exclude:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M6 6l12 12',
    search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0 M16 16l5 5',
    file:'M14 2H5v20h14V7l-5-5v5h5 M9 12h6m-6 4h6',
    trackers:'M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  };
  const icon = key => '<svg width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="'+paths[key]+'"/></svg>';
  const host = document.createElement('div');
  host.dataset.lensAdvanced = '';
  host.dataset.lensSettings = '';
  const root = host.attachShadow({mode:'open'});
  root.innerHTML = `
    <style>
      * { box-sizing:border-box }
      dialog { --line:var(--lens-line,#50515b); --accent:var(--lens-accent,#ddbaff); --dim:var(--lens-muted,#bcbec9);
        width:min(440px,100vw - 28px); color:var(--lens-text,#f4f3fa); background:var(--lens-surface,#303137);
        max-height:calc(100vh - 34px); border:1px solid var(--line); margin:auto; padding:0;
        border-radius:20px; box-shadow:0 20px 80px #0007; font:14px/1.45 system-ui,sans-serif;
        text-align:left; color-scheme:dark; overscroll-behavior:contain }
      dialog::backdrop { background:#08090da6 }
      section { padding:20px 22px; min-width:0 }
      dialog[open].preferences { width:min(772px,100vw - 28px); height:min(630px,100dvh - 34px);
        max-width:none; display:grid; overflow:hidden; grid-template-columns:194px minmax(0,1fr);
        grid-template-rows:minmax(0,1fr) }
      .preferences section { padding:0; display:flex; flex-direction:column; min-height:0 }
      .preferences header { margin:0; height:65px; padding:0 24px; flex:none; border-bottom:1px solid var(--line) }
      .preferences #symbol { display:none }
      .preferences main { overflow:auto; min-width:0; padding:19px 24px 24px; scrollbar-width:thin }
      .preferences main:has(> #models:not([hidden])), #models {
        display:flex; flex-direction:column; flex:1; min-height:0; padding:0
      }
      #categories { background:var(--lens-field,#25262d); border-right:1px solid var(--line);
        overflow:auto; padding:0 10px 15px; scrollbar-width:thin }
      #categories strong { display:flex; align-items:center; gap:9px; height:65px; padding:0 10px; font-size:15px; font-weight:620 }
      #categories strong svg { color:var(--accent); width:20px; height:20px }
      #categories h3 { margin:18px 10px 7px; letter-spacing:.8px; font-size:10px }
      #categories button { width:100%; padding:9px 10px; gap:11px; font-size:13.5px; margin:2px 0; text-align:start; overflow-wrap:anywhere }
      #categories button[aria-current] { background:var(--lens-raised,#ffffff12); font-weight:550 }
      #categories button[aria-current] svg { color:var(--accent) }
      #category { display:none }
      #scope { color:var(--dim); font:500 12px/1.35 system-ui; white-space:nowrap }
      @media (prefers-reduced-motion:no-preference) {
        .preferences main > div:not([hidden]) { animation:lens-fade .14s ease-out }
        #categories button svg { transition:color .14s }
      }
      #limited { margin:0 0 12px; color:var(--dim); background:var(--lens-raised,#ffffff0c);
        padding:10px 12px; border-radius:10px; font-size:13px }
      #about > h2 { font-size:21px; letter-spacing:-.4px }
      #about > small { display:block; margin:4px 0 10px; font-variant-numeric:tabular-nums }
      #about p { margin:10px 0; line-height:1.55 }
      #about h3 { border-top:1px solid var(--line); padding-top:18px; margin-top:20px }
      #settings :disabled { opacity:.55; cursor:default }
      @media(max-width:620px) {
        dialog[open].preferences { grid-template-columns:minmax(0,1fr); height:min(650px,100dvh - 24px) }
        .preferences #categories { display:none }
        .preferences header { height:58px; padding:0 16px }
        .preferences main { padding:16px }
        .preferences #category { display:block; font-size:16px; padding:7px; width:auto; flex:1; min-width:0; min-height:44px }
        .preferences:not(.nested) #heading { display:none }
        .preferences.nested #category { display:none }
      }
      [hidden] { display:none !important }
      header,.row,button,.actions { display:flex; align-items:center; gap:10px }
      header { margin-bottom:18px }
      h2 { font-size:18px; font-weight:620; margin:0; flex:1; line-height:1.35 }
      h3 { font:600 11px/1.4 system-ui; margin:0 0 7px; color:var(--dim); text-transform:uppercase; letter-spacing:1.2px }
      .row { padding:7px 0; min-height:40px }
      .route { padding:12px 8px; font-weight:550 }
      .route small { display:block; margin-top:3px; font-weight:400 }
      button.row.route { padding-block:12px; margin-bottom:3px }
      .route + .route { border-top:1px solid var(--line); border-radius:0 }
      #settings #manage { border-top:1px solid var(--line); margin-top:14px; padding-top:14px; border-radius:0 }
      .row > :first-child { flex:1 }
      button,select,input { font:inherit; color:inherit; border:0; background:none; cursor:pointer; padding:0; border-radius:8px }
      button:hover { background:#ffffff0d }
      :focus-visible { outline:2px solid var(--accent); outline-offset:2px }
      svg { flex:none; color:var(--dim) }
      #symbol { display:flex }
      #symbol svg { color:var(--accent); width:21px; height:21px }
      header button { margin:-5px; width:32px; height:32px; justify-content:center }
      button.row { width:calc(100% + 16px); margin:0 -8px; padding:8px; text-align:left }
      button.row span { flex:1 }
      button.row > svg { flex:none !important }
      small,.hint { font-size:12px; color:var(--dim) }
      .hint { margin:5px 0 2px }
      select,input[type=search] { background:var(--lens-field,#25262c); border:1px solid var(--line); padding:6px 9px }
      input[type=search] { cursor:text; width:100%; padding:10px 12px; margin-bottom:10px }
      input[type=range] { width:100%; margin:0; accent-color:var(--accent); height:16px }
      input[type=checkbox] { appearance:none; flex:none; position:relative; margin:0;
        width:32px; height:19px; border-radius:12px; background:var(--lens-line,#62636c) }
      input[type=checkbox]::after { content:''; position:absolute; left:3px; top:3px;
        width:13px; height:13px; border-radius:50%; background:white }
      input[type=checkbox]:checked { background:var(--accent) }
      input[type=checkbox]:checked::after { left:16px; background:#272130 }
      #layoutOptions { border-top:1px solid var(--line); margin-top:12px; padding-top:10px }
      #layoutOptions .hint { margin-top:0 }
      output { color:var(--accent); font-variant-numeric:tabular-nums }
      label.row { cursor:pointer }
      #list { overflow:auto; max-height:min(480px, 55vh); overflow-wrap:anywhere; scrollbar-width:thin }
      article { padding:12px 0; border-top:1px solid var(--line) }
      article:first-child { border:0 }
      article p { white-space:pre-wrap; margin:5px 0 8px; max-height:160px; overflow:auto }
      .actions { gap:4px; flex-wrap:wrap }
      .actions button,.asset { padding:6px 8px; font-size:12px; gap:6px; background:#8881; line-height:18px }
      .actions button:hover,.asset:hover { background:#ffffff17 }
      .actions svg { width:15px; height:15px }
      button[aria-pressed=true], button[aria-pressed=true] svg { color:var(--accent) }
      button[aria-pressed=true] { background-color:color-mix(in srgb,var(--accent) 9%,transparent) }
      .asset { margin-top:6px; width:100%; text-align:left }
      .asset span { flex:1 }
      .asset img { width:36px; height:36px; object-fit:cover; border-radius:5px }
      #feedback { min-height:1em; margin:6px 0 0 }
      #preferencesError { color:#ffb5c3; margin-top:14px; font-size:13px }
      .preferences main { overscroll-behavior:contain }
      #features > div+div, #readingOptions { margin-top:17px; padding-top:17px; border-top:1px solid var(--line) }
      #features .row,#readingOptions .row { padding-block:8px; gap:16px; font-weight:520 }
      #features small,#readingOptions small { display:block; font-weight:400; margin-top:2px }
      #features .row:has(:disabled) { color:var(--dim); cursor:default }
      @media (min-width:761px) {
        .preferences main:has(> #features:not([hidden])) { padding-block:12px }
        #features > div+div { margin-top:9px; padding-top:9px }
        #features h3 { margin-bottom:3px }
        #features .row { padding-block:3px; min-height:44px }
        #features small { margin-top:0 }
      }
      .assetRow { display:flex; align-items:stretch; gap:5px; margin-top:6px }
      .assetRow .asset { flex:1; min-width:0; margin-top:0; overflow-wrap:anywhere }
      .assetRow .omit { padding:7px 10px; color:var(--dim); font-size:12px }
      .assetRow .omit[aria-pressed=true] { color:var(--accent) }
      .assetRow .asset span { min-width:0 }
      @media(max-width:620px) {
        dialog[open].preferences { width:calc(100vw - 16px); max-height:calc(100dvh - 16px) }
        header button, .row, .actions button, .assetRow button { min-height:44px }
        header button { width:44px; flex:none }
        #category, input[type=search] { font-size:16px }
        section { padding:16px }
      }
      @media(max-width:520px) {
        dialog[open].preferences { width:100vw; height:100dvh; max-height:100dvh; border:0; border-radius:0;
          padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left) }
        .preferences.nested #scope { display:none }
      }
    </style>
    <dialog aria-labelledby="heading">
    <nav id="categories" aria-label="Settings categories" hidden>
      <strong id="settingsLabel">${icon('settings')}Lens Settings</strong>
    </nav>
    <section>
      <header>
        <button id="back" aria-label="Back"></button><span id="symbol"></span>
        <h2 id="heading"></h2>
        <select id="category" aria-label="Settings category"></select>
        <span id="scope" hidden></span>
        <button id="close" aria-label="Close"></button>
      </header>
      <main>
      <p id="limited" hidden>Automatic tracking and changes to chat requests require a proxy. Saved data stays available.</p>
      <div id="models" hidden></div>
      <div id="settings" hidden>
        <div class="group">
          <h3>Images</h3>
          <label class="row" for="recent"><span>Recent images</span><output id="count"></output></label>
          <input id="recent" type="range" min="0" max="16" step="1" aria-describedby="recentHelp">
          <p class="hint" id="recentHelp">New and pinned images take priority. Up to 16 images per request.</p>
          <label class="row"><span>Image resolution</span>
            <select id="size"><option value="0">Original</option><option value="1536">1536 px</option>
            <option value="1024">1024 px</option><option value="512">512 px</option></select>
          </label>
          <button class="row" id="manage"><span>Pinned &amp; excluded</span><small></small></button>
        </div>
      </div>
      <div id="appearance" hidden>
        <div id="themes"></div>
        <div id="readingOptions" hidden>
          <h3>Reading</h3>
          <label class="row"><span>Narrow column<small>Keep long lines easy to follow in wider windows.</small></span>
            <input type="checkbox" data-feature="narrow" aria-label="Narrow column">
          </label>
        </div>
        <div id="layoutOptions" hidden>
          <h3>This chat</h3>
          <label class="row"><span>Story layout</span>
            <input id="adaptiveLayout" type="checkbox" aria-describedby="layoutHelp">
          </label>
          <p class="hint" id="layoutHelp">Keep Janitor’s font and chat colors. Turn off to use the original layout here.</p>
        </div>
      </div>
      <div id="features" hidden></div>
      <div id="storage" hidden></div>
      <div id="illustrate" hidden></div>
      <div id="tools" hidden></div>
      <div id="about" hidden>
        <h2 id="productName">Lens</h2>
        <small id="lensVersion"></small>
        <button class="row route" id="lensUpdates" hidden><span>Check for updates in Lens tools</span>${icon('right')}</button>
        <p>Lens is an independent app for JanitorAI.</p>
        <p class="hint">© 2026 Lens contributors · GPL-3.0-only</p>
        <p class="hint">You may modify and redistribute Lens under the GNU GPL version 3. Lens comes without warranty. See LICENSE.txt and THIRD_PARTY_NOTICES.txt in the installation folder on Windows, Contents/Resources on macOS or the app resources under usr/lib on Linux.</p>
        <h3>Where your data goes</h3>
        <p>JanitorAI stores your messages and any summary you save there. Lens keeps files, trackers and the memory map on this device.</p>
        <p>Your selected providers receive the prompts, context and attachments used for each request. Web tools send search queries or links to the selected search service.</p>
        <p>Lens has no separate account or cloud service. Manage local data in Storage.</p>
      </div>
      <div id="memory" hidden>
        <h3>Dynamic Memory</h3>
        <p class="hint">Open Chat Memory → Memory settings in the chat menu to change the writing style, contextual recall and local source archive.</p>
        <button class="row route" id="openMap"><span>Memory map<small>Edit characters, connections and notes</small></span>${icon('right')}</button>
        <button class="row route" id="openTasks"><span>Tasks<small>Manage commitments and scheduled events</small></span>${icon('right')}</button>
      </div>
      <div id="history" hidden>
        <input type="search" id="query" aria-label="Search chat" placeholder="Search loaded messages…" autocomplete="off">
        <small id="status"></small><div id="list"></div><p class="hint" id="feedback" role="status"></p>
      </div>
      <div id="tracking" hidden></div>
      <p id="preferencesError" role="alert" hidden></p>
      </main>
    </section></dialog>`;
  const get = id=>root.getElementById(id);
  const dialog = root.querySelector('dialog');
  const features = typeof lensFeatures!=='undefined' ? lensFeatures : null;
  const availableFeature = key=>!features || features.on(key);
  if (typeof lensFeedback!=='undefined') lensFeedback.style(root);
  features?.mount(get('features'));
  function syncFeatures() {
    get('readingOptions').hidden=!features || !availableFeature('reading');
    for (const input of root.querySelectorAll('[data-feature]')) {
      const key=input.dataset.feature;
      input.checked=key==='narrow' ? !!features?.narrow() : availableFeature(key);
      input.disabled=key==='inventory' && !availableFeature('trackers');
    }
  }
  async function setFeature(e) {
    const input=e.target;
    if (!input.dataset.feature || !features) return;
    input.disabled=true;
    const error=get('preferencesError');
    error.hidden=true;
    try { await features.set(input.dataset.feature,input.checked); }
    catch {
      error.textContent=t('Could not save this setting. Please try again.');
      error.hidden=false;
    } finally { syncFeatures(); }
  }
  get('features').onchange=get('readingOptions').onchange=setFeature;
  for (const id of ['close','back']) get(id).innerHTML = icon(id);
  get('manage').insertAdjacentHTML('afterbegin',icon('pin'));
  get('manage').insertAdjacentHTML('beforeend',icon('right'));
  let chat, page, selected, trackers, appearance, unmountModels;
  const current = () => lensAttachmentChat()?.id;
  function refresh() {
    const prefs = lensContext.read(chat);
    get('recent').value = prefs.recent;
    get('count').value = prefs.recent;
    get('size').value = prefs.size || 0;
    get('manage').querySelector('small').textContent = prefs.branchExclusions ? t('Review branch') :
      prefs.pinned.size+prefs.files.size+prefs.excluded.size+(prefs.omitted?.size || 0);
    if (typeof lensChatLayout !== 'undefined') {
      get('layoutOptions').hidden = !availableFeature('reading');
      get('adaptiveLayout').checked = lensChatLayout.enabled();
    }
  }
  const sections = {
    Application:{appearance:'Appearance',features:'Features',illustrate:'Image generation',storage:'Storage',tools:'Tools',about:'About Lens'},
    'This chat':{models:'Models',context:'Context',trackers:'Trackers',memory:'Memory'}
  };
  const labels = {...sections.Application,...sections['This chat']};
  const nested = {manage:'context',tracker:'trackers',inventory:'trackers'};
  const standalone = {search:'Search chat',manage:'Pinned & excluded',message:'Message context',
    values:'Scene details',bag:'Inventory'};
  const main = root.querySelector('main');
  const nav = get('categories');
  const selector = get('category');
  const tabs = new Map();
  const lastTab = new Map();
  const scopeFor = id=>id ? 'chat' : 'application';
  for (const [scope,pages] of Object.entries(sections)) {
    const group = document.createElement('div'), label = document.createElement('h3');
    const options = document.createElement('optgroup');
    options.label = label.textContent = scope;
    group.append(label);
    for (const [mode,title] of Object.entries(pages)) {
      const item = button(title,mode,()=>settings(mode),true);
      item.dataset.section=mode;
      const option = new Option(title,mode);
      group.append(item);
      options.append(option);
      tabs.set(mode,{item,group,options,option});
    }
    nav.append(group);
    selector.append(options);
  }
  selector.onchange=()=>settings(selector.value);
  function enabledTab(mode,id) {
    if (!Object.hasOwn(labels,mode) || (!id && !Object.hasOwn(sections.Application,mode))) return false;
    if (mode==='features') return !!features;
    if (mode==='illustrate') return availableFeature('images');
    if (mode==='context' && lensContext.read(id).branchExclusions) return true;
    return !['context','trackers','memory'].includes(mode) || availableFeature(mode);
  }
  function navigation(tab) {
    for (const group of nav.querySelectorAll('div')) group.hidden = true;
    for (const group of selector.children) group.hidden = true;
    for (const [mode,{group,item,options,option}] of tabs) {
      const available = enabledTab(mode,chat);
      if (available) group.hidden=options.hidden=false;
      item.hidden=option.hidden=!available;
      option.disabled=!available;
      if (mode===tab) item.setAttribute('aria-current','page');
      else item.removeAttribute('aria-current');
    }
    selector.value=tab;
    const scope=get('scope');
    scope.hidden=false;
    for (const [title,pages] of Object.entries(sections)) {
      tabs.get(Object.keys(pages)[0]).options.label=t(title);
    }
    scope.textContent=tab==='features' ? t('All chats') : tabs.get(tab).options.label;
    lastTab.set(scopeFor(chat),tab);
  }
  function releaseModels() {
    unmountModels?.();
    unmountModels=undefined;
    get('models').replaceChildren();
    get('illustrate').replaceChildren();
  }
  function settings(requested) {
    const id = current();
    const target = enabledTab(requested,id) ? requested : null;
    if (dialog.open && chat===id && dialog.classList.contains('preferences') && (!target || target===page)) return;
    const previous=lastTab.get(scopeFor(id));
    open(target || (enabledTab(previous,id) ? previous : id ? 'models' : 'appearance'));
  }
  window.addEventListener('lens-features-changed',()=>{
    if (!dialog.open) return;
    const tab=nested[page] || page;
    if (dialog.classList.contains('preferences')) {
      if (!enabledTab(tab,chat)) return open('features');
      if (page==='inventory' && !availableFeature('inventory')) return open('trackers');
      navigation(tab);
      syncFeatures();
      get('layoutOptions').hidden=!chat || !availableFeature('reading');
      if (page==='tools' || page==='storage') appearance?.(page,chat);
      if (page==='trackers') trackers?.render('settings');
    } else if (page==='search') results(true);
    else if (page==='message' && !availableFeature('context') ||
             ['bag','inventory'].includes(page) && !availableFeature('inventory') ||
             page==='values' && !availableFeature('trackers')) dialog.close();
  });
  window.addEventListener('lens-show-settings',e=>settings(e.detail));
  window.addEventListener('lens-story-reset',()=>{
    if (dialog.open && chat===current()) dialog.close();
  });
  if (typeof lensBuild !== 'undefined' && lensBuild.dev === false) {
    const updates = get('lensUpdates');
    updates.hidden = false;
    updates.onclick = async () => {
      updates.disabled = true;
      try { await window.__TAURI__.core.invoke('open_lens_tools'); dialog.close(); }
      catch { updates.querySelector('span').textContent = t('Could not open {name}. Try again.', {name:t('Lens tools')}); }
      finally { updates.disabled = false; }
    };
  }
  function localizeTitle() {
    const titles = {...labels,...standalone, tracker:selected ? 'Edit tracker' : 'Add tracker',
      inventory:selected ? 'Message inventory' : 'Inventory'};
    get('heading').textContent = t(titles[page]);
    get('close').setAttribute('aria-label', t(dialog.classList.contains('preferences') ? 'Close settings' : 'Close'));
    if (typeof lensBuild!=='undefined') get('productName').textContent=lensBuild.name;
    get('lensVersion').textContent = t.version ? t('Version {version}',{version:t.version}) : '';
  }
  window.addEventListener('lens-locale',()=>{
    if (dialog.open) {
      localizeTitle();
      if (dialog.classList.contains('preferences')) navigation(nested[page] || page);
      if (page==='tools' || page==='storage') appearance?.(page,chat);
      if (['search','manage','message'].includes(page)) results(true);
    }
    for (const node of document.querySelectorAll('[data-lens-fold],[data-lens-pin],[data-lens-omission]')) node.remove();
    schedulePins();
  });
  function open(mode='trackers',row) {
    chat = current();
    if (!chat && !Object.hasOwn(sections.Application,mode)) return;
    if (!host.isConnected) {
      document.body.append(host);
      // Capture only the original Lens controls, before a chat, an account
      // or a search result can populate the settings shell.
      if (Object.hasOwn(t,'bind')) t.bind(root);
    }
    if (typeof lensToolkit!=='undefined') lensToolkit.close();
    releaseModels();
    page = mode;
    selected = row;
    const tab = Object.hasOwn(labels,mode) ? mode : (mode==='inventory' && row) ? null : nested[mode];
    const tracking = trackers && ['trackers','tracker','values','inventory','bag'].includes(mode);
    const history = ['search','manage','message'].includes(mode);
    const back = !!nested[mode];
    dialog.classList.toggle('preferences',!!tab);
    dialog.classList.toggle('nested',back);
    dialog.setAttribute('aria-labelledby',tab ? 'settingsLabel' : 'heading');
    nav.hidden = !tab;
    if (tab) navigation(tab);
    else get('scope').hidden=true;
    localizeTitle();
    get('back').hidden = !back;
    get('symbol').hidden = back;
    get('symbol').innerHTML = icon(mode === 'search' ? 'search' : tracking ? 'trackers' : 'file');
    get('preferencesError').hidden = true;
    for (const key of ['appearance','features','illustrate','storage','tools','about','memory','models']) get(key).hidden = mode!==key;
    if (mode==='features' || mode==='appearance') syncFeatures();
    get('settings').hidden = mode !== 'context';
    get('history').hidden = !history;
    get('tracking').hidden = !tracking;
    const limited = ['context','trackers'].includes(mode) &&
      typeof lensModels !== 'undefined' && !!lensModels.limited?.();
    get('limited').hidden = !limited;
    get('recent').disabled = get('size').disabled = limited;
    if (tracking) trackers.render(mode==='trackers'?'settings':mode,row);
    else get('tracking').replaceChildren();
    get('query').hidden = mode !== 'search';
    get('query').value = '';
    get('feedback').textContent = '';
    if (chat) refresh();
    else get('layoutOptions').hidden = true;
    if (history) results();
    if (!dialog.open) dialog.showModal();
    if (mode==='illustrate') lensIllustrationSettings.mount(get('illustrate'),chat);
    if (mode === 'models') {
      const container=document.createElement('div');
      get('models').append(container);
      if (typeof lensModels!=='undefined') unmountModels=lensModels.mount(container);
      else container.textContent=t('Model settings are unavailable. Reload the chat to try again.');
    }
    const radio = appearance?.(mode,chat);
    dialog.scrollTop = main.scrollTop = 0;
    const focus = mode==='search' ? get('query') : mode==='appearance' ? radio :
      tab && !back ? (selector.offsetWidth ? selector : tabs.get(tab).item) : null;
    (focus || get('close')).focus({preventScroll:true});
  }
  get('openMap').onclick=()=>{dialog.close();lensMemoryMap.open();};
  get('openTasks').onclick=()=>{dialog.close();lensMemoryTasks.open();};
  get('back').onclick = () => {
    if (page === 'inventory') {
      if (!get('inventoryItem').hidden) return get('cancelItem').click();
      if (selected) return open('values',selected);
    }
    open(nested[page]);
  };
  get('manage').onclick = () => open('manage');
  get('close').onclick = () => dialog.close();
  get('query').oninput = () => results();
  get('recent').oninput = () => get('count').value = get('recent').value;
  get('adaptiveLayout').onchange = get('settings').onchange = e => {
    if (chat !== current()) return dialog.close();
    const input = e.target;
    if (input.id === 'adaptiveLayout') return lensChatLayout.setEnabled(input.checked);
    const prefs = lensContext.read(chat);
    prefs[input.id] = input.id === 'recent' ? Number(input.value) : Number(input.value) || null;
    lensContext.save(chat,prefs);
  };
  dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
  dialog.onkeydown = e => e.stopPropagation();
  dialog.onclose = () => {
    if (dialog.open) return;
    releaseModels();
    get('list').replaceChildren();
    get('query').value = '';
    get('tracking').replaceChildren();
    selected = null;
  };
  function button(label,key,click,staticLabel=false) {
    const b = document.createElement('button');
    b.type = 'button';
    if (key) b.innerHTML = icon(key);
    b.append(staticLabel ? label : t(label));
    b.onclick = click;
    return b;
  }
  function switchItem(field,id) {
    if (chat !== current()) return dialog.close();
    lensContext.toggle(chat,field,id);
    refreshPins();
    results(true);
  }
  function entry(row,prefs) {
    const node = document.createElement('article');
    const label = document.createElement('small');
    label.textContent = row.role === 'assistant' ? t('Character') : row.role === 'user' ? t('You') : t('Message');
    const body = document.createElement('p');
    body.textContent = lensHistory.display(row.text);
    const actions = document.createElement('div');
    actions.className = 'actions';
    const action = (field,key,on,off) => {
      const active = prefs[field].has(row.id);
      const item = button(active ? on : off,key,()=>switchItem(field,row.id));
      item.setAttribute('aria-pressed',String(active));
      actions.append(item);
    };
    if (availableFeature('context')) {
      action('pinned','pin','Unpin','Pin to context');
      action('excluded','exclude','Include','Exclude');
    }
    actions.append(button('Show in chat',null,()=>{
      const el = lensHistory.locate(row);
      if (!el) {
        get('feedback').textContent = t('This message is outside the visible history. Scroll back in the chat to load it.');
        return;
      }
      dialog.close();
      el.scrollIntoView({block:'center'});
      if (!matchMedia('(prefers-reduced-motion:reduce)').matches)
        el.animate([{outline:'2px solid #d5bcff'},{outline:'2px solid transparent'}],{duration:1600});
    }));
    node.append(label,body,actions);
    if (availableFeature('context') && row.role !== 'assistant') row.files.forEach((f,i)=>{
      const active = prefs.files.has(f.id);
      const name = document.createElement('span');
      name.textContent = t(f.kind === 'image' ? 'Image' : 'File')+' '+(i+1);
      const b = button(active ? 'Unpin' : 'Pin', 'pin',()=>switchItem('files',f.id));
      b.prepend(name);
      b.className = 'asset';
      b.setAttribute('aria-pressed',String(active));
      b.disabled = prefs.excluded.has(row.id) && !active;
      // Resolve previews only on the opened item, never for a whole search.
      if (page === 'message' || page === 'manage' && active) {
        const invoke = (typeof lensAccount!=='undefined' ? lensAccount.invoke : window.__TAURI_INTERNALS__.invoke);
        invoke(f.kind === 'file' ? 'read_text' : 'load_image',{id:f.id}).then(file=>{
          if (!b.isConnected) return;
          if (f.kind === 'file') name.textContent = file.name;
          else {
            const img = document.createElement('img');
            img.alt = '';
            img.src = file;
            b.prepend(img);
          }
        }).catch(()=>{ name.textContent += ' · '+t('unavailable'); });
      }
      const excluded=prefs.omitted?.has(f.id);
      const line=document.createElement('div');
      line.className='assetRow';
      const omit=button(excluded ? 'Include' : 'Exclude',null,()=>switchItem('omitted',f.id));
      omit.className='omit';
      omit.setAttribute('aria-pressed',String(!!excluded));
      omit.setAttribute('aria-label',t(excluded ? 'Include {item} in context' : 'Exclude {item} in context',{item:name.textContent}));
      omit.disabled=prefs.excluded.has(row.id);
      line.append(b,omit);
      node.append(line);
    });
    return node;
  }
  function results(keepScroll=false) {
    const list = get('list');
    const position = keepScroll ? list.scrollTop : 0;
    const prefs = lensContext.read(chat);
    const query = get('query').value.toLocaleLowerCase().trim();
    const rows = page === 'message' ? [selected] : lensHistory.list().reverse().filter(row=>
      page === 'manage' ? prefs.pinned.has(row.id) || prefs.excluded.has(row.id) || row.files.some(f=>prefs.files.has(f.id) || prefs.omitted?.has(f.id))
      : lensHistory.display(row.text).toLocaleLowerCase().includes(query));
    get('status').textContent = page === 'message' ? t('Changes only affect model requests.') :
        page === 'manage' ? t('Expand excluded messages to read them. Choose Include to restore them to context.') :
        t(rows.length === 1 ? '{n} result in loaded history' : '{n} results in loaded history',{n:rows.length});
    list.replaceChildren();
    if (page==='manage' && prefs.branchExclusions) {
      const notice=document.createElement('article');
      const hint=document.createElement('p');
      hint.textContent=t('Sending is paused. Some exclusions from the original chat could not be matched. Load earlier messages to try again, or review the branch and exclude private messages manually.');
      const discard=button('Discard unmatched exclusions…',null,()=>{
        if (chat!==current()) return dialog.close();
        const next=lensContext.read(chat);
        if (next.branchExclusions?.token!==prefs.branchExclusions.token) return results(true);
        if (!discard.dataset.confirm) {
          discard.dataset.confirm='true';
          discard.textContent=t('Allow unmatched messages in future requests');
          return;
        }
        delete next.branchExclusions;
        lensContext.save(chat,next);
        results(true);
      });
      notice.append(hint,discard);
      list.append(notice);
    }
    let offset = 0;
    function more() {
      const batch = rows.slice(offset,offset+30);
      for (const row of batch) list.append(entry(row,prefs));
      offset += batch.length;
      if (offset < rows.length) {
        const next = button('Show more',null,()=>{ next.remove(); more(); });
        list.append(next);
      }
    }
    more();
    if (page === 'manage') {
      const messages = new Set(rows.map(r=>r.id));
      const files = new Set(rows.flatMap(r=>r.files.map(f=>f.id)));
      for (const field of ['pinned','excluded','files','omitted']) for (const id of prefs[field] || []) {
        const file=field==='files' || field==='omitted';
        if ((file ? files : messages).has(id)) continue;
        list.append(button(file ? 'Unavailable attachment · Remove' : 'Unavailable message · Remove', 'close', ()=>switchItem(field,id)));
      }
      if (!list.childElementCount) get('status').textContent = t('No pinned or excluded items yet.');
    }
    list.scrollTop = position;
  }
  // The native menu accelerator also works when WKWebView consumes Cmd+F.
  // KeyF covers layouts where the logical key prints a different character.
  function search() {
    if (!current()) return false;
    if ([...document.querySelectorAll('dialog[open],[aria-modal=true]')].some(el=>
        el.getClientRects().length && !el.closest('[aria-hidden=true]') &&
        getComputedStyle(el).visibility === 'visible' && !el.querySelector('[class*="_chatInputInner_"]'))) return false;
    if (document.querySelector('[data-lens-viewer],[data-lens-directions]')) return false;
    if (typeof lensToolkit !== 'undefined') lensToolkit.close();
    if (dialog.open && page === 'search' && chat === current()) {
      get('query').focus();
      get('query').select();
    } else open('search');
    return true;
  }
  window.addEventListener('lens-search-chat',search);
  window.addEventListener('lens-location',()=>{ if (dialog.open && current() !== chat) dialog.close(); });
  window.addEventListener('keydown',e=>{
    if ((e.code !== 'KeyF' && e.key?.toLowerCase() !== 'f') || (!e.metaKey && !e.ctrlKey) ||
        e.altKey || e.shiftKey || e.isComposing || !search()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  },true);

  const menuCSS = document.createElement('style');
  menuCSS.textContent = `
    :where([data-lens-option-chat]) { display:flex; align-items:center; gap:10px; cursor:pointer; color:inherit;
      text-align:left; background:none; border:none; white-space:nowrap; padding:8px 12px; width:100%;
      font:inherit; border-radius:7px; min-height:32px }
    [data-lens-option-chat]:hover,[data-lens-option-chat]:focus-visible { background:#ffffff13 }
    [data-lens-option-chat] svg { flex:none }
    [data-lens-menu-extended] {
      box-sizing:border-box; min-width:min(238px,90vw); max-width:calc(100vw - 16px);
      max-height:80dvh; overflow-y:auto; overscroll-behavior:contain;
    }
    [data-lens-menu-extended][class*="_menuList_"] { min-width:min(226px,90vw); max-height:80dvh; overflow-y:auto }
    [data-lens-pin] {
      display:inline-flex; flex:none; align-items:center; margin-inline:6px;
      vertical-align:middle; color:color-mix(in srgb,currentColor 40%,var(--lens-accent,#d5bcff));
    }
    [data-lens-pin] svg { width:14px; height:14px; stroke-width:2; fill:currentColor }
    [data-lens-excluded] { --lens-fold-height:38px }
    [data-lens-excluded] > [class*="_messageControls_"] { top:calc(var(--lens-fold-height) + 9px) !important }
    [data-lens-excluded][data-lens-collapsed] > :not([data-lens-fold]) { display:none !important }
    html[data-lens-adaptive] [data-lens-excluded][data-lens-collapsed],
    html [data-lens-excluded][data-lens-collapsed] {
      padding-block:6px !important; min-height:0 !important;
    }
    [data-lens-omitted] { opacity:.52; filter:saturate(.5) }
    @media (prefers-reduced-motion:no-preference) {
      [data-lens-omitted] { transition:opacity .14s,filter .14s }
      [data-lens-option-chat] { transition:background-color .12s }
    }
    [data-lens-omitted]:is(:hover,:focus-visible) { opacity:.9; filter:none }
    [data-lens-omission] { display:flex; align-items:center; gap:6px; width:fit-content;
      margin:4px 0 8px; color:var(--lens-muted,currentColor); font:12px/1.45 system-ui,sans-serif }
    [data-lens-omission] svg { width:15px; height:15px }
    [data-lens-omission]::after { content:attr(aria-label) }
    @media (pointer:coarse) {
      [data-lens-excluded] { --lens-fold-height:46px }
      [data-lens-menu-extended] :is(button,[role=menuitem]) { min-height:44px }
    }
  `;
  document.head.append(menuCSS);
  const message = lensHistory.messageSelector;
  const preview = ':is([data-jai-image],[data-lens-attachment])[data-lens-id]';
  const moreButton = 'button[aria-label="More actions" i],button[title="More" i],button[aria-label="Ещё"],button[aria-label="Еще"],button[aria-label="Больше действий"],button[aria-label="Дополнительные действия"],button[title="Ещё"],button[title="Еще"]';
  const control = 'button,[role=menuitem],[role=button],a,[class*="menuItem" i],[class*="dropdownItem" i]';

  function change(field,row) {
    const enabled = lensContext.toggle(current(),field,row.id);
    refreshPins();
    lensContext.notify(field === 'pinned' ? (enabled ? t('Pinned to context.') : t('Message unpinned.')) :
      (enabled ? t('Excluded from context.') : t('Included in context.')));
  }

  const eye = '<svg width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M3 3l18 18M9 5Q17 3 22 12l-3 4M6 6q-3 2-4 6c3 6 8 9 15 6M9 9q-2 6 6 6"/></svg>';
  const revealed = new Set();
  let shownChat;
  // Keep button labels out of the text used by Janitor and the fallback
  // message matcher. A reveal never changes what goes into a model request.
  function foldBar(wrapper) {
    const host = document.createElement('div');
    host.dataset.lensFold = '';
    const shadow = host.attachShadow({mode:'open'});
    shadow.innerHTML = `
      <style>
        :host { display:flex; align-items:center; gap:4px; min-height:var(--lens-fold-height);
          border-block:1px solid color-mix(in srgb,currentColor 12%,transparent);
          box-sizing:border-box; color:var(--lens-muted,currentColor); text-align:start;
          font:12.5px/1.35 system-ui,sans-serif }
        button { display:flex; align-items:center; font:inherit; color:inherit; gap:7px; padding:0 6px;
          min-height:calc(var(--lens-fold-height) - 2px); border:0; background:none; cursor:pointer;
          text-align:start; border-radius:7px }
        button:first-of-type { flex:1; min-width:0 }
        button[hidden] { display:none }
        button:last-of-type { color:var(--lens-accent,#d4bdff); font-weight:550 }
        button:enabled:is(:hover,:focus-visible) { background:#ffffff12 }
        button:disabled { cursor:default }
        svg { flex:none }
        button:disabled > svg:first-child { display:none }
        [aria-expanded=true] > svg:first-child { transform:rotate(90deg) }
      </style>
      <button type="button">${icon('right')}${eye}${t('Excluded from context')}</button>
      <button type="button" aria-label="${t('Include in context')}">${t('Include')}</button>`;
    const [toggle,include] = shadow.querySelectorAll('button');
    host.onclick = e=>e.stopPropagation();
    // Janitor reuses the same DOM row for different messages as we scroll.
    const selectedRow = () => {
      const row = lensHistory.identify(wrapper)?.row;
      if (row && row.id===host.dataset.lensFold && current()===shownChat &&
          lensContext.read().excluded.has(row.id)) return row;
    };
    toggle.onclick = ()=>{
      const row = selectedRow();
      if (!row) return;
      if (!revealed.delete(row.id)) revealed.add(row.id);
      refreshPins();
    };
    include.onclick = ()=>{
      const row = selectedRow();
      if (row && availableFeature('context')) change('excluded',row);
    };
    wrapper.prepend(host);
    return host;
  }

  function refreshPins() {
    const id = current();
    if (id!==shownChat) { shownChat=id; revealed.clear(); }
    const prefs = id && lensContext.read(id);
    const pins = prefs && availableFeature('context') && prefs.pinned;
    for (const key of revealed) if (!prefs?.excluded?.has(key)) revealed.delete(key);
    for (const wrapper of document.querySelectorAll(message)) {
      if (wrapper.querySelector(message)) {
        // Some Janitor builds add a nested message wrapper after loading.
        wrapper.removeAttribute('data-lens-excluded');
        wrapper.removeAttribute('data-lens-collapsed');
        wrapper.querySelector(':scope > [data-lens-fold]')?.remove();
        wrapper.querySelector(':scope > [data-lens-pin]')?.remove();
        continue;
      }
      const editing = wrapper.querySelector('textarea,[contenteditable=true]');
      const row = prefs && (pins?.size || prefs.excluded.size) && !editing && lensHistory.identify(wrapper)?.row;
      const pin = wrapper.querySelector('[data-lens-pin]');
      if (!row || !pins || !pins.has(row.id)) pin?.remove();
      else {
        const byline = wrapper.querySelector('[class*="_messageNameContainer"]');
        const target = byline || wrapper.querySelector('[class*="_messageBody_"],[class*="_messageContent_"]') || wrapper;
        const badge = pin || document.createElement('span');
        if (!pin) {
          badge.dataset.lensPin = '';
          badge.setAttribute('role','img');
          badge.title = t('Pinned to context');
          badge.setAttribute('aria-label',badge.title);
          badge.innerHTML = icon('pin');
        }
        if (badge.parentElement!==target) byline ? target.append(badge) : target.prepend(badge);
      }
      const excluded = !!row && prefs.excluded.has(row.id);
      const canFold = excluded && (row.plain || !row.files.length);
      const collapsed = !!canFold && !revealed.has(row.id);
      wrapper.toggleAttribute('data-lens-excluded',excluded);
      wrapper.toggleAttribute('data-lens-collapsed',collapsed);
      const bar = wrapper.querySelector(':scope > [data-lens-fold]');
      if (!excluded) bar?.remove();
      else {
        const node = bar || foldBar(wrapper);
        node.dataset.lensFold = row.id;
        const toggle = node.shadowRoot.querySelector('button');
        toggle.nextElementSibling.hidden=!availableFeature('context');
        toggle.disabled = !canFold;
        toggle.setAttribute('aria-expanded',String(!collapsed));
      }
      for (const label of wrapper.querySelectorAll('[data-lens-omission]')) {
        if (!label.previousElementSibling?.matches(preview)) label.remove();
      }
      for (const file of wrapper.querySelectorAll(preview)) {
        if (file.closest('[data-lens-tray]')) continue;
        const omitted = !editing && !!prefs?.omitted?.has(file.dataset.lensId);
        file.toggleAttribute('data-lens-omitted',excluded || omitted);
        const badge = file.nextElementSibling?.matches('[data-lens-omission]') && file.nextElementSibling;
        if (excluded || !omitted) {
          if (badge) badge.remove();
        } else if (!badge) {
          const label = document.createElement('span');
          label.dataset.lensOmission = '';
          label.setAttribute('role','note');
          label.setAttribute('aria-label',t('Excluded from context'));
          label.innerHTML = eye;
          file.after(label);
        }
      }
    }
  }
  let queued = false;
  function schedulePins() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(()=>{ queued = false; refreshPins(); });
  }
  window.addEventListener('lens-history-changed',schedulePins);
  window.addEventListener('lens-location',schedulePins);
  window.addEventListener('lens-context-changed',schedulePins);
  window.addEventListener('lens-features-changed',schedulePins);
  (typeof lensAccount!=='undefined' && lensAccount.onStorage || (fn=>window.addEventListener('storage',fn)))(e=>{
    if (!e.key || e.key === 'janitor-lens:context:2:'+current()) schedulePins();
  });

  let lastTrigger;
  function remember(e) {
    const trigger = e.target.closest?.(control) || e.target.closest?.('svg')?.parentElement;
    if (!trigger || !current() || trigger.closest('[data-lens-menu-extended]')) return;
    lastTrigger = {trigger,id:current(),time:performance.now()};
  }
  window.addEventListener('pointerdown',remember,true);
  window.addEventListener('click',remember,true);

  function add(after,action,name,key,run,trigger) {
    const option = button(name,key,e=>{
      e.stopPropagation();
      e.preventDefault();
      if (trigger?.isConnected && (trigger.getAttribute('aria-expanded') === 'true'
          || trigger.hasAttribute('aria-haspopup') && trigger.getAttribute('aria-expanded') !== 'false')) {
        trigger.click();
      } else {
        document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
        document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));
      }
      run();
    });
    option.className = after.className;
    option.dataset.lensOptionChat = action;
    if (after.getAttribute('role') === 'menuitem') option.setAttribute('role','menuitem');
    // Reuse the site's compact icon and label layout without copying its event handlers.
    const symbol = after.querySelector('[class*="_menuItemIcon_"]');
    const content = after.querySelector('[class*="_menuItemContent_"]');
    if (symbol && content) {
      const left = symbol.cloneNode(false), right = content.cloneNode(false);
      left.append(option.firstChild);
      right.append(option.lastChild);
      option.append(left,right);
    }
    after.after(option);
    after.parentElement.dataset.lensMenuExtended = '';
    return option;
  }
  // Janitor positions the portal before Lens adds rows. Keep the expanded
  // popup clear of its trigger, even near the top or bottom of the window.
  function fitMenu(group,trigger) {
    if (!trigger?.isConnected || !group.matches('body > [class*="_menuList_"]')) return;
    // The first frame still has top: 0. Follow Janitor's actual placement.
    let lastTop,lastLeft;
    function align() {
      const y = parseFloat(group.style.top) - scrollY;
      const x = group.style.left;
      if (!Number.isFinite(y) || y === lastTop && x === lastLeft || !trigger.isConnected) return;
      lastTop = y;
      lastLeft = x;
      const box=group.getBoundingClientRect();
      const dx=Math.max(8-box.left,Math.min(0,innerWidth-8-box.right));
      if (dx) group.style.marginLeft=(parseFloat(getComputedStyle(group).marginLeft) || 0)+dx+'px';
      const {top,bottom} = trigger.getBoundingClientRect();
      const height = group.offsetHeight;
      const above = top - height - 8;
      const below = bottom + 8;
      const target = (y < top && above >= 8) || below + height > innerHeight - 8 ? above : below;
      group.style.marginTop = Math.max(8,Math.min(innerHeight - height - 8,target)) - y + 'px';
    }
    const observer=new MutationObserver(align);
    observer.observe(group,{attributeFilter:['style']});
    align();
    return ()=>observer.disconnect();
  }

  // Janitor mounts the popup under body. An opening greeting can have only
  // "Copy message", so the open More button identifies the owning message.
  const menus=new WeakMap();
  function extendMessage(group,recent,copy) {
    const trigger = document.querySelector(`:is(${message}) :is(${moreButton})[aria-expanded="true"]`) ||
      (recent?.closest(message) && recent.getAttribute('aria-expanded') !== 'false' &&
        (recent.matches(moreButton) || /^(?:…|\.\.\.)$/.test(recent.textContent.trim())) ? recent : null);
    const owner = group.closest(message) || trigger?.closest(message);
    if (!owner) return;
    const item = lensHistory.identify(owner);
    if (!item) return;
    const {row} = item;
    const id = current();
    const state={trigger,copy,id,top:group.style.marginTop,left:group.style.marginLeft};
    menus.set(group,state);
    group.dataset.lensMore='';
    const forRow = run => () => {
      if (id === current() && owner.isConnected && lensHistory.identify(owner)?.row.id === row.id) run();
    };
    const prefs = lensContext.read(id);
    if (availableFeature('context')) {
      const pin = add(copy,'pin',prefs.pinned.has(row.id) ? 'Unpin from context' : 'Pin to context','pin',
        forRow(()=>change('pinned',row)),trigger);
      add(pin,'exclude',prefs.excluded.has(row.id) ? 'Include in context' : 'Exclude from context','exclude',
        forRow(()=>change('excluded',row)),trigger);
      if (row.role !== 'assistant' && row.files.length)
        add(group.lastElementChild,'files','Manage attachments','file',forRow(()=>open('message',row)),trigger);
    }
    if (trackers?.enabled() && !owner.querySelector('[data-lens-tracker-card][role=button]') &&
        !lensTrackers.replacing(row) && (lensTrackers.settings().fields.some(f=>
          f.enabled && (f.type!=='inventory' || availableFeature('inventory'))) ||
          availableFeature('memory') && lensTrackers.storyChanges?.(row)?.length)) {
      add(group.lastElementChild,'trackers','Scene details','trackers',forRow(()=>open('values',row)),trigger);
    }
    if (group.hasAttribute('data-lens-menu-extended')) requestAnimationFrame(()=>{
      if (menus.get(group)===state && group.isConnected) state.detach=fitMenu(group,trigger);
    });
  }
  // A change in another tab can arrive while this popup is still open.
  // Keep Copy and Fork, including the handlers owned by the site.
  window.addEventListener('lens-features-changed',()=>{
    for (const group of document.querySelectorAll('[data-lens-more]')) {
      const state=menus.get(group);
      if (!state) continue;
      state.detach?.();
      menus.delete(group);
      for (const item of group.querySelectorAll(':scope > [data-lens-option-chat]')) item.remove();
      group.removeAttribute('data-lens-menu-extended');
      group.removeAttribute('data-lens-more');
      if (state.detach) {
        group.style.marginTop=state.top;
        group.style.marginLeft=state.left;
      }
      if (state.id===current() && group.contains(state.copy)) extendMessage(group,state.trigger,state.copy);
    }
  });

  function extend(el) {
    if (!el.isConnected || el.closest('[data-lens-option-chat]')) return;
    const label = el.textContent.trim();
    if (!/^(?:copy(?: (?:message|text))?|(?:с)?копировать(?: (?:сообщение|текст))?)$/i.test(label)) return;
    const recent = lastTrigger?.id === current() && performance.now()-lastTrigger.time < 4000 ? lastTrigger.trigger : null;
    for (let depth=0;depth<4 && el?.parentElement;depth++,el=el.parentElement) {
      const group = el.parentElement;
      if (group.matches('body,#root,main,[data-lens-more]') || group.childElementCount > 25) return;
      const labels = [...group.children].filter(child=>child !== el).map(child=>child.textContent.trim().toLowerCase());
      if (!group.matches('[role=menu],[class*="_menuList_"],[class*="dropdown" i]') &&
          !labels.some(text=>/^(?:(?:branch|fork)\b|(?:ответвить|разветвить|ветка|создать (?:ветку|ответвление|ветвь|вилку))(?:\s|$))/.test(text))) continue;
      extendMessage(group,recent,el);
      return;
    }
  }
  const pinTargets = [message,preview,moreButton,'[class*="_messageNameContainer"]','textarea','[contenteditable=true]'].join(',');
  function scan(node) {
    if (node.nodeType !== 1 || !current()) return;
    if (node.matches(pinTargets) || node.querySelector(pinTargets)) schedulePins();
    if (node.matches(control+',span,div')) extend(node);
    for (const el of node.querySelectorAll(control+', [role=menu] span,[class*="menu" i] > div,[class*="dropdown" i] > div')) extend(el);
  }
  new MutationObserver(records=>{
    if (dialog.open && current() !== chat) dialog.close();
    if (!current()) return;
    for (const record of records) {
      if (record.type === 'attributes' || record.removedNodes.length && record.target.closest?.(message)) schedulePins();
      for (const node of record.addedNodes) {
        if (node.nodeType === 1) scan(node);
        else if (node.nodeType === 3 && node.parentElement) extend(node.parentElement);
      }
    }
  }).observe(document.body,{subtree:true,childList:true,attributeFilter:['data-message-id','data-chat-message-id','data-index','data-lens-id','contenteditable']});
  if (current()) scan(document.body);
  function installTrackers(create) {
    trackers = create({get,icon,open,dialog});
    window.addEventListener('lens-trackers-changed',()=>{
      if (dialog.open && page === 'trackers' && chat === current()) trackers.render('settings');
    });
  }
  function installAppearance(create) {
    appearance = create({get,dialog,icon});
  }
  return {search,settings,installTrackers,installAppearance};
})();
