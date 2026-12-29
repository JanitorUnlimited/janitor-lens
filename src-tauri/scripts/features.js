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
