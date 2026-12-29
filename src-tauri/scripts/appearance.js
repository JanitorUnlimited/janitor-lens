// Keep the site's own Settings link, menu shortcuts and account actions intact.
(() => {
  const t = typeof lensT === 'function' ? lensT : (key, values) => key.replace(/\{(\w+)\}/g, (_,name) => values?.[name] ?? _);
  const menuSelector = '.pp-top-bar-app-menu-list[role="menu"]';
  const settingsSelector = 'a[role="menuitem"][href^="/"][href$="/profile-settings"]';
  const icon = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"
    fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
    <path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>
  </svg>`;

  // The two previews deliberately keep their own palettes when the theme changes.
  const preview = `<svg viewBox="0 0 168 96" class="preview" aria-hidden="true">
    <path fill="var(--bar)" d="M0 0h168v16H0z"/>
    <path stroke="var(--ink)" stroke-width="1.4" stroke-linecap="round" d="M9 6h7M9 9h5"/>
    <rect x="23" y="6" width="36" height="3.5" rx="1.75" fill="var(--ink)" opacity=".65"/>
    <circle cx="156" cy="8" r="4" fill="var(--tint)"/>
    <circle cx="17" cy="29" r="6.5" fill="var(--ink)" opacity=".38"/>
    <rect x="30" y="24" width="76" height="3" rx="1.5" fill="var(--ink)"/>
    <rect x="30" y="31" width="113" height="3" rx="1.5" fill="var(--ink)" opacity=".68"/>
    <circle cx="17" cy="50" r="6.5" fill="var(--tint)"/>
    <path d="M17 45.5Q17.6 49.4 21.5 50Q17.6 50.6 17 54.5Q16.4 50.6 12.5 50Q16.4 49.4 17 45.5" fill="var(--bar)"/>
    <g fill="var(--ink)">
      <rect x="30" y="45" width="90" height="3" rx="1.5"/>
      <rect x="30" y="52" width="107" height="3" rx="1.5" opacity=".68"/>
      <rect x="30" y="59" width="69" height="3" rx="1.5" opacity=".68"/>
    </g>
    <rect x="10" y="72" width="148" height="17" rx="8.5" fill="var(--field)"/>
    <path stroke="var(--ink)" stroke-linecap="round" d="M17 80.5h6m-3-3v6"/>
    <circle cx="149" cy="80.5" r="6" fill="var(--send)"/>
    <path d="M149 83v-5m-2.5 2.5 2.5-2.5 2.5 2.5" stroke="var(--bar)" fill="none"
      stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;

  lensAdvanced.installAppearance(({get,dialog,icon})=>{
    get('themes').innerHTML = `
      <style>
        #themes { padding-bottom:6px }
        #theme { margin-bottom:13px }
        .caption { display:flex; align-items:center; justify-content:space-between }
        [role=radiogroup] { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
        #themes label { position:relative; min-width:0; cursor:pointer; }
        #themes input { position:absolute; opacity:0; margin:0; right:12px; bottom:13px; width:14px; height:14px; cursor:pointer; }
        .card { display:block; padding:5px; border:1px solid var(--lens-line,#585a65); border-radius:13px;
          background:var(--lens-raised,#3a3b43); }
        #themes label:hover .card { border-color:var(--lens-muted,#bcbcca); }
        input:checked + .card { border-color:var(--lens-accent,#d4bdff); box-shadow:0 0 0 1px var(--lens-accent,#d4bdff); }
        .preview { display:block; width:100%; border-radius:8px; background:#313338; --bar:#25262d;
          --ink:#dedfeb; --tint:#d7afff; --bubble:#624c73; --field:#444650; --send:#ffa1e8; }
        input[value=dark] + .card .preview { background:#212121; --bar:#171717; --ink:#ececec;
          --tint:#e0e0e0; --bubble:#404040; --field:#303030; --send:#f2f2f2; }
        .caption { font-size:13px; font-weight:550; padding:10px 6px 5px; }
        .caption::after { content:''; width:14px; height:14px; border:1px solid var(--lens-muted,#aaaab8);
          border-radius:50%; box-sizing:border-box; }
        input:checked + .card .caption::after { border:4px solid var(--lens-accent,#d4bdff); }
        input:focus-visible + .card .caption::after { outline:1px solid currentColor; outline-offset:2px; }
        #tools h3:not(:first-child), #storage h3:not(:first-child) { margin-top:21px }
        #storage button:disabled, #tools button:disabled { opacity:.6; cursor:progress }
      </style>
          <h3 id="theme">Theme</h3>
          <div role="radiogroup" aria-labelledby="theme">
            <label><input type="radio" name="theme" value="original">
              <span class="card">${preview}<span class="caption">Original</span></span>
            </label>
            <label><input type="radio" name="theme" value="dark">
              <span class="card">${preview}<span class="caption">Dark</span></span>
            </label>
          </div>
    `;
    function route(id,label,description) {
      return `<button class="row route" id="${id}" type="button" aria-labelledby="${id}Label" aria-describedby="${id}Details">
        <span><span id="${id}Label">${label}</span><small id="${id}Details">${description}</small></span>${icon('right')}
      </button>`;
    }
    get('storage').innerHTML = `
      <h3>On this device</h3>
      ${route('cache','Saved files & story data','Manage local files, memory, trackers and settings by chat')}
      <div id="accountStorage"></div>
      <div id="sharedStorage">
        ${route('sharedLibrary','Reference Library','Manage references shared across all chats in this account')}
      </div>
      <div id="webStorage">
        <h3>This chat</h3>
        ${route('clearWeb','Clear web cache','Clear temporary search results and page text. Saved source lists stay available.')}
        <p id="cacheStatus" class="hint" role="status"></p>
      </div>`;
    const dev=typeof lensBuild!=='undefined' && lensBuild.dev;
    get('tools').innerHTML = `
      <div id="quickTools">
        <h3>This chat</h3>
        ${route('searchChat','Search chat','Find a message in loaded history')}
        ${route('openToolkit','Open Toolkit','Manage avatars, web search and link reading')}
      </div>
      <h3>Connection</h3>
      ${route('diagnostics','Lens tools',dev ? 'Connection details and image tests' : 'Connection status and browser proxy')}`;
    const themes = get('themes');
    const error = get('preferencesError');
    function report(message) {
      error.textContent = t(message);
      error.hidden = !message;
    }
    let busy = false;
    function sync(theme = document.documentElement.dataset.lensTheme) {
      const input = themes.querySelector(theme === 'dark' ? '[value=dark]' : '[value=original]');
      input.checked = true;
      return input;
    }
    window.addEventListener('lens-theme', event => sync(event.detail));
    themes.onchange = async event => {
      if (busy) return void sync();
      const theme = event.target.value;
      busy = true;
      report('');
      try {
        await window.__TAURI__.core.invoke('set_lens_theme', { theme });
      } catch {
        sync().focus();
        report('Could not change the theme. Try again.');
      } finally {
        busy = false;
      }
    };
    async function openWindow(button, command) {
      button.disabled = true;
      if (typeof lensFeedback!=='undefined') lensFeedback.busy(button,true);
      report('');
      try {
        if (command==='open_attachment_cache') {
          const preferences=new Set();
          try {
            for (const key of Object.keys(localStorage)) {
              const match=/^janitor-lens:(?:context:2|context-size|format|models:1:chat|illustrate:1):([a-zA-Z0-9_-]{1,128})$/.exec(key);
              if (match) preferences.add(match[1]);
            }
          } catch { /* The native catalog remains available without WebKit preferences. */ }
          await (typeof lensAccount!=='undefined' ? lensAccount.invoke : window.__TAURI__.core.invoke)(command,{preferences:[...preferences]});
        } else await window.__TAURI__.core.invoke(command);
        dialog.close();
      } catch {
        report(t('Could not open {name}. Try again.',{name:get(button.id+'Label').textContent}));
      } finally {
        if (typeof lensFeedback!=='undefined') lensFeedback.busy(button,false);
        button.disabled = false;
        if (dialog.open) button.focus();
      }
    }
    get('cache').onclick = event => openWindow(event.currentTarget, 'open_attachment_cache');
    get('sharedLibrary').onclick=e=>{
      if (e.isTrusted) lensIllustrationReferences.pick([],{manage:true}).catch(()=>report('Could not open the Reference Library.'));
    };
    get('diagnostics').onclick = event => openWindow(event.currentTarget, 'open_lens_tools');
    const toolkit = ()=>document.querySelector('[data-lens-toolkit]:not([hidden])');
    get('searchChat').onclick=()=>lensAdvanced.search();
    get('openToolkit').onclick = ()=>{
      const trigger = toolkit();
      if (!trigger) return report('Wait for the chat editor to load and try again.');
      dialog.close();
      trigger.click();
    };
    get('clearWeb').onclick = async e=>{
      const button = e.currentTarget;
      const chat = lensAttachmentChat()?.id;
      if (!chat) return;
      button.disabled = true;
      if (typeof lensFeedback!=='undefined') lensFeedback.busy(button,true);
      const status = get('cacheStatus');
      try {
        await lensWeb.clear(chat);
        if (chat===lensAttachmentChat()?.id) status.textContent=t('Web cache cleared.');
      } catch {
        if (chat===lensAttachmentChat()?.id) report('Could not clear the web cache. Try again.');
      } finally {
        button.disabled=false;
        if (typeof lensFeedback!=='undefined') lensFeedback.busy(button,false);
      }
    };
    let accountMounted = false;
    return (mode,chat)=>{
      if (mode==='storage' && !accountMounted && typeof lensAccount!=='undefined') {
        lensAccount.mount(get('accountStorage'));
        accountMounted=true;
      }
      get('cacheStatus').textContent = '';
      const enabled=key=>typeof lensFeatures==='undefined' || lensFeatures.on(key);
      get('webStorage').hidden = !chat || typeof lensWeb==='undefined';
      get('sharedStorage').hidden = typeof lensIllustrationReferences==='undefined';
      get('quickTools').hidden = !chat;
      get('openToolkit').hidden=!toolkit() || !(enabled('web') || enabled('avatars'));
      get('openToolkitDetails').textContent=t(enabled('web') && enabled('avatars') ?
        'Manage avatars, web search and link reading' : enabled('web') ? 'Manage web search and link reading' : 'Manage avatar references');
      if (mode==='appearance') return sync();
    };
  });

  function mount(menu) {
    const settings = [...menu.querySelectorAll(settingsSelector)].find(link =>
      /^(?:\/[a-z]{2})?\/profile-settings$/.test(link.getAttribute('href')));
    const existing = menu.querySelector('[data-lens-settings-item]');
    if (!settings) return existing?.remove();
    if (existing) {
      if (settings.nextElementSibling !== existing) settings.after(existing);
      return;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = settings.className;
    button.tabIndex = -1;
    button.dataset.lensSettingsItem = '';
    button.setAttribute('role', 'menuitem');
    button.setAttribute('aria-haspopup', 'dialog');
    button.innerHTML = icon + t('Lens Settings');
    settings.after(button);
    button.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      const trigger = document.getElementById(menu.getAttribute('aria-labelledby'))?.closest('.pp-top-bar-app-menu') ||
        document.querySelector('.pp-top-bar-app-menu[aria-expanded="true"]') || document.querySelector('.pp-top-bar-app-menu');
      if (trigger && trigger.getAttribute('aria-expanded') !== 'false') trigger.click();
      trigger?.focus({preventScroll:true});
      lensAdvanced.settings('appearance');
    };
  }

  // The site's menu only tracks its own items. Handle the two neighboring
  // arrow transitions here, leaving all other navigation to the site.
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const item = event.target.closest?.('[role="menuitem"]');
    const menu = item?.closest(menuSelector);
    if (!menu) return;
    const lens = menu.querySelector('[data-lens-settings-item]');
    if (!lens) return;
    if (item === lens && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      event.stopPropagation();
      return lens.click();
    }
    if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
    const items = [...menu.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"]):not(:disabled)')];
    const next = items[items.indexOf(item) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!next || (next !== lens && item !== lens)) return;
    event.preventDefault();
    event.stopPropagation();
    next.focus();
  }, true);

  function syncMenus() {
    document.querySelectorAll(menuSelector).forEach(mount);
  }
  window.addEventListener('lens-locale',()=>{
    for (const item of document.querySelectorAll('[data-lens-settings-item]')) item.lastChild.textContent=t('Lens Settings');
  });
  new MutationObserver(syncMenus).observe(document.body, { childList:true, subtree:true });
  syncMenus();
})();
