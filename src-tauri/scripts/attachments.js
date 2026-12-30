// Keep native web operations inside the same private integration closure.
const lensWebInvoke = (() => {
  const invoke = (typeof lensAccount!=='undefined' ? lensAccount.invoke : window.__TAURI_INTERNALS__?.invoke);
  return (command,args)=>invoke(command,{...args,observer:'__LENS_OBSERVER__'});
})();

// Take this snapshot before an asynchronous provider lookup or generation.
function lensAttachmentChat() {
  const id = location.pathname.match(/^(?:\/[a-z]{2})?\/chats?\/([a-zA-Z0-9_-]{1,128})(?:\/|$)/)?.[1];
  if (!id || id === 'new') return null;
  const title = document.title.trim().replace(/ [|-] JanitorAI$/, '');
  return { id, title: title.startsWith('JanitorAI - Build,') ? '' : title };
}

// Observe only Janitor's chat endpoints. Neither a missing row in a paginated
// list nor a click on a delete button proves that a conversation was deleted.
(() => {
  const t = typeof lensT === 'function' ? lensT : key => key;
  const origins = new Set(['https://janitorai.com','https://www.janitorai.com']);
  if (window !== window.top || !origins.has(location.origin)) return;
  const invoke = (typeof lensAccount!=='undefined' ? lensAccount.invoke : window.__TAURI_INTERNALS__?.invoke);
  if (!invoke) return;
  const observer = '__LENS_OBSERVER__';
  function notify(message) {
    if (typeof lensFeedback !== 'undefined') lensFeedback.notify(message);
  }
  // A response issued before another tab cleared a chat must not recreate it.
  let version = 0;
  const cleared = new Map(), filesCleared = new Map(), unlinked = new Map();
  const stale = (target,id=target.id) => cleared.get(id) > target.version;
  const staleFiles = (target,id) => stale(target,id) || filesCleared.get(id) > target.version;
  function invalidate(ids,changes=cleared) {
    if (!Array.isArray(ids)) return;
    for (const id of ids) {
      changes.set(String(id),++version);
      unlinked.delete(String(id));
    }
  }
  window.addEventListener('lens-chat-deleted', e=>invalidate(e.detail?.ids));
  window.addEventListener('lens-files-cleared', e=>invalidate(e.detail?.ids,filesCleared));

  // Serialize file registration and cleanup in response order. Janitor can
  // delete the parent as soon as its fork appears, before native IPC settles.
  let writes = Promise.resolve();
  function report(target,observation) {
    const removing = observation.type === 'deleted';
    writes = writes.then(async()=>{
      if (removing) {
        observation.ids = observation.ids.filter(id=>!stale(target,id));
        for (const {parent} of unlinked.values()) {
          if (!observation.ids.includes(parent)) continue;
          observation.ids = observation.ids.filter(id=>id!==parent);
          notify(t('Kept local files because a branch could not be linked. Open the branch and check Storage.'));
        }
        if (!observation.ids.length) return;
      } else if (staleFiles(target,observation.chat.id)) return;
      await invoke('observe_attachments',{observer,observation});
      if (removing) {
        const ids = observation.ids.filter(id=>!stale(target,id));
        if (!ids.length) return; // The native broadcast already reached this tab.
        invalidate(ids);
        if (typeof lensHistory !== 'undefined') lensHistory.deleted(ids);
        if (typeof lensTrackers !== 'undefined') lensTrackers.deleted(ids);
      } else if (observation.type === 'history' && !staleFiles(target,observation.chat.id)) {
        const id = observation.chat.id;
        const retry = unlinked.get(id);
        if (retry) {
          for (const file of observation.files) retry.files.delete(file);
          if (!retry.files.size) unlinked.delete(id);
        }
        if (id===lensAttachmentChat()?.id) {
          window.dispatchEvent(new CustomEvent('lens-files-indexed',{detail:{ids:observation.files}}));
        }
      }
    }).catch(()=>{
      if (target.kind==='fork' && !staleFiles(target,observation.chat.id)) {
        const retry = unlinked.get(observation.chat.id) || {parent:target.id,files:new Set()};
        for (const file of observation.files) retry.files.add(file);
        unlinked.set(observation.chat.id,retry);
      }
      notify(removing ? t('Could not finish local cleanup. Review this chat in Lens Settings → Storage.') :
        t('Could not link attachments. Reopen the chat before clearing saved files.'));
    });
    return writes;
  }
  const marker = /\{\{(?:image|file):([\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12})\}\}/g;
  const identifier = value => {
    if (typeof value !== 'string' && !Number.isSafeInteger(value)) return null;
    return /^(?:[1-9]\d{0,19}|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/.test(String(value)) ? String(value) : null;
  };

  function route(method, input) {
    try {
      const url = new URL(input, location.href);
      if (!origins.has(url.origin)) return;
      const verb = method.toUpperCase();
      const endpoint = url.origin + url.pathname;
      const messages = url.pathname.match(/^\/hampter\/chats\/([^/]+)\/messages(?:\/([^/]+))?\/?$/);
      if (messages) {
        const id = identifier(messages[1]);
        const create = verb === 'POST' && !messages[2];
        const edit = verb === 'PATCH' && identifier(messages[2]);
        if (id && verb === 'GET') return {kind:'page', id, endpoint, version};
        const row = identifier(messages[2]);
        const bulk = messages[2] === 'bulk-delete';
        if (id && ((verb === 'DELETE' && (!messages[2] || row || bulk)) || (verb === 'POST' && bulk))) {
          return {kind:'removed',id,endpoint,row,version,params:url.searchParams,active:lensAttachmentChat()?.id===id};
        }
        if (!id || !(create || edit)) return;
        const current = lensAttachmentChat();
        const title = current?.id === id ? current.title.slice(0,160) : '';
        return {kind:'sent', id, endpoint, version, row:messages[2], chat:{id,title}};
      }
      const path = url.pathname.match(/^\/hampter\/chats\/([^/]+)(\/fork)?\/?$/);
      if (!path) return;
      const id = identifier(path[1]);
      let kind;
      if (verb === 'POST' && path[1] === 'bulk-delete' && !path[2]) kind = 'batch';
      else if (verb === 'POST' && id && path[2]) kind = 'fork';
      else if (verb === 'DELETE' && id && !path[2]) kind = 'delete';
      else if (verb === 'GET' && id && !path[2]) kind = 'history';
      if (kind) return {kind,id,endpoint,version,params:url.searchParams};
    } catch { /* Let the website handle malformed URLs. */ }
  }

  function messageFiles(rows, chatId) {
    const ids = new Set();
    for (const row of rows) {
      if (chatId && (row?.deleted || row?.is_deleted || wrongChat(row,chatId))) continue;
      const message = typeof row === 'string' ? row : row?.message ?? (chatId ? row?.content : undefined);
      if (typeof message !== 'string') continue;
      for (const match of message.matchAll(marker)) ids.add(match[1]);
    }
    return [...ids];
  }

  // Use submitted rows for the tab's in-memory index only after confirmation.
  // Only marker IDs and chat identity reach the native attachment catalog.
  function submitted(body, target) {
    if (typeof body !== 'string') return [];
    try {
      const payload = JSON.parse(body);
      const rows = payload?.messages ?? payload;
      target.rows = Array.isArray(rows) ? rows : [rows];
      return messageFiles(target.rows);
    } catch { return []; }
  }

  function batchIds(body,params) {
    let data;
    if (typeof body === 'string') {
      try { data = JSON.parse(body); }
      catch { body = new URLSearchParams(body); }
    }
    const list = Array.isArray(data) ? data : data?.chat_ids ?? data?.chatIds ?? data?.ids;
    const ids = new Set((Array.isArray(list) ? list : []).map(identifier).filter(Boolean));
    const form = body instanceof URLSearchParams || body instanceof FormData ? body : null;
    for (const key of ['chat_ids','chat_ids[]','ids','ids[]']) {
      for (const value of [...params.getAll(key),...(form?.getAll(key) || [])]) {
        if (typeof value !== 'string') continue;
        for (const part of value.split(',')) if (identifier(part)) ids.add(part);
      }
    }
    return ids;
  }

  function captureBody(body,target) {
    if (target.kind === 'batch') {
      target.requested = batchIds(body,target.params);
      return;
    }
    if (target.kind === 'sent') {
      target.files = submitted(body,target);
      if (target.files.length && typeof lensDrafts !== 'undefined') target.release = lensDrafts.hold(target.files);
      return;
    }
    if (typeof lensHistory === 'undefined' || lensAttachmentChat()?.id !== target.id) return;
    try {
      const request = JSON.parse(body);
      const end = identifier(request.message_id ?? request.messageId ?? request.chat_message_id ?? request.last_message_id);
      const rows = lensHistory.list();
      const index = rows.findIndex(row=>row.id === end);
      if (index >= 0) {
        target.forkRows = rows.slice(0,index+1);
        target.branch = target.forkRows.map(row=>row.id);
      }
    } catch { /* Without a known boundary, match the forked rows by fingerprint. */ }
  }

  function reportFiles(target,chat,files) {
    const type = target.kind === 'sent' ? 'sent' : 'history';
    let indexed;
    for (let i=0; i<files.length; i+=512) indexed = report(target,{type,chat,files:files.slice(i,i+512)});
    return indexed;
  }

  function wrongChat(data,id) {
    return [data?.chat?.id,data?.chat_id].some(value=>value!=null && identifier(value)!==id);
  }

  function index(target,chatId,data) {
    const page = target.kind === 'page';
    if (!page && typeof lensMemoryChanges !== 'undefined' && identifier(data?.chat?.id) === chatId) {
      lensMemoryChanges.observe(chatId,data.chat);
    }
    const rows = Array.isArray(data) ? data : data?.chatMessages ?? data?.messages;
    // A fork response can contain only the new chat ID. The confirmed
    // prefix is already known in the source tab, even before B is opened.
    const files = new Set(messageFiles(target.forkRows?.map(row=>row.text) || []));
    if (Array.isArray(rows)) {
      if (typeof lensHistory !== 'undefined') {
        if (page) lensHistory.page(chatId,data);
        else lensHistory.load(chatId,data);
      }
      if (typeof lensMemoryBranch !== 'undefined') lensMemoryBranch.history(chatId,observer);
      for (const file of messageFiles(rows,chatId)) files.add(file);
    }
    if (!files.size) return;
    const title = data?.chat?.name || lensCharacterName(data?.character ?? data?.chat?.character) || '';
    const chat = {id:chatId, title:typeof title === 'string' ? title.slice(0,160) : ''};
    return reportFiles(target,chat,[...files]);
  }

  function rejected(data) {
    return data === false || data?.error || data?.success === false || data?.ok === false ||
      /^(error|failed|pending)$/i.test(data?.status) || data?.status >= 400;
  }

  function hasErrors(data) {
    const errors = data?.errors;
    return rejected(data) || !!(errors && (typeof errors !== 'object' || Object.keys(errors).length));
  }

  const accepted = data => data === true || data?.success === true || data?.ok === true || data?.deleted === true;

  function confirmedChats(target,status,data) {
    const {kind,id} = target;
    if (kind === 'delete' && status === 204 && data == null) return [id];
    if (hasErrors(data) || data?.deleted === false || data?.is_deleted === false ||
        data?.chat?.is_deleted === false || data?.chat?.deleted === false ||
        (data?.status != null && !/^(ok|success|completed|deleted|partial|20[014])$/i.test(data.status))) return [];
    if (kind === 'history' && !(identifier(data?.chat?.id) === id && data.chat.is_deleted === true)) return [];
    if (kind !== 'batch' && (wrongChat(data,id) || (data?.id != null && identifier(data.id)!==id))) return [];
    const failed = data?.failed_ids ?? [];
    if (!Array.isArray(failed) || (kind !== 'batch' && failed.length)) return [];
    if (kind === 'batch' || data?.deleted_ids != null) {
      if (!Array.isArray(data?.deleted_ids)) return [];
      const ids = new Set(data.deleted_ids.map(identifier).filter(Boolean));
      for (const item of failed) ids.delete(identifier(item));
      if (data.deleted_count != null && data.deleted_count!==ids.size) return [];
      if (kind === 'batch') return [...ids].filter(value=>target.requested?.has(value));
      return ids.size===1 && ids.has(id) ? [id] : [];
    }
    if (data?.deleted_count != null) return data.deleted_count===1 ? [id] : [];
    return accepted(data) || data?.is_deleted === true || data?.chat?.is_deleted === true ? [id] : [];
  }

  function removeChats(target,status,data) {
    const ids = confirmedChats(target,status,data);
    if (!ids.length) {
      notify(t('Chat deletion was not confirmed. Lens kept local data.'));
      return;
    }
    let result;
    for (let i=0;i<ids.length;i+=100) result = report(target,{type:'deleted',ids:ids.slice(i,i+100)});
    return result;
  }

  // Only an explicit range or a list of IDs can widen a single-message
  // deletion. The item's position in the visible transcript isn't sufficient.
  function deleting(target,body) {
    let data;
    if (typeof body === 'string') {
      try { data = JSON.parse(body); } catch { /* The route still identifies a single row. */ }
    }
    const form = body instanceof URLSearchParams || body instanceof FormData ? body : null;
    const read = key => data?.[key] ?? form?.get(key) ?? target.params.get(key);
    const list = Array.isArray(data) ? data : data?.message_ids ?? data?.messageIds ?? data?.ids;
    const ids = new Set([target.row,...(Array.isArray(list) ? list : [])].map(identifier).filter(Boolean));
    for (const key of ['message_ids','message_ids[]','ids','ids[]']) {
      for (const value of [...target.params.getAll(key),...(form?.getAll(key) || [])]) {
        if (typeof value !== 'string') continue;
        for (const part of value.split(',')) if (identifier(part)) ids.add(part);
      }
    }
    const start = identifier(read('from_message_id')) || target.row;
    const end = identifier(read('to_message_id'));
    const follows = ['delete_following','include_following','delete_all_after','delete_subsequent']
      .some(key=>/^(true|1)$/.test(String(read(key))));
    if (start && (end || follows) && typeof lensHistory !== 'undefined' && lensAttachmentChat()?.id === target.id) {
      const rows = lensHistory.list();
      const a = rows.findIndex(row=>row.id===start);
      const b = end ? rows.findIndex(row=>row.id===end) : rows.length-1;
      if (a>=0 && b>=a) for (const row of rows.slice(a,b+1)) if (identifier(row.id)) ids.add(row.id);
    }
    target.ids = [...ids];
    return target.ids.length && typeof lensMemoryChanges !== 'undefined' && target.active;
  }

  async function approve(target) {
    if (lensAttachmentChat()?.id !== target.id) return false;
    const plan = await lensMemoryChanges.beforeDelete(target.id,target.ids);
    target.plan = plan;
    return plan !== false && lensAttachmentChat()?.id === target.id;
  }

  // Both transports must settle each planned ID once, even if a bulk
  // endpoint accepted only a subset or a request was aborted or redirected.
  function settle(target,confirmed=[]) {
    if (target.kind !== 'removed' || target.settled) return;
    target.settled = true;
    if (target.plan) {
      const accepted = new Set(confirmed);
      const failed = target.ids.filter(id=>!accepted.has(id));
      if (failed.length) lensMemoryChanges.failedDelete?.(target.plan,failed);
      if (confirmed.length) return lensMemoryChanges.afterDelete(target.id,confirmed,target.plan,observer);
    } else if (typeof lensHistory !== 'undefined') {
      for (const row of confirmed) {
        lensHistory.remove(target.id,row);
        if (typeof lensTrackers !== 'undefined') lensTrackers.removed(target.id,row,observer);
      }
    }
  }

  function confirmedRows(target,data,status) {
    if (data == null) return status === 204 ? target.ids : [];
    if (data === true) return target.ids;
    if (typeof data !== 'object' || Array.isArray(data) ||
        (data.chat_id != null && identifier(data.chat_id) !== target.id) ||
        (data.chat?.id != null && identifier(data.chat.id) !== target.id)) return [];
    const list = data.deleted_ids ?? data.deleted_message_ids;
    if (Array.isArray(list)) {
      const deleted = new Set(list.map(identifier));
      const failed = new Set((Array.isArray(data.failed_ids) ? data.failed_ids : []).map(identifier));
      return target.ids.filter(id=>deleted.has(id) && !failed.has(id));
    }
    if (list != null || data.failed_ids?.length || (data.errors && Object.keys(data.errors).length) ||
        (data.deleted_count != null && Number(data.deleted_count)!==target.ids.length)) return [];
    if (data.message_id != null && !target.ids.includes(identifier(data.message_id))) return [];
    return accepted(data) || data.deleted_count!=null ? target.ids : [];
  }

  function observe(target, finalUrl, status, body) {
    const final = new URL(finalUrl);
    if (target.endpoint !== final.origin + final.pathname || stale(target)) return;
    const {kind,id} = target;
    if (target.params && String(target.params)!==String(final.searchParams)) return;
    if (![200,201,204].includes(status) && !(status===410 && kind==='history')) return;
    let data = body;
    if (typeof data === 'string') {
      const text = data.trim();
      try {
        data = (kind === 'delete' || kind === 'removed' || kind === 'sent') && /^(ok|success)$/i.test(text) ? true : text ? JSON.parse(text) : null;
      } catch {
        if (kind === 'delete' || kind === 'batch') notify(t('Lens kept local data after an unrecognized response.'));
        return;
      }
    }
    if (kind === 'delete' || kind === 'batch' || (kind === 'history' && (status===410 || data?.chat?.is_deleted===true))) {
      return removeChats(target,status,data);
    }
    if (hasErrors(data)) return;
    if (kind === 'sent') {
      const invalid = row => hasErrors(row) || row?.saved === false || row?.deleted === true || wrongChat(row,id);
      const rows = Array.isArray(data) ? data : data?.messages;
      if (invalid(data) || (Array.isArray(rows) && rows.some(invalid))) return;
      if (data == null || data === true || typeof data === 'object') {
        target.indexed = reportFiles(target,target.chat,target.files || []);
        if (typeof lensHistory !== 'undefined') lensHistory.sent(id,target.row,target.rows,data);
        return target.indexed;
      }
      return;
    }
    if (data?.deleted === false && kind === 'removed') return;
    if (kind === 'removed') {
      return settle(target,confirmedRows(target,data,status));
    } else if (kind === 'history' || kind === 'page') {
      if (wrongChat(data,id) || (kind === 'history' && identifier(data?.chat?.id)!==id)) return;
      return index(target,id,data);
    } else if (kind === 'fork') {
      const fork = identifier(data?.chat?.id ?? data?.chat_id ?? data?.id);
      if (fork && fork !== id && !stale(target,fork) && !wrongChat(data,fork)) {
        const exclusions = typeof lensContext !== 'undefined' && lensContext.inherit?.(id,fork,target.forkRows,data);
        const journal = typeof lensTrackers !== 'undefined' && lensTrackers.fork(id,fork,target.branch,observer,target.forkRows);
        const indexed = index(target,fork,data);
        // XHR cannot await IPC. Keep parent cleanup behind the tracker
        // snapshot and exclusion handoff, even in text-only conversations.
        writes = Promise.all([writes,journal,exclusions]).then(()=>{},
          ()=>notify(t('Check the new branch before deleting the original chat.')));
        return indexed;
      }
    }
  }

  const needsBody = target => target?.kind==='sent' || target?.kind==='fork' || target?.kind==='batch';
  function release(target) {
    const done = target.release;
    if (!done) return;
    target.release = null;
    if (target.indexed) target.indexed.then(done,done);
    else done();
  }

  // Janitor currently uses XHR. Bind to a completed request, not the current
  // tab URL, as deletion can also happen from My Chats.
  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  const abort = XMLHttpRequest.prototype.abort;
  const watched = new WeakMap();
  XMLHttpRequest.prototype.open = function(method, url, ...args) {
    const previous = watched.get(this);
    if (previous) previous.clear();
    const result = open.call(this,method,url,...args);
    const target = route(method,url);
    if (target) {
      const clear = () => {
        this.removeEventListener('load',loaded);
        this.removeEventListener('loadend',ended);
        watched.delete(this);
        release(target);
        if (!target.waiting) settle(target);
      };
      // Reusing an XHR from its previous load handler can produce a late
      // loadend for the previous request while its replacement is OPENED.
      const ended = event => { if (event.isTrusted && this.readyState===XMLHttpRequest.DONE) clear(); };
      const loaded = event => {
        if (!event.isTrusted || this.readyState !== XMLHttpRequest.DONE) return;
        try {
          const body = this.responseType === 'json' ? this.response : this.responseText;
          // A failed JSON parse produces null too. Only accept an empty body.
          if ((target.kind === 'sent' || target.kind === 'removed') && body === null && event.loaded) return;
          Promise.resolve(observe(target,this.responseURL,this.status,body)).catch(()=>{});
        } catch { /* Ignore unsupported payloads, HTML challenges and redirects. */ }
        finally { clear(); }
      };
      target.sync = args[0] === false;
      watched.set(this,{target,clear});
      this.addEventListener('load',loaded);
      this.addEventListener('loadend',ended);
    }
    return result;
  };
  // XHR doesn't emit abort/loadend for an OPENED but unsent request.
  // While the question is open, still settle the site's pending promise.
  XMLHttpRequest.prototype.abort = function() {
    const state = watched.get(this);
    if (!state?.target.waiting) return abort.call(this);
    state.clear();
    abort.call(this);
    this.dispatchEvent(new ProgressEvent('abort'));
    this.dispatchEvent(new ProgressEvent('loadend'));
  };
  XMLHttpRequest.prototype.send = function(body) {
    const target = watched.get(this)?.target;
    if (needsBody(target) && !target.sent) {
      target.sent = true;
      captureBody(body,target);
    }
    if (target?.kind === 'removed') {
      if (target.waiting || target.sent) throw new DOMException('Request already sent','InvalidStateError');
      target.sent = true;
      if (body instanceof URLSearchParams) body = new URLSearchParams(body);
      if (body instanceof FormData) {
        const copy = new FormData();
        for (const [name,value] of body) copy.append(name,value);
        body = copy;
      }
      if (deleting(target,body) && !target.sync) {
        target.waiting = true;
        const cancel = ()=>{
          if (watched.get(this)?.target === target) this.abort();
          settle(target);
        };
        approve(target).then(allowed=>{
          if (!allowed || watched.get(this)?.target !== target || this.readyState!==XMLHttpRequest.OPENED) return cancel();
          target.waiting = false;
          try { send.call(this,body); }
          catch { target.waiting = true; cancel(); }
        },cancel);
        return;
      }
    }
    try { return send.apply(this,arguments); }
    catch (error) {
      if (target && this.readyState===XMLHttpRequest.OPENED) release(target);
      throw error;
    }
  };

  const fetch = window.fetch;
  window.fetch = function(input, init) {
    const request = input instanceof Request;
    const target = route(init?.method || (request ? input.method : 'GET'),request ? input.url : input);
    if (target?.kind==='removed') {
      // Snapshot the destination, body and abort signal before waiting. A
      // caller can otherwise change the request while the dialog is open.
      return (async()=>{
        const pending = new Request(input,init);
        try {
          if (pending.signal.aborted) throw pending.signal.reason;
          const form = /^(multipart\/form-data|application\/x-www-form-urlencoded)\b/i.test(pending.headers.get('content-type'));
          const body = pending.body ? await (form ? pending.clone().formData() : pending.clone().text()) : null;
          if (deleting(target,body) && !await approve(target)) throw new DOMException('Deletion cancelled','AbortError');
          if (pending.signal.aborted) throw pending.signal.reason;
          const result = await fetch.call(this,pending);
          if (!result.redirected) {
            try {
              await observe(target,result.url,result.status,result.status===204 ? null : await result.clone().text());
            } catch { /* Preserve the original HTTP response. */ }
          }
          return result;
        } finally { settle(target); }
      })();
    }
    let captured;
    if (needsBody(target)) {
      try {
        // A Request body becomes unavailable as soon as native fetch starts.
        if (request && init?.body == null) {
          const form = target.kind==='batch' && /^(multipart\/form-data|application\/x-www-form-urlencoded)\b/i.test(input.headers.get('content-type'));
          captured = (form ? input.clone().formData() : input.clone().text())
            .then(body=>captureBody(body,target)).catch(()=>{});
        } else captureBody(init?.body,target);
      } catch { /* Let fetch handle an already consumed request. */ }
    }
    const response = fetch.apply(this, arguments);
    if (!target) return response;
    // A generation can immediately follow a saved edit. Update the index
    // before resolving the save. Leave the original response body untouched.
    return response.then(async result => {
      if (!result.redirected) {
        try {
          if (captured) await captured;
          await observe(target,result.url,result.status,result.status === 204 ? null : await result.clone().text());
        } catch { /* Keep Janitor's normal handling of non-JSON responses. */ }
      }
      return result;
    }).finally(async()=>{
      if (captured) await captured;
      release(target);
    });
  };
})();
