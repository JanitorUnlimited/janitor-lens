// Advanced settings affect the approved provider request only. Never change
// the transcript posted to Janitor, or persist the text of a conversation.
const lensContext = (() => {
  const t = typeof lensT === 'function' ? lensT : key => key;
  const key = id => 'janitor-lens:context:2:' + id;
  const fields = ['pinned','excluded','files','omitted'];
  const enabled = key=>typeof lensFeatures==='undefined' || lensFeatures.on(key);
  function constrain(prefs) {
    if (!enabled('avatars')) prefs.character=prefs.persona=false;
    if (!enabled('web')) prefs.world=prefs.links=false;
    if (!enabled('context')) {
      // Turning off the controls must never widen an existing exclusion.
      prefs.pinned.clear();
      prefs.files.clear();
    }
    for (const id of prefs.omitted || []) prefs.files.delete(id);
  }
  function read(id = lensAttachmentChat()?.id) {
    let source;
    try { source = JSON.parse(localStorage.getItem(key(id))); } catch {}
    const result = {
      recent: Number.isInteger(source?.recent) ? Math.min(16,Math.max(0,source.recent)) : 5,
      size: [512,1024,1536].includes(source?.size) ? source.size : null,
      character: source?.character === true, persona: source?.persona === true,
      world:source?.world === true, links:source?.links === true,
      webProvider:source?.webProvider === 'tavily' ? 'tavily' : 'keenable',
      adaptive: source?.adaptive !== false,
    };
    for (const field of fields) {
      result[field] = new Set(Array.isArray(source?.[field]) ?
        source[field].filter(x=>typeof x === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(x)) : []);
    }
    if (source?.branchExclusions) result.branchExclusions=source.branchExclusions;
    return result;
  }
  function notify(message) {
    if (typeof lensFeedback!=='undefined') return lensFeedback.notify(message);
    const box = document.createElement('div');
    box.setAttribute('role','status');
    box.textContent = message;
    box.style.cssText = 'position:fixed;z-index:2147483647;bottom:24px;left:50%;transform:translateX(-50%);background:var(--lens-raised,#34353d);color:white;padding:11px 16px;font:14px/1.5 system-ui;border-radius:12px;box-shadow:0 6px 24px #0005';
    document.body.append(box);
    setTimeout(()=>box.remove(),4200);
  }
  function save(id,prefs) {
    if (!id) return;
    try {
      localStorage.setItem(key(id), JSON.stringify(prefs, (_,v) => v instanceof Set ? [...v] : v));
      window.dispatchEvent(new Event('lens-context-changed'));
    } catch { notify(t('Could not save chat settings.')); }
  }
  function forget(id) {
    if (pending?.id===id) pending=null;
    try { localStorage.removeItem(key(id)); } catch {}
  }
  function forgetRow(id,rows) {
    const prefs = read(id);
    let changed = false;
    for (const row of Array.isArray(rows) ? rows : [rows]) {
      if (prefs.pinned.delete(row)) changed = true;
      if (prefs.excluded.delete(row)) changed = true;
    }
    if (changed) save(id,prefs);
  }
  function toggle(id,field,value) {
    const prefs = read(id);
    if (!prefs[field].delete(value)) {
      prefs[field].add(value);
      if (field === 'pinned') prefs.excluded.delete(value);
      if (field === 'excluded') prefs.pinned.delete(value);
      if (field === 'files') prefs.omitted.delete(value);
      if (field === 'omitted') prefs.files.delete(value);
    }
    save(id,prefs);
    return prefs[field].has(value);
  }
  const review = 'Check branch exclusions in Lens Settings → Context → Pinned & excluded before sending.';
  function ensureResolved(prefs) {
    if (prefs.branchExclusions) throw new Error(t(review));
  }
  // The child can appear in a different tab, after a reload, or in pages.
  // Stage the mask before hashing. Never persist the conversation itself.
  async function inherit(source,target,rows) {
    if (source===target) return;
    const parent=read(source), child=read(target);
    if (child.branchExclusions || !(parent.excluded.size || parent.omitted.size || parent.branchExclusions)) return;
    const known=source===lensAttachmentChat()?.id ? lensHistory.all() : rows || [];
    const files=list=>new Set(list.flatMap(row=>(row.files || []).map(file=>file.id)));
    const visibleFiles=files(known), inheritedFiles=files(rows || []);
    // Keep the mask for unknown pages. Omission keys stay stable when a
    // fork changes message IDs. Only drop files known to follow the cut.
    for (const id of parent.omitted) if (!rows || inheritedFiles.has(id) || !visibleFiles.has(id)) {
      child.files.delete(id);
      child.omitted.add(id);
    }
    const indexes=[];
    rows?.forEach((row,i)=>{ if (parent.excluded.has(row.id)) indexes.push(i); });
    const knownIds=new Set(known.map(row=>row.id));
    const unknown=!!parent.branchExclusions || [...parent.excluded].some(id=>!rows || !knownIds.has(id));
    if (!unknown && !indexes.length) {
      if (child.omitted.size) save(target,child);
      return;
    }
    const token=crypto.randomUUID();
    child.branchExclusions={token,unknown};
    save(target,child);
    if (!indexes.length) return;
    try {
      const path=await lensMemoryBranch.keys(rows);
      const latest=read(target);
      if (!path || latest.branchExclusions?.token!==token) return;
      latest.branchExclusions={token,unknown,path,indexes};
      save(target,latest);
      await resolveBranch(target);
    } catch { notify(t(review)); }
  }
  async function resolveBranch(id) {
    if (!id || id!==lensAttachmentChat()?.id) return;
    const stage=read(id).branchExclusions;
    if (!stage?.path || !Array.isArray(stage.indexes)) return;
    const rows=lensHistory.list();
    const matched=await lensMemoryBranch.match(stage.path,rows);
    if (!matched || id!==lensAttachmentChat()?.id) return;
    const latest=lensHistory.list();
    if (latest.length!==rows.length || latest.some((row,i)=>row!==rows[i])) return;
    const prefs=read(id);
    if (prefs.branchExclusions?.token!==stage.token || !stage.indexes.every(i=>matched[i]?.id)) return;
    for (const i of stage.indexes) {
      prefs.pinned.delete(matched[i].id);
      prefs.excluded.add(matched[i].id);
    }
    if (stage.unknown) prefs.branchExclusions={token:stage.token,unknown:true};
    else delete prefs.branchExclusions;
    save(id,prefs);
  }
  const resolveHere=()=>resolveBranch(lensAttachmentChat()?.id).catch(()=>notify(t(review)));
  window.addEventListener('lens-history-changed',resolveHere);
  (typeof lensAccount!=='undefined' && lensAccount.onStorage || (fn=>window.addEventListener('storage',fn)))(e=>{
    if (e.key===key(lensAttachmentChat()?.id) && e.newValue) resolveHere();
  });
  let pending;
  function arm(direction) {
    pending = {id:lensAttachmentChat()?.id, direction:direction.trim().slice(0,2000), until:performance.now()+10000};
  }
  // An aborted Continue must never affect a subsequent ordinary send.
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' || (e.key === 'Enter' && e.target.closest?.('textarea,[contenteditable=true]'))) pending = null;
  },true);
  window.addEventListener('click', e => {
    if (e.target.closest?.('[class*="_sendButton_"],button[aria-label="Send" i],button[aria-label="Отправить"],button[type=submit]')) pending = null;
  },true);
  window.addEventListener('lens-attachments-cleared', () => {
    const id = lensAttachmentChat()?.id;
    const prefs = read(id);
    if (prefs.files.size || prefs.omitted.size) {
      prefs.files.clear();
      prefs.omitted.clear();
      save(id,prefs);
    }
  });

  function snapshot(chat) {
    const next = pending;
    pending = null;
    if (!chat || chat.id !== lensAttachmentChat()?.id) return;
    const prefs = read(chat.id);
    constrain(prefs);
    const direction = next?.id === chat.id && next.until >= performance.now() ? next.direction : null;
    const tracking = typeof lensTrackers !== 'undefined' && lensTrackers.capture(chat.id,prefs.world || prefs.links);
    const rows = tracking || prefs.pinned.size || prefs.files.size || prefs.excluded.size || prefs.omitted.size || prefs.branchExclusions ? lensHistory.list() : [];
    const refs = prefs.character || prefs.persona ? lensAvatars.snapshot(chat.id,prefs) : [];
    return {chatId:chat.id,prefs,rows,refs,direction,tracking,priority:[]};
  }
  const textOf = m => typeof m.content === 'string' ? m.content : Array.isArray(m.content)
    ? m.content.filter(p=>p?.type === 'text').map(p=>p.text).join('') : '';
  const normalize = s => s.replace(/\s+/g,' ').trim();
  const turn = m => m?.role === 'assistant' || m?.role === 'user';
  const explicit = m => (m.message_id ?? m.id) == null ? null : String(m.message_id ?? m.id);
  function blocked(message) {
    notify(message);
    throw new Error(message);
  }

  // Anonymous messages cannot be checked against a missing row. Give the
  // first history request time to arrive, then stop before contacting a model.
  async function awaitExclusions(messages,settings) {
    const {prefs,chatId,signal}=settings;
    if (prefs.branchExclusions) {
      await resolveBranch(chatId);
      const latest=read(chatId);
      if (latest.branchExclusions || lensAttachmentChat()?.id!==chatId) blocked(t(review));
      for (const id of latest.excluded) prefs.excluded.add(id);
      delete prefs.branchExclusions;
    }
    if (!prefs.excluded.size) return;
    const turns=messages.filter(turn);
    if (!turns.some(m=>explicit(m)===null)) return;
    const ids=new Set(turns.map(explicit));
    const unresolved=rows=>{
      const loaded=new Set(rows.map(row=>row.id));
      const missing=new Set([...prefs.excluded].filter(id=>!ids.has(id) && !loaded.has(id)));
      settings.mask=[];
      if (missing.size && lensAttachmentChat()?.id===chatId) {
        // An inactive swipe is still a known message. Keep it available for
        // exclusion matching only, without adding it to the active storyline.
        settings.mask=lensHistory.all().filter(row=>missing.has(row.id) && lensHistory.hidden(row.id));
        for (const row of settings.mask) missing.delete(row.id);
        if (missing.size && typeof lensMemorySource!=='undefined') {
          const extra=lensMemorySource.current(chatId)?.exclusionRows?.(missing) || [];
          for (const row of extra) missing.delete(row.id);
          settings.mask.push(...extra);
        }
      }
      return !!missing.size;
    };
    if (!unresolved(settings.rows)) return;
    const update=()=>{
      if (lensAttachmentChat()?.id!==chatId) return false;
      const rows=lensHistory.list();
      if (unresolved(rows)) return false;
      settings.rows=rows;
      return true;
    };
    if (update()) return;
    await new Promise(resolve=>{
      const done=()=>{
        clearTimeout(timer);
        window.removeEventListener('lens-history-changed',check);
        signal?.removeEventListener('abort',done);
        resolve();
      };
      const check=()=>{ if (update()) done(); };
      const timer=setTimeout(done,900);
      window.addEventListener('lens-history-changed',check);
      signal?.addEventListener('abort',done,{once:true});
      if (signal?.aborted) done();
    });
    if (signal?.aborted) throw signal.reason;
    if (!update()) blocked(t('Cannot verify exclusions. Load older messages or review Pinned & excluded in Context.'));
  }

  // Prefer IDs. Providers often receive plain role/content pairs instead.
  // Align repeated exact messages newest-first and never substring-delete.
  function indexTurns(messages,rows,excluded) {
    const ids = new Map(rows.map(row=>[row.id,row]));
    const text = new Map();
    for (const row of rows) {
      const phrase = normalize(row.text);
      if (!phrase) continue;
      if (!text.has(phrase)) text.set(phrase,[]);
      text.get(phrase).push(row);
    }
    const matches = new Map(), used = new Set();
    for (const m of messages) {
      if (!turn(m)) continue;
      const row = ids.get(explicit(m));
      if (row && (!row.role || row.role === m.role)) {
        matches.set(m,row);
        used.add(row);
      }
    }
    const mixed=new Map();
    for (let i=messages.length-1; i>=0; i--) {
      const m = messages[i];
      if (!turn(m) || explicit(m)!==null) continue;
      const phrase = normalize(textOf(m));
      const options = text.get(phrase) || text.get(phrase.replace(/^[^:\n]{1,60}:\s+/,''));
      if (excluded.size && options) {
        let roles=mixed.get(options);
        if (!roles) mixed.set(options,roles=new Map());
        if (!roles.has(m.role)) {
          const candidates=options.filter(r=>!used.has(r) && (!r.role || r.role===m.role));
          roles.set(m.role,{candidates,count:0});
        }
        roles.get(m.role).count++;
      }
      const row = options?.findLast(r=>!used.has(r) && (!r.role || r.role === m.role));
      if (row) {
        matches.set(m,row);
        used.add(row);
      }
    }
    for (const roles of mixed.values()) for (const {candidates,count} of roles.values()) {
      const hidden=candidates.filter(row=>excluded.has(row.id)).length;
      if (hidden && (count>candidates.length || count<candidates.length && hidden<candidates.length)) {
        blocked(t('Repeated messages make an exclusion ambiguous. Review Pinned & excluded in Context.'));
      }
    }
    return {matches,used};
  }
  function instructions(messages,text) {
    const system = messages.find(m=>m.role === 'system' && typeof m.content === 'string');
    if (system) system.content += '\n\n' + text;
    else messages.unshift({role:'system', content:text});
  }
  function history(messages,{rows,prefs,mask}) {
    const {matches,used} = indexTurns(messages,mask?.length ? [...mask,...rows] : rows,prefs.excluded);
    messages = messages.filter(m=>!turn(m) || !prefs.excluded.has(explicit(m) ?? matches.get(m)?.id));
    const pinned = new Set();
    const seen = new Set(messages.filter(m=>m.role === 'user')
      .flatMap(m=>lensHistory.attachments(textOf(m)).map(f=>f.id)));
    const extra = [];
    for (const row of rows) {
      if (prefs.excluded.has(row.id)) continue;
      const full = prefs.pinned.has(row.id);
      if (row.role !== 'assistant') {
        for (const file of row.files) if (full || prefs.files.has(file.id)) pinned.add(file.id);
      }
      if (full && !used.has(row)) {
        // Preserve the original role even when Janitor trimmed the turn.
        // Never promote pinned text to system instructions.
        const restored = {role:row.role || 'user',content:row.text};
        matches.set(restored,row);
        extra.push(restored);
        row.files.forEach(file=>seen.add(file.id));
      } else if (row.role !== 'assistant') {
        for (const file of row.files) {
          if (prefs.files.has(file.id) && !seen.has(file.id)) {
            extra.push({role:'user',content:'[Pinned attachment]\n'+file.tag});
            seen.add(file.id);
          }
        }
      }
    }
    // A selected attachment can still be in the request while its row is virtualized.
    for (const id of prefs.files) if (seen.has(id)) pinned.add(id);
    const start = messages.findIndex(turn);
    messages.splice(start < 0 ? messages.length : start,0,...extra);
    // A regenerated reply is absent from the source turns. Check this
    // before counting any copies restored by Pin or removed by Exclude.
    const tail = rows.at(-1);
    const replacing = tail && tail.role !== 'user' && !used.has(tail) ? tail.id : null;
    return {messages,pinned,matches,replacing};
  }

  async function enrich(body,settings) {
    if (!settings) return body;
    let payload;
    try { payload = JSON.parse(body); } catch { return body; }
    if (!Array.isArray(payload?.messages) || !payload.messages.some(turn)) return body;
    if (typeof lensFeatures!=='undefined') await lensFeatures.ready;
    const {prefs} = settings;
    constrain(prefs);
    await awaitExclusions(payload.messages,settings);
    const direction=enabled('continue') && settings.direction;
    const refs=enabled('avatars') ? settings.refs : [];
    const last = payload.messages.findLast(turn);
    const current = !direction && last.role === 'user' ? last : null;
    const textReply = !payload.response_format || payload.response_format.type === 'text';
    const journal = textReply && enabled('memory') && typeof lensMemoryRecall!=='undefined' && await lensMemoryRecall.load(settings.chatId);
    if (journal && !settings.rows.length && lensAttachmentChat()?.id===settings.chatId) settings.rows = lensHistory.list();
    const web=textReply && (prefs.world || prefs.links) && typeof lensWeb!=='undefined' &&
      !payload.tools?.length && !payload.functions?.length && !payload.messages.some(m=>m.role==='tool' || m.tool_calls?.length);
    if (!web && !journal && !settings.tracking && !direction && !settings.rows.length && !prefs.excluded.size && !prefs.character && !prefs.persona && !prefs.omitted?.size && !body.includes('{{image:')) return body;
    const {messages,pinned,matches,replacing} = history(payload.messages,settings);
    if (!messages.some(turn)) throw new Error(t('All chat messages are excluded. Include a message and try again.'));
    // Keep original markers for matching history, then strip excluded references
    // before pinned rows, web input or attachment expansion can expose them.
    if (prefs.omitted?.size) {
      const redact = text=>text.replace(lensHistory.marker,(tag,kind,id)=>prefs.omitted.has(id) ? '[Attachment omitted]' : tag);
      for (const message of messages) {
        if (typeof message.content==='string') message.content=redact(message.content);
        else if (Array.isArray(message.content)) for (const part of message.content) {
          if (part?.type==='text' && typeof part.text==='string') part.text=redact(part.text);
        }
      }
    }
    const query = current && messages.includes(current) ? textOf(current) : '';
    const reference=web && await lensWeb.prepare(settings,query,current,messages,instructions);
    if (direction) instructions(messages,'Scene direction for this reply only. Continue the previous assistant response. Keep the user’s choices and dialogue under their control.\n'+direction);
    if (settings.tracking && textReply) {
      settings.tracker = await settings.tracking.inject(messages,matches,settings,instructions,replacing,journal);
    }
    if (journal) lensMemoryRecall.inject(journal,settings,messages,matches,replacing,query,instructions);

    // Allocate image slots by priority while preserving message and part order.
    const all = [];
    let nativeImages = 0;
    for (const [position,message] of messages.entries()) {
      if (message.role !== 'user') continue;
      if (Array.isArray(message.content)) nativeImages += message.content.filter(p=>p?.type === 'image_url').length;
      const files = lensHistory.attachments(textOf(message));
      if (files.some(f=>pinned.has(f.id))) settings.priority.push(position);
      for (const f of files) {
        if (f.kind === 'image') all.push({message,id:f.id});
      }
    }
    const keep = new Set(all.filter(f=>f.message === current));
    let slots = 16 - nativeImages - keep.size;
    const pinnedIds = new Set([...keep].map(f=>f.id));
    for (const item of [...all].reverse()) {
      if (slots < 1) break;
      if (pinned.has(item.id) && !pinnedIds.has(item.id)) {
        keep.add(item);
        pinnedIds.add(item.id);
        slots--;
      }
    }
    const target = messages.find(m=>m.role === 'user');
    const chosen = target ? refs.slice(0,Math.max(0,slots)) : [];
    const pictures = await Promise.all(chosen.map(async ref => {
      try { return {label:ref.label,url:await lensAvatars.resolve(ref)}; }
      catch { return null; }
    }));
    const available = pictures.filter(Boolean);
    if (available.length < Number(prefs.character)+Number(prefs.persona)) {
      notify(t('Some avatar references were unavailable or did not fit. Continuing without them.'));
    }
    let recent = Math.min(slots-available.length,prefs.recent);
    for (const item of [...all].reverse()) {
      if (recent < 1) break;
      if (!keep.has(item) && !pinned.has(item.id)) {
        keep.add(item);
        recent--;
      }
    }
    let index = 0;
    const limit = text => text.replace(lensHistory.marker,(tag,kind)=>
      kind === 'file' || keep.has(all[index++]) ? tag : '[Earlier image omitted]');
    for (const m of messages) {
      if (m.role !== 'user') continue;
      if (typeof m.content === 'string') m.content = limit(m.content);
      else if (Array.isArray(m.content)) {
        for (const part of m.content) if (part.type === 'text' && typeof part.text === 'string') part.text = limit(part.text);
      }
    }
    if (available.length) {
      const parts = available.flatMap(p=>[
        {type:'text',text:p.label+' (visual reference only, written descriptions take precedence)'},
        {type:'image_url',image_url:{url:p.url}}
      ]);
      target.content = parts.concat(typeof target.content === 'string' ? [{type:'text',text:target.content}] : target.content);
    }
    // Keep page excerpts out of history matching, story recall and attachment selection.
    if (reference) {
      settings.web.check();
      if (typeof current.content==='string') current.content+=reference;
      else current.content.push({type:'text',text:reference});
    }
    payload.messages = messages;
    return JSON.stringify(payload);
  }
  return {read,save,toggle,forget,forgetRow,notify,arm,snapshot,enrich,inherit,ensureResolved};
})();
