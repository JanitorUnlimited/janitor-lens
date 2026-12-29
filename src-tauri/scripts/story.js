// Join authored records, old scene commitments and the selected reply's
// automatic changes. Never bake this projection into the user's journal.
const lensStory = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const clean=s=>s.trim().replace(/\s+/gu,' ');
  const fold=s=>clean(s).normalize('NFKC').toLowerCase();
  const identity=entry=>entry.version || entry.id;
  const empty=()=>({tasks:[],completed:[],relations:[]});
  const canonical=(s,aliases)=>lensMemoryGraph.canonical(s,aliases);
  const pair=(r,aliases)=>JSON.stringify([r.from,r.to].map(s=>fold(canonical(s,aliases))));
  const match=(e,aliases)=>JSON.stringify([fold(canonical(e.owner,aliases)),fold(e.text)]);

  // An unlocked edit is a baseline. Only a reply generated after that
  // particular edit can supersede it. A swipe restores the baseline.
  // Existing manual links lack an edit ID and retain their original lock.
  function overrides(map,aliases,relations=[]) {
    const changed=new Map(relations.filter(r=>r.editId).map(r=>[pair(r,aliases),r.editId]));
    return map.relations.filter(r=>!r.editId || changed.get(pair(r,aliases))!==r.editId);
  }

  // Older summaries repeat the entire list whenever it changes. Give an
  // unchanged phrase the same local ID across summaries, edits and forks.
  function threadId(text) {
    let a=5381, b=2166136261;
    for (const c of fold(text)) {
      const n=c.codePointAt(0);
      a=Math.imul(a,33)^n;
      b=Math.imul(b^n,16777619);
    }
    return 'thread-'+(a>>>0).toString(36)+'-'+(b>>>0).toString(36);
  }

  function project(document,snapshot) {
    const {events=[],map={},aliases}=document || {};
    const state=snapshot || empty(), completed=new Set(state.completed);
    const updates=new Map((state.updates || []).map(u=>[u.ref,u]));
    const entries=[], origins=new Map(), dismissed=new Set(map.dismissed);
    const recorded=new Set(), phrases=new Set();
    function include(entry,kind,source) {
      if (origins.has(entry.id)) return;
      const task=entry.kind==='task';
      const closed=task && !entry.done && completed.has(identity(entry));
      const update=task && updates.get(identity(entry));
      if (update) {
        const {ref,...fields}=update;
        entry={...entry,...fields};
      }
      entries.push(closed ? {...entry,done:true} : entry);
      origins.set(entry.id,{kind,source,completedByModel:closed});
      if (task) {
        recorded.add(match(entry,aliases));
        phrases.add(fold(entry.text));
      }
    }
    for (const e of map.entries || []) include(e,'manual');
    for (const item of state.tasks) {
      // An edited or dismissed task should not return via the prose recap.
      const duplicate=recorded.has(match(item,aliases));
      phrases.add(fold(item.text));
      if (dismissed.has(item.id) || duplicate) continue;
      include({...item,kind:'task',done:false,visibility:'context',knownBy:[],participants:[],
        location:'',time:''},'model');
    }
    let latest=true;
    for (let i=events.length-1;i>=0;i--) {
      const e=events[i];
      if (!Array.isArray(e.pending)) continue;
      for (const text of e.pending) {
        const id=threadId(text);
        if ((!latest && !completed.has(id)) || dismissed.has(id) || phrases.has(fold(text))) continue;
        const privateScene=e.tags?.some(t=>/^#?(secret|private)$/i.test(t));
        const readers=e.knownBy?.length ? e.knownBy : privateScene ? e.participants : [];
        const visibility=readers?.length ? 'selected' : privateScene ? 'hidden' : 'context';
        include({id,kind:'task',owner:'',text,done:false,visibility,knownBy:readers || [],
          participants:[],location:'',time:''},'scene',e);
      }
      latest=false;
      if (!completed.size) break;
    }
    return {entries,origins,relations:state.relations};
  }

  // Pending lists are historical input only. After projecting them to tasks
  // there must be no second route into a prompt or search result.
  function view(doc,state) {
    const {entries,relations}=project(doc,state);
    const map=doc.map || {people:[],relations:[]};
    let previous=new Set();
    const events=doc.events.map(e=>{
      if (!e.pending) return e;
      const ids=e.pending.map(threadId);
      const additions=ids.filter(id=>!previous.has(id));
      previous=new Set(ids);
      const taskRefs=[...new Set([...(e.taskRefs || []),...additions])];
      return {...e,pending:undefined,...(taskRefs.length && {taskRefs})};
    });
    return {...doc,events,
      map:{...map,entries,relations:[...relations,...overrides(map,doc.aliases,relations)]}};
  }

  const check=ok=>{ if (!ok) throw new Error(tr('Invalid story update.')); };
  function record(data,allowed) {
    check(data && typeof data==='object' && !Array.isArray(data));
    check(Object.keys(data).every(key=>allowed.includes(key)));
  }
  function field(raw,limit,blank=false) {
    check(typeof raw==='string' && (blank || raw.trim()) && Array.from(raw).length<=limit);
    check(!/[\x00-\x1f\x7f]|\{\{(?:image|file):|<\/?(?:lens_state|scene_snapshot|scene_tracking|story_context)\b/i.test(raw));
    return clean(raw);
  }

  function apply(command,prior,doc,refs) {
    if (command==null) return;
    const kinds=['add','update','complete','relations','aliases'];
    record(command,kinds);
    for (const key of kinds) if (Object.hasOwn(command,key)) {
      check(Array.isArray(command[key]) && command[key].length<=12);
    }
    const aliases=doc.aliases, map=doc.map || {};
    const name=raw=>{
      const s=field(raw,128);
      check(!s.includes(','));
      return field(canonical(s,aliases),128);
    };
    const state=prior || empty();
    const updates=new Map((state.updates || []).map(u=>[u.ref,u]));
    const tasks=[...state.tasks], completed=new Set(state.completed);
    const relations=new Map(state.relations.map(r=>[pair(r,aliases),r]));
    const corrections=new Map((map.relations || []).map(r=>[pair(r,aliases),r]));
    // Keep an edited or dismissed task from coming back under a fresh ID.
    // Legacy tasks may have no owner. An exact phrase is their only key.
    const saved=project(doc,state).entries.filter(e=>e.kind==='task');
    const existing=new Set([...saved,...state.tasks].map(e=>match(e,aliases)));
    const unassigned=new Set(saved.filter(e=>!e.owner).map(e=>fold(e.text)));
    const dismissed=new Set(map.dismissed);
    const changed=new Set();
    let dirty=false;
    for (const e of command.add || []) {
      record(e,['owner','text','description','due']);
      const item={owner:name(e.owner),text:field(e.text,256)};
      const key=match(item,aliases);
      if (existing.has(key) || unassigned.has(fold(item.text)) || dismissed.has(threadId(item.text))) continue;
      existing.add(key);
      const id='auto-'+crypto.randomUUID();
      tasks.push({id,...item});
      if (e.description || e.due) updates.set(id,{ref:id,
        ...(e.description && {description:field(e.description,512)}),
        ...(e.due && {due:field(e.due,128)})});
      dirty=true;
    }
    const amended=new Set();
    for (const patch of command.update || []) {
      record(patch,['ref','description','due']);
      const ref=refs.get(patch.ref);
      check(ref && !amended.has(ref) && (patch.description!==undefined || patch.due!==undefined));
      amended.add(ref);
      const next={ref,...updates.get(ref)};
      if (patch.description!==undefined) next.description=field(patch.description,512,true);
      if (patch.due!==undefined) next.due=field(patch.due,128,true);
      if (JSON.stringify(next)===JSON.stringify(updates.get(ref))) continue;
      updates.set(ref,next);
      dirty=true;
    }
    for (const ref of command.complete || []) {
      check(refs.has(ref));
      completed.add(refs.get(ref));
      dirty=true;
    }
    for (const r of command.relations || []) {
      record(r,['from','to','relation']);
      const link={from:name(r.from),to:name(r.to),relation:field(r.relation,256,true)};
      const key=pair(link,aliases);
      check(fold(link.from)!==fold(link.to) && !changed.has(key));
      changed.add(key);
      const correction=corrections.get(key);
      if (correction && !correction.editId) continue;
      const old=relations.get(key);
      const baseline=correction && old?.editId!==correction.editId ? correction : old;
      if (baseline?.relation===link.relation) continue;
      if (correction) link.editId=correction.editId;
      relations.set(key,link);
      dirty=true;
    }
    // Unconfirmed identities travel only with the selected reply. They
    // cannot grant access to restricted memories or change manual aliases.
    const suggestions=[...(state.aliases || [])];
    for (const a of command.aliases || []) {
      record(a,['name','alias']);
      const owner=name(a.name), alias=field(a.alias,128);
      if (alias.includes(',') || fold(owner)===fold(name(alias)) ||
          suggestions.some(s=>fold(s.name)===fold(owner) && fold(s.alias)===fold(alias))) continue;
      if (suggestions.length<64) {
        suggestions.push({name:owner,alias});
        dirty=true;
      }
    }
    check(tasks.length<=256 && completed.size<=1024 && relations.size<=256 && updates.size<=1024);
    if (dirty) {
      const next={tasks,completed:[...completed],relations:[...relations.values()]};
      if (suggestions.length) next.aliases=suggestions;
      if (updates.size) next.updates=[...updates.values()];
      check(new TextEncoder().encode(JSON.stringify(next)).length<=1024*1024);
      return next;
    }
  }

  // The model receives short-lived references only for tasks it can see.
  // Never send stable task IDs, editor flags, hidden notes or a whole graph.
  function turn(doc,snapshot,context) {
    const visible=view(doc,snapshot), map=visible.map;
    const graph=lensMemoryGraph.build(visible.events,doc.aliases,map);
    const refs=new Map(), tasks=[], links=[];
    const present=new Set((context.participants || []).map(n=>fold(canonical(n,doc.aliases))));
    const query=fold(context.text || '');
    const focus=n=>!n ? 0 : (present.has(fold(n)) ? 1 : 0)+(query.includes(fold(n)) ? 2 : 0);
    const taskWeight=e=>focus(e.owner)+e.participants.reduce((v,n)=>Math.max(v,focus(n)),0);
    const candidates=lensMemoryGraph.visibleEntries(visible,context).filter(e=>e.kind==='task')
      .reverse().sort((a,b)=>taskWeight(b)-taskWeight(a));
    let remaining=2400;
    for (const e of candidates) {
      if (tasks.length>=24) break;
      const ref='T'+(tasks.length+1);
      const item={ref,owner:canonical(e.owner,doc.aliases) || undefined,text:e.text.length>320?e.text.slice(0,320)+'…':e.text};
      if (e.description) item.description=e.description;
      if (e.due) item.due=e.due;
      if (e.completeAt) item.completeAt=e.completeAt;
      if (e.visibility==='selected') item.restricted=true;
      const cost=JSON.stringify(item).length;
      if (cost>remaining) continue;
      remaining-=cost;
      tasks.push(item);
      refs.set(ref,identity(e));
    }
    const weight=e=>focus(e.from)+focus(e.to);
    const fixed=new Set((doc.map?.relations || []).filter(r=>!r.editId).map(r=>pair(r,doc.aliases)));
    remaining=1500;
    for (const r of graph.relations.reverse().sort((a,b)=>weight(b)-weight(a))) {
      if (links.length>=12) break;
      const {from,to,relation}=r;
      const link={from,to,relation};
      if (fixed.has(pair(r,doc.aliases))) link.fixed=true;
      const cost=JSON.stringify(link).length;
      if (cost>remaining) continue;
      remaining-=cost;
      links.push(link);
    }
    const data={tasks,relations:links};
    // Send only aliases relevant to this turn, never the full directory.
    const cast=[];
    for (const {name,aliases} of doc.aliases || []) {
      if (!focus(name) && !aliases.some(focus)) continue;
      const item={name,aliases:aliases.slice(0,6)};
      const cost=JSON.stringify(item).length;
      if (cost<=remaining) { cast.push(item); remaining-=cost; }
    }
    if (cast.length) data.characters=cast;
    return {data,resolve:command=>apply(command,snapshot,doc,refs)};
  }

  function changes(before,after) {
    if (!after) return [];
    const old=before || empty(), rows=[];
    for (const e of after.tasks) {
      if (!old.tasks.some(t=>t.id===e.id)) rows.push(tr('New task · ')+e.owner+' · '+e.text);
    }
    const earlier=new Map((old.updates || []).map(u=>[u.ref,u]));
    for (const u of after.updates || []) {
      if (JSON.stringify(earlier.get(u.ref))!==JSON.stringify(u))
        rows.push(tr('Task updated · ')+[u.description,u.due].filter(Boolean).join(' · '));
    }
    for (const id of after.completed) {
      if (old.completed.includes(id)) continue;
      const item=after.tasks.find(t=>t.id===id);
      rows.push(item?tr('Completed · ')+item.owner+' · '+item.text:tr('Completed a saved task'));
    }
    const links=new Map(old.relations.map(r=>[pair(r),r.relation]));
    for (const r of after.relations) {
      if (links.get(pair(r))!==r.relation) rows.push(r.from+' → '+r.to+' · '+(r.relation || tr('Link ended')));
    }
    return rows;
  }

  return {project,view,turn,changes,overrides,threadId};
})();
