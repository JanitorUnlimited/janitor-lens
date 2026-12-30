// Source ranges belong to the saved scene. Keep originals separate from the
// editable journal and never send tracker snapshots with a transcript read.
const lensMemoryArchive = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const clean = text => text
    .replace(/<(think|lens_state|scene_snapshot|scene_tracking|story_context)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi,'')
    .replace(/\{\{(?:image|file):[^{}]*\}\}/gi,'[Attachment omitted]');
  const ref = async row => ({id:row.id,key:await lensTrackers.fingerprint(row)});

  // Older archives used the first 128 characters of the card title. Correct
  // only that exact bot label on read, preserving historical names and text.
  function speakers(chat,rows) {
    const info = lensModelRoutes.chatStoreFor(chat)?.chatInfo;
    if (String(info?.chat?.id)!==chat) return rows;
    const character = info.character ?? info.chat.character;
    const title = typeof character?.name==='string' && character.name.slice(0,128);
    const name = lensCharacterName(character);
    if (!title || !name || title===name) return rows;
    return rows.map(row=>row.role==='assistant' && row.speaker===title ? {...row,speaker:name} : row);
  }

  async function capture(event,history,expected) {
    const start = history.findIndex(r=>r.id===event.from);
    const end = history.findIndex(r=>r.id===event.to);
    if (start<0 || end<start || end-start>=512) return;
    const turns = history.slice(start,end+1);
    if (expected && (expected.length!==turns.length || expected.some((r,i)=>
      r.id!==turns[i].id || r.role!==turns[i].role || r.text!==turns[i].text))) {
      throw new Error(tr('The source messages changed. Reopen Memory and generate the scene again.'));
    }
    const rows = await Promise.all(turns.map(async row=>({
      ...await ref(row),role:row.role,text:clean(row.text),...(row.speaker ? {speaker:row.speaker} : {})
    })));
    const prior = start ? await ref(history[start-1]) : {id:'_inventory_initial',key:'0'.repeat(64)};
    return {event:event.id,rows,prior};
  }

  function range(turns,event) {
    const start = turns.findIndex(r=>r.id===event.from);
    const end = turns.findIndex(r=>r.id===event.to);
    return turns.slice(start,end+1);
  }

  async function prepare(session) {
    const sources = [];
    if (!session.document.archive) return sources;
    const wanted = session.document.events.filter(e=>!e.detached && (session.staged.has(e.id) ||
      (!session.wasArchiving && !session.archived.has(e.id))));
    if (!wanted.length) return sources;
    let history;
    try { history = session.source.turns(true); }
    catch (e) { if (session.staged.size) throw e; else return sources; }
    for (const event of wanted) {
      const source = await capture(event,history,session.staged.get(event.id));
      if (source) sources.push(source);
      else if (session.staged.has(event.id)) throw new Error(tr('Load the original messages and select the saved reply before archiving.'));
    }
    return sources;
  }

  function diffInventory(changes,id,before,after) {
    const index = state=>new Map((state?.items || []).map(item=>[item.id,item]));
    const old = index(before), next = index(after);
    const describe = item=>item ? [item.owner,item.quantity+' × '+item.name,item.category,...(item.tags||[])].filter(Boolean).join(' · ') : '—';
    for (const key of new Set([...old.keys(),...next.keys()])) {
      const a = describe(old.get(key)), b = describe(next.get(key));
      if (a!==b) changes.push({id,label:tr('Inventory'),before:a,after:b});
    }
  }

  async function changes(chat,{prior,rows}) {
    const [baseline,...snapshots] = await lensTrackers.snapshots(chat,[prior,...rows]);
    const labels = new Map(lensTrackers.settings().fields.map(f=>[f.id,lensTrackers.displayName?.(f) ?? f.name]));
    const describe = v=>Array.isArray(v) ? v.join(', ') || '—' : String(v ?? '—');
    const changes = [], previous = {...baseline};
    snapshots.forEach((state,i)=>{
      const id = rows[i].id;
      for (const [field,value] of Object.entries(state || {})) {
        const old = previous[field];
        if (field==='inventory') diffInventory(changes,id,old,value);
        else if (describe(old)!==describe(value)) {
          changes.push({id,label:labels.get(field) || field,before:describe(old),after:describe(value)});
        }
        previous[field] = value;
      }
    });
    return changes;
  }

  async function inspect(session,event) {
    if (event.detached) throw new Error(tr('The original dialogue was deleted. This scene was kept as a memory.'));
    session.source.check();
    const chat = session.source.chat;
    const saved = session.document.archive && session.archived.has(event.id) && !session.staged.has(event.id);
    const source = saved ? await session.invoke({type:'memorysources',event:event.id})
      : await capture(event,session.source.turns(true),session.staged.get(event.id));
    if (!source) throw new Error(tr('Source unavailable. Load the original messages and select the saved reply.'));
    const excluded = lensContext.read(chat).excluded;
    const rows = source.rows.filter(row=>!excluded.has(row.id));
    const prior = excluded.has(source.prior?.id) ? undefined : source.prior;
    if (!rows.length) throw new Error(tr('These messages are excluded from context.'));
    return {origin:saved?'archive':'live',rows:saved?speakers(chat,rows):rows,changes:await changes(chat,{prior,rows})};
  }

  return {clean,prepare,range,inspect,speakers};
})();
