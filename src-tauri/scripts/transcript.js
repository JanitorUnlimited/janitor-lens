// Keep only the current tab's loaded transcript in memory. Pins and exclusions
// refer to Janitor IDs, so a saved edit also updates an out-of-window pin.
const lensHistory = (() => {
  const t = typeof lensT === 'function' ? lensT : key => key;
  const marker = /\{\{(image|file):([\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12})\}\}/g;
  const attachments = text => Array.from(text.matchAll(marker), ([tag,kind,id]) => ({tag,kind,id}));
  const display = text => text.replace(marker, (_,kind) => kind === 'file' ? t('[File]') : t('[Image]'));
  const clean = text => text.replace(marker,'').replace(/[*_~`“”"«»]/g,'').replace(/\s+/g,' ').trim();
  const valid = id => id != null && /^[a-zA-Z0-9_-]{1,128}$/.test(String(id));
  const rows = new Map();
  // Janitor stores the last bot turn as an array. All choices can have
  // is_main=false, including the one currently on screen. Keep the full
  // index for matching delayed saves, and expose one path to readers.
  const hidden = new Set();
  const slider = '[class*="_botChoicesSlider_"]';
  let choices = [], selected, messagesStore;
  let active, cleared;
  const current = () => lensAttachmentChat()?.id;
  function reset() {
    rows.clear();
    hidden.clear();
    choices = [];
    selected = messagesStore = undefined;
  }
  function select(id) {
    if (!id || id !== current()) return false;
    if (active !== id) {
      reset();
      active = id;
      cleared = undefined;
    }
    return true;
  }

  function choose(ids,id) {
    if (!ids.includes(id) || !rows.has(id)) return false;
    if (selected === id && ids.length === choices.length && ids.every((v,i)=>v===choices[i])) return false;
    choices = ids;
    selected = id;
    for (const key of ids) {
      if (key === id) hidden.delete(key);
      else hidden.add(key);
    }
    return true;
  }
  // Read the same observable as the site. This also works while a virtualized
  // slider is off screen. Do not select a temporary streaming placeholder.
  function readSelection() {
    const tail = messagesStore?.messages?.at(-1);
    if (!Array.isArray(tail)) return false;
    const ids = tail.map(m=>String(m?.id));
    const id = ids[messagesStore.lastMessageIndex];
    if (!id || ids.some(key=>!rows.has(key))) return false;
    return choose(ids,id);
  }
  function followSelection() {
    if (!select(current())) return;
    const el = document.querySelector(slider);
    if (!el) return;
    const wrapper = el.querySelector(messageSelector);
    const key = wrapper && Object.keys(wrapper).find(k=>k.startsWith('__reactFiber$'));
    let node = key && wrapper[key];
    for (let depth=0; node && depth<12; depth++,node=node.return) {
      const store = node.memoizedProps?.chatStore;
      if (store?.messagesStore && String(store.chatInfo?.chat?.id) === active) {
        messagesStore = store.messagesStore;
        break;
      }
    }
    if (Array.isArray(messagesStore?.messages?.at(-1))) {
      if (readSelection()) changed();
      return;
    }
    // Older layouts expose only the slide position and the message elements.
    const offset = el.style.transform.match(/^translateX\((-?[\d.]+)%\)$/);
    if (!offset) return;
    const index = -Number(offset[1])/100;
    if (!Number.isInteger(index)) return;
    const ids = Array.from(el.children,child=>identify(child)?.row.id);
    if (ids.every(Boolean) && choose(ids,ids[index])) changed();
  }
  const watch = new MutationObserver(records=>{
    for (const record of records) {
      if (record.target.matches?.(slider) || (record.type==='childList' &&
          [...record.addedNodes].some(el=>el.matches?.(slider) || el.querySelector?.(slider)))) {
        followSelection();
        return;
      }
    }
  });
  watch.observe(document.body,{subtree:true,childList:true,attributeFilter:['style']});
  function roleOf(raw) {
    const bot = raw.is_bot ?? raw.isBot ?? raw.is_character ?? raw.isCharacter ?? raw.is_bot_message;
    if (typeof bot === 'boolean') return bot ? 'assistant' : 'user';
    const user = raw.is_user ?? raw.isUser;
    if (typeof user === 'boolean') return user ? 'user' : 'assistant';
    const role = raw.role ?? raw.sender_type ?? raw.sender;
    if (['bot','assistant','character'].includes(role)) return 'assistant';
    if (role === 'user') return 'user';
    if (raw.character_id != null && raw.user_id == null) return 'assistant';
    if (raw.persona_id != null || (raw.user_id != null && raw.character_id == null)) return 'user';
    return null;
  }
  function ingest(raw, fallback = {}) {
    if (!raw || typeof raw !== 'object') return;
    if (raw.chat_id != null && String(raw.chat_id) !== active) return;
    const id = raw.id ?? raw.message_id ?? fallback.id;
    if (!valid(id)) return;
    const key = String(id);
    if (raw.deleted || raw.is_deleted) {
      rows.delete(key);
      hidden.delete(key);
      return;
    }
    const before = rows.get(key);
    const text = raw.message ?? raw.content ?? fallback.message;
    if (typeof text !== 'string' || raw.is_system || /^(system|developer|tool)$/i.test(raw.role ?? raw.sender_type)) return;
    const role = roleOf(raw) || roleOf(fallback) || before?.role || null;
    const persona=role==='user' && (raw.persona_id ?? raw.personaId ?? raw.metadata?.persona_id ??
      fallback.persona_id ?? fallback.metadata?.persona_id ?? before?.personaId);
    const personaId=persona && valid(persona) ? String(persona) : undefined;
    if (before && text === before.text && role === before.role && before.personaId===personaId) return before;
    const row = {id:key, role, text, files:attachments(text), plain:clean(text)};
    if (personaId) row.personaId=personaId;
    rows.set(key,row);
    return row;
  }
  function all() {
    if (!select(current())) return [];
    return Array.from(rows.values());
  }
  function list() {
    if (!select(current())) return [];
    if (readSelection()) queueMicrotask(()=>changed());
    return Array.from(rows.values()).filter(row=>!hidden.has(row.id));
  }
  function changed(edited,fromHistory=false) {
    if (active && typeof lensTrackers !== 'undefined') lensTrackers.history(all(),edited,fromHistory);
    if (active && typeof lensMeter !== 'undefined') lensMeter.history(active,list());
    window.dispatchEvent(new Event('lens-history-changed'));
  }
  function add(data, prepend) {
    const entries = Array.isArray(data) ? data : data?.chatMessages ?? data?.messages;
    if (!Array.isArray(entries)) return;
    const older = prepend ? new Map(rows) : null;
    if (prepend) rows.clear();
    const first = entries[0]?.id, last = entries.at(-1)?.id;
    const reversed = /^\d+$/.test(first) && /^\d+$/.test(last) && Number(first) > Number(last);
    const pending = [];
    for (const raw of reversed ? [...entries].reverse() : entries) {
      const row = ingest(raw);
      if (!row) continue;
      if (row.role === 'assistant' && raw.is_main === false) pending.push(row.id);
      else pending.length = 0;
    }
    if (older) for (const [id,row] of older) if (!rows.has(id)) rows.set(id,row);
    if (!prepend && pending.length) choose(pending,pending[0]);
    changed(null,true);
    if (!prepend) queueMicrotask(followSelection);
  }
  function load(id,data) {
    if (!select(id)) return;
    cleared = undefined;
    if (typeof lensAvatars !== 'undefined') lensAvatars.load(id,data);
    if (typeof lensMeter !== 'undefined') lensMeter.update(id,data);
    reset();
    add(data,false);
  }
  function page(id,data) {
    if (select(id)) add(data,true);
  }
  function sent(id,edit,submitted,data) {
    if (!select(id)) return;
    readSelection();
    const previous = edit && rows.get(String(edit));
    const response = Array.isArray(data) ? data : Array.isArray(data?.chatMessages) ? data.chatMessages :
      Array.isArray(data?.messages) ? data.messages :
      (data?.message && typeof data.message === 'object' ? [data.message] : [data]);
    for (let i=0; i<Math.max(response.length, submitted?.length || 0); i++) {
      const raw = response[i];
      const saved = submitted?.[i];
      const fallback = typeof saved === 'string' ? {message:saved} : {...saved};
      if (edit) fallback.id = edit;
      const fixed = String(raw?.id ?? fallback.id);
      if (raw?.is_main === true && choices.includes(fixed)) choose(choices,fixed);
      const row = ingest(typeof raw === 'object' && raw ? raw : {},fallback);
      if (!row) continue;
      if (row.role === 'user' && !edit) {
        // Freeze the selected path after the user turn is confirmed. An old
        // slider can remain mounted briefly while Janitor updates the store.
        const discarded=choices.filter(key=>key!==selected);
        for (const key of discarded) rows.delete(key);
        if (discarded.length && selected && typeof lensContext!=='undefined') lensContext.forgetRow?.(id,discarded);
        choices = [];
        selected = messagesStore = undefined;
      } else if (row.role === 'assistant' && !edit && (raw?.is_main ?? fallback.is_main) === false) {
        choose([...new Set([...choices,row.id])],row.id);
      }
    }
    changed(previous);
  }
  function remove(id,row) {
    removeMany(id,[String(row)]);
  }
  function removeMany(id,ids) {
    lensContext.forgetRow(id,ids);
    if (!select(id)) return;
    const removed = new Set(ids);
    let updated = false;
    for (const key of removed) {
      if (rows.delete(key)) updated = true;
      hidden.delete(key);
    }
    if (!updated) return;
    choices = choices.filter(key=>!removed.has(key));
    if (removed.has(selected)) {
      selected = undefined;
      choose(choices,choices[0]);
    }
    changed();
  }
  function deleted(ids,preferencesOnly=false) {
    for (const id of ids) {
      if (!preferencesOnly && id === active) { reset(); cleared=id; }
      lensContext.forget(id);
      try { localStorage.removeItem('janitor-lens:format:'+id); } catch {}
      if (typeof lensModelRoutes!=='undefined') lensModelRoutes.forget(id);
      if (typeof lensIllustrationPrompt!=='undefined') lensIllustrationPrompt.forget(id);
      if (typeof lensMeter !== 'undefined') lensMeter.clear(id);
    }
  }

  // The storage window can clear a different chat while a tab is switching.
  // Resolve the recipient again here before touching editors or previews.
  window.addEventListener('lens-files-cleared',event=>{
    if (event.detail?.ids?.includes(current())) window.dispatchEvent(new Event('lens-attachments-cleared'));
  });
  function resetStory(event) {
    if (typeof lensAccount!=='undefined' && !lensAccount.available) return;
    const ids=event.detail?.ids;
    if (!Array.isArray(ids) || !ids.every(valid)) return;
    const full=event.type==='lens-chat-deleted';
    if (full || event.type==='lens-preferences-cleared') {
      deleted(ids,!full);
      const receipts=event.detail.receipts;
      if (receipts?.length && typeof lensWebInvoke==='function') {
        const keys=['context:2','context-size','format','models:1:chat','illustrate:1'];
        try {
          if (ids.every(id=>keys.every(key=>localStorage.getItem('janitor-lens:'+key+':'+id)===null))) {
            lensWebInvoke('observe_attachments',{observation:{type:'applied',receipts}}).catch(()=>{});
          }
        } catch { /* Retry unavailable storage on the next page load. */ }
      }
      if (!full) return;
    }
    const id=current();
    if (!ids.includes(id)) return;
    if (full) window.dispatchEvent(new Event('lens-attachments-cleared'));
    if (typeof lensTrackers!=='undefined') lensTrackers.deleted([id]);
    window.dispatchEvent(new Event('lens-story-reset'));
    if (full) window.dispatchEvent(new Event('lens-history-changed'));
  }
  window.addEventListener('lens-preferences-cleared',resetStory);
  window.addEventListener('lens-chat-deleted',resetStory);
  window.addEventListener('lens-story-cleared',resetStory);

  // Janitor virtualizes chat rows. Use the stable message ID when available,
  // then look for an unambiguous text or attachment match in loaded history.
  const messageSelector = '[data-message-id],[data-chat-message-id],[class*="_messageDisplayWrapper_"]';
  const rowSelector = messageSelector + ',[class*="_messageContainer_"],[class*="_messageWrapper_"],[class*="_chatMessage_"],[class*="_messageItem_"],[class*="_message_"],[data-index]';
  function identify(element) {
    if (!element || !select(current()) || cleared===active) return;
    // Resolve the row before trying text. An action's label can itself be a message.
    let node = element.closest(messageSelector) || element;
    for (let depth=0; node && depth<12; depth++, node=node.parentElement) {
      if (node.matches('body,#root,main,[class*="_scroller_"],[class*="_messagesMain_"]')) break;
      const key = node.dataset?.messageId || node.dataset?.chatMessageId || node.id?.match(/^(?:chat-)?message[-_](.+)$/)?.[1];
      if (key && rows.has(key)) return {row:rows.get(key),node};
      // A few layouts only expose the row on the React message component.
      const property = Object.keys(node).find(k => k.startsWith('__reactFiber$'));
      let fiber = property && node[property];
      for (let i=0; fiber && i<4; i++,fiber=fiber.return) {
        const props = fiber.memoizedProps;
        const raw = props?.chatMessage ?? props?.message;
        if (!raw || typeof raw !== 'object' || !valid(raw.id)) continue;
        let row = rows.get(String(raw.id));
        if (!row && !hidden.has(String(raw.id)) && String(raw.chat_id) === active) {
          row = ingest(raw);
          if (row) queueMicrotask(()=>changed());
        }
        if (row) return {row,node:node.closest(rowSelector) || node};
      }
      if (!node.matches(rowSelector) && depth < 2) continue;
      const files = Array.from(node.querySelectorAll('[data-lens-attachment][data-lens-id]'));
      const text = clean(node.textContent || '');
      if (!text && !files.length) continue;
      const hits = [];
      for (const row of rows.values()) {
        if ((row.plain && text.includes(row.plain)) || row.files.some(f =>
            files.some(el => el.dataset.lensId === f.id))) hits.push(row);
      }
      hits.sort((a,b) => b.plain.length - a.plain.length);
      if (hits.length && (!hits[1] || hits[0].plain.length > hits[1].plain.length)) return {row:hits[0],node};
      if (hits.length > 1) return;
    }
  }
  function locate(row) {
    const direct = document.querySelector('[data-message-id="'+row.id+'"],[data-chat-message-id="'+row.id+'"],[id="message-'+row.id+'"]');
    if (direct) return direct;
    if (row.files.length) {
      const item = document.querySelector('[data-lens-attachment][data-lens-id="'+row.files[0].id+'"]:not([data-lens-tray] *)');
      if (item) return item;
    }
    if (row.plain) {
      const nodes = [...document.querySelectorAll(rowSelector + ',[class*="_messagesMain_"] p')];
      return nodes.reverse().find(n=>clean(n.textContent).includes(row.plain));
    }
  }
  return {load,page,sent,remove,removeMany,deleted,list,all,hidden:id=>hidden.has(id),identify,locate,attachments,display,marker,messageSelector};
})();
