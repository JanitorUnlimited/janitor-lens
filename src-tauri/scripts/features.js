// Application-wide availability is independent of a chat's saved choices.
// Only the native settings store knows if this is an upgrade or a new profile.
const lensFeatures = (() => {
  const sections = [
    ['Chat',[
      ['reading','Story layout','Read both sides of the conversation in one column.'],
      ['markdown','Enhanced Markdown','Style dialogue, actions, quotes and scene breaks.'],
      ['context','Context controls','Pin or exclude messages and files. Exclusions stay in effect.'],
      ['continue','Continue options','Open scene directions with the double arrow under a reply.']
    ]],
    ['Story',[
      ['trackers','Scene trackers','Choose what to track in each chat.'],
      ['inventory','Inventory','Track items and balances. Requires Scene trackers.'],
      ['memory','Dynamic Memory','Use the Lens journal, memory map and tasks.']
    ]],
    ['Tools',[
      ['avatars','Avatar references','Show character and persona switches in Toolkit.'],
      ['images','Image generation','Illustrate messages or create a standalone image.'],
      ['web','Web tools','Show web search and link reading in Toolkit.']
    ]]
  ];
  const keys = sections.flatMap(([,rows])=>rows.map(([key])=>key)).concat('narrow');
  let values = {}, version = 0;
  const raw = key=>values[key] ?? (key!=='narrow');
  const on = key=>raw(key) && (key!=='inventory' || raw('trackers'));
  async function sync(args={}) {
    const ticket=++version;
    const result=await window.__TAURI__.core.invoke('lens_features',args);
    if (ticket!==version || !result) return;
    const next=Object.fromEntries(keys.filter(k=>typeof result[k]==='boolean').map(k=>[k,result[k]]));
    const before=values;
    values=next;
    const changed=keys.filter(k=>before[k]!==values[k]);
    if (changed.length) window.dispatchEvent(new CustomEvent('lens-features-changed',{detail:changed}));
  }
  function refresh() {
    return sync().catch(()=>{
      // If the native store is unavailable, never silently resume paid tools.
      if (!Object.keys(values).length) {
        values={images:false,trackers:false,memory:false,web:false,avatars:false};
        window.dispatchEvent(new Event('lens-features-changed'));
      }
    });
  }
  window.addEventListener('lens-refresh-features',refresh);
  window.addEventListener('pageshow',event=>{ if (event.persisted) refresh(); });
  const ready=refresh();
  // This is a per-account introduction to the shared settings. Do not mark
  // it seen when the session is still locked or a tab restores in background.
  if (typeof lensAccount!=='undefined' && lensAccount.onStorage) {
    const key='janitor-lens:welcome';
    let panel, dismissed=false;
    function hide() { panel?.remove(); panel=null; }
    function welcome() {
      if (!lensAccount.available || dismissed) return hide();
      if (document.hidden) return;
      try { if (lensAccount.storage.getItem(key)) return hide(); }
      catch { return; }
      if (panel) return;
      panel=document.createElement('div');
      panel.dataset.lensWelcome='';
      const root=panel.attachShadow({mode:'open'});
      root.innerHTML=`
        <style>
          :host { position:fixed; z-index:2147483645; top:max(64px,env(safe-area-inset-top));
            inset-inline:12px; margin:auto; max-width:370px; color:var(--lens-text,#f4f3fa);
            font:14px/1.45 system-ui,sans-serif; text-align:start }
          section { background:var(--lens-surface,#2b2d31); border:1px solid var(--lens-line,#ffffff20);
            border-radius:17px; box-shadow:0 10px 40px #0005; padding:17px 18px }
          h2 { font-size:17px; font-weight:620; margin:0 }
          p { color:var(--lens-muted,#c2c4cd); margin:5px 0 15px }
          footer { display:flex; flex-wrap:wrap; gap:7px; justify-content:end }
          button { padding:8px 12px; font:inherit; font-weight:550; border:0; border-radius:9px;
            cursor:pointer; color:inherit; background:none }
          button:hover { background:#ffffff14 }
          #explore { color:#231d32; background:var(--lens-accent,#cebaff) }
          button:focus-visible { outline:2px solid currentColor; outline-offset:2px }
          @media(pointer:coarse) { button { min-height:44px } }
        </style>
        <section aria-labelledby="welcomeTitle" aria-live="polite">
          <h2 id="welcomeTitle">Welcome to Lens</h2>
          <p>Choose which features to show in your chats, including memory, scene trackers and illustrations.</p>
          <footer><button type="button">Close</button><button type="button" id="explore">Explore features</button></footer>
        </section>`;
      document.body.append(panel);
      lensT.bind(root);
      root.addEventListener('click',event=>{
        const button=event.target.closest('button');
        if (!event.isTrusted || !button || !lensAccount.available) return;
        dismissed=true;
        try { lensAccount.storage.setItem(key,'1'); } catch {}
        hide();
        if (button.id==='explore') window.dispatchEvent(new CustomEvent('lens-show-settings',{detail:'features'}));
      });
    }
    window.addEventListener('lens-profile',welcome);
    document.addEventListener('visibilitychange',welcome);
    lensAccount.onStorage(event=>{ if (event.key===key && event.newValue) hide(); });
    ready.then(welcome);
  }
  function mount(node) {
    for (const [name,rows] of sections) {
      const group=document.createElement('div');
      const heading=document.createElement('h3');
      heading.textContent=name;
      group.append(heading);
      for (const [key,label,hint] of rows) {
        const item=document.createElement('label');
        item.className='row';
        item.innerHTML='<span>'+label+'<small>'+hint+'</small></span><input type="checkbox" role="switch" aria-label="'+label+'">';
        item.lastChild.dataset.feature=key;
        group.append(item);
      }
      node.append(group);
    }
  }
  return {ready,mount,on,narrow:()=>raw('narrow'),set:(key,enabled)=>sync({key,enabled})};
})();
