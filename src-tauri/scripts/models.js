// Task assignments live here, outside both the Janitor profile editor and
// the memory workflow. No endpoint, token or hand-entered HTML in the UI.
const lensModels = (() => {
  const t=typeof lensT==='function' ? lensT : ((text,values)=>text.replace(/\{(\w+)\}/g,(_,key)=>values?.[key] ?? _));
  const {Routes,assignment,resolve,keyOf,label,valid,limited}=lensModelRoutes;
  const css=`
    :host { display:flex; flex-direction:column; flex:1; min-height:0; min-width:0; color:var(--lens-text,#f4f3fa); font:13px/1.45 system-ui,sans-serif;
      --muted:var(--lens-muted,#bcbec9); --accent:var(--lens-accent,#d5bcff); --line:var(--lens-line,#ffffff24);
      --field:var(--lens-field,#25262c); color-scheme:dark }
    * { box-sizing:border-box }
    [hidden] { display:none !important }
    .card { padding:0 0 11px; min-width:0 }
    .card + .card { border-top:1px solid var(--line); padding-top:11px }
    .role { display:grid; grid-template-columns:174px minmax(0,1fr); align-items:center; gap:8px }
    h3 { font:600 14px/1.4 system-ui; display:flex; align-items:center; gap:9px; margin:0 }
    svg { flex:none; width:17px; height:17px; stroke:var(--accent); stroke-width:1.75; stroke-linecap:round; stroke-linejoin:round; fill:none }
    input,button,select { color:inherit; font:inherit; background:none; border:none; min-width:0; border-radius:8px }
    select,input[type=text] { display:block; width:100%; padding:8px 10px; height:36px; border:1px solid var(--line); background:var(--field) }
    input[type=text] { font:12px ui-monospace,monospace }
    button,select,summary,label { cursor:pointer }
    button { padding:6px 10px; color:var(--accent); font-weight:550; background:#b994ff14 }
    button:hover { filter:brightness(1.13) }
    button:disabled { opacity:.48; cursor:default }
    :focus-visible { outline:2px solid var(--accent); outline-offset:2px }
    .row,footer,label { display:flex; align-items:center; gap:9px }
    .row { margin-top:8px }
    .row span { flex:none }
    .row input { flex:1 }
    .resolved { font:12px/1.6 ui-monospace,monospace; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; margin:8px 0 0; color:var(--muted) }
    p { margin:6px 0 0; font-size:12px; color:var(--muted); overflow-wrap:anywhere }
    p:empty { display:none }
    .warning { color:#efbd8b }
    .info { display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; column-gap:12px }
    details { margin-top:4px; font-size:12px; min-width:0 }
    details[open] { flex-basis:100% }
    .checks { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px }
    summary { width:fit-content; color:var(--muted); padding:3px 0 }
    summary:hover { color:var(--accent) }
    dl { display:grid; grid-template-columns:1fr max-content; gap:5px 12px; margin:6px 0 9px; padding:10px 12px;
      background:var(--field); border-radius:9px; font-variant-numeric:tabular-nums }
    dt { color:var(--muted); overflow-wrap:anywhere } dd { margin:0; text-align:right }
    dd[data-ok] { color:#90d9bd } dd[data-unlisted] { color:#efbd8b }
    #legacy { border-top:1px solid var(--line); padding:12px 0; display:flex; align-items:center; gap:8px }
    #legacy p { flex:1; margin:0 }
    #actions { padding:12px var(--inset); border-top:1px solid var(--line) }
    footer { justify-content:space-between; flex-wrap:wrap }
    label { color:var(--muted); font-size:12px }
    input[type=checkbox] { margin:0; accent-color:var(--accent) }
    #save { margin-left:auto; background:var(--accent); color:#252331; min-width:78px; padding:8px 12px }
    form { display:flex; flex-direction:column; flex:1; min-height:0; margin:0; --inset:24px }
    #body { flex:1; padding:16px var(--inset) 4px; overflow:auto; scrollbar-width:thin; scroll-padding-block:10px }
    #message { color:var(--accent) }
    #message.error { color:#ffb5bd }
    @media(max-width:620px) { form { --inset:16px } }
    @media(max-width:460px),(min-width:621px) and (max-width:680px) {
      .role { grid-template-columns:minmax(0,1fr) }
      footer label { flex:1 }
    }
    @media(max-height:320px) { form { display:block; overflow:auto } }
    @media(pointer:coarse) {
      select,input[type=text],summary,footer label { min-height:44px }
      select,input[type=text] { font-size:16px }
      summary { padding-block:12px }
    }
  `;
  const icons={
    chat:'M21 13a4 4 0 0 1-4 4H9l-6 4V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v6ZM8 8h8m-8 4h5',
    memory:'M12 6v15M3 4a12 12 0 0 1 9 2 12 12 0 0 1 9-2v15a12 12 0 0 0-9 2 12 12 0 0 0-9-2Z',
    prompt:'m16 4 4 4M4 16 17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1Z M13 21h8',
    image:'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 17l5-5 4 4 4-5 5 6M16 7a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z'
  };
  function mount(host) {
    const id=lensAttachmentChat()?.id;
    const routes=new Routes(id);
    const root=host.shadowRoot || host.attachShadow({mode:'open'});
    const translateMarkup=t.html || (markup=>markup);
    root.innerHTML=translateMarkup(`<style>${css}</style><form autocomplete="off">
      <div id="body"><div id="rows"></div>
      <div id="legacy" hidden><p>This chat uses a previous request format.</p>
        <button type="button" id="reset">Reset format</button></div></div>
      <div id="actions"><footer>
        <label><input id="share" type="checkbox"> Use as default for chats with this proxy</label>
        <button type="submit" id="save" disabled>Save</button>
      </footer>
      <p role="status" id="message"></p></div></form>`);
    const feedback=typeof lensFeedback!=='undefined' ? lensFeedback : null;
    feedback?.style(root);
    const get=key=>root.getElementById(key);
    const share=get('share');
    share.checked=routes.shared;
    share.parentNode.hidden=!routes.defaultKey;
    const forms={};
    const message=(text,error=false)=>{
      get('message').textContent=text;
      get('message').classList.toggle('error',error);
    };
    if (!routes.loaded || !routes.list.length) {
      get('rows').innerHTML=translateMarkup('<h3>Connect a model</h3><p></p>');
      get('rows').querySelector('p').textContent=routes.loaded ?
        t('Open Janitor settings, choose Proxy and save a connection to assign models. Local chat features remain available.') :
        t('No connection details are available for this chat yet. Wait for it to load, then reopen Models.');
      get('actions').hidden=true;
      return;
    }
    const previous=typeof lensOptions==='function' && lensOptions();
    get('legacy').hidden=!previous;
    get('reset').onclick=()=>{
      if (lensAttachmentChat()?.id!==id) return;
      lensResetTransport();
      get('legacy').hidden=true;
      message(t('Restored the standard request format.'));
    };
    function row(role,title,ref,defaultText) {
      const isChat=role==='chat',isImage=role==='image';
      const card=document.createElement('div');
      card.className='card';
      card.dataset.role=role;
      card.innerHTML=translateMarkup(`
        <div class="role">
          <h3><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[role]}"/></svg></h3>
          <select></select>
        </div>
        <p class="resolved"></p>
        <div class="row"><input type="text" maxlength="512" spellcheck="false" placeholder="Choose a model or enter its ID">
          <span></span></div>
        <div class="info"><p class="hint"></p>
        <details><summary>Capabilities</summary><dl></dl>
          <p class="legend"></p>
          <div class="checks"><button type="button">Check catalog</button>
            <button type="button" data-test="tools">Test tools</button>
            <button type="button" data-test="vision">Test vision</button></div>
          <p>Each test sends one small request without chat history. Your provider may charge for it.</p>
          <p role="status"></p></details></div>`);
      get('rows').append(card);
      const select=card.querySelector('select'), input=card.querySelector('input');
      card.querySelector('h3').append(title);
      select.setAttribute('aria-label',t('{role} connection',{role:title}));
      input.setAttribute('aria-label',t('{role} model',{role:title}));
      const hint=card.querySelector('.hint'), resolved=card.querySelector('.resolved');
      const details=card.querySelector('details'), result=details.querySelector('[role=status]');
      const checks=details.querySelectorAll('button');
      select.add(new Option(defaultText,''));
      const group=document.createElement('optgroup');
      group.label=t('Saved proxies');
      const available=isImage ? routes.imageProfiles : isChat && !routes.defaultKey ? [] : routes.list;
      for (const p of available) {
        const name=label(p);
        group.append(new Option(name===new URL(p.url).host ? name : name+' · '+new URL(p.url).host,p.id));
      }
      select.append(group);
      if (ref) {
        const chosen=resolve(available,ref);
        if (!chosen) select.add(new Option(t('Connection unavailable'),'!missing'));
        select.value=chosen ? ref.id : '!missing';
        input.value=ref.model;
      }
      function profile() { return available.find(p=>p.id===select.value); }
      function target() {
        const selected=profile();
        if (select.value) return selected && {...selected,model:input.value.trim()};
        return isImage ? null : isChat ? routes.active : forms.chat.target();
      }
      function value() {
        if (!select.value) return null;
        if (!profile()) {
          select.focus();
          throw new Error(t('Choose a saved proxy or reset the {role} selection.',{role:title.toLowerCase()}));
        }
        if (!valid(input.value.trim())) {
          input.focus();
          throw new Error(t('Choose a model or enter its ID.'));
        }
        return assignment(profile(),input.value);
      }
      function describe() {
        const selected=target();
        if (!details.open || details.hidden || !selected?.model) return;
        const dl=details.querySelector('dl');
        dl.replaceChildren();
        const capabilities=lensCapabilities.describe(selected);
        for (const detail of capabilities) {
          const term=document.createElement('dt'),data=document.createElement('dd');
          term.textContent=detail.label;
          lensCapabilities.indicate(data,detail);
          dl.append(term,data);
        }
        const states=new Set(capabilities.map(detail=>detail.state));
        details.querySelector('.legend').textContent=[
          states.has('Verified') && t('Lens has seen verified features work on this connection.'),
          states.has('Supported') && t('Supported features come from the catalog.'),
          states.has('Not listed') && t('You can still try features missing from the provider’s list.'),
          states.has('Unknown') && t('Check the catalog or run a test for unknown features.')
        ].filter(Boolean).join(' ');
      }
      let controller;
      function busy(pending,active) {
        for (const button of checks) {
          button.disabled=pending || !valid(target()?.model);
          feedback?.busy(button,button===active && pending);
        }
      }
      function update() {
        controller?.abort();
        const selected=target();
        const missing=select.value && !profile();
        const blocked=isChat && !routes.active;
        select.disabled=!available.length;
        select.hidden=blocked;
        card.querySelector('.row').hidden=!profile();
        resolved.hidden=!isChat || !!select.value || !selected?.model;
        resolved.textContent=resolved.title=selected ? label(selected)+' · '+selected.model : '';
        select.title=resolved.title;
        hint.classList.toggle('warning',!!missing || !!blocked);
        if (missing) hint.textContent=t('This saved proxy was removed or its address changed. Choose a connection to continue.');
        else if (blocked) hint.textContent=t('Limited Lens support. Choose Proxy in Janitor to use attachments and tools in replies.');
        else if (isImage && !available.length) hint.textContent=t('Save a direct provider in Janitor to generate images.');
        else if (isImage) hint.textContent=selected ? t('The final prompt and selected image references go to {host}.',{host:new URL(selected.url).host}) :
          t('Choose an image model to enable illustrations.');
        else if (!selected) hint.textContent=t('Select a saved proxy for {role}.',{role:title.toLowerCase()});
        else if (role==='prompt') hint.textContent=t('Uses scene context to write an image prompt when requested.');
        else if (isChat && selected.id!==routes.active.id) hint.textContent=t('Chat and attachments go to {host}. Prompts still come from the active Janitor profile.',{host:new URL(selected.url).host});
        else if (isChat) hint.textContent=t('Uses the prompts from your active Janitor proxy.');
        else hint.textContent=select.value ? t('Selected messages go to {host} for summaries.',{host:new URL(selected.url).host}) :
          t('Follows the chat model when you switch proxies.');
        details.hidden=isImage || !selected?.model || (!isChat && !select.value);
        describe();
        result.textContent='';
        busy(false);
      }
      function currentKey(p) {
        if (!p || lensAttachmentChat()?.id!==id) throw new Error(t('Reopen Models in this chat.'));
        const actual=new Routes(id).list.find(item=>item.id===p.id);
        if (!actual || actual.url!==p.url || keyOf(actual.profile)!==keyOf(p.profile)) throw new Error(t('This proxy changed. Reopen Models.'));
        return keyOf(actual.profile);
      }
      const load=async p=>window.__TAURI__.core.invoke(isImage ? 'list_image_models' : 'list_models',{url:p.url,key:currentKey(p) || null});
      const picker=createLensPicker({anchor:card.querySelector('.row span'),
        load:()=>load(profile()),current:()=>input.value.trim(),
        onCatalog:records=>{ if (profile()) lensCapabilities.catalog(profile().url,records,isImage); },
        select:model=>{ input.value=model; changed(); }});
      select.onchange=()=>{
        picker.invalidate();
        input.value=isImage ? '' : profile()?.model || '';
        details.open=false;
        changed();
      };
      input.oninput=changed;
      details.ontoggle=describe;
      for (const check of checks) check.onclick=async event=>{
        if (!event.isTrusted || check.disabled) return;
        const p=target(), feature=check.dataset.test;
        controller=new AbortController();
        const {signal}=controller;
        busy(true,check);
        result.textContent=feature ? t('Testing model…') : t('Loading models…');
        try {
          if (feature) {
            currentKey(p);
            const outcome=await lensCapabilities.probe(p,feature,signal);
            if (signal.aborted) return;
            result.textContent=outcome;
            return;
          }
          const records=await load(p);
          if (signal.aborted) return;
          lensCapabilities.catalog(p.url,records);
          result.textContent=records.some(record=>(record?.id ?? record)===p.model) ?
            t('Catalog checked.') : t('The model ID is missing from this catalog. Manual IDs still work.');
        } catch(e) {
          if (!signal.aborted) result.textContent=feature ? t('Could not verify this model. Check the connection and model ID.') :
            typeof e==='string' ? lensCatalogError(e) : t('Could not load this catalog.');
        } finally { if (!signal.aborted) busy(false); }
      };
      return {value,target,update,describe,card,destroy(){ controller?.abort(); picker.destroy(); }};
    }
    function update() {
      for (const form of Object.values(forms)) form.update();
    }
    function changed() {
      update();
      get('save').disabled=false;
      message('');
    }
    forms.chat=row('chat',t('Chat'),routes.chatRef,t('Use Janitor selection'));
    function syncRoles() {
      const show=(key,role,title,ref,placeholder)=>{
        const visible=typeof lensFeatures==='undefined' || lensFeatures.on(key);
        if (visible && !forms[role]) {
          forms[role]=row(role,title,ref,placeholder);
          forms[role].update();
        }
        if (forms[role]) {
          forms[role].card.hidden=!visible;
          if (!visible) forms[role].update();
        }
      };
      show('memory','memory',t('Memory generation'),routes.memoryRef,t('Use chat model'));
      show('images','prompt',t('Image prompt'),routes.promptRef,t('Use chat model'));
      show('images','image',t('Image generation'),routes.imageRef,t('Not configured'));
    }
    syncRoles();
    const refreshCapabilities=()=>Object.values(forms).forEach(form=>form.describe());
    window.addEventListener('lens-capabilities-changed',refreshCapabilities);
    window.addEventListener('lens-features-changed',syncRoles);
    update();
    share.onchange=changed;
    root.querySelector('form').onsubmit=e=>{
      e.preventDefault();
      if (get('save').disabled) return;
      try {
        const refs=Object.fromEntries(Object.entries(forms).filter(([,form])=>!form.card.hidden).map(([role,form])=>[role,form.value()]));
        routes.save(refs,share.checked);
        get('save').disabled=true;
        message(t('Saved. New requests will use these models.'));
      } catch (error) { message(error.message || t('Could not save your models.'),true); }
    };
    return ()=>{
      window.removeEventListener('lens-capabilities-changed',refreshCapabilities);
      window.removeEventListener('lens-features-changed',syncRoles);
      for (const form of Object.values(forms)) form.destroy();
    };
  }
  return {mount,limited};
})();
