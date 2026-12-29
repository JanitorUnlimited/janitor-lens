// Adapt JanitorAI's existing header in place. Keep its controls and React
// handlers intact, including mobile layouts and custom character styling.
(() => {
  const t = typeof lensT === 'function' ? lensT : key => key;
  const root = document.documentElement;
  const invoke = (name, args) => window.__TAURI__.core.invoke(name, args);
  const css = document.createElement('style');
  css.textContent = `
    :root {
      --lens-inset: 6px;
      --lens-bar: 48px;
      --lens-leading: calc(var(--lens-inset) + 146px);
    }
    :root[data-lens-inset] { --lens-inset: 84px; }

    /* Use the site's neutral scale so artwork, badges, message colors and
       the user's chosen font remain under the control of JanitorAI. */
    html[data-lens-theme=dark], html[data-lens-theme=dark] body {
      color-scheme: dark;
      --lens-surface:#212121; --lens-raised:#2f2f2f; --lens-field:#171717;
      --lens-line:#454545; --lens-text:#ececec; --lens-muted:#b4b4b4; --lens-accent:#d4bdff;
      --colour-grey-50:#fafafa; --colour-grey-100:#ececec; --colour-grey-200:#b4b4b4;
      --colour-grey-300:#999; --colour-grey-400:#767676; --colour-grey-450:#555;
      --colour-grey-500:#404040; --colour-grey-550:#212121; --colour-grey-600:#1d1d1d;
      --colour-grey-700:#191919; --colour-grey-800:#171717; --colour-grey-900:#141414;
      --chakra-colors-chakra-body-bg:#212121; --chakra-colors-chakra-body-text:#ececec;
      --chakra-colors-gray-700:#2f2f2f; --chakra-colors-gray-800:#212121;
      --chakra-colors-gray-900:#171717;
    }
    html[data-lens-theme=dark] :is(body,body > #root,body > #root > [class*="_wrapper_"],
      [class*="_chatLayoutContainer_"]) {
      background-color:var(--lens-surface) !important;
    }
    html[data-lens-theme=dark] :is([data-chat-header],.pp-top-bar,.pp-top-header,
      [class*="_panel_"]:has([aria-label="Close panel"],[aria-label="Закрыть панель"]),.chakra-modal__content) {
      background-color:var(--lens-field) !important;
      border-color:var(--lens-line) !important;
    }
    html[data-lens-theme=dark] :is(.pp-top-bar-app-menu-list,.chakra-menu__menu-list,
      .chakra-popover__content,.custom-select__menu,[class*="_chatInputInner_"],
      [class*="_chatLayoutContainer_"] [role=menu],.pp-top-bar-search-input-container) {
      background-color:var(--lens-raised) !important;
      border-color:var(--lens-line) !important;
    }
    html[data-lens-theme=dark] :is([class*="_docsSetupGroup_"],[class*="_docsZone_"]) {
      background-color:var(--lens-surface) !important;
    }
    html[data-lens-theme=dark] :is([class*="_chatInputInner_"],[class*="_panel_"]) :is(textarea,input,select) {
      color:var(--lens-text);
      caret-color:var(--lens-text);
    }
    html[data-lens-theme=dark] :is([class*="_customDividerText_"],[class*="_desktopBackBtn_"]) {
      color:var(--lens-text) !important;
    }

    /* When docked, the same navigation controls live in the local sidebar. */
    #lens-navigation, #lens-navigation > div {
      display:flex; align-items:center; gap:0; color:var(--lens-muted,#dadbe2);
    }
    #lens-navigation {
      position:absolute; z-index:3; left:var(--lens-inset); top:50%; transform:translateY(-50%);
    }
    #lens-navigation button {
      display:flex; align-items:center; justify-content:center;
      padding:0; width:32px; height:32px; appearance:none; cursor:pointer;
      color:inherit; background:transparent; border:none; border-radius:8px;
      line-height:1; user-select:none; -webkit-user-select:none;
    }
    #lens-navigation button:disabled { opacity:.32; cursor:default; }
    #lens-navigation button:enabled:hover { background:#ffffff12; color:var(--lens-text,#fff) }
    #lens-navigation button:enabled:active { background:#ffffff1c; }
    #lens-navigation button:focus-visible { outline:2px solid var(--lens-accent,#c3afff); outline-offset:-2px; }
    #lens-navigation svg {
      width:20px; height:20px; pointer-events:none; fill:none; stroke:currentColor;
      stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round;
    }
    #lens-navigation [data-action=toggle] { margin-right:6px; }
    #lens-navigation[data-dev] :is([data-action=toggle],[data-action=navigation]) { position:relative; }
    #lens-navigation[data-dev] :is([data-action=toggle],[data-action=navigation])::after {
      content:"DEV"; position:absolute; right:-3px; bottom:0; padding:2px 3px; border-radius:4px;
      font:700 8px/1 system-ui; letter-spacing:.03em; background:#c7acff; color:#28144f;
    }
    #lens-navigation [data-action=navigation] { display:none }
    @media(prefers-reduced-motion:no-preference) {
      #lens-navigation button { transition:background .14s ease, color .14s ease }
    }
    #lens-navigation button:first-child svg { width:22px; height:22px; stroke-width:1.65; }
    :root[data-lens-sidebar] { --lens-leading: 12px; }
    :root[data-lens-sidebar] :is(#lens-navigation,[data-lens-fallback]) { display:none !important; }
    :root[data-lens-navigation] [data-chat-header] [class*="_desktopBackBtn_"] { display:none !important; }
    .pp-top-bar, [data-chat-header] > [class*="_headerGrid_"] {
      box-sizing:border-box !important; padding-left:var(--lens-leading) !important;
    }
    .pp-top-bar { min-height:var(--lens-bar); }
    .pp-top-bar-outer, .pp-top-header { -webkit-user-select:none; user-select:none; }
    .pp-top-bar-inner { height:var(--lens-bar) !important; padding-right:16px !important; }
    .pp-top-bar-inner .profile-top-bar-search-wrapper { min-width:0; max-width:100%; }
    @media(min-width:730px) {
      .pp-top-bar-inner { grid-template-columns:minmax(max-content,1fr) minmax(160px,352px) minmax(max-content,1fr) !important; }
    }

    /* Keep the title centered in the space between both sets of controls. */
    [data-chat-header]:has(> [class*="_headerGrid_"]) {
      box-sizing:border-box !important; width:100% !important; min-height:0 !important;
      height:var(--lens-bar) !important; padding:0 !important; align-items:center !important;
      justify-content:center !important; -webkit-user-select:none; user-select:none;
      background-color:var(--lens-field,var(--colour-grey-550,#313338)) !important;
    }
    [data-chat-header] > [class*="_headerGrid_"] {
      width:100% !important; max-width:none !important; padding-right:14px !important;
      height:100%; align-items:center !important; margin:0 !important;
      grid-template-columns:max-content minmax(0,1fr) !important;
    }
    [data-chat-header] [class*="_menuWrapper_"] { justify-self:end; min-width:0; }
    [data-chat-header] > [class*="_customDivider_"] {
      position:absolute !important;
      inset:0 var(--lens-title-right,var(--lens-title-margin,175px)) 0 var(--lens-title-left,var(--lens-title-margin,175px)) !important;
      display:flex !important;
      margin:0 !important; padding:0 !important; height:100% !important; width:auto !important; min-width:0 !important;
      align-items:center; justify-content:center; pointer-events:none;
    }
    [data-chat-header] [class*="_customDividerLine_"] { display:none !important; }
    [data-chat-header] [class*="_customDividerText_"] {
      pointer-events:auto; white-space:nowrap; overflow:hidden; min-width:0;
      max-width:100%; text-overflow:ellipsis; font-size:15px; font-weight:550;
    }
    @media(max-width:620px) {
      [data-chat-header] > [class*="_headerGrid_"] { padding-right:6px !important; }
      [data-chat-header] [class*="_apiTag_"] { font-size:11px; }
      [data-chat-header] #lens-navigation button { width:30px }
      [data-chat-header] #lens-navigation [data-action=toggle] { margin-right:1px }
    }
    @media(pointer:coarse), (max-width:465px) {
      [data-chat-header] #lens-navigation button,
      [data-chat-header] [class*="_menuWrapper_"] button { min-height:44px; min-width:44px }
    }
    @media(max-width:465px), (pointer:coarse) and (max-width:600px) {
      [data-chat-header] [class*="_apiTag_"] { max-width:56px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
      [data-chat-header] > [class*="_headerGrid_"] { padding-left:calc(var(--lens-inset) + 46px) !important }
      [data-chat-header] #lens-navigation [data-action=navigation] { display:flex }
      [data-chat-header] #lens-navigation [aria-expanded=false] + div { display:none }
      [data-chat-header] #lens-navigation > div {
        position:absolute; left:0; top:calc(100% + 6px); padding:5px;
        background:var(--lens-surface,#303137); border:1px solid var(--lens-line,#50515b);
        box-shadow:0 10px 36px #0005; border-radius:14px;
      }
    }
    #lens-navigation [hidden] { display:none !important }
    [data-lens-fallback] {
      position:fixed; z-index:12; left:0; top:0; width:var(--lens-leading); height:var(--lens-bar);
      border-bottom-right-radius:14px; background:var(--lens-field,#313338);
    }
  `;
  document.head.append(css);

  const controls = document.createElement('div');
  controls.id = 'lens-navigation';
  if (typeof lensBuild!=='undefined' && lensBuild.dev) controls.dataset.dev='';
  controls.setAttribute('role','group');
  const buttons = new Map();
  function button(action, label, icon) {
    const node = document.createElement('button');
    node.type = 'button';
    node.dataset.action = action;
    buttons.set(node,label);
    node.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + icon + '</svg>';
    node.onclick = () => invoke('page_action',{action}).catch(refresh);
    controls.append(node);
    return node;
  }
  const sidebar = button('toggle','Show Sidebar',
    '<rect x="2.5" y="3.5" width="19" height="17" rx="3.5"/><path d="M9 4v16"/>');
  sidebar.setAttribute('aria-expanded','false');
  const back = button('back','Back','<path d="m15 5-7 7 7 7"/>');
  const forward = button('forward','Forward','<path d="m9 5 7 7-7 7"/>');
  const settings = button('settings','Lens Settings',
    '<path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>');
  settings.dataset.lensSettingsOpen = '';
  settings.setAttribute('aria-haspopup','dialog');
  settings.onclick = ()=>window.dispatchEvent(new Event('lens-show-settings'));
  forward.disabled = back.disabled = true;

  // The narrow header still offers both history directions and the sidebar.
  const links=document.createElement('div');
  links.append(sidebar,back,forward,settings);
  const navigation=button('navigation','Navigation',
    '<rect x="2.5" y="3.5" width="19" height="17" rx="3.5"/><path d="M9 4v16"/>');
  controls.append(links);
  function localize() {
    controls.setAttribute('aria-label',t('Navigation'));
    for (const [node,label] of buttons) {
      node.title = t(label);
      node.setAttribute('aria-label',node.title);
    }
  }
  localize();
  window.addEventListener('lens-locale',localize);
  const expanded=()=>navigation.getAttribute('aria-expanded')==='true';
  const collapse=()=>navigation.setAttribute('aria-expanded','false');
  collapse();
  navigation.onclick=()=>navigation.setAttribute('aria-expanded',String(!expanded()));
  links.addEventListener('click',collapse);
  controls.addEventListener('keydown',e=>{
    if (e.key!=='Escape' || !expanded()) return;
    e.stopPropagation();
    collapse();
    navigation.focus({preventScroll:true});
  });
  for (const event of ['pointerdown','focusin']) document.addEventListener(event,e=>{
    if (expanded() && !controls.contains(e.target)) collapse();
  },true);
  window.addEventListener('resize',collapse);
  window.addEventListener('lens-location',collapse);

  const fallback = document.createElement('div');
  fallback.setAttribute('data-lens-fallback','');
  let header, menu, chatBack;
  const chatAction = () => header?.querySelector('[class*="_desktopBackBtn_"]');
  // Continue opens a fresh WebView. With no history, the original Janitor
  // action still provides a way out of that conversation.
  window.addEventListener('lens-chat-back', () => chatAction()?.click());
  function centerTitle() {
    const place = typeof lensSceneBar === 'function' && lensSceneBar.place;
    if (!header?.matches('[data-chat-header]')) {
      if (place) place(null);
      settings.hidden = false;
      return;
    }
    let left = controls.getBoundingClientRect().right;
    let right = menu ? innerWidth-menu.getBoundingClientRect().left : 0;
    const bounds = place && place(header,left || 8,right || 8);
    settings.hidden = !!bounds;
    if (bounds) ({left,right}=bounds);
    const margin = Math.ceil(Math.max(left,right) + 10);
    header.style.setProperty('--lens-title-margin',margin+'px');
    // Keep centering while there is room. At minimum width let the title
    // use the actual gap between the two groups of buttons.
    const tight = 2*margin+(bounds?110:20)>innerWidth;
    header.style.setProperty('--lens-title-left',(tight ? left+5 : margin)+'px');
    header.style.setProperty('--lens-title-right',(tight ? right+5 : margin)+'px');
  }
  window.addEventListener('lens-scene-layout',centerTitle);
  const monitor = new ResizeObserver(centerTitle);
  function mount() {
    const target = header?.isConnected && header !== fallback ? header :
      document.querySelector('[data-chat-header], .pp-top-bar-outer, .pp-top-header') ||
      document.querySelector('.pp-top-bar')?.closest('header') || fallback;
    const nextMenu = target.querySelector('[class*="_menuWrapper_"]');
    if (header === target && controls.isConnected && menu === nextMenu && chatBack === chatAction()) return;
    if (header) header.removeAttribute('data-tauri-drag-region');
    monitor.disconnect();
    header = target;
    menu = nextMenu;
    chatBack = chatAction();
    if (header === fallback) document.body.append(fallback);
    else fallback.remove();
    header.setAttribute('data-tauri-drag-region','deep');
    if (controls.parentElement !== header) header.append(controls);
    if (menu) monitor.observe(menu);
    monitor.observe(controls);
    monitor.observe(header);
    refresh();
  }

  let version = 0;
  async function refresh() {
    const request = ++version;
    try {
      const state = await invoke('lens_interface',{chatBack:!!chatBack});
      if (request !== version) return;
      root.toggleAttribute('data-lens-inset',state.inset);
      root.toggleAttribute('data-lens-sidebar',state.sidebar);
      root.toggleAttribute('data-lens-navigation',true);
      back.disabled = !state.back;
      forward.disabled = !state.forward;
      if (root.dataset.lensTheme !== state.theme) {
        root.dataset.lensTheme = state.theme;
        window.dispatchEvent(new CustomEvent('lens-theme',{detail:state.theme}));
      }
      centerTitle();
    } catch { /* Leave the website usable during startup or suspension. */ }
  }

  new MutationObserver(mount).observe(document.body,{subtree:true,childList:true});
  mount();
  window.addEventListener('lens-layout',refresh);
  window.addEventListener('pageshow',refresh);
  // SPA transitions can change the native back-forward list without
  // replacing the header, changing the title, or reloading the document.
  let timer;
  let path = location.pathname;
  function scheduleRefresh() {
    if (path !== location.pathname) {
      path = location.pathname;
      window.dispatchEvent(new Event('lens-location'));
    }
    clearTimeout(timer);
    timer = setTimeout(refresh,50);
  }
  for (const event of ['resize','popstate','hashchange']) window.addEventListener(event,scheduleRefresh);
  for (const name of ['pushState','replaceState']) {
    const original = history[name];
    history[name] = function(...args) {
      const result = original.apply(this,args);
      scheduleRefresh();
      return result;
    };
  }
})();
