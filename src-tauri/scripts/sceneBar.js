// Header shortcuts are views of the current branch. They never write a new
// snapshot when the user switches chats, changes the display or scrolls.
function lensSceneBar({symbol,fieldIcon,tone,open,card}) {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const translateMarkup=tr.html || tr;
  const host = document.createElement('div');
  host.dataset.lensScene = '';
  const root = host.attachShadow({mode:'open'});
  const compass = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m16 8-2.8 5.2L8 16l2.8-5.2z"/></svg>';
  root.innerHTML = translateMarkup(`
    <style>
      :host { position:absolute; inset:0; z-index:2; pointer-events:none; color:var(--lens-text,#f0eff5);
        font:13px/1.45 system-ui,sans-serif; text-align:left; font-variant-numeric:tabular-nums }
      * { box-sizing:border-box }
      [hidden] { display:none !important }
      #leading, #shortcuts { position:absolute; top:50%; transform:translateY(-50%); gap:2px }
      #leading, #shortcuts, button, .detail, #heading { display:flex; align-items:center }
      #shortcuts:not(:empty)::after { content:''; margin:0 3px 0 6px; background:#ffffff22; width:1px; height:18px }
      button { pointer-events:auto; border:0; min-width:34px; min-height:34px; gap:5px; background:none;
        justify-content:center; border-radius:9px; padding:0 7px; color:inherit; cursor:pointer; font:inherit }
      button:hover, button[aria-expanded=true] { background:#ffffff12 }
      button:focus-visible { outline:2px solid var(--lens-accent,#cebaff); outline-offset:1px }
      svg { flex:none; pointer-events:none }
      #scene { gap:14px; justify-content:flex-start; color:var(--lens-muted,#c7c9d4); font-size:12px; font-weight:500 }
      #scene:hover { color:inherit }
      .detail { gap:5px; min-width:0 }
      .detail span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0 }
      .detail svg { width:15px; height:15px; color:var(--tone) }
      #scene:has(.detail)::after { content:''; flex:none; width:5px; height:5px; border:solid currentColor;
        border-width:0 1.5px 1.5px 0; transform:rotate(45deg); margin:-3px 1px 0 -5px; opacity:.72 }
      #shortcuts button, #leading button { font-size:12px; color:var(--lens-muted,#c7c9d4) }
      #shortcuts button:hover, #leading button:hover { color:var(--lens-text,#f0eff5) }
      button > svg { width:18px; height:18px }
      @media (prefers-reduced-motion:no-preference) {
        button { transition:background .14s ease, color .14s ease }
        #sheet { animation:reveal .16s ease-out }
        @keyframes reveal { from { opacity:0; transform:translateY(4px) } }
      }
      @media(pointer:coarse), (max-width:465px) {
        #shortcuts, #leading { gap:0 }
        button { min-width:44px; min-height:44px; padding:0 6px }
        #links button { min-height:46px }
        #shortcuts:not(:empty)::after { display:none }
      }
      #sheet { position:absolute; pointer-events:auto; top:calc(100% + 6px); width:min(340px,100vw - 24px);
        max-height:calc(100dvh - 72px); overflow:auto; overscroll-behavior:contain; padding:12px 15px 15px;
        border-radius:16px; border:1px solid var(--lens-line,#50515b); box-shadow:0 10px 40px #0005;
        background:var(--lens-surface,#303137); user-select:text; -webkit-user-select:text }
      #heading { gap:4px; overflow-wrap:anywhere }
      #title { flex:1; font-size:15px; font-weight:600 }
      #edit { color:var(--lens-accent,#d2baff); font-size:13px }
      #dismiss { color:var(--lens-muted,#c7c9d4); margin-right:-6px; font-size:18px }
      #people { display:flex; flex-wrap:wrap; gap:6px; padding-top:9px; overflow-wrap:anywhere }
      #people span { border-radius:9px; padding:5px 9px; background:var(--lens-raised,#41434b); max-width:100% }
      #people:empty, #extra:empty { display:none }
      #extra { margin:13px 0 0; color:var(--lens-muted,#c1c2ca); font-size:12px; overflow-wrap:anywhere }
      #links:not(:empty) { margin-top:7px; display:grid; gap:2px }
      #links button { width:100%; gap:10px; justify-content:flex-start; padding:8px 6px }
      #links button svg { color:var(--lens-muted,#c7c9d4) }
      #links button small { margin-left:auto; color:var(--lens-muted,#c7c9d4); font-size:12px }
      #links button::after { content:''; width:6px; height:6px; margin-inline:6px;
        border:solid var(--lens-muted,#c7c9d4); border-width:1.5px 1.5px 0 0; transform:rotate(45deg) }
      #shade { display:none }
      @media(max-width:465px) {
        #shade:has(+ #sheet:not([hidden])) { display:block; position:fixed; pointer-events:auto;
          inset:var(--lens-bar,48px) 0 0; background:#0006; touch-action:none }
        #sheet { position:fixed; inset:auto 8px max(8px,env(safe-area-inset-bottom)) 8px !important;
          width:auto; padding:7px 12px 12px; box-shadow:0 6px 28px #0007 }
      }
    </style>
    <div id="leading">
      <button id="scene" type="button" aria-label="Current scene" aria-controls="sheet" aria-haspopup="dialog" aria-expanded="false"></button>
    </div>
    <div id="shortcuts"></div>
    <div id="shade" aria-hidden="true"></div>
    <section id="sheet" hidden role="dialog" aria-labelledby="title" tabindex="-1">
      <div id="heading"><span id="title"></span><button type="button" id="edit">Edit</button>
        <button type="button" id="dismiss" aria-label="Close">×</button>
      </div>
      <div id="body"></div><div id="people"></div><p id="extra"></p><div id="links"></div>
    </section>`);
  const get = id=>root.getElementById(id);
  const scene=get('scene'), leading=get('leading'), shortcuts=get('shortcuts'), sheet=get('sheet');
  const label = (value)=>Array.isArray(value) ? value.join(', ') : value;
  const currentChat = ()=>lensAttachmentChat()?.id;
  const feature = key=>typeof lensFeatures==='undefined' || lensFeatures.on(key);
  let model, trigger, currentSection, previousView, folded=[];
  function close(restore=false) {
    if (!trigger) return;
    sheet.hidden = true;
    trigger.setAttribute('aria-expanded','false');
    if (restore) trigger.focus({preventScroll:true});
    get('body').replaceChildren();
    get('people').replaceChildren();
    get('links').replaceChildren();
    trigger = currentSection = null;
  }

  // Special trackers can supply a shortcut, a dedicated editor, or both.
  // Other built-in and custom fields use their normal icons and card styles.
  const sections = {
    inventory: {get title(){return tr('Inventory');},launch:()=>open('bag')},
    participants: {get title(){return tr('Participants');},count:value=>Array.isArray(value) ? value.length : null},
    memoryMap: {get title(){return tr('Memory map');},launch:button=>lensMemoryMap.open(button)},
    tasks: {get title(){return tr('Tasks');},launch:button=>lensMemoryTasks.open(button)},
    settings: {get title(){return tr('Lens Settings');},launch:()=>window.dispatchEvent(new Event('lens-show-settings'))}
  };
  function positionSheet() {
    if (!trigger) return;
    const rect=trigger.getBoundingClientRect();
    const x=rect.left-host.getBoundingClientRect().left;
    sheet.style.left = Math.max(12,Math.min(x,host.offsetWidth-sheet.offsetWidth-12))+'px';
  }
  function show(button,section) {
    const active = trigger === button;
    close();
    if (active || !model || model.chat !== currentChat()) return;
    const type = sections[section];
    if (type?.launch) return type.launch(button);
    trigger = button;
    currentSection = section;
    trigger.setAttribute('aria-expanded','true');
    sheet.hidden = false;
    const {row,values,fields} = model;
    get('title').textContent = type?.title || scene.title;
    get('edit').hidden = !row;
    const extra = get('extra');
    extra.textContent = '';
    if (section === 'participants') {
      const people = values.participants;
      if (!people?.length) extra.textContent = tr('No participants recorded yet.');
      for (const name of people || []) {
        const person = document.createElement('span');
        person.textContent = name;
        get('people').append(person);
      }
    } else {
      const display = fields.filter(f=>!sections[f.id]);
      const snapshot = Object.fromEntries(display.map(f=>[f.id,label(values[f.id]) || '—']));
      if (display.length) get('body').append(card(display,snapshot,'expanded'));
      for (const id of folded) get('links').append(shortcut(id,true));
    }
    positionSheet();
    sheet.focus({preventScroll:true});
  }
  get('edit').onclick = ()=>{
    const row = model?.row;
    close();
    if (row && lensHistory.list().includes(row)) open('values',row);
  };
  get('dismiss').onclick = ()=>close(true);
  get('shade').onclick = ()=>close(true);
  scene.onclick = ()=>show(scene,'scene');
  // The host sits over the draggable title bar. Only actual controls receive events.
  root.addEventListener('mousedown',e=>e.stopPropagation());
  root.addEventListener('keydown',e=>{
    if (e.key==='Escape' && trigger) {
      e.stopPropagation();
      e.preventDefault();
      close(true);
    }
  });
  document.addEventListener('pointerdown',e=>{ if (!e.composedPath().includes(host)) close(); },true);
  document.addEventListener('focusin',e=>{ if (!e.composedPath().includes(host)) close(); });
  window.addEventListener('lens-search-chat',()=>close());

  function collect() {
    const chat = currentChat();
    if (!chat) return;
    const settings = lensTrackers.settings();
    const fields = settings.enabled && feature('trackers') ? settings.fields.filter(f=>f.enabled &&
      (f.type!=='inventory' || feature('inventory'))) : [];
    // Manual memories are independent of tracker settings and message history.
    if (!fields.length) return {chat,fields,values:{},bar:false};
    const rows = lensHistory.list();
    const row = rows.findLast(r=>!lensTrackers.replacing(r));
    const values = {};
    const missing = new Set(fields.filter(f=>f.id!=='inventory').map(f=>f.id));
    for (let i=rows.length-1;i>=0 && missing.size;i--) {
      if (lensTrackers.replacing(rows[i])) continue;
      const data = lensTrackers.values(rows[i]);
      if (!data) continue;
      for (const id of missing) if (data[id] != null) {
        values[id] = data[id];
        missing.delete(id);
      }
    }
    const opening = lensTrackers.opening?.();
    for (const f of fields) if (missing.has(f.id)) {
      const value = lensScenePrompt.value(f,opening?.[f.id] ?? (f.initial || undefined));
      if (value !== undefined) values[f.id] = value;
    }
    return {chat,fields,values,row,bar:settings.display==='bar'};
  }
  function shortcut(id,inSheet=false) {
    const item=sections[id], button=document.createElement('button');
    button.type='button';
    button.id=id;
    if (id==='settings') button.dataset.lensSettingsOpen='';
    button.innerHTML=id==='tasks'?lensMapView.icon('tasks'):symbol(id);
    button.title=item.title;
    button.setAttribute('aria-label',item.title);
    button.setAttribute('aria-haspopup','dialog');
    if (inSheet) button.append(item.title);
    if (!item.launch) {
      button.setAttribute('aria-expanded','false');
      button.setAttribute('aria-controls','sheet');
    }
    const count=(model.bar || inSheet) ? item.count?.(model.values[id]) : null;
    if (inSheet) {
      const hint=document.createElement('small');
      hint.textContent=count ?? '';
      button.append(hint);
    } else if (count!=null) button.append(String(count));
    button.onclick=()=>{
      // Keep a stable return target when a sheet action removes its own button.
      if (inSheet) close();
      show(inSheet?scene:button,id);
    };
    return button;
  }

  function draw(specials,memory,iconsOnly) {
    const {fields,values,bar} = model;
    scene.hidden = !folded.length && fields.every(f=>sections[f.id]);
    scene.replaceChildren();
    const primary = fields.filter(f=>['datetime','location'].includes(f.id) && values[f.id]);
    if (bar && !iconsOnly && primary.length) {
      for (const f of primary) {
        const detail = document.createElement('span');
        detail.className = 'detail';
        detail.style.setProperty('--tone',tone(f));
        detail.innerHTML = fieldIcon(f)+'<span></span>';
        detail.lastElementChild.textContent = label(values[f.id]);
        scene.append(detail);
      }
    } else scene.innerHTML = compass;
    scene.title = fields.length ? tr('Current scene') : tr('Story tools');
    scene.setAttribute('aria-label',scene.title);
    leading.replaceChildren(scene);
    for (const id of specials) leading.append(shortcut(id));
    shortcuts.replaceChildren();
    for (const id of [...memory,'settings']) shortcuts.append(shortcut(id));
  }

  // chrome.js supplies actual control bounds after a sidebar or title change.
  // Return the occupied widths so the title never covers a shortcut.
  lensSceneBar.place = (header,left,right)=>{
    if (!header || !model || !header.querySelector('[class*="_headerGrid_"]')) {
      close();
      host.remove();
      previousView = null;
      return;
    }
    if (host.parentNode!==header) header.append(host);
    const space = innerWidth-left-right;
    const touch=matchMedia('(pointer:coarse), (max-width:465px)').matches;
    const step=touch?44:36;
    const specials=['participants','inventory'].filter(id=>model.fields.some(f=>f.id===id));
    const memory=[];
    if (feature('memory')) {
      if (typeof lensMemoryTasks!=='undefined') memory.push('tasks');
      if (typeof lensMemoryMap!=='undefined') memory.push('memoryMap');
    }
    // Keep Lens Settings visible. Put the secondary actions in the compass
    // when their touch targets would squeeze out the title or native menu.
    const compact = innerWidth<600 || space < (2+memory.length+specials.length)*step+164;
    folded=compact ? specials.splice(0) : [];
    if (space < (2+memory.length)*step+117) folded.push(...memory.splice(0));
    const room = Math.floor(innerWidth/2-left-95-specials.length*step);
    const iconsOnly = compact || room<138;
    const view = JSON.stringify([specials,memory,folded,iconsOnly,model.bar,model.fields,model.values,model.row?.id]);
    if (view!==previousView) {
      previousView=view;
      const keep = currentSection, focus=root.activeElement?.id;
      close();
      draw(specials,memory,iconsOnly);
      if (keep && get(keep) && !get(keep).hidden) show(get(keep),keep);
      else if (focus) (get(focus) || scene).focus({preventScroll:true});
    }
    leading.style.left=(left+4)+'px';
    scene.style.maxWidth=Math.max(34,Math.min(295,room))+'px';
    shortcuts.style.right=(right+4)+'px';
    positionSheet();
    return {left:left+leading.offsetWidth+4,right:right+shortcuts.offsetWidth+4};
  };
  function refresh() {
    const data=collect();
    if (data?.chat!==model?.chat) close();
    model = data;
    window.dispatchEvent(new Event('lens-scene-layout'));
  }
  for (const event of ['lens-trackers-changed','lens-tracker-visibility','lens-history-changed','lens-location','lens-features-changed']) {
    window.addEventListener(event,refresh);
  }
  window.addEventListener('lens-locale',()=>{
    get('edit').textContent=tr('Edit');
    get('dismiss').setAttribute('aria-label',tr('Close'));
    previousView=null;
    refresh();
  });
  refresh();
}
