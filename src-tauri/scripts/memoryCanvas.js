// A small, bounded view of the current relationships. Positions and camera
// belong to this editor session only. The parent owns all changes to the draft.
const createLensMemoryCanvas = (container,{select,editLink,connect})=>{
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const translateMarkup=tr.html || tr;
  const host = document.createElement('div');
  host.dataset.memoryCanvas = '';
  const root = host.attachShadow({mode:'open'});
  root.innerHTML = translateMarkup(`
    <style>
      :host { position:absolute; inset:0; overflow:hidden; color:var(--ink,#f3f2f7);
        font:13px/1.3 system-ui,sans-serif; -webkit-user-select:none; user-select:none;
        --purple:var(--accent,#cdb6ff); --rim:var(--line,#ffffff23); --gray:var(--muted,#b4b1bf);
        --bg:var(--paper,#242428); --fg:var(--raised,#313137) }
      * { box-sizing:border-box }
      [hidden] { display:none !important }
      #view { position:absolute; inset:0; cursor:grab; touch-action:none;
        background:radial-gradient(circle,#ffffff14 .8px,transparent 1px) 0 0/19px 19px,
          radial-gradient(ellipse at 48% 45%,#ad8df00a,transparent 72%),#00000012 }
      #view.drag, #view.drag .person { cursor:grabbing }
      #stage, #lines { position:absolute; top:0; left:0; transform-origin:0 0; overflow:visible }
      #lines { width:1px; height:1px }
      .line { pointer-events:none; fill:none; stroke:currentColor; stroke-width:1.55; stroke-linecap:round; stroke-linejoin:round }
      .hit { fill:none; stroke:transparent; stroke-width:14; pointer-events:stroke; cursor:pointer }
      g { color:#94909f }
      g.active { color:color-mix(in srgb,var(--purple) 76%,transparent) }
      g:hover, g.hot { color:var(--purple) }
      g:hover .line, g.hot .line { stroke-width:2.5 }
      button { appearance:none; padding:0; border:0; color:inherit; font:inherit; cursor:pointer;
        background:none; outline-offset:3px; border-radius:8px }
      button:focus-visible { outline:2px solid var(--purple) }
      .person, .edge { display:flex; position:absolute; align-items:center; justify-content:center;
        transform:translate(-50%,-50%); touch-action:none }
      .person { width:50px; height:50px; border-radius:50%; font-weight:600; font-size:17px;
        background:var(--fg); border:1.5px solid var(--tone); color:var(--tone); z-index:2;
        box-shadow:inset 0 0 0 30px color-mix(in srgb,var(--tone) 12%,transparent),0 3px 8px #0002 }
      .person[aria-pressed=true], .person:hover, .person.target {
        box-shadow:inset 0 0 0 30px color-mix(in srgb,var(--tone) 20%,transparent),0 0 0 4px var(--bg),
          0 0 0 5.5px var(--tone),0 0 32px color-mix(in srgb,var(--tone) 24%,transparent) }
      .person.target { --tone:#94e6be !important }
      .present::after { content:''; position:absolute; width:8px; height:8px; border:2px solid var(--bg);
        background:#86dbb0; border-radius:50%; right:-1px; top:0 }
      .caption { position:absolute; top:calc(100% + 10px); max-width:110px; color:var(--ink,#f3f2f7);
        font:550 13px/18px system-ui,sans-serif; text-shadow:0 1px 5px var(--bg),0 0 4px var(--bg) }
      .above .caption { bottom:calc(100% + 10px); top:auto }
      .person[aria-pressed=true] .caption { color:var(--purple) }
      .caption span, .edge span { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
      .caption small { display:block; color:var(--gray); font:400 11px/16px system-ui,sans-serif }
      .edge { padding:3px 8px; min-height:23px; max-width:106px; border-radius:12px; font-size:11.5px;
        color:var(--gray); background:var(--bg); border:1px solid var(--rim); z-index:1 }
      .edge.active { color:var(--purple) }
      .edge:hover, .edge:focus-visible { color:var(--purple); border-color:currentColor; z-index:3 }
      nav { position:absolute; bottom:12px; display:flex; align-items:center; gap:1px; z-index:4;
        border:1px solid var(--rim); border-radius:10px; padding:2px; color:var(--gray); background:var(--bg) }
      #camera { left:12px }
      #pages { right:12px; font-size:12px; font-variant-numeric:tabular-nums }
      nav button { width:28px; height:27px; display:grid; place-items:center }
      nav button:hover { background:#ffffff12; color:var(--ink,#f3f2f7) }
      nav svg { fill:none; stroke:currentColor; stroke-width:1.6; stroke-linecap:round; stroke-linejoin:round }
    </style>
    <div id="view" role="group" aria-label="Character map">
      <div id="stage"><svg id="lines" aria-hidden="true"></svg></div>
    </div>
    <nav id="camera" aria-label="Map controls"></nav>
    <nav id="pages" aria-label="More characters" hidden></nav>`);
  container.append(host);
  const get = id=>root.getElementById(id);
  const view=get('view'), stage=get('stage'), lines=get('lines'), pages=get('pages');
  const place=(el,x,y)=>{ el.style.left=x+'px'; el.style.top=y+'px'; };
  const button = (label,action)=>{
    const el = document.createElement('button');
    el.type='button';
    el.title=label;
    el.setAttribute('aria-label',label);
    el.onclick=action;
    return el;
  };
  function control(group,title,d,action) {
    const el=button(title,action);
    el.innerHTML='<svg width="17" height="17" aria-hidden="true" viewBox="0 0 24 24"><path d="'+d+'"/></svg>';
    get(group).append(el);
  }
  const palette=['#c5abfc','#87d7cc','#8cbaf2','#e1b493','#c0d793','#e3a9c5'];
  const nodes=new Map();
  let links=[], data, focus, presence, tasks, signature, page=0, count=1, drag;
  let scale=1, x=0, y=0, width=0, height=0;
  function camera() {
    stage.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
    view.style.backgroundPosition=x+'px '+y+'px,center,center';
  }
  function fit() {
    scale=Math.min(1,view.clientWidth/width,(view.clientHeight-42)/height);
    x=view.clientWidth/2;
    y=(view.clientHeight-42)/2;
    camera();
  }
  function zoom(factor,cx=view.clientWidth/2,cy=(view.clientHeight-42)/2) {
    const next=Math.max(.5,Math.min(scale*factor,2.4));
    x=cx+(x-cx)*next/scale;
    y=cy+(y-cy)*next/scale;
    scale=next;
    camera();
  }
  control('camera',tr('Zoom out'),'M5 12h14',()=>zoom(.82));
  control('camera',tr('Zoom in'),'M5 12h14M12 5v14',()=>zoom(1/.82));
  control('camera',tr('Fit map'),'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5',()=>{
    signature=null;
    render();
  });
  const counter=document.createElement('span');
  const turn=step=>{ page=(page+step+count)%count; render(); };
  control('pages',tr('Previous group'),'m14 6-6 6 6 6',()=>turn(-1));
  pages.append(counter);
  control('pages',tr('Next group'),'m10 6 6 6-6 6',()=>turn(1));

  // Arrange direct neighbors around a stable anchor. A focus change in a
  // small graph keeps the positions and zoom, even while an entry is edited.
  function position(i,n) {
    const rx=width/2-65, ry=height/2-78;
    if (n===1) return [0,-15];
    if (n===2) return [(i?1:-1)*Math.min(rx,138),-12];
    if (n===3) return i ? [(i===1?-1:1)*rx*.8,ry] : [0,-ry];
    if (i===0) return [0,0];
    if (n===5) return [(i<3?1:-1)*rx*.92,(i%2?1:-1)*ry];
    if (i===1) return [0,-ry];
    if (i<4) return [(i===2?1:-1)*rx*.8,ry];
    return [(i===4?1:-1)*rx,-ry*.38];
  }
  function person(name,i,n) {
    const [x,y]=position(i,n);
    const el=button(name,()=>select(name));
    el.className='person'+(y< -20?' above':'');
    el.dataset.character=name;
    const words=name.split(/\s+/);
    const first=s=>Array.from(s)[0] || '';
    el.textContent=(first(words[0])+(words.length>1 ? first(words.at(-1)) : '')).toUpperCase();
    const caption=document.createElement('div');
    caption.className='caption';
    const title=document.createElement('span'), status=document.createElement('span');
    title.textContent=name;
    const small=document.createElement('small');
    small.append(status);
    caption.append(title,small);
    el.append(caption);
    stage.append(el);
    const node={name,x,y,el,status,caption,tone:palette[data.characters.indexOf(name)%palette.length]};
    nodes.set(name,node);
    place(el,x,y);
  }
  function line(edge,both) {
    const {from,to,relation}=edge;
    const g=document.createElementNS(lines.namespaceURI,'g');
    g.innerHTML='<path class="hit"/><path class="line"/>';
    const el=button(from+' → '+to+' · '+relation,()=>editLink(from,to));
    el.className='edge';
    const text=document.createElement('span');
    text.textContent=relation;
    el.append(text);
    el.onmouseenter=()=>g.classList.add('hot');
    el.onmouseleave=()=>g.classList.remove('hot');
    g.onclick=el.onclick;
    lines.append(g);
    stage.append(el);
    return {a:nodes.get(from),b:nodes.get(to),both,g,el};
  }
  // Draw arrows in local coordinates. Reciprocal links bend in opposite
  // directions so the two labels and hit areas stay independent.
  function route({a,b,both,g,el}) {
    const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1;
    const u=dx/len,v=dy/len;
    const bend=both ? 32+40*Math.abs(v) : 0;
    const cx=(a.x+b.x)/2-v*bend,cy=(a.y+b.y)/2+u*bend;
    const tip=(p,r)=>{
      const theta=Math.atan2(cy-p.y,cx-p.x);
      const ox=Math.cos(theta),oy=Math.sin(theta);
      // Avoid drawing into the caption when a spoke points down the center.
      if ((p.y< -20 ? -oy : oy)>.6 && Math.abs(ox)*51<p.caption.offsetWidth/2) {
        r=(40+p.caption.offsetHeight)/Math.abs(oy);
      }
      return [p.x+ox*r,p.y+oy*r,ox,oy];
    };
    const [ax,ay]=tip(a,33),[bx,by,tx,ty]=tip(b,35);
    const path='M'+ax+' '+ay+' Q'+cx+' '+cy+' '+bx+' '+by;
    g.firstChild.setAttribute('d',path);
    g.lastChild.setAttribute('d',path+' m'+(tx*8-ty*4)+' '+(ty*8+tx*4)+' L'+bx+' '+by+' l'+(tx*8+ty*4)+' '+(ty*8-tx*4));
    const cap=both && Math.abs(v)>.85 ? 84 : 106;
    el.style.maxWidth=Math.max(46,Math.min(cap,Math.hypot(bx-ax,by-ay)-30+70*Math.abs(v)))+'px';
    place(el,(ax+2*cx+bx)/4,(ay+2*cy+by)/4);
  }
  function render() {
    if (!data || !view.clientWidth || view.clientHeight<50) return;
    const names=data.characters;
    host.hidden=!names.length;
    if (!names.length) return;
    const max=view.clientHeight<236 ? 2 : view.clientWidth<455 || view.clientHeight<363 ? 3 : 6;
    const spread=max>3 && names.length>3;
    const w=Math.max(view.clientWidth,spread?590:360);
    const h=Math.max(view.clientHeight-42,spread?438:max===2 ? 136:320);
    const degree=new Map(names.map(name=>[name,0]));
    for (const {from,to} of data.relations) {
      degree.set(from,degree.get(from)+1);
      degree.set(to,degree.get(to)+1);
    }
    const hub=names.length>Math.min(3,max) && focus && degree.has(focus) ? focus :
      names.reduce((best,name)=>degree.get(name)>degree.get(best)?name:best);
    const others=names.filter(name=>name!==hub);
    const adjacent=new Set(data.relations.filter(e=>e.from===hub || e.to===hub).flatMap(e=>[e.from,e.to]));
    others.sort((a,b)=>Number(adjacent.has(b))-Number(adjacent.has(a)));
    count=Math.max(1,Math.ceil(others.length/(max-1)));
    if (page>=count) page=0;
    const visible=[hub,...others.slice(page*(max-1),(page+1)*(max-1))];
    const next=JSON.stringify([visible,w,h]);
    if (signature!==next) {
      signature=next;
      width=w; height=h;
      nodes.clear();
      stage.querySelectorAll('.person').forEach(el=>el.remove());
      visible.forEach((name,i)=>person(name,i,visible.length));
      fit();
    }
    pages.hidden=count<2;
    counter.textContent=(page+1)+' / '+count;
    for (const n of nodes.values()) {
      const total=tasks.get(n.name);
      n.status.textContent=total ? tr(total===1?'{count} open task':'{count} open tasks').replace('{count}',total) : '';
      n.el.title=[n.name,n.status.textContent,presence.has(n.name)&&tr('Present')].filter(Boolean).join(' · ');
      n.el.classList.toggle('present',presence.has(n.name));
      n.el.setAttribute('aria-pressed',String(n.name===focus));
      n.el.style.setProperty('--tone',n.name===focus?'var(--purple)':n.tone);
    }
    links.forEach(l=>l.el.remove());
    lines.replaceChildren();
    // Extra chords across the center obscure the selected person's links.
    // In a larger cast, focus either endpoint to see those connections.
    const edges=data.relations.filter(e=>{
      if (!nodes.has(e.from) || !nodes.has(e.to)) return false;
      if (!spread || e.from===hub || e.to===hub) return true;
      const a=nodes.get(e.from), b=nodes.get(e.to);
      return Math.hypot(a.x+b.x,a.y+b.y)>Math.min(width,height)*.6;
    });
    links=edges.map(e=>line(e,edges.some(o=>o.from===e.to && o.to===e.from)));
    for (const link of links) {
      const active=link.a.name===focus || link.b.name===focus;
      link.el.classList.toggle('active',active);
      link.g.classList.toggle('active',active);
      route(link);
    }
  }

  view.onwheel=e=>{
    e.preventDefault();
    const rect=view.getBoundingClientRect();
    zoom(Math.exp(-Math.max(-80,Math.min(80,e.deltaY))*.0025),e.clientX-rect.left,e.clientY-rect.top);
  };
  view.onpointerdown=e=>{
    if (e.button!==0 || !e.isPrimary || e.target.closest('.edge,.hit')) return;
    const node=nodes.get(e.target.closest('.person')?.dataset.character);
    drag={id:e.pointerId,node,x:node?.x??x,y:node?.y??y,sx:e.clientX,sy:e.clientY};
  };
  view.onpointermove=e=>{
    if (drag?.id!==e.pointerId) return;
    const dx=e.clientX-drag.sx,dy=e.clientY-drag.sy;
    if (!drag.moved && Math.hypot(dx,dy)<5) return;
    if (!drag.moved) {
      drag.moved=true;
      view.setPointerCapture(e.pointerId);
      view.classList.add('drag');
    }
    const n=drag.node;
    if (!n) {
      x=drag.x+dx; y=drag.y+dy;
      camera();
      return;
    }
    n.x=drag.x+dx/scale;
    n.y=drag.y+dy/scale;
    place(n.el,n.x,n.y);
    links.filter(l=>l.a===n || l.b===n).forEach(route);
    drag.target=connect && [...nodes.values()].find(t=>t!==n && Math.hypot(n.x-t.x,n.y-t.y)<40);
    for (const t of nodes.values()) t.el.classList.toggle('target',t===drag.target);
  };
  view.onpointerup=view.onpointercancel=e=>{
    if (drag?.id!==e.pointerId) return;
    const {node,target}=drag;
    view.classList.remove('drag');
    if (target) {
      target.el.classList.remove('target');
      node.x=drag.x; node.y=drag.y;
      place(node.el,node.x,node.y);
      links.forEach(route);
    }
    drag=null;
    if (target && e.type==='pointerup') connect(node.name,target.name);
  };
  const observer=new ResizeObserver(render);
  observer.observe(view);
  return {
    draw(graph,name,options={}) {
      data=graph;
      if (focus!==name) page=0;
      focus=name;
      presence=new Set(options.present || []);
      tasks=options.tasks || new Map();
      if (data.characters.length) host.hidden=false;
      render();
    },
    destroy(){ observer.disconnect(); host.remove(); }
  };
};
