// Shared system prompts and creative preferences for image generation.
const lensIllustrationSettings=(()=>{
  const t=typeof lensT==='function' ? lensT : (text=>text);
  const load=(chat,before=null,after=null)=>lensWebInvoke('illustration_settings',{chat:chat || null,before,after});
  function mount(container,chat) {
    const host=document.createElement('div');
    container.replaceChildren(host);
    const root=host.attachShadow({mode:'open'});
    root.innerHTML=(t.html || (markup=>markup))(`<style>
      :host { font:13px/1.45 system-ui,sans-serif; color:var(--lens-text,#f4f3fa); color-scheme:dark }
      * { box-sizing:border-box }
      [hidden] { display:none!important }
      div,footer { display:flex; gap:8px; align-items:center }
      button,select,textarea { background:var(--lens-field,#25262c); color:inherit; font:inherit; border-radius:9px; padding:7px 10px; border:1px solid var(--line); min-width:0 }
      button,summary,select { cursor:pointer }
      button:hover,summary:hover { color:var(--accent) }
      button:disabled { opacity:.45; cursor:default }
      :focus-visible { outline:2px solid var(--accent); outline-offset:2px }
      select { flex:1; height:34px; text-overflow:ellipsis }
      #scope { flex:0 1 auto; margin-left:auto }
      #library { width:100%; border:0; padding:0 0 9px; display:flex; align-items:center; gap:9px; background:none; font-weight:550; font-size:14px; text-align:left }
      #library span { margin-left:auto; color:var(--dim); font-size:18px }
      #library svg { width:18px; fill:none; stroke:var(--accent); stroke-width:1.7; stroke-linejoin:round; stroke-linecap:round }
      label { display:block; margin:6px 0 4px }
      .presetTitle { flex-wrap:wrap; gap:0 10px; align-items:baseline; margin:3px 0 6px }
      .presetTitle label,.presetTitle p { margin:0 }
      form,.prompts { margin:11px 0 0; padding-top:10px; border-top:1px solid var(--line) }
      .prompts span { margin-left:auto; color:var(--dim); font-size:12px }
      textarea { display:block; width:100%; resize:vertical; min-height:54px; line-height:1.45 }
      p { color:var(--dim); font-size:12px; margin:5px 0 }
      p:empty:not([data-lens-busy]) { display:none }
      #notice { overflow-wrap:anywhere }
      #notice.error { color:#ffb5bd }
      summary { padding:7px 0; font-weight:550 }
      summary small { display:block; margin:2px 0 0 16px; color:var(--dim); font-size:12px; font-weight:400 }
      details button,#inherit { padding:5px 0; color:var(--accent); background:none; border:0; font-size:12px }
      #save { background:var(--accent); color:#252331; margin-left:auto; min-width:76px; font-weight:600 }
      footer { margin-top:5px }
      @media(pointer:coarse) {
        select { min-height:44px; font-size:16px }
        summary { min-height:44px }
      }
    </style>
    <button id="library"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h15v15H6zM3 6v15h15M6 15l5-6 4 5 2-2 4 5M16 7h1"/></svg>Reference Library<span aria-hidden="true">›</span></button>
    <div class="presetTitle"><label for="presets"><strong>Art direction presets</strong></label>
      <p id="presetHint">Reuse styles and references in Illustrate.</p></div>
    <div><select id="presets" aria-describedby="presetHint"><option value="">Automatic</option></select>
      <button id="change" hidden>Edit</button><button id="new">+ New</button></div>
    <form inert>
      <div><strong>Creative preferences</strong><select id="scope" aria-label="Preference scope">
        <option value="defaults">All chats</option><option value="custom">This chat</option></select></div>
      <p id="hint"></p>
      <label for="preferred">Preferred</label>
      <textarea dir="auto" id="preferred" rows="2" maxlength="4000" placeholder="What would you like to see?"></textarea>
      <label for="avoid">Avoid</label>
      <textarea dir="auto" id="avoid" rows="2" maxlength="4000" placeholder="Styles or details to leave out"></textarea>
      <button type="button" id="inherit" hidden>Use global preferences</button>
      <div class="prompts"><strong>System prompts</strong><span>All chats</span></div>
      <details>
        <summary id="writerSummary"><span id="writerLabel">Prompt writer instructions</span>
          <small id="writerHint">“Write prompt” combines the scene and your preferences into an image prompt.</small>
        </summary>
        <textarea dir="auto" id="instructions" rows="10" aria-labelledby="writerLabel" aria-describedby="writerHint" maxlength="16000"></textarea>
        <button type="button" id="reset">Restore default instructions</button>
      </details>
      <details>
        <summary id="appearanceSummary"><span id="appearanceLabel">Appearance instructions</span>
          <small id="appearanceHint">“Describe appearance” turns character and persona profiles into visual descriptions.</small>
        </summary>
        <textarea dir="auto" id="appearanceInstructions" rows="7" aria-labelledby="appearanceLabel" aria-describedby="appearanceHint appearanceFormat" maxlength="16000"></textarea>
        <p id="appearanceFormat">Keep one plain-text paragraph per character. Use Regenerate to update a saved description.</p>
        <button type="button" id="resetAppearance">Restore default instructions</button>
      </details>
      <footer><p id="notice" role="status"></p><button id="save" disabled>Save</button></footer>
    </form>`);
    lensFeedback.style(root);
    const get=id=>root.getElementById(id);
    const form=root.querySelector('form');
    const library=new lensIllustrationPrompt.Library();
    const prompts={instructions:lensIllustrationPrompt.brief,appearanceInstructions:lensIllustrationAppearance.defaultInstructions};
    let original,draft;
    function populatePrompts() {
      for (const [id,fallback] of Object.entries(prompts)) get(id).value=draft[id] || fallback;
    }
    function message(text,error=false) {
      get('notice').textContent=text;
      get('notice').classList.toggle('error',error);
    }
    const report=e=>message(typeof e==='string'?t(e):e.message || t('Could not load image settings.'),true);
    function display() {
      const custom=get('scope').value==='custom';
      const prefs=custom && draft.custom || draft.defaults;
      get('preferred').value=prefs.preferred;
      get('avoid').value=prefs.avoid;
      get('inherit').hidden=!custom || !draft.custom;
      get('hint').textContent=custom ? (draft.custom ? t('This chat has its own preferences.') : t('Editing these fields overrides the defaults for this chat.'))
        : t('Shared across chats on this device. Only the prompt writer receives these preferences.');
    }
    function changed() {
      get('save').disabled=JSON.stringify(original)===JSON.stringify(draft);
      message('');
    }
    function populate(id) {
      const select=get('presets');
      select.replaceChildren(...library.options(false).map(p=>new Option(p.id==='automatic' ? t('Automatic') : p.name,p.id)));
      if (library.get(id)) select.value=id;
      get('change').hidden=select.value===lensIllustrationPrompt.automatic.id;
    }
    get('scope').hidden=!chat;
    get('scope').onchange=display;
    get('inherit').onclick=()=>{ draft.custom=null; display(); changed(); };
    for (const [id,fallback] of Object.entries(prompts)) {
      const field=get(id);
      field.closest('details').querySelector('button').onclick=()=>{
        field.value=fallback;
        draft[id]='';
        changed();
      };
    }
    form.oninput=e=>{
      if (e.target===get('scope')) return;
      const {id}=e.target;
      if (Object.hasOwn(prompts,id)) {
        const text=e.target.value.trim();
        draft[id]=text===prompts[id] ? '' : text;
      } else {
        draft[get('scope').value]={preferred:get('preferred').value.trim(),avoid:get('avoid').value.trim()};
        get('inherit').hidden=get('scope').value!=='custom';
      }
      changed();
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      if (!e.isTrusted || get('save').disabled) return;
      form.inert=true;
      lensFeedback.busy(get('save'),true);
      try {
        original=await load(chat,original,draft);
        draft=structuredClone(original);
        populatePrompts();
        display();
        changed();
        message(t('Saved on this device.'));
      } catch (e) { report(e); }
      finally { form.inert=false; lensFeedback.busy(get('save'),false); }
    };
    get('library').onclick=e=>{
      if (e.isTrusted) lensIllustrationReferences.pick([],{manage:true,avatars:chat ? lensIllustrationPrompt.avatars : null}).catch(report);
    };
    get('presets').onchange=()=>populate(get('presets').value);
    get('change').onclick=get('new').onclick=e=>{
      if (e.isTrusted) LensIllustrationUI.manage(library,e.target.id==='new' ? null : get('presets').value,populate);
    };
    library.update().then(()=>populate()).catch(report);
    lensFeedback.busy(get('hint'),true);
    load(chat).then(data=>{
      original=data;
      draft=structuredClone(data);
      populatePrompts();
      if (draft.custom) get('scope').value='custom';
      display();
      form.inert=false;
    }).catch(report).finally(()=>lensFeedback.busy(get('hint'),false));
  }
  return {load,mount};
})();
