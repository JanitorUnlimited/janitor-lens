// Render Lens controls in its own shadow tree. A message card has a separate
// shadow root so its values never become part of the message's textContent.
lensAdvanced.installTrackers(({get,icon,open,dialog})=>{
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const translateMarkup=tr.html || tr;
  const panel = get('tracking');
  const style = document.createElement('style');
  style.textContent = `
    #tracking { overflow-wrap:anywhere }
    #tracking .scene { margin-top:-6px }
    #tracking #trackingOptions { border-top:1px solid var(--line); margin-top:14px; padding-top:4px }
    #tracking #hiddenHelp { margin:0 0 10px }
    #trackerFields { padding-top:8px; margin-top:14px; border-top:1px solid var(--line) }
    #tracking .title { gap:9px; font-weight:600 }
    #tracking .title svg { flex:none; color:var(--accent) }
    #tracking .title span { flex:1 }
    #tracking .title + .hint { margin:0 0 8px }
    #storyHelp { margin:0 0 8px }
    #tracking :disabled { opacity:.55; cursor:default }
    #tracking button:disabled:hover { background:none }
    #trackerFields .row { padding:1px 0; gap:16px }
    #trackerFields button { margin-left:-7px; padding:8px 7px; text-align:left; min-width:0 }
    #trackerFields button span { flex:1 }
    #trackerFields svg:first-child { color:var(--tone) }
    #trackerFields svg:last-child { width:15px }
    #addTracker { color:var(--accent); margin:4px -7px -5px; padding:7px; gap:8px }
    #addTracker svg { color:inherit }
    #tracking form { display:grid; gap:13px }
    #tracking form label { display:grid; gap:5px; min-width:0; font-size:13px; color:var(--dim) }
    #tracking form :is(input,textarea,select) { width:100%; min-width:0; margin:0; font:14px/1.45 system-ui;
      padding:8px 10px; background:var(--lens-field,#25262c); color:var(--lens-text,#f4f3fa);
      border:1px solid var(--line); border-radius:9px }
    #tracking form :is(input,textarea) { cursor:text }
    #tracking form select { height:39px }
    #tracking form textarea { resize:vertical; min-height:64px }
    #tracking form input[type=color] { cursor:pointer; height:39px; padding:3px 5px }
    #tracking .pair { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px }
    #tracking .save { display:flex; justify-content:flex-end; gap:8px; margin:4px 0 0 }
    #tracking .save button { border-radius:9px; padding:8px 14px; font-weight:550 }
    #tracking button[type=submit] { background:var(--accent); color:#201a27 }
    #tracking button[type=submit]:hover { filter:brightness(1.09) }
    #deleteTracker { margin:0 auto 0 -9px; color:#ffabab }
    #tracking [role=alert] { color:#ffabab; margin:10px 0 0; font-size:13px }
    #tracking [role=alert]:empty { display:none }
    #trackerValues .hint { margin:0 }
    #trackerValues .row { margin-top:-4px; margin-bottom:-4px }
    #trackerValues .row svg:first-child { color:var(--tone) }
    #trackerValues .warning { color:#ffb5a5 }
    #storyChanges { padding:10px 12px; border:1px solid var(--line); border-radius:10px; font-size:13px }
    #storyChanges ul { margin:0; padding-left:16px }
    #storyChanges li + li { margin-top:4px }
    #storyChanges li::marker { color:var(--accent) }
    @media(pointer:coarse), (max-width:465px) {
      #tracking form :is(input,textarea,select) { font-size:16px }
      #tracking button, #tracking select, #tracking .row { min-height:44px }
      #trackerFields input[type=checkbox]::before { content:''; position:absolute; inset:-12px -6px }
    }
    @media(max-width:400px) {
      #tracking .pair { grid-template-columns:minmax(0,1fr) }
      #tracking .save { flex-wrap:wrap }
      #tracking select { min-width:0 }
    }
  `;
  dialog.getRootNode().append(style);

  const shapes = {
    settings:'M3 7h3m6 0h9M3 17h9m6 0h3 M12 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M18 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    datetime:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
    location:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    number:'M10 3 6 21M18 3l-4 18M4 9h17M3 15h17',
    range:'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2M6 10v4m4-4v4m4-4v4',
    participants:'M15 20v-1a6 6 0 0 0-12 0v1M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4a3.5 3.5 0 0 1 0 7M17 14a5 5 0 0 1 4 5v1',
    memoryMap:'M15 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M10.6 7.6l-4.2 7.8M13.4 7.6l4.2 7.8M8 18h8',
    inventory:'M5 10a7 7 0 0 1 14 0v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM9 4V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1M8 21v-6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v6M10 9h4',
    list:'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11',
    text:'M4 7V4h16v3M12 4v16M8 20h8',
    add:'M5 12h14M12 5v14',
  };
  const symbol = key => `<svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${shapes[key] || shapes.text}"/></svg>`;
  const displayName = field=>lensTrackers.displayName?.(field) ?? field.name;
  const fieldIcon = f=>symbol(['location','participants'].includes(f.id) ? f.id : f.type);
  const tone = f => /^#[0-9a-f]{6}$/i.test(f.color) ? f.color : '#c5a9ff';
  const chat = ()=>lensAttachmentChat()?.id;
  const feature = key=>typeof lensFeatures==='undefined' || lensFeatures.on(key);
  const activeFields = settings=>settings.enabled && feature('trackers') ?
    settings.fields.filter(f=>f.enabled && (f.type!=='inventory'||feature('inventory'))) : [];
  let active;

  async function save(action,done,revert,busy=panel.querySelector('button[type=submit]')) {
    if (!active || active !== chat()) return dialog.close();
    const view = panel.firstElementChild;
    const controls = [...panel.querySelectorAll('button:enabled,input:enabled,select:enabled,textarea:enabled')];
    controls.forEach(el=>el.disabled=true);
    if (typeof lensFeedback!=='undefined') lensFeedback.busy(busy,true);
    try {
      await action();
      if (view.isConnected && dialog.open && chat() === active) done();
    } catch (error) {
      if (!view.isConnected) return;
      controls.forEach(el=>el.disabled=false);
      revert?.();
      panel.querySelector('[role=alert]').textContent = error.message ? lensInventory.describeError(error.message) : tr('Could not save tracker changes.');
    } finally {
      if (typeof lensFeedback!=='undefined') lensFeedback.busy(busy,false);
    }
  }

  const inventory = lensInventoryUI({get,icon,open,dialog,symbol,save});
  let draft;
  dialog.addEventListener('close',()=>draft=null);

  function section(settings) {
    panel.innerHTML = translateMarkup(`
      <div class="scene">
        <label class="row title">${icon('trackers')}<span>Scene Tracking</span>
          <input id="trackingEnabled" type="checkbox">
        </label>
        <p class="hint">Lens saves trackers locally and shares relevant details with your model.</p>
        <div id="trackingOptions" hidden>
          <label class="row"><span>Display</span>
            <select id="trackingDisplay">
              <option value="bar">Scene bar</option>
              <option value="hidden">Hidden</option>
              <option value="compact">Compact per message</option>
              <option value="expanded">Expanded</option>
              <option value="latest">Latest only</option>
            </select>
          </label>
          <p class="hint" id="hiddenHelp">Use … → Scene details on a message to see or edit its trackers.</p>
          <label class="row"><span>Story updates</span>
            <input id="storyUpdates" type="checkbox" aria-describedby="storyHelp">
          </label>
          <p class="hint" id="storyHelp">Let the model see and update relevant open tasks and relationships as it replies. Edit them in Tasks or Memory map. “Only me” notes stay local.</p>
          <div id="trackerFields"></div>
          <button type="button" id="addTracker">${symbol('add')}Add tracker</button>
        </div>
      </div>`);
    get('trackingEnabled').checked = settings.enabled;
    get('trackingOptions').hidden = !settings.enabled;
    const change = (input,apply) => {
      input.onchange = ()=>{
        const next = lensTrackers.settings();
        apply(next);
        const refresh = ()=>render('settings');
        save(()=>lensTrackers.configure(next),refresh,refresh,input.closest('.row').querySelector('span'));
      };
    };
    change(get('trackingEnabled'),s=>s.enabled=get('trackingEnabled').checked);
    if (!settings.enabled) return;
    if (feature('memory')) {
      get('storyUpdates').checked = settings.story === true;
      change(get('storyUpdates'),s=>s.story=get('storyUpdates').checked);
    } else {
      get('storyUpdates').closest('label').remove();
      get('storyHelp').remove();
    }
    get('trackingDisplay').value = settings.display;
    if (settings.display === 'bar') get('hiddenHelp').textContent =
      tr('Open the scene in the header for current values. Use … → Scene details on earlier messages.');
    else if (settings.display!=='hidden') get('hiddenHelp').textContent =
      tr('Select the trackers below a message to edit its scene details.');
    change(get('trackingDisplay'),s=>s.display=get('trackingDisplay').value);
    for (const f of settings.fields) {
      if (f.type==='inventory' && !feature('inventory')) continue;
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = `<button type="button">${fieldIcon(f)}<span></span>${icon('right')}</button><input type="checkbox">`;
      const button = row.querySelector('button');
      button.style.setProperty('--tone',tone(f));
      button.dataset.field = f.id;
      button.querySelector('span').textContent = displayName(f);
      button.onclick = ()=>f.type === 'inventory' ? open('inventory') : open('tracker',f);
      const toggle = row.querySelector('input');
      toggle.setAttribute('aria-label',displayName(f));
      toggle.checked = f.enabled;
      change(toggle,s=>s.fields.find(field=>field.id === f.id).enabled=toggle.checked);
      get('trackerFields').append(row);
    }
    get('addTracker').disabled = settings.fields.length >= 14;
    get('addTracker').onclick = ()=>open('tracker');
  }

  // Story dates may use fictional calendars or only a time of day.
  function valueType(input,field) {
    const numeric = ['number','range'].includes(field.type);
    input.type = numeric ? 'number' : 'text';
    input.step = 'any';
    input.maxLength = field.type === 'list' ? 1582 : 160;
    input.min = field.type === 'range' ? field.min : '';
    input.max = field.type === 'range' ? field.max : '';
  }

  function editor(original) {
    const field = original || {
      id:'t_'+crypto.randomUUID().replaceAll('-','').slice(0,12), name:'', prompt:'', enabled:true,
      type:'text', initial:'', min:0, max:100, style:'plain', color:'#c5a9ff',
    };
    panel.innerHTML = translateMarkup(`
      <form id="trackerEditor" autocomplete="off">
        <label>Name<input name="name" required maxlength="48" placeholder="Health"></label>
        <label>Instructions<textarea name="prompt" required maxlength="500" rows="3"
          placeholder="Describe what the model should track and when it should change."></textarea></label>
        <div class="pair">
          <label>Type<select name="type">
            <option value="text">Text</option><option value="datetime">Date &amp; Time</option>
            <option value="number">Number</option><option value="range">Range</option>
            <option value="list">List</option>
          </select></label>
          <label>Initial value<input name="initial" placeholder="Optional"></label>
        </div>
        <p class="hint" id="listHelp" hidden>Separate entries with commas. Up to 24 entries of 64 characters each.</p>
        <div class="pair" id="trackerRange">
          <label>Minimum<input type="number" step="any" name="min" required></label>
          <label>Maximum<input type="number" step="any" name="max" required></label>
        </div>
        <div class="pair">
          <label>Style<select name="style">
            <option value="plain">Plain</option><option value="badge">Badge</option>
            <option value="bar">Progress bar</option>
          </select></label>
          <label>Color<input type="color" name="color"></label>
        </div>
        <div class="save">
          <button type="button" id="deleteTracker">Delete tracker</button>
          <button type="submit" id="saveTracker">Save tracker</button>
        </div>
      </form>`);
    const form = get('trackerEditor');
    const {name,prompt,type,initial,min,max,style,color} = form.elements;
    for (const el of [name,prompt,type,initial,min,max,style,color]) el.value = field[el.name];
    const initialName = displayName(field);
    name.value = initialName;
    type.disabled = field.id === 'participants';
    function sync() {
      const range = type.value === 'range';
      get('listHelp').hidden = type.value !== 'list';
      initial.placeholder = type.value === 'list' ? tr('Alice, Bob') : tr('Optional');
      get('trackerRange').hidden = !range;
      min.disabled = max.disabled = !range;
      style.querySelector('[value=bar]').hidden = !range;
      if (!range && style.value === 'bar') style.value = 'plain';
      valueType(initial,{type:type.value,min:min.value,max:max.value});
      max.setCustomValidity(range && min.valueAsNumber >= max.valueAsNumber ? tr('Enter a maximum above the minimum.') : '');
    }
    sync();
    type.onchange = ()=>{
      if (type.value === 'range' && style.value === 'plain') style.value = 'bar';
      sync();
    };
    min.oninput = max.oninput = sync;
    const remove = get('deleteTracker');
    remove.hidden = !original || field.id === 'participants';
    remove.onclick = ()=>{
      if (!remove.dataset.confirm) {
        remove.dataset.confirm = 'yes';
        remove.textContent = tr('Confirm delete');
        panel.querySelector('[role=alert]').textContent = tr('Deleting this tracker removes its saved values throughout this chat.');
        return;
      }
      const settings = lensTrackers.settings();
      settings.fields = settings.fields.filter(f=>f.id !== field.id);
      save(()=>lensTrackers.configure(settings),()=>open(),null,remove);
    };
    form.onsubmit = e=>{
      e.preventDefault();
      const settings = lensTrackers.settings();
      const updated = {...field,name:name.value.trim()===initialName ? field.name : name.value.trim(),prompt:prompt.value.trim(),type:type.value,
        initial:initial.value.trim(),min:min.disabled ? 0 : min.valueAsNumber,max:max.disabled ? 100 : max.valueAsNumber,
        color:color.value,style:style.value};
      if (original) settings.fields = settings.fields.map(f=>f.id===field.id ? updated : f);
      else settings.fields.push(updated);
      save(()=>lensTrackers.configure(settings),()=>open());
    };
  }

  function messageEditor(row,settings) {
    const values = lensTrackers.values(row);
    panel.innerHTML = `<form id="trackerValues" autocomplete="off"><p class="hint"></p></form>`;
    const form = get('trackerValues');
    form.firstElementChild.textContent = values ? tr('Changes apply to this message in Lens.') :
      tr('No saved details for this message. Add them here to set the scene.');
    const changes = feature('memory') && lensTrackers.storyChanges?.(row) || [];
    if (changes.length) {
      form.insertAdjacentHTML('beforeend',translateMarkup(`<div id="storyChanges"><h3>Story updates</h3><ul></ul></div>`));
      const list = get('storyChanges').querySelector('ul');
      for (const change of changes) {
        const item = document.createElement('li');
        item.textContent = change;
        list.append(item);
      }
    }
    const fields = activeFields(settings);
    if (!fields.length) {
      form.firstElementChild.textContent = changes.length ? tr('Make corrections in Tasks or Memory map.') :
        settings.story ? tr('No story updates for this message.') : tr('Enable a tracker in Lens Settings → Trackers first.');
      return;
    }
    for (const field of fields) {
      if (field.type === 'inventory') {
        inventory.message(form,row,field,()=>draft={row,values:new FormData(form)});
        continue;
      }
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.name = field.id;
      valueType(input,field);
      input.placeholder = field.type === 'list' ? tr('Separate entries with commas') :
        field.type === 'range' ? field.min+' – '+field.max : tr('Unknown');
      const value = draft?.row === row ? draft.values.get(field.id) : values?.[field.id];
      input.value = Array.isArray(value) ? value.join(', ') : value ?? '';
      label.append(displayName(field),input);
      form.append(label);
    }
    if (!form.querySelector('input')) return;
    form.insertAdjacentHTML('beforeend',translateMarkup(`<div class="save"><button type="submit" id="saveValues">Save changes</button></div>`));
    form.onsubmit = e=>{
      e.preventDefault();
      const next = Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,value.trim()]));
      save(()=>lensTrackers.update(row,next),()=>dialog.close());
    };
  }

  function render(mode,row) {
    active = chat();
    const settings = lensTrackers.settings();
    if (mode === 'settings') section(settings);
    if (mode === 'tracker') editor(row);
    if (mode === 'values') messageEditor(row,settings);
    if (mode === 'inventory' || mode === 'bag') {
      if (mode === 'bag') get('symbol').innerHTML = symbol('inventory');
      inventory.manager(settings.fields.find(f=>f.id === 'inventory'),row,mode);
    }
    else draft = null;
    const feedback = document.createElement('p');
    feedback.setAttribute('role','alert');
    panel.append(feedback);
  }

  const cardStyle = `
    :host { display:block; margin:10px 0 4px; font:13px/1.45 system-ui,sans-serif;
      color:var(--lens-muted,#c1c2ca); overflow-wrap:anywhere; text-align:left }
    :host([role=button]) { border-radius:11px; cursor:pointer; padding-block:4px }
    :host([role=button]:hover) { color:var(--lens-text,#f4f3fa) }
    :host([role=button]:focus-visible) { outline:2px solid var(--lens-accent,#d4bdff); outline-offset:3px }
    @media(pointer:coarse), (max-width:465px) {
      :host([role=button]) { min-height:44px; display:grid; align-items:center }
    }
    @media(prefers-reduced-motion:no-preference) { :host([role=button]) { transition:color .14s } }
    .compact { display:flex; flex-wrap:wrap; gap:6px 16px }
    .expanded { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));
      gap:12px 18px; padding:12px 14px; border:1px solid var(--lens-line,#ffffff21);
      background:var(--lens-field,#10101830); border-radius:12px }
    .field { min-width:0; max-width:100%; display:flex; align-items:center; gap:6px; flex-wrap:wrap }
    svg { color:var(--tone); width:15px; height:15px; flex:none }
    .field strong { font-weight:500; font-variant-numeric:tabular-nums; max-width:100% }
    .expanded strong { margin-left:auto; color:var(--lens-text,#f4f3fa) }
    .field.inventory { grid-column:1/-1 }
    .field.inventory strong { white-space:pre-line }
    .field.badge strong { background:color-mix(in srgb,var(--tone) 15%,transparent);
      color:color-mix(in srgb,var(--tone) 65%,white); padding:1px 7px; border-radius:6px }
    .meter { background:#ffffff20; border-radius:4px; overflow:hidden; height:5px; width:100% }
    .compact .meter { width:52px }
    .meter div { height:100%; background:var(--tone) }
  `;
  function card(fields,values,mode) {
    const host = document.createElement('div');
    host.dataset.lensTrackerCard = mode;
    host.setAttribute('role','group');
    host.setAttribute('aria-label',tr('Scene trackers'));
    const root = host.attachShadow({mode:'open'});
    const layout = document.createElement('div');
    layout.className = mode === 'compact' ? 'compact' : 'expanded';
    for (const field of fields) {
      const value = values[field.id];
      if (value == null || value === '') continue;
      const line = document.createElement('div');
      line.className = 'field ' + field.style + (field.type === 'inventory' ? ' inventory' : '');
      line.style.setProperty('--tone',tone(field));
      line.innerHTML = fieldIcon(field);
      const name = document.createElement('span');
      name.textContent = displayName(field);
      const detail = document.createElement('strong');
      detail.textContent = value;
      line.append(name,detail);
      if (field.type === 'range' && field.style === 'bar' && field.min < field.max && Number.isFinite(Number(value))) {
        const meter = document.createElement('div');
        meter.className = 'meter';
        const fill = document.createElement('div');
        const percent = 100 * (value-field.min) / (field.max-field.min);
        fill.style.width = Math.min(100,Math.max(0,percent)) + '%';
        detail.textContent += ' / ' + field.max;
        meter.append(fill);
        line.append(meter);
      }
      layout.append(line);
    }
    const style = document.createElement('style');
    style.textContent = cardStyle;
    root.append(style,layout);
    return host;
  }

  if (typeof lensSceneBar === 'function') lensSceneBar({symbol,fieldIcon,tone,open,card});

  const message = lensHistory.messageSelector;
  const cardSelector = '[data-lens-tracker-card]';
  const fingerprints = new WeakMap();
  const observer = new MutationObserver(records=>{
    for (const record of records) {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (record.type === 'attributes' || target?.closest(message) ||
          [...record.addedNodes].some(el=>el.matches?.(message) || el.querySelector?.(message))) {
        schedule();
        break;
      }
    }
  });
  function refreshCards() {
    observer.disconnect();
    const settings = lensTrackers.settings();
    const fields = activeFields(settings);
    if (!chat() || !settings.enabled || ['hidden','bar'].includes(settings.display) || !fields.length) {
      for (const el of document.querySelectorAll(cardSelector)) el.remove();
      return;
    }
    function displayValues(row) {
      const values = lensTrackers.values(row);
      if (!values) return null;
      const output = {};
      for (const field of fields) {
        const value = values[field.id];
        const display = field.type === 'inventory' ? inventory.display(value) :
          Array.isArray(value) ? value.join(', ') : value;
        if (display != null && display !== '') output[field.id] = display;
      }
      return Object.keys(output).length ? output : null;
    }
    const layout = JSON.stringify([settings.display,fields.map(({id,type,name,style,color,min,max})=>[id,type,name,style,color,min,max])]);
    const latest = settings.display === 'latest';
    const last = latest && lensHistory.list().findLast(displayValues);
    for (const wrapper of document.querySelectorAll(message)) {
      const previous = wrapper.querySelector(cardSelector);
      const row = lensHistory.identify(wrapper)?.row;
      const values = row && (!latest || row.id === last?.id) && !lensTrackers.replacing(row) && displayValues(row);
      if (!values || wrapper.querySelector('textarea,[contenteditable=true]')) {
        previous?.remove();
        continue;
      }
      const key = layout + JSON.stringify([row.id,values]);
      if (previous && fingerprints.get(previous) === key) continue;
      previous?.remove();
      const host = card(fields,values,settings.display);
      host.tabIndex=0;
      host.setAttribute('role','button');
      host.setAttribute('aria-haspopup','dialog');
      host.setAttribute('aria-label',tr('Scene details · ')+fields.filter(f=>Object.hasOwn(values,f.id))
        .map(f=>displayName(f)+' '+values[f.id]).join(', '));
      host.title=tr('Scene details');
      host.onclick=e=>{
        e.stopPropagation();
        const current=lensHistory.identify(host)?.row;
        if (current?.id===row.id && !lensTrackers.replacing(current) && feature('trackers')) open('values',current);
      };
      host.onkeydown=e=>{
        if (e.key!=='Enter' && e.key!==' ') return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) host.click();
      };
      fingerprints.set(host,key);
      const footer = wrapper.querySelector('[class*="_messageFooter_"]');
      if (footer) footer.before(host);
      else (wrapper.querySelector('[class*="_messageBody_"]') || wrapper).append(host);
    }
    observer.observe(document.body,{subtree:true,childList:true,characterData:true,
      attributeFilter:['data-message-id','data-chat-message-id','data-index']});
  }
  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(()=>{ queued = false; refreshCards(); });
  }
  for (const event of ['lens-trackers-changed','lens-tracker-visibility','lens-history-changed','lens-location','lens-features-changed']) window.addEventListener(event,schedule);
  schedule();
  return {render,enabled:()=>feature('trackers') && lensTrackers.settings().enabled};
});
