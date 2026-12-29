// Fixed markup only. Character names, story text and labels are populated
// with DOM properties, including in the search results and scene inspector.
const lensMapView = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const translateMarkup=tr.html || tr;
  const paths = {
    tasks:'m3 6 2 2 4-5M12 6h9M3 12l2 2 4-5M12 12h9M3 18l2 2 4-5M12 18h9',
    graph:'M9 6h6M7.5 8.5l3 7m6-7-3 7M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0m12 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0m-6 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    plus:'M12 5v14M5 12h14', close:'M6 6l12 12M18 6 6 18',arrow:'m9 6 6 6-6 6',
    back:'M5 12h14M11 6l-6 6 6 6',undo:'M9 5l-6 6 6 6M3 11h11a6 6 0 0 1 0 12',
    search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0M16 16l5 5',
    check:'m4 12 5 5L20 6',trash:'M3 6h18M10 3h4M6 6l1 14h10l1-14M10 10v6m4-6v6',
    restore:'M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l4 2',
    link:'m9 15 6-6M7 10l-2 2a5 5 0 0 0 7 7l2-2m-4-10 2-2a5 5 0 1 1 7 7l-2 2',
    user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
    memory:'M3 5q5-2 9 1 4-3 9-1v15q-5-2-9 1-4-3-9-1zM12 6v15',
    note:'M15 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10l6-6V5a2 2 0 0 0-2-2zM15 21v-6h6M8 8h8M8 12h4',
    unchecked:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
    checked:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
    edit:'m4 15 12-12 5 5-12 12-6 1zM14 5l5 5'
  };
  const icon = key=>`<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
  const markup = ()=>translateMarkup(`
    <style>
      * { box-sizing:border-box }
      [hidden], p:empty { display:none !important }
      dialog { --ink:var(--lens-text,#f4f3fa); --line:var(--lens-line,#ffffff20); --muted:var(--lens-muted,#b9bbc6);
        --accent:var(--lens-accent,#cebaff); --paper:var(--lens-surface,#2b2d31); --raised:var(--lens-raised,#35373e);
        --well:var(--lens-field,#25262c); color-scheme:dark; color:var(--ink); background:var(--paper);
        border:1px solid var(--line); padding:0; margin:auto; border-radius:20px; box-shadow:0 24px 96px #0007;
        width:min(1040px,100vw - 42px); height:min(675px,100dvh - 60px); max-width:none; max-height:none;
        font:14px/1.45 system-ui,sans-serif; text-align:left; overflow:hidden; overscroll-behavior:contain }
      dialog[open] { display:grid; grid-template-rows:auto minmax(0,1fr) auto }
      dialog::backdrop { background:#090910aa; backdrop-filter:blur(4px) }
      svg { flex:none; pointer-events:none }
      h2,h3,p { margin:0 }
      h2 { font-size:17px; font-weight:620; letter-spacing:-.3px }
      h3 { font-size:14px; font-weight:600 }
      button,input,select,textarea { font:inherit; border-radius:9px; color:inherit; background:none; border:none; min-width:0 }
      button,summary,select { cursor:pointer }
      button { display:inline-flex; align-items:center; justify-content:center; gap:6px; min-height:32px;
        padding:6px 10px; font-size:13px; font-weight:520; line-height:1.35 }
      button:enabled:hover,button[aria-selected=true] { background:#ffffff10 }
      button:disabled { opacity:.42; cursor:default }
      button.icon { width:32px; height:32px; padding:0; color:var(--muted) }
      button.icon:enabled:hover { color:var(--ink) }
      .outline { border:1px solid var(--line); background:var(--raised) }
      .accent { color:var(--accent) }
      button.primary { background:var(--accent); color:#241d34; font-weight:600; padding:8px 14px }
      button.primary:enabled:hover { background:color-mix(in srgb,var(--accent),white 16%) }
      .danger { color:#ffa49e }
      .hint,small,summary { font-size:12px; color:var(--muted); line-height:1.45; overflow-wrap:anywhere }
      :focus-visible { outline:2px solid var(--accent); outline-offset:2px }
      #mapTitle:focus { outline:none }
      header,footer,.row,#recallRow,#question,.buttons { display:flex; align-items:center; gap:9px }
      .row { justify-content:space-between }
      header { padding:14px 17px 14px 22px; border-bottom:1px solid var(--line); gap:12px }
      header > svg { color:var(--accent); width:21px; height:21px }
      #heading { flex:1; min-width:0 }
      #counts { font-size:12px; color:var(--muted) }
      #find { position:relative; width:min(26vw,245px) }
      #find > svg { position:absolute; top:50%; transform:translateY(-50%); left:10px; color:var(--muted) }
      input:not([type=checkbox]),textarea,select {
        display:block; border:1px solid var(--line); background:var(--well); width:100%; padding:8px 10px; font-size:13px;
        user-select:text; -webkit-user-select:text }
      textarea { resize:vertical; min-height:66px; max-height:220px }
      #find #query { height:35px; padding-left:34px }
      #results { position:absolute; top:calc(100% + 6px); background:var(--raised); box-shadow:0 10px 24px #0005;
        border:1px solid var(--line); width:100%; padding:4px; max-height:min(340px,48vh); overflow:auto; border-radius:12px; z-index:8 }
      #results button { display:block; width:100%; text-align:left; overflow-wrap:anywhere }
      #results small { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
      #results p { padding:7px }
      #workspace { display:grid; grid-template-columns:minmax(0,1fr) 348px; min-height:0 }
      #canvas { position:relative; overflow:hidden; min-height:0 }
      #empty { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; flex-direction:column;
        padding:16px; text-align:center; gap:9px; background:radial-gradient(circle,#ffffff14 1px,transparent 1px) 0 0/19px 19px }
      #empty > svg { color:var(--accent); width:44px; height:44px; margin-bottom:5px }
      #empty h3 { font-size:17px }
      #empty p { max-width:32ch; font-size:13px }
      #inspector { min-height:0; border-left:1px solid var(--line); overflow:auto; overscroll-behavior:contain; padding:18px 19px;
        overflow-wrap:anywhere; scrollbar-width:thin }
      #inspector > form { display:flex; flex-direction:column; gap:14px; margin:0 }
      #inspector label { display:grid; gap:6px; font-size:12px; color:var(--muted); font-weight:500 }
      #inspector input,#inspector select,#inspector textarea { font-weight:400; color:var(--ink) }
      #inspector .tick { display:flex; align-items:center; gap:7px; cursor:pointer; font-size:13px; color:var(--ink) }
      .tick input { margin:0; accent-color:var(--accent); width:15px; height:15px }
      .row h3 { min-width:0; overflow-wrap:anywhere }
      .row h3:first-child { flex:1 }
      #inspector .title { font-size:17px; line-height:1.3; letter-spacing:-.25px }
      #editAliases { align-self:flex-start; max-width:100%; margin:-12px 0 0 -7px; padding:5px 7px;
        overflow-wrap:anywhere; text-align:start; font-weight:480 }
      .meta { margin-top:-9px; font-size:12px; color:var(--muted) }
      .editor { display:grid; gap:12px }
      .group { display:grid; gap:6px; border-top:1px solid var(--line); padding-top:12px }
      .group > button { padding:8px 9px; background:var(--raised); justify-content:flex-start; text-align:left; gap:9px }
      .group > button > div { min-width:0; flex:1 }
      .group > button small { display:block; margin-top:3px; white-space:pre-wrap }
      .group > button > svg { color:var(--muted); width:15px }
      .group .row button { min-height:26px; padding:2px 6px; margin-right:-5px }
      .group summary { font-weight:550; color:var(--ink); cursor:pointer; font-size:13px; padding:5px 0 }
      details p { padding:4px 0 10px; white-space:pre-wrap; user-select:text; -webkit-user-select:text }
      .buttons { flex-wrap:wrap; justify-content:flex-end }
      .buttons > button { flex:1 }
      .suggestions { display:flex; flex-wrap:wrap; gap:6px }
      .suggestions button { font-size:12px; min-height:25px; padding:4px 8px; overflow-wrap:anywhere; max-width:100%;
        background:var(--raised); border:1px solid var(--line) }
      .add-entries { display:grid; grid-template-columns:1.28fr 1fr 1fr; gap:5px }
      .add-entries button { padding:5px 2px; gap:3px; font-size:12.5px }
      .add-entries svg { color:var(--accent); width:15px }
      .entry-list,.audience,.name-field { display:grid; gap:8px; grid-template-columns:minmax(0,1fr) }
      .entry-list { margin-top:-3px }
      .entry-filters { display:flex; gap:3px; flex-wrap:wrap }
      .entry-filters button { padding:3px 8px; min-height:26px; font-size:12px; color:var(--muted) }
      .entry-filters button[aria-pressed=true] { color:var(--accent); background:var(--raised) }
      .linked[open] summary { margin-bottom:5px }
      .linked summary { font-weight:500; color:var(--ink) }
      .entry-row { display:flex; background:var(--raised); border-radius:10px; align-items:flex-start }
      .entry-row small { display:flex; align-items:center; gap:5px; max-width:100%; font-size:11.5px; color:var(--accent) }
      .entry-row small svg { width:14px; height:14px }
      .entry-row.note small { color:#98d6ca }
      .entry-row.task small { color:var(--muted) }
      .entry-row small span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
      .entry-row .edit-entry { flex:1; padding:9px 11px; flex-direction:column; gap:4px; align-items:stretch;
        text-align:left; font-weight:400; line-height:1.45 }
      .entry-text { display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; white-space:pre-wrap }
      .task-toggle { color:var(--accent); padding:9px 8px }
      .task .edit-entry { padding-left:1px }
      .done .entry-text { color:var(--muted); text-decoration:line-through }
      .completed summary { padding:3px 0 }
      .completed[open] summary { margin-bottom:9px }
      .entry-place { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px }
      .schedule[open] .entry-place { margin:8px 0 }
      .schedule .hint { padding:0 }
      .schedule .hint.warn { color:#efbd8e }
      #entryOwner { margin-left:41px }
      #removeEntry:hover { color:#ffa49e }
      #inspector form:has(#entryText) { gap:11px }
      #inspector:has(#entryText) .title { flex:1 }
      #bottom { border-top:1px solid var(--line); padding:12px 19px; position:relative }
      #recallRow { cursor:pointer; font-size:13px; flex:1; min-width:0 }
      #recallRow > span { display:grid; gap:1px }
      #recall { margin:0; appearance:none; cursor:pointer; flex:none; position:relative;
        width:31px; height:18px; border-radius:12px; background:var(--lens-line,#686976) }
      #recall::after { content:''; position:absolute; top:3px; left:3px; width:12px; height:12px; border-radius:50%; background:#fff }
      #recall:checked { background:var(--accent) }
      #recall:checked::after { left:16px; background:#282133 }
      #notice { font-size:13px; color:#ffb5af; padding:0 0 10px; overflow-wrap:anywhere }
      #question { min-height:36px }
      #question p { font-size:13px; flex:1; overflow-wrap:anywhere }
      #saved { margin-right:6px; color:var(--accent) }
      #saved:empty { display:none }
      #save { min-width:98px }
      @media(max-width:850px) {
        #workspace { grid-template-columns:minmax(0,1fr) 285px }
        #saved { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
        dialog:has(#saved:not(:empty)) #mapTitle::after { content:''; display:inline-block; vertical-align:3px;
          width:7px; height:7px; margin-left:7px; background:var(--accent); border-radius:50% }
        header { padding:12px; gap:8px }
        #inspector { padding:14px }
      }
      @media(max-width:700px) {
        dialog { width:calc(100vw - 16px); height:calc(100dvh - 18px); border-radius:16px }
        #workspace { grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(0,40%) minmax(0,1fr) }
        #workspace:has(#entryText,#relation,#identity:not([hidden])) { grid-template-rows:0 minmax(0,1fr) }
        #workspace:has(#entryText,#relation,#identity:not([hidden])) #canvas { visibility:hidden }
        dialog:has(#entryText,#relation,#identity:not([hidden])) #find { display:none }
        #inspector { border:0; border-top:1px solid var(--line); padding:11px 14px }
        #inspector > form { gap:10px }
        #inspector .group { padding-top:8px }
        #inspector .meta { margin-top:-5px }
        header { flex-wrap:wrap; gap:6px }
        #find { order:5; width:100% }
        #bottom { padding:9px 10px }
        #recallRow small,#counts { display:none }
        #save { min-width:auto; padding-inline:10px }
        #question { flex-wrap:wrap; gap:4px }
        #question p { min-width:100% }
        #new { padding-inline:8px }
        #empty p { display:none }
      }
      @media(max-width:500px) {
        dialog[open] { width:100vw; height:100dvh; margin:0; border:none; border-radius:0;
          padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left) }
      }
      @media(pointer:coarse) {
        button.icon,.task-toggle { min-width:44px }
        #inspector input:not([type=checkbox]), #inspector textarea, #inspector select, #find #query { font-size:16px; min-height:44px }
        #inspector .tick, #recallRow, .group .row button, .entry-filters button { min-height:44px }
        #inspector summary { line-height:24px; padding:10px 0 }
      }
      @media(max-width:410px) {
        #new span { display:none }
        header { gap:4px }
        footer { gap:3px }
        #recallRow { font-size:12px; gap:4px }
        #bottom { padding-inline:7px }
      }
    </style>
    <dialog aria-labelledby="mapTitle">
      <header>
        ${icon('graph')}<div id="heading"><h2 id="mapTitle" tabindex="-1" autofocus>Memory map</h2><p id="counts"></p></div>
        <div id="find">${icon('search')}<input id="query" type="search" autocomplete="off" placeholder="Find character"
          aria-label="Find character" role="combobox" aria-controls="results" aria-expanded="false">
          <div id="results" role="listbox" hidden></div></div>
        <button id="new" class="outline" aria-label="Add character">${icon('plus')}<span>Add character</span></button>
        <button id="close" class="icon" aria-label="Close memory map">${icon('close')}</button>
      </header>
      <div id="workspace">
        <div id="canvas"><div id="empty">${icon('graph')}<h3>Start with a character</h3>
          <p class="hint">Add people and connect them here. Saved scenes will also appear as you build your story.</p></div></div>
        <aside id="inspector" aria-label="Details"></aside>
      </div>
      <div id="bottom">
        <p id="notice" role="alert"></p>
        <footer>
          <label id="recallRow"><input type="checkbox" id="recall" role="switch" aria-label="Contextual recall">
            <span>Contextual recall<small id="recallHint"></small></span></label>
          <small id="saved" role="status"></small>
          <button id="undo" class="icon" title="Undo last change" aria-label="Undo last change">${icon('undo')}</button>
          <button id="save" class="primary">Save changes</button>
        </footer>
        <div id="question" hidden><p></p><button id="no">Cancel</button><button id="yes" class="outline danger"></button></div>
      </div>
    </dialog>`);
  return {markup,icon};
})();
