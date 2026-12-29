// Mounted in the existing Memory panel. Drafts are owned by the chat session,
// so changing panels does not implicitly accept, regenerate or save a recap.
const lensSceneOriginals = new WeakMap();
function createLensMemoryUI(host, session) {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const translateMarkup=tr.html || tr;
  const root = host.attachShadow({mode:'open'});
  const get = id=>root.getElementById(id);
  // Match the chat meter's UTF-8 estimate. Count the exact plain-text recap.
  const encoder = new TextEncoder();
  const tokens = value=>Math.ceil(encoder.encode(value).length/4);
  const icons = {
    book:'M12 6C9 4 6 4 2 5v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14',
    style:'M3 7h3m6 0h9M3 17h9m6 0h3 M12 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M18 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    generate:'M9 5c.9 6 2 7.1 8 8-6 .9-7.1 2-8 8-.9-6-2-7.1-8-8 6-.9 7.1-2 8-8ZM18 2v6m-3-3h6',
    copy:'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1M10 9h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z',
    undo:'m8 4-5 5 5 5M3 9h12a6 6 0 0 1 0 12h-2',
  };
  const icon = key=>`<svg width="16" height="16" aria-hidden="true" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[key]}"/></svg>`;
  root.innerHTML = translateMarkup(`
    <style>
      :host {
        --paper:var(--lens-surface,var(--as-page,#2b2d31));
        --raised:var(--lens-raised,var(--as-surface,#313338));
        --line:var(--lens-line,var(--as-line-strong,#ffffff1f));
        --muted:var(--lens-muted,var(--as-text-mid,#b9bac6));
        --ink:var(--lens-text,var(--as-ink,#f4f3fa));
        --accent:var(--lens-accent,var(--as-accent,#d4bdff));
        display:flex; flex-direction:column; min-width:0; min-height:100%; color-scheme:dark;
        color:var(--ink); text-align:left; font:13px/1.45 system-ui,sans-serif; overflow-wrap:anywhere;
      }
      * { box-sizing:border-box }
      [hidden], p:empty, small:empty, #events:empty { display:none !important }
      main { flex:1; margin:9px 11px 12px; min-width:0 }
      .line, button, summary, h3 { display:flex; align-items:center; gap:7px }
      .line { justify-content:space-between; flex-wrap:wrap }
      p,h3 { margin:0 }
      h3 { font-weight:600; font-size:15px }
      h3 svg { color:var(--accent); width:18px; height:18px }
      p, small, label { font-size:12px; color:var(--muted) }
      .note, #notice, #source { margin-top:5px }
      button, input, textarea { font:inherit; border-radius:8px; color:inherit }
      button { justify-content:center; padding:6px 9px; font-size:12px; font-weight:550; border:0;
        cursor:pointer; background:none; min-height:31px; white-space:normal; overflow-wrap:anywhere; color:var(--muted) }
      button:hover:enabled, summary:hover { background:#ffffff0d; color:var(--ink) }
      button:disabled { opacity:.5; cursor:default }
      button:focus-visible, summary:focus-visible { outline:2px solid var(--accent); outline-offset:-2px }
      button.action { border:1px solid var(--line); background:var(--raised); color:var(--ink) }
      button.primary { color:#23142c; background:var(--accent); padding-inline:14px }
      button.primary:hover:enabled { color:#23142c; background:var(--accent); filter:brightness(1.09) }
      #controls { margin:12px 0 4px }
      #generate { flex:1 }
      #generate svg, #style[aria-expanded=true], #dirty { color:var(--accent) }
      #source { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden }
      #options, #resolve { margin-top:8px }
      #notice, #archiveNotice { color:#f0cc97 }
      #external > p { overflow:auto; max-height:12rem; white-space:pre-wrap; padding:0 10px 8px }
      input, textarea { display:block; padding:7px 9px; width:100%; min-width:0; margin-top:4px;
        border:1px solid var(--line); font:13px/1.45 system-ui,sans-serif;
        background:var(--lens-field,var(--as-control,#232428)); color:var(--ink) }
      input:focus, textarea:focus { outline:none; border-color:var(--accent) }
      textarea { resize:vertical; min-height:64px; max-height:56vh }
      #options, .editor { display:grid; gap:8px; grid-template-columns:minmax(0,1fr) }
      #options { padding:10px 0; border-block:1px solid var(--line) }
      #options > label { display:grid; gap:1px 9px; grid-template-columns:16px minmax(0,1fr); cursor:pointer }
      #options > label > span { color:var(--ink); font-size:13px; font-weight:550 }
      #options > label > input { grid-row:1/3; margin:2px 0 0; height:15px; accent-color:var(--accent); cursor:pointer }
      #options > label:has(input:disabled) { opacity:.6; cursor:default }
      #options > label:has(input:disabled) input { cursor:default }
      #options input:focus-visible { outline:2px solid var(--accent); outline-offset:2px }
      #prompt { margin-top:0 }
      #sections { display:grid; grid-template-columns:1fr 1fr; gap:3px; margin-top:12px;
        background:var(--lens-field,var(--as-control,#232428)); border-radius:10px; padding:3px }
      #sections [aria-pressed=true] { color:var(--ink); background:var(--raised); box-shadow:0 1px 3px #0002 }
      .pair { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px }
      #intro, #events { border:1px solid var(--line); border-radius:10px; background:var(--raised); margin-top:12px }
      details + details { border-top:1px solid var(--line) }
      summary { cursor:pointer; list-style:none; padding:10px; font-weight:550; border-radius:9px }
      summary::-webkit-details-marker { display:none }
      summary::after { content:''; flex:none; width:6px; height:6px; margin:0 5px 0 2px;
        border:solid var(--muted); border-width:1.5px 1.5px 0 0; transform:rotate(45deg) }
      details[open] > summary::after { transform:rotate(135deg) }
      summary > span:first-child { flex:1; min-width:0 }
      small { display:block; font-weight:400; text-overflow:ellipsis; white-space:nowrap; overflow:hidden }
      details:not([open]) .excerpt { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical;
        margin-top:5px; font-size:12px; font-weight:400; overflow:hidden }
      details[open] .excerpt { display:none }
      .editor { padding:0 10px 10px }
      .editor textarea { margin-top:0 }
      .editor .meta { border-top:1px solid var(--line); padding-top:9px }
      #chapter { margin:8px 0 -6px; color:var(--muted); font-size:12px }
      #total:after { content:' · ' }
      #tokens { font-variant-numeric:tabular-nums }
      #select, #all { color:var(--accent) }
      #older, #loadMore { margin:4px auto }
      #choices { margin-top:10px; border:1px solid var(--line); border-radius:10px; overflow:hidden }
      #choices button { width:100%; min-height:44px; padding:10px; border-radius:0; text-align:left }
      #choices button + button { border-top:1px solid var(--line) }
      #choices button > span { flex:1; min-width:0 }
      #choices button::before { content:''; flex:none; width:17px; height:17px; border:1px solid var(--muted);
        border-radius:6px; font-size:13px; font-weight:700; text-align:center }
      #choices button[aria-pressed=true] { color:var(--ink); background:color-mix(in srgb,var(--accent) 10%,transparent) }
      #choices button[aria-pressed=true]::before { content:'✓'; color:var(--paper); background:var(--accent); border-color:var(--accent) }
      #question { white-space:pre-line }
      .range { font-size:11px; font-variant-numeric:tabular-nums }
      [data-regenerate] { color:var(--accent) }
      #review section { margin-top:12px; padding:11px; border:1px solid var(--line); border-radius:10px; background:var(--raised) }
      .scene-state { display:inline-block; flex:none; padding:2px 7px; font-size:11px; font-weight:600; border-radius:7px;
        color:var(--accent); background:color-mix(in srgb,var(--accent) 12%,transparent) }
      #original .scene-state { color:var(--muted); background:var(--paper) }
      #review #revision { border-color:color-mix(in srgb,var(--accent) 55%,var(--line));
        background:color-mix(in srgb,var(--accent) 5%,var(--raised)) }
      #review h4 { margin:4px 0; font-size:14px }
      #review .prose { white-space:pre-wrap; color:var(--ink); font-size:13px; margin:7px 0 }
      #review .meta { white-space:pre-line }
      footer { position:sticky; bottom:0; background:var(--paper); border-top:1px solid var(--line);
        padding:9px 11px; z-index:1 }
      footer p { margin-bottom:7px }
      .danger, [role=alert] { color:#ffb5bd }
      #dirty { flex:1; min-width:max-content; font-size:12px; color:var(--accent) }
      #dirty:not(:empty)::before { content:''; display:inline-block; width:6px; height:6px; border-radius:50%;
        background:currentColor; vertical-align:2px; margin-right:6px }
      footer { padding-bottom:max(9px,env(safe-area-inset-bottom)) }
      @media(pointer:coarse) {
        summary, #copy { min-height:44px }
        #copy { min-width:44px }
        input:not([type=checkbox]),textarea { font-size:16px }
      }
      #confirm { border-top:1px solid var(--line); padding:4px 0 1px }
    </style>
    <main id="workspace">
      <div class="line">
        <h3>${icon('book')}Dynamic Memory</h3>
        <button id="style" aria-controls="options" aria-expanded="false">${icon('style')}Memory settings</button>
      </div>
      <p class="note">Janitor saves the story as plain text. Lens stores scene details on this device.</p>
      <div id="options" hidden>
        <label><input id="recall" type="checkbox"><span>Contextual recall</span>
          Include relevant map entries, relationships and scenes in chat requests.</label>
        <label><input id="lookups" type="checkbox"><span>Allow model lookups</span>
          Let the model request more detail. Extra requests may cost more.</label>
        <p id="recallCounts"></p>
        <label><input id="archive" type="checkbox"><span>Keep local sources</span>
          Save original messages for these scenes on this device. With lookups on, the model can request excerpts.</label>
        <p id="archiveNotice" role="status" hidden>Saving with this off clears this chat’s local source archive.</p>
        <div class="line"><label for="prompt">Writing style</label><button id="reset">Reset to default</button></div>
        <textarea id="prompt" rows="5" aria-label="Summary instructions" maxlength="16384"
          placeholder="Leave blank to use the default style"></textarea>
        <p>Applies to future scenes.</p>
      </div>
      <div id="controls" class="line">
        <button id="generate" class="action">${icon('generate')}Generate memories</button>
        <button id="cancel" class="action" hidden>Cancel</button>
        <button id="undo" hidden>${icon('undo')}Undo</button>
      </div>
      <p id="source"></p>
      <p class="note" id="cost">Long chats may use several paid requests.</p>
      <p id="notice"></p>
      <button id="skipImport" class="action" hidden>Continue without inherited scenes</button>
      <details id="external" hidden>
        <summary><span>Review Janitor summary</span></summary>
        <p id="remote"></p>
      </details>
      <div id="resolve" class="line" hidden>
        <button id="anchor" class="action">Start from here</button>
        <button id="importRemote" class="action">Use Janitor summary</button>
        <button id="keepLocal" class="action">Keep local version</button>
      </div>
      <div id="sections" role="group" aria-label="Memory view">
        <button id="timelineTab" aria-controls="timeline" aria-pressed="true">Timeline</button>
        <button id="charactersTab" aria-controls="characters" aria-pressed="false">Characters</button>
      </div>
      <section id="timeline">
        <details id="intro">
          <summary><span id="baseLabel">Summary</span></summary>
          <div class="editor"><textarea id="base" rows="5" aria-label="Opening summary" maxlength="1048576"
            placeholder="Write a summary here or generate memories from the chat."></textarea></div>
        </details>
        <div class="line" id="chapter">
          <span><span id="total"></span><span id="tokens" title="Estimated tokens in the opening summary and all scenes, excluding metadata."></span></span>
          <button id="select">Select</button>
        </div>
        <div id="events"></div>
        <button id="older" hidden>Show earlier scenes</button>
      </section>
      <section id="characters" hidden></section>
    </main>
    <main id="picker" hidden>
      <div class="line"><h3>Select scenes</h3><button id="all">Select all</button></div>
      <p>Newest first. Shift-click to select a range.</p>
      <div id="choices"></div>
      <button id="loadMore">Show earlier scenes</button>
    </main>
    <main id="review" hidden>
      <h3 tabindex="-1">${icon('book')}Review scene</h3>
      <p class="note">Compare the retelling and local details. Using the revision changes only this scene in your draft.</p>
      <section id="original"><p class="scene-state">Current</p><h4></h4><p class="prose"></p><p class="meta"></p></section>
      <section id="revision"><p class="scene-state">Proposed</p><h4></h4><p class="prose"></p><p class="meta"></p></section>
    </main>
    <footer>
      <p id="error" role="alert"></p>
      <p id="status" role="status"></p>
      <div id="reviewActions" class="line" hidden>
        <button id="discard">Keep original</button>
        <button id="accept" class="primary">Use revision</button>
      </div>
      <div id="selectionActions" class="line" hidden>
        <button id="exitSelect">Cancel</button><button id="deleteSelection" class="danger"></button>
      </div>
      <div id="normal" class="line">
        <span id="dirty" role="status"></span>
        <button id="copy" aria-label="Copy summary" title="Copy summary">${icon('copy')}</button>
        <button id="save" class="primary">Save to Janitor</button>
      </div>
      <div id="confirm" role="group" aria-labelledby="question" hidden>
        <p id="question"></p>
        <div class="line"><button id="back">Cancel</button><button data-confirm class="action">Confirm</button></div>
      </div>
    </footer>`);

  const feedback=typeof lensFeedback!=='undefined' ? lensFeedback : null;
  feedback?.style(root);
  const confirmButton = root.querySelector('[data-confirm]');
  let selected = null, lastIndex;
  function dismiss() {
    get('normal').hidden = !!selected;
    get('selectionActions').hidden = !selected;
    get('confirm').hidden = true;
    confirmButton.onclick = null;
  }
  function ask(question,label,action) {
    get('normal').hidden = true;
    get('selectionActions').hidden = true;
    get('confirm').hidden = false;
    get('question').textContent = question;
    confirmButton.textContent = label;
    confirmButton.onclick = ()=>{ dismiss(); action(); };
    get('back').focus();
  }
  get('back').onclick = dismiss;
  function onKeydown(e) {
    if (e.key === 'Escape' && (!get('confirm').hidden || selected)) {
      e.preventDefault();
      e.stopPropagation();
      if (get('confirm').hidden) exitSelect();
      else dismiss();
    }
  }
  root.addEventListener('keydown',onKeydown);

  function updateActions() {
    const busy = session.busy;
    const generating = busy === 'generating';
    const preview = session.preview;
    get('workspace').hidden = !!preview || !!selected;
    get('review').hidden = get('reviewActions').hidden = !preview;
    if (preview) get('normal').hidden = true;
    for (const button of root.querySelectorAll('[data-regenerate]')) button.disabled = !session.canRegenerate || button.hidden;
    get('generate').hidden = generating;
    get('generate').disabled = !!busy || !session.canGenerate;
    get('cost').hidden = !session.provider || !session.count;
    get('cancel').hidden = !generating;
    get('undo').hidden = !session.canUndo || !!busy;
    const text=session.summary;
    get('copy').disabled = !text.trim();
    get('tokens').textContent=tr('≈ {count} tokens').replace('{count}',tokens(text).toLocaleString(tr.locale || 'en-US'));
    get('select').disabled=!!busy || !!session.stale || !!session.branchPending;
    get('save').disabled = !!busy || !session.canSave;
    get('save').textContent = busy === 'saving' ? tr('Saving…') : tr('Save to Janitor');
    feedback?.busy(get('save'),busy==='saving');
    feedback?.busy(get('status'),generating);
    get('dirty').textContent = session.dirty ? tr('Unsaved changes') : '';
    get('status').textContent = session.progress || session.status || '';
    get('error').textContent = session.error || '';
    get('reset').disabled = !!busy || !session.document.prompt;
    get('notice').textContent = session.notice || '';
    get('skipImport').hidden = !session.branchPending;
    get('skipImport').disabled = !session.branchPending || !!busy || !!session.stale || !!session.source.busy;
    get('resolve').hidden = !session.needsAnchor && !session.recovery;
    get('external').hidden = !session.recovery;
    get('anchor').hidden = !session.needsAnchor || session.recovery;
    get('importRemote').hidden = get('keepLocal').hidden = !session.recovery;
  }
  function changed(scene) {
    dismiss();
    session.changed();
    if (previous.has(scene)) updateLabel(previous.get(scene),scene);
    updateActions();
  }
  function settings() {
    get('archive').checked = !!session.document.archive;
    get('recall').checked = !!session.document.recall;
    get('lookups').checked = get('recall').checked && !!session.document.lookups;
    get('lookups').disabled = !!session.busy || !get('recall').checked;
    get('recallCounts').textContent = get('recall').checked && typeof lensMemoryRecall!=='undefined' ?
      lensMemoryRecall.report(session.source.chat) : '';
    get('archiveNotice').hidden = get('archive').checked || !session.wasArchiving;
  }
  for (const key of ['recall','lookups','archive']) get(key).onchange = e=>{
    session.document[key] = e.target.checked;
    if (key === 'recall' && !e.target.checked) session.document.lookups = false;
    if (key === 'archive') views.closeSources();
    changed();
    settings();
  };
  get('base').oninput = e=>{ session.document.base = e.target.value; changed(); };
  get('style').onclick = ()=>{
    const options = get('options');
    options.hidden = !options.hidden;
    get('style').setAttribute('aria-expanded',String(!options.hidden));
    if (!options.hidden) get('recall').focus({preventScroll:true});
  };
  get('prompt').oninput = e=>{
    const value = e.target.value;
    session.document.prompt = value === session.defaultPrompt ? '' : value;
    changed();
  };
  get('reset').onclick = ()=>{
    session.document.prompt = '';
    get('prompt').value = session.defaultPrompt;
    changed();
  };
  get('generate').onclick = ()=>{ dismiss(); views.timeline(); session.generate(); };
  function review(accept) {
    const id = session.preview?.scene.id;
    dismiss();
    session.review(accept);
    const row = [...get('events').children].find(el=>el.dataset.event===id);
    if (row) {
      row.open = true;
      row.querySelector('summary').focus();
    }
  }
  get('discard').onclick = ()=>review(false);
  get('accept').onclick = ()=>review(true);
  get('undo').onclick = ()=>{ dismiss(); session.undo(); };
  get('cancel').onclick = ()=>session.cancel();
  get('save').onclick = ()=>{
    const clear = session.document.remote && !session.summary.trim();
    if (session.wasArchiving && !session.document.archive) {
      ask(tr('Delete this chat’s archived originals')+(clear ? tr(' and clear its Janitor summary') : '')+tr(' when saving?'),
        tr('Delete and save'),()=>session.save());
    } else if (clear) {
      ask(tr('Clear the saved summary for this chat on Janitor?'), tr('Clear summary'), ()=>session.save());
    } else session.save();
  };
  get('anchor').onclick = ()=>ask(tr('Treat the current summary as covering all loaded messages in this chat?'),
    tr('Start from here'),()=>session.anchor());
  get('skipImport').onclick = ()=>ask(tr('Permanently skip importing scenes and their sources into this branch? Your manual map stays. Janitor will stay unchanged until you save.'),
    tr('Skip import'),()=>session.discardBranch());
  get('importRemote').onclick = ()=>ask(tr('Replace this chat’s local scenes with the plain summary from Janitor?'),
    tr('Use Janitor summary'),()=>session.importRemote());
  get('keepLocal').onclick = ()=>ask(tr('Use the local version? Saving will replace the summary on Janitor.'),
    tr('Keep local version'),()=>session.keepLocal());
  get('copy').onclick = async ()=>{
    try {
      await navigator.clipboard.writeText(session.summary);
      get('status').textContent = tr('Summary copied.');
    } catch { get('error').textContent = tr('Could not copy the summary.'); }
  };

  // Selection lives only in this view. The journal changes once, when the
  // user accepts the preview, so one Undo restores even a disjoint range.
  function exitSelect() {
    selected=null;
    get('picker').hidden=true;
    get('workspace').hidden=false;
    get('choices').replaceChildren();
    dismiss();
    get('select').focus();
  }
  function selectionState() {
    dismiss();
    const events=session.document.events;
    for (const choice of get('choices').children)
      choice.setAttribute('aria-pressed',String(selected.has(choice.dataset.id)));
    get('all').textContent=selected.size===events.length ? tr('Deselect all') : tr('Select all');
    get('deleteSelection').disabled=!selected.size;
    get('deleteSelection').textContent=tr('Delete ({count})').replace('{count}',selected.size);
  }
  function moreChoices() {
    const {events}=session.document, choices=get('choices');
    const start=events.length-1-choices.childElementCount;
    for (let i=start;i>=Math.max(0,start-23);i--) {
      const event=events[i], choice=document.createElement('button');
      choice.dataset.id=event.id;
      const title=document.createElement('span'), excerpt=document.createElement('small');
      title.textContent=event.title || tr('Untitled scene');
      excerpt.textContent=event.text.slice(0,200);
      title.append(excerpt);
      choice.append(title);
      choice.onclick=e=>{
        if (e.shiftKey && lastIndex!=null) {
          for (let j=Math.min(i,lastIndex);j<=Math.max(i,lastIndex);j++) selected.add(events[j].id);
        } else if (!selected.delete(event.id)) selected.add(event.id);
        lastIndex=i;
        selectionState();
      };
      choices.append(choice);
    }
    get('loadMore').hidden=choices.childElementCount===events.length;
    selectionState();
  }
  get('select').onclick=()=>{
    views.closeSources();
    selected=new Set();
    lastIndex=null;
    get('workspace').hidden=true;
    get('picker').hidden=false;
    moreChoices();
    get('choices').firstElementChild?.focus();
  };
  get('exitSelect').onclick=exitSelect;
  get('loadMore').onclick=moreChoices;
  get('all').onclick=()=>{
    const {events}=session.document;
    selected=selected.size===events.length ? new Set() : new Set(events.map(e=>e.id));
    lastIndex=null;
    selectionState();
  };
  function confirmRemoval(ids) {
    const doc=session.document;
    const {summary,through}=session.removal(ids);
    const freed=tokens(session.summary)-tokens(summary);
    const info=[tr('Remove selected scenes from the summary? Chat messages will stay.'),
      tr('Estimated tokens freed · {count}').replace('{count}',freed.toLocaleString(tr.locale || 'en-US'))];
    if (typeof lensMemoryChanges!=='undefined') {
      const {links,tasks}=lensMemoryChanges.effects({document:doc,affected:ids},new Set());
      info.push(tr('Relationships affected · {links}   Tasks affected · {tasks}').replace('{links}',links).replace('{tasks}',tasks));
    }
    const sources=[...ids].filter(id=>session.archived.has(id)).length;
    if (sources) info.push(tr('Archived scenes removed on save · {count}').replace('{count}',sources));
    if (through!==doc.through) {
      info.push(through ? tr('Generation will resume after message {id}.').replace('{id}',through) :
        tr('Generation will restart at the first available message.'));
    } else info.push(tr('Generation will continue from the same point.'));
    ask(info.join('\n'),tr('Delete ({count})').replace('{count}',ids.size),()=>{
      if (selected) exitSelect();
      session.removeMany(ids);
    });
  }
  get('deleteSelection').onclick=()=>confirmRemoval(new Set(selected));

  // Keep comparisons for opened scenes across panel remounts. Undo and
  // regeneration can replace the scene object while keeping its ID.
  if (!lensSceneOriginals.has(session)) lensSceneOriginals.set(session,new Map());
  const originals = lensSceneOriginals.get(session);
  function updateLabel(row,event) {
    row.querySelector('.title').textContent = event.title || tr('Untitled scene');
    const details = [event.time,event.location].filter(Boolean).join(' · ');
    const subtitle = row.querySelector('.subtitle');
    subtitle.textContent = details || event.participants.join(', ');
    subtitle.title = subtitle.textContent;
    row.querySelector('.excerpt').textContent = event.text.slice(0,240);
    const state = row.querySelector('.scene-state');
    const edited = originals.has(event.id) && originals.get(event.id) !== JSON.stringify(event);
    state.textContent = session.newIds.has(event.id) ? tr('New') : edited ? tr('Edited') : '';
    state.hidden = !state.textContent;
  }

  function editor(row,event) {
    if (!originals.has(event.id)) originals.set(event.id,JSON.stringify(event));
    const form = document.createElement('div');
    form.className = 'editor';
    form.innerHTML = translateMarkup(`
      <textarea name="text" aria-label="Scene summary" rows="5" maxlength="32768"></textarea>
      <p class="meta">Local scene details</p>
      <label>Title<input name="title" maxlength="256"></label>
      <div class="pair">
        <label>Date &amp; time<input name="time" maxlength="256"></label>
        <label>Location<input name="location" maxlength="256"></label>
      </div>
      <label>Participants<input name="participants" maxlength="8255" placeholder="Separate names with commas"></label>
      <label>Tags<input name="tags" maxlength="8255" placeholder="Separate tags with commas"></label>
      <p class="range"></p>
      <div class="line">
        <button data-regenerate title="Rewrite this scene with the selected model">${icon('generate')}Regenerate</button>
        <button class="danger" data-remove>Delete scene</button>
      </div>`);
    form.querySelector('[data-regenerate]').hidden=!!event.detached;
    form.querySelector('.range').textContent = event.detached ? tr('Kept after message deletion. Original dialogue unavailable.') : event.from === event.to ? tr('Message ')+event.from :
      tr('Messages ')+event.from+'–'+event.to;
    for (const field of form.querySelectorAll('[name]')) {
      const key = field.name, list = Array.isArray(event[key]);
      field.value = list ? event[key].join(', ') : event[key];
      field.disabled = !!session.busy;
      field.oninput = ()=>{
        event[key] = list ? field.value.split(',').map(s=>s.trim()).filter(Boolean) : field.value;
        changed(event);
      };
    }
    views.scene(form,event);
    const remove = form.querySelector('[data-remove]');
    const regenerate = form.querySelector('[data-regenerate]');
    regenerate.disabled = !session.canRegenerate;
    regenerate.onclick = ()=>{ dismiss(); session.generate(event); };
    remove.disabled = !!session.busy;
    remove.onclick = ()=>confirmRemoval(new Set([event.id]));
    row.append(form);
  }
  function makeRow(event) {
    const row = document.createElement('details');
    row.dataset.event = event.id;
    row.innerHTML = `<summary><span><span class="title"></span><small class="subtitle"></small>
      <span class="excerpt"></span></span>
      <small class="scene-state" hidden></small></summary>`;
    row.ontoggle = ()=>{
      if (row.open && row.childElementCount === 1) editor(row,event);
      if (!row.open) views.closeSources(row);
    };
    return row;
  }

  // Keep the focused editor and its selection intact during progress updates.
  // Never reuse a handler bound to a previous version of an event after undo.
  let visible = 12;
  let previous = new Map();
  let shown;
  let hadEvents;
  let destroyed = false;
  const views = createLensMemoryViews(root,session,changed,event=>{
    const index = session.document.events.indexOf(event);
    if (index < 0) return;
    visible = Math.max(visible,session.document.events.length-index);
    refresh();
    const row = previous.get(event);
    row.open = true;
    row.querySelector('summary').focus({preventScroll:true});
    row.scrollIntoView({block:'start'});
  });
  function refresh() {
    if (destroyed) return;
    const {events,base,prompt} = session.document;
    if (!session.dirty) originals.clear();
    if (selected && (session.busy || session.stale || session.preview)) exitSelect();
    if (session.busy) dismiss();
    get('source').textContent = session.provider ?
      tr(session.count===1?'{count} new message':'{count} new messages').replace('{count}',session.count)+' · '+session.provider :
      tr('Check the memory model in Lens Settings → Models.');
    get('source').title = get('source').textContent;
    if (session.recovery) get('remote').textContent = session.conflict.text || tr('The Janitor summary is empty.');
    else get('external').open = false;
    if (get('base').value !== base) get('base').value = base;
    if (root.activeElement !== get('prompt')) get('prompt').value = prompt || session.defaultPrompt;
    get('baseLabel').textContent = !events.length ? tr('Summary') : base.trim() ? tr('Opening summary') : tr('Add opening summary');
    if (!events.length && hadEvents !== false) get('intro').open = true;
    if (events.length && !hadEvents && !base.trim()) get('intro').open = false;
    hadEvents = !!events.length;
    get('total').hidden = get('select').hidden = events.length === 0;
    get('total').textContent = tr(events.length===1?'{count} scene':'{count} scenes').replace('{count}',events.length);
    get('older').hidden = visible >= events.length;
    const current = new Map();
    const list = get('events');
    let index = 0;
    for (const event of events.slice(-visible).reverse()) {
      const row = previous.get(event) || makeRow(event);
      if (!session.dirty && row.childElementCount > 1) originals.set(event.id,JSON.stringify(event));
      updateLabel(row,event);
      if (list.children[index] !== row) list.insertBefore(row,list.children[index] || null);
      current.set(event,row);
      index++;
    }
    for (const [event,row] of previous) if (!current.has(event)) row.remove();
    previous = current;
    for (const el of root.querySelectorAll('input,textarea,[data-remove],[data-edit],#resolve button')) el.disabled = !!session.busy;
    settings();
    views.refresh();
    updateActions();
    if (session.preview && shown !== session.preview) {
      for (const [id,event] of [['original',session.preview.scene],['revision',session.preview.replacement]]) {
        const section = get(id);
        section.querySelector('h4').textContent = event.title || tr('Untitled scene');
        section.querySelector('.prose').textContent = event.text;
        section.querySelector('.meta').textContent = [[event.time,event.location].filter(Boolean).join(' · '),
          event.participants.join(', '),event.tags.map(t=>'#'+t).join(' '),views.describe(event)].filter(Boolean).join('\n');
      }
      get('review').querySelector('h3').focus();
      get('review').scrollIntoView({block:'start'});
    }
    shown = session.preview;
  }
  get('older').onclick = ()=>{ visible+=12; refresh(); };
  window.addEventListener('lens-models-changed',refresh);
  refresh();
  return {refresh,destroy() {
    destroyed = true;
    window.removeEventListener('lens-models-changed',refresh);
    root.removeEventListener('keydown',onKeydown);
    root.replaceChildren();
  }};
}
