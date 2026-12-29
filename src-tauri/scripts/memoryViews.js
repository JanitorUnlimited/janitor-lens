// Additional views share the editor's draft. No data leaves this panel until
// the existing save action. Only open scenes ask the journal for original text.
function createLensMemoryViews(root,session,changed,openScene) {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const translateMarkup=tr.html || tr;
  const get = id=>root.getElementById(id);
  const names = value=>value.split(',').map(s=>s.trim()).filter(Boolean);
  const element = (tag,text,cls='')=>{
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  };
  const relationship = link=>link.from+' → '+link.to+' · '+(link.relation || tr('Link ended'));
  function describe(event) {
    return [
      ...(event.relations || []).map(relationship),
      event.knownBy?.length ? tr('Known by ')+event.knownBy.join(', ') : '',
      event.pending ? (event.pending.length ? tr('Scene tasks · ')+event.pending.join(' · ') : tr('No scene tasks')) : ''
    ].filter(Boolean).join('\n');
  }

  get('characters').innerHTML = translateMarkup(`
    <style>
      .memory-tools { display:flex; align-items:center; gap:3px; flex-wrap:wrap }
      .memory-tools button[aria-expanded=true], .story-toggle[aria-expanded=true] {
        color:var(--accent); background:var(--lens-field,var(--as-control,#232428)) }
      .memory-tools .range { margin-right:auto }
      .inspection { max-height:min(42vh,360px); overflow:auto; overscroll-behavior:contain;
        background:var(--paper); border-radius:8px; padding:9px; user-select:text; -webkit-user-select:text }
      .inspection article { margin-top:9px }
      .inspection article + article { padding-top:9px; border-top:1px solid var(--line) }
      .inspection article > div { margin-top:4px; white-space:pre-wrap }
      .inspection b { font-size:12px; font-weight:550; color:var(--accent) }
      .story-toggle { justify-content:space-between; border:1px solid var(--line); white-space:normal }
      .story-toggle::after { content:'+'; color:var(--accent) }
      .story-toggle[aria-expanded=true]::after { content:'−' }
      .story-fields, .mapping, .mappings, .aliases { display:grid; grid-template-columns:minmax(0,1fr); gap:8px }
      .story-fields label > textarea { margin-top:4px }
      .story-fields label > span { display:block; margin-top:4px }
      .story-fields, .aliases { background:var(--paper); padding:9px; border-radius:8px; min-width:0 }
      .mapping { gap:5px }
      .mapping > div { display:grid; align-items:center; grid-template-columns:1fr auto 1fr 26px; gap:5px }
      .mapping.alias > div { grid-template-columns:2fr 3fr 26px }
      .mapping input { margin-top:0; padding-inline:6px; font-size:12px }
      .mapping button { padding:0; font-size:17px }
      .mapping button:hover { color:#ffb5bd }
      .mappings:empty { display:none }
      #characters { margin-top:12px }
      #characters details, .links { border:1px solid var(--line); border-radius:10px; background:var(--raised); margin-top:9px }
      #characters .aliases { margin:0 6px 6px }
      #characters select { min-width:0; width:100%; padding:8px; border-radius:9px; font:inherit;
        color:var(--ink); background:var(--raised); border:1px solid var(--line); text-overflow:ellipsis }
      #characters select:focus-visible { outline:2px solid var(--accent) }
      #characters h4 { font-size:12px; font-weight:500; color:var(--muted); margin:13px 0 5px }
      #network { background:var(--paper); margin:0 6px 6px; border-radius:8px; padding:10px 6px }
      #network > div { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); align-items:end }
      #network > button ~ div { align-items:start }
      #network svg { display:block; width:100%; height:38px; color:var(--accent) }
      #network button { display:block; min-width:0; margin-inline:2px; padding:5px 4px; white-space:normal;
        overflow-wrap:anywhere; border:1px solid var(--line); background:var(--raised); color:var(--ink);
        border-radius:12px; line-height:1.35 }
      #network button:hover, #network button:focus-visible { border-color:var(--accent) }
      #network > button { border-color:var(--accent); color:var(--accent); min-width:40%; max-width:90%;
        margin:auto; padding:6px 12px }
      #mapPages { justify-content:center; padding-bottom:6px }
      #mapPages button { font-size:16px }
      .links > button { display:block; text-align:left; width:100%; white-space:normal; padding:9px 10px;
        overflow-wrap:anywhere; color:var(--ink); font-size:13px }
      .links > button + button { border-top:1px solid var(--line); border-radius:0 }
      .links > button > span { display:block; color:var(--accent); font-size:12px; font-weight:500; white-space:pre-line }
      .links > button > small { margin-top:2px }
      .links > p { padding:10px }
      .links > p + p { padding-top:0 }
    </style>
    <select id="characterFilter" aria-label="Filter by character"></select>
    <details id="relationshipMap" hidden>
      <summary><span>Relationship map</span></summary>
      <div id="network" role="group" aria-label="Direct connections"></div>
      <div id="mapPages" class="line" hidden>
        <button id="prevLinks" aria-label="Previous connections">‹</button>
        <p id="pageLinks" aria-live="polite"></p>
        <button id="nextLinks" aria-label="Next connections">›</button>
      </div>
    </details>
    <details id="aliases">
      <summary><span>Character aliases</span></summary>
      <div class="aliases">
        <p>Group other names for the same character. Separate aliases with commas.</p>
        <div class="mappings"></div>
        <button id="addAlias" data-edit class="action">+ Add alias</button>
      </div>
    </details>
    <h4>Current relationships</h4>
    <div id="relationships" class="links"></div>
    <div id="threads" hidden><h4>Open tasks</h4><div class="links"></div></div>
    <h4>Scene history · Newest first</h4>
    <div id="history" class="links"></div>
    <button id="moreHistory" hidden>Show earlier scenes</button>`);

  function closeSources(scope=root) {
    for (const button of scope.querySelectorAll('.memory-tools [aria-expanded=true]')) {
      button.setAttribute('aria-expanded','false');
      const output = button.parentElement.nextElementSibling;
      output.hidden = true;
      output.replaceChildren();
    }
  }

  // Use one view at a time and discard the result of a late inspection if
  // the user has switched views, closed the scene, or replaced the draft.
  function inspect(form,event) {
    const tools = document.createElement('div');
    tools.className = 'memory-tools';
    tools.innerHTML = translateMarkup('<button data-sources aria-expanded="false">Sources</button>'+
      '<button data-changes aria-expanded="false">Changes</button>');
    tools.prepend(form.querySelector('.range'));
    const output = document.createElement('div');
    output.className = 'inspection';
    output.hidden = true;
    form.querySelector('[name=text]').after(tools,output);
    const buttons = tools.querySelectorAll('button');
    for (const button of buttons) button.onclick = async ()=>{
      const opening = button.getAttribute('aria-expanded') !== 'true';
      for (const other of buttons) other.setAttribute('aria-expanded',String(opening && other===button));
      output.hidden = !opening;
      output.replaceChildren();
      if (!opening) return;
      const loading = element('p',tr('Reading scene…'));
      output.append(loading);
      try {
        const {origin,rows,changes} = await session.inspect(event);
        if (!loading.isConnected) return;
        const showChanges = button.hasAttribute('data-changes');
        output.replaceChildren(element('p',origin==='archive' ? tr('Local archive') : tr('Chat history')));
        const byMessage = new Map();
        for (const change of changes) {
          const key = String(change.id);
          if (!byMessage.has(key)) byMessage.set(key,[]);
          byMessage.get(key).push(change);
        }
        for (const row of rows) {
          const deltas = byMessage.get(String(row.id)) || [];
          if (showChanges && !deltas.length) continue;
          const article = document.createElement('article');
          const speaker = row.speaker || (row.role==='user'?tr('You'):tr('Assistant'));
          article.append(element('b',speaker+' · '+row.id));
          if (!showChanges) article.append(element('div',row.text));
          else for (const {label,before,after} of deltas) {
            const delta = element('div',(before || '—')+' → '+(after || '—'));
            delta.prepend(element('p',label));
            article.append(delta);
          }
          output.append(article);
        }
        if (output.childElementCount===1) output.append(element('p',showChanges ?
          tr('No tracker or inventory changes recorded.') : tr('No messages available.')));
        output.scrollTop = 0;
      } catch (error) {
        if (loading.isConnected) loading.textContent = error.message || tr('Could not load this scene.');
      }
    };
  }

  // Relationship and alias rows both edit the local draft. Do not write a
  // placeholder when the user merely opens an empty row.
  function mappings(container,add,alias,initial,update) {
    const list = container.querySelector('.mappings');
    const sync = ()=>{
      const values = [];
      for (const row of list.children) {
        const fields = [...row.querySelectorAll('input')].map(field=>field.value.trim());
        if (!fields.some(Boolean)) continue;
        values.push(alias ? {name:fields[0],aliases:names(fields[1])} :
          {from:fields[0],to:fields[1],relation:fields[2]});
      }
      add.hidden = list.childElementCount>=64;
      update(values);
    };
    function append(value) {
      const row = document.createElement('div');
      row.className = alias ? 'mapping alias' : 'mapping';
      row.innerHTML = alias ? translateMarkup(`
        <div><input name="character" placeholder="Name" aria-label="Character name" maxlength="128">
        <input name="aliases" placeholder="Aliases" aria-label="Aliases" maxlength="8255">
        <button data-edit aria-label="Remove aliases">×</button></div>`) : translateMarkup(`
        <div><input name="from" placeholder="From" aria-label="Relationship from" maxlength="128">
        <span aria-hidden="true">→</span>
        <input name="to" placeholder="To" aria-label="Relationship to" maxlength="128">
        <button data-edit aria-label="Remove relationship change">×</button></div>
        <input name="relation" placeholder="Relationship" aria-label="Relationship" maxlength="256">`);
      const inputs = row.querySelectorAll('input');
      const fields = alias ? [value.name,value.aliases?.join(', ')] : [value.from,value.to,value.relation];
      inputs.forEach((field,index)=>{
        field.value = fields[index] || '';
        field.oninput = sync;
        field.disabled = !!session.busy;
      });
      const remove = row.querySelector('button');
      remove.disabled = !!session.busy;
      remove.onclick = ()=>{ row.remove(); sync(); };
      list.append(row);
      add.hidden = list.childElementCount>=64;
      return inputs[0];
    }
    list.replaceChildren();
    for (const value of initial || []) append(value);
    add.hidden = list.childElementCount>=64;
    add.onclick = ()=>{
      if (alias && filter.value) {
        const existing = [...list.children].find(row=>row.querySelector('[name=character]').value===filter.value);
        const row = existing || append({name:filter.value}).parentElement;
        row.querySelector('[name=aliases]').focus();
      } else append({}).focus();
    };
  }

  function scene(form,event) {
    inspect(form,event);
    const expand = element('button',tr('Relationships, knowledge & tasks'),'story-toggle');
    expand.setAttribute('aria-expanded','false');
    const fields = document.createElement('div');
    fields.className = 'story-fields';
    fields.hidden = true;
    form.querySelector('[name=tags]').parentElement.after(expand,fields);
    expand.onclick = ()=>{
      fields.hidden = !fields.hidden;
      expand.setAttribute('aria-expanded',String(!fields.hidden));
      if (fields.childElementCount) return;
      fields.innerHTML = translateMarkup(`
        <label>Known by<input name="knownBy" maxlength="8255" placeholder="Names separated by commas">
          <span>Limits Lens recall to these characters. If blank, secret or private scenes use participants. The plain summary stays visible.</span></label>
        <div class="line"><p>Relationship changes</p><button class="action" data-edit data-add-relation>+ Add</button></div>
        <div class="mappings"></div>
        <p>Each link is one-way. Leave the relationship blank to end it.</p>
        <label>Tasks recorded at this scene<textarea name="pending" rows="2" maxlength="16447"></textarea></label>
        <p>One per line. Replaces the previous scene list. Manage current tasks in the chat header.</p>
        <div class="line"><button data-edit data-inherit>Use previous list</button><button data-edit data-clear>Clear scene list</button></div>`);
      for (const el of fields.querySelectorAll('input,textarea,[data-edit]')) el.disabled = !!session.busy;
      const audience = fields.querySelector('[name=knownBy]');
      audience.value = (event.knownBy || []).join(', ');
      audience.oninput = ()=>{ event.knownBy = names(audience.value); changed(event); };
      const pending = fields.querySelector('[name=pending]');
      const inherited = fields.querySelector('[data-inherit]');
      const clear = fields.querySelector('[data-clear]');
      const state = ()=>{
        pending.placeholder = event.pending ? tr('No scene tasks') : tr('Using previous list');
        inherited.hidden = !event.pending;
        clear.hidden = event.pending?.length===0;
      };
      pending.value = (event.pending || []).join('\n');
      pending.oninput = ()=>{
        event.pending = pending.value.split('\n').map(s=>s.trim()).filter(Boolean);
        state(); changed(event);
      };
      inherited.onclick = ()=>{ delete event.pending; pending.value = ''; state(); changed(event); };
      clear.onclick = ()=>{ pending.value = ''; pending.oninput(); };
      state();
      mappings(fields,fields.querySelector('[data-add-relation]'),false,event.relations,values=>{
        event.relations = values;
        changed(event);
      });
    };
  }

  const filter = get('characterFilter');
  let aliases, graph, historyLimit = 12;

  // Keep the map readable at sidebar widths. Names are real buttons that
  // wrap freely. Arrows occupy separate strips between rows, so no edge
  // crosses a label and no DOM measurements are needed on resize.
  let mapPage = 0;
  function drawNetwork() {
    const map = get('relationshipMap');
    const center = filter.value;
    const edges = graph.relations;
    map.hidden = !edges.some(edge=>!center || edge.from===center || edge.to===center);
    if (map.hidden || !map.open) return;
    const nodes = new Map();
    function connect(name,peer,side,edge) {
      if (center && center!==name) return;
      if (!nodes.has(name)) nodes.set(name,new Map());
      const links = nodes.get(name);
      if (!links.has(peer)) links.set(peer,{peer});
      links.get(peer)[side] = edge;
    }
    for (const edge of edges) {
      connect(edge.from,edge.to,'out',edge);
      connect(edge.to,edge.from,'in',edge);
    }
    let hub = center;
    for (const [name,links] of nodes) if (!hub || links.size>nodes.get(hub).size) hub = name;
    const peers = [...nodes.get(hub).values()];
    const pages = Math.ceil(peers.length/6);
    mapPage = Math.max(0,Math.min(mapPage,pages-1));
    const visible = peers.slice(mapPage*6,mapPage*6+6);
    const network = get('network');
    function node(name,tooltip) {
      const button = element('button',name);
      button.dataset.character = name;
      button.title = tooltip;
      button.onclick = ()=>{
        filter.value = center===name ? '' : name;
        filter.onchange();
        get('network').querySelector(':scope > button')?.focus({preventScroll:true});
      };
      return button;
    }
    function branch(peers,above) {
      if (!peers.length) return;
      const row = document.createElement('div');
      const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 300 38');
      svg.setAttribute('preserveAspectRatio','none');
      svg.setAttribute('aria-hidden','true');
      peers.forEach((neighbor,index)=>{
        const label = [neighbor.in,neighbor.out].filter(Boolean).map(relationship).join('\n');
        row.append(node(neighbor.peer,label));
        const x = 300*(index+0.5)/peers.length;
        const y = above ? 3 : 35;
        const base = 150+(index-(peers.length-1)/2)*16;
        const tip = (x,y)=>' M'+(x-4)+' '+(y===3?9:29)+' L'+x+' '+y+' l4 '+(y===3?6:-6);
        const path = document.createElementNS(svg.namespaceURI,'path');
        path.setAttribute('d','M'+base+' '+(38-y)+' C'+base+' 19 '+x+' 19 '+x+' '+y+
          (neighbor.in ? tip(base,38-y) : '')+(neighbor.out ? tip(x,y) : ''));
        path.setAttribute('stroke','currentColor');
        path.setAttribute('stroke-width','1.6');
        path.setAttribute('stroke-linecap','round');
        path.setAttribute('fill','none');
        svg.append(path);
      });
      if (above) network.append(row,svg);
      else network.append(svg,row);
    }
    const split = visible.length===2 ? 2 : Math.ceil(visible.length/2);
    network.replaceChildren();
    branch(visible.slice(0,split),true);
    network.append(node(hub,center ? tr('Show all characters') : tr('Filter by ')+hub));
    branch(visible.slice(split),false);
    get('mapPages').hidden = pages<2;
    get('prevLinks').disabled = mapPage===0;
    get('nextLinks').disabled = mapPage===pages-1;
    get('pageLinks').textContent = (mapPage+1)+' / '+pages;
  }
  get('relationshipMap').ontoggle = drawNetwork;
  get('prevLinks').onclick = ()=>{ mapPage--; drawNetwork(); };
  get('nextLinks').onclick = ()=>{ mapPage++; drawNetwork(); };
  function sceneLink(event,title,subtitle,caption) {
    const button = element('button',title);
    if (subtitle) button.append(element('span',subtitle));
    if (caption) button.append(element('small',caption));
    button.title = tr('Open scene · ')+(event.title || tr('Untitled scene'));
    button.onclick = ()=>{ timeline(); openScene(event); };
    return button;
  }
  function showCharacters() {
    const {events} = session.document;
    const selected = filter.value;
    drawNetwork();
    const visible = link=>!selected || link.from===selected || link.to===selected;
    const current = get('relationships');
    current.replaceChildren();
    const byId = new Map(events.map(event=>[event.id,event]));
    for (const link of graph.relations.filter(visible)) {
      const event = byId.get(link.event);
      if (event) current.append(sceneLink(event,link.from+' → '+link.to,link.relation,event.title));
      else {
        const button = element('button',link.from+' → '+link.to);
        button.append(element('span',link.relation),element('small',tr('Memory map')));
        button.onclick = ()=>lensMemoryMap.open(button,link.from);
        current.append(button);
      }
    }
    if (!current.childElementCount) current.append(element('p',tr('No current links. Add a relationship in a scene on the timeline.')));
    get('threads').hidden = !!selected || !graph.pending.length;
    get('threads').querySelector('.links').replaceChildren(...graph.pending.map(p=>element('p',p)));

    const history = get('history');
    history.replaceChildren();
    get('moreHistory').hidden = true;
    const match = new Map();
    const involves = name=>{
      if (!selected) return true;
      if (!match.has(name)) match.set(name,lensMemoryGraph.canonical(name,aliases).toLowerCase()===selected.toLowerCase());
      return match.get(name);
    };
    for (let i=events.length-1;i>=0;i--) {
      const event = events[i];
      const links = (event.relations || []).filter(edge=>involves(edge.from) || involves(edge.to));
      if (selected && !links.length && !event.participants.some(involves) && !event.knownBy?.some(involves)) continue;
      if (history.childElementCount>=historyLimit) { get('moreHistory').hidden = false; break; }
      history.append(sceneLink(event,event.title || tr('Untitled scene'),links.map(relationship).join('\n'),
        [event.time,event.location].filter(Boolean).join(' · ')));
    }
    if (!history.childElementCount) history.append(element('p',tr('No scenes yet.')));
  }

  function refresh() {
    if (get('characters').hidden) return;
    if (aliases!==session.document.aliases || !get('addAlias').onclick) {
      aliases = session.document.aliases;
      mappings(get('aliases'),get('addAlias'),true,aliases,values=>{
        session.document.aliases = aliases = values;
        changed();
        refresh();
      });
    }
    const selected = filter.value;
    const doc=session.document;
    const view=lensStory.view(doc,typeof lensTrackers!=='undefined' && lensTrackers.story());
    graph=lensMemoryGraph.build(view.events,aliases,view.map);
    const now=typeof lensTrackers!=='undefined' ? lensTaskSchedule.current() : '';
    graph.pending=view.map.entries.filter(e=>e.kind==='task' &&
      ['scheduled','open'].includes(lensTaskSchedule.status(e,now))).map(e=>[e.owner,e.text].filter(Boolean).join(' · '));
    filter.replaceChildren(new Option(tr('All characters'),''),...graph.characters.map(name=>new Option(name,name)));
    if (graph.characters.includes(selected)) filter.value = selected;
    showCharacters();
  }
  function timeline(show=true) {
    get('timeline').hidden = !show;
    get('characters').hidden = show;
    get('timelineTab').setAttribute('aria-pressed',String(show));
    get('charactersTab').setAttribute('aria-pressed',String(!show));
    if (!show) {
      closeSources();
      refresh();
    }
  }
  get('timelineTab').onclick = ()=>timeline();
  get('charactersTab').onclick = ()=>timeline(false);
  get('moreHistory').onclick = ()=>{ historyLimit+=12; showCharacters(); };
  filter.onchange = ()=>{ historyLimit=12; mapPage=0; showCharacters(); };
  return {scene,refresh,timeline,describe,closeSources};
}
