// Confirm a branch only against this tab's visible sequence. Webviews can
// open a target chat before its creator finishes writing the fork snapshot.
const lensMemoryBranch = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const channel=typeof BroadcastChannel==='function' ? new BroadcastChannel('lens-memory-forks') : null;
  let token, pending=Promise.resolve();
  const current=id=>id && lensAttachmentChat()?.id===id;
  async function keys(rows) {
    if (!rows?.length || rows.length>65536) return;
    const result=[];
    // Limit temporary buffers for long transcripts. Only role and digest
    // accompany each message ID. The native journal already owns any sources.
    for (let i=0;i<rows.length;i+=64) {
      const part=await Promise.all(rows.slice(i,i+64).map(async row=>{
        const role=row.role==='assistant'?'a':row.role==='user'?'u':'?';
        return role+await lensTrackers.fingerprint(row);
      }));
      result.push(...part);
    }
    return result;
  }
  // A page can contain two identical turns, or only the end of the fork.
  // Accept one complete, unique sequence of roles and message fingerprints.
  // Delimit signatures so even overlapping matches are easy to detect.
  async function match(path,rows) {
    if (!Array.isArray(path) || !path.length || path.length>rows.length ||
        !path.every(key=>typeof key==='string' && /^[au?][0-9a-f]{64}$/.test(key))) return;
    const current=await keys(rows);
    if (!current) return;
    const source='|'+path.join('|')+'|', target='|'+current.join('|')+'|';
    const index=target.indexOf(source);
    if (index<0 || target.indexOf(source,index+1)>=0) return;
    const start=index/(path[0].length+1);
    return rows.slice(start,start+path.length);
  }
  async function resolve(id,observer) {
    if (!current(id)) return;
    const invoke=options=>(typeof lensAccount!=='undefined' ? lensAccount.invoke : window.__TAURI_INTERNALS__.invoke)('scene_trackers',{
      chat:id,op:{type:'memorybranch',observer,...options}
    });
    let state=await invoke();
    if (!current(id) || !state?.branch) return;
    if (state.branchPending) {
      const rows=lensHistory.list();
      const hashes=await keys(rows);
      if (!current(id) || !hashes) return;
      const latest=lensHistory.list();
      if (latest.length!==rows.length || latest.some((row,i)=>row!==rows[i])) return;
      state=await invoke({ids:rows.map(r=>r.id),keys:hashes});
    }
    if (current(id) && state?.branch && !state.branchPending && !state.branchDiscarded) {
      if (state.matched) window.dispatchEvent(new Event('lens-memory-inherited'));
      await lensMemoryChanges.inherited(id);
    }
  }
  function history(id,observer) {
    if (!current(id)) return;
    token=observer;
    // Saving a matched summary can itself trigger a chat view request.
    if (lensMemoryChanges.settled?.(id)) return;
    pending=pending.then(()=>resolve(id,observer)).catch(()=>{
      if (current(id)) lensContext.notify(tr('Could not verify branch memory. Reopen this chat to retry.'));
    });
    return pending;
  }
  // The receiving tab uses its own observer capability. Broadcast only a
  // chat ID, never a capability, fingerprint, or any of the journal.
  channel?.addEventListener('message',e=>{
    if (token && current(e.data)) history(e.data,token);
  });
  return {keys,match,history,created(id,observer) {
    channel?.postMessage(id);
    return history(id,observer);
  }};
})();
