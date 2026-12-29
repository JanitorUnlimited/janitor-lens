// Plan against the current branch before the site sends a DELETE. The
// native transaction repeats the calculation for the IDs Janitor confirms.
const lensMemoryChanges = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const active = chat=>!!chat && lensAttachmentChat()?.id===chat;
  const invoke = (chat,op)=>(typeof lensAccount!=='undefined' ? lensAccount.invoke : window.__TAURI_INTERNALS__.invoke)('scene_trackers',{chat,op});
  const notify = (chat,message)=>{ if (active(chat)) lensContext.notify(message); };
  const editor = chat=>lensMemoryPanel.session(chat);
  const editing = journal=>journal && (journal.busy || journal.preview || journal.dirty || journal.conflict || journal.stale);
  const batches = new Map(), writes = new Map();
  let dialogQueue=Promise.resolve(), observed;

  // Count actual changes to the current graph, including a previous link
  // coming back. A hand-written override can mask multiple historical edits.
  function effects(plan,removed) {
    const ids=new Set(plan.affected);
    const {events=[],aliases,map}=plan.document || {};
    const rows=lensHistory.list();
    function current(timeline,path) {
      const doc={events:timeline,aliases,map};
      const state=lensTrackers.story?.(path);
      const view=lensStory.view(doc,state);
      const graph=lensMemoryGraph.build(view.events,aliases,view.map);
      const now=path.findLast(row=>lensTrackers.values?.(row)?.datetime);
      const time=now ? lensTrackers.values(now).datetime : lensTrackers.opening?.()?.datetime;
      const tasks=new Map(view.map.entries.filter(e=>e.kind==='task').map(e=>[e.id,lensTaskSchedule.status(e,time)]));
      return {graph,tasks};
    }
    const before=current(events,rows);
    const after=current(events.filter(e=>!ids.has(e.id)),rows.filter(r=>!removed.has(r.id)));
    const index=graph=>new Map(graph.relations.map(r=>[
      JSON.stringify([r.from.toLowerCase(),r.to.toLowerCase()]),r.relation
    ]));
    const a=index(before.graph), b=index(after.graph);
    const links=[...new Set([...a.keys(),...b.keys()])].filter(k=>a.get(k)!==b.get(k)).length;
    const tasks=[...new Set([...before.tasks.keys(),...after.tasks.keys()])]
      .filter(id=>before.tasks.get(id)!==after.tasks.get(id)).length;
    return {scenes:events.filter(e=>ids.has(e.id)),links,tasks};
  }

  function ask(chat,removed,plan) {
    const count=removed.size;
    const {scenes,links,tasks}=effects(plan,removed);
    const host=document.createElement('div');
    host.dataset.lensMemoryChange='';
    const root=host.attachShadow({mode:'open'});
    const style=document.createElement('style');
    style.textContent=`
      dialog{color-scheme:dark;font:14px/1.45 system-ui;color:#f6f5f8;background:var(--lens-raised,#282930);
        width:min(402px,calc(100vw - 28px));max-height:88vh;overflow:auto;box-sizing:border-box;
        padding:20px;border-radius:20px;border:1px solid #ffffff20;box-shadow:0 12px 60px #0007}
      dialog::backdrop{background:#0008}
      h2{margin:0 0 12px;font-size:19px;font-weight:600}
      p,details{color:#c3c2ca;font-size:13px;margin:10px 0}
      details{max-height:110px;overflow:auto;overflow-wrap:anywhere}
      summary{cursor:pointer}ul{padding-left:20px;margin:5px 0}
      section{display:flex;gap:8px}section div{flex:1;background:#ffffff0b;padding:9px;
        border-radius:12px;color:#ceccd6;font-size:12px;min-width:0;overflow-wrap:anywhere}
      strong{display:block;color:#ece3ff;font-size:20px}
      button{cursor:pointer;color:inherit;font:inherit;font-weight:600;background:transparent;
        border:1px solid #ffffff20;border-radius:12px;text-align:left;width:100%;margin-top:8px;padding:10px 12px}
      button span{display:block;margin-top:3px;font-size:13px;color:#c5c3cc;font-weight:400}
      button:hover{background:#ffffff0d}button:focus-visible{outline:2px solid #c8b3fa}
      [data-action=restore]{color:#ffb6ae}[data-action=cancel]{border:0;text-align:center;padding:7px}
    `;
    const el=(parent,tag,text)=>{
      const node=document.createElement(tag);
      if (text!==undefined) node.textContent=text;
      parent.append(node);
      return node;
    };
    root.append(style);
    const dialog=el(root,'dialog');
    dialog.setAttribute('aria-labelledby','title');
    el(dialog,'h2',tr(count===1?'Delete {count} message?':'Delete {count} messages?').replace('{count}',count)).id='title';
    const stats=el(dialog,'section');
    for (const [label,n] of [[tr('Memories'),scenes.length],[tr('Relationships'),links],[tr('Tracker snapshots'),plan.snapshots]]) {
      const box=el(stats,'div');
      el(box,'strong',String(n));
      box.append(label);
    }
    if (tasks) el(dialog,'p',tr(tasks===1?'{count} task would change on restore.':'{count} tasks would change on restore.').replace('{count}',tasks));
    if (scenes.length) {
      const details=el(dialog,'details');
      el(details,'summary',tr('Affected scenes'));
      const list=el(details,'ul');
      for (const e of scenes) el(list,'li',e.title || e.text.slice(0,100));
    }
    el(dialog,'p',tr('Manual entries and overrides stay. Deleted messages will no longer be available as source passages.'));
    document.body.append(host);
    return new Promise(resolve=>{
      let done=false;
      function finish(value) {
        if (done) return;
        done=true;
        window.removeEventListener('lens-location',navigate);
        dialog.close();
        host.remove();
        resolve(value);
      }
      function navigate() { if (!active(chat)) finish(null); }
      const option=(action,label,hint,value)=>{
        const button=el(dialog,'button',label);
        button.type='button';
        button.dataset.action=action;
        if (hint) el(button,'span',hint);
        button.onclick=()=>finish(value);
        return button;
      };
      option('restore',tr('Delete and restore earlier state'),scenes.length ?
        tr('Remove each affected scene in full. Rebuild relationships and tasks from the remaining story and update the Janitor summary.') :
        tr('Use the remaining messages for tasks, relationships, trackers and inventory.'),true);
      option('keep',tr('Delete and keep story state'),tr('Keep the recap, relationships and tasks. Carry forward the current trackers and inventory when deleting the end of the chat.'),false);
      const cancel=option('cancel',tr('Cancel'),'',null);
      cancel.autofocus=true;
      dialog.oncancel=dialog.onclose=()=>finish(null);
      dialog.onkeydown=dialog.onmousedown=e=>e.stopPropagation();
      window.addEventListener('lens-location',navigate);
      try { dialog.showModal(); cancel.focus(); } catch { finish(null); }
    });
  }

  async function preview(chat,remaining) {
    await writes.get(chat);
    if (!active(chat)) return false;
    await lensTrackers.ready();
    const ids=[...remaining.keys()];
    const state=await invoke(chat,{type:'memoryimpact',ids});
    if (!active(chat)) return false;
    if (!state?.affected?.length && !state?.snapshots) return;
    const session=editor(chat);
    if (editing(session)) {
      notify(chat,tr('Finish or save your Chat Memory draft before deleting messages.'));
      return false;
    }
    const doc=state.document;
    // Saving a rollback must never publish an earlier unsynced draft.
    const acknowledged=!doc || (doc.through===doc.remoteThrough &&
      [doc.base,...doc.events.map(e=>e.text)].filter(t=>t?.trim()).join('\n\n')===doc.remote);
    if (state.affected.length && !acknowledged && !doc.rollbackPending) {
      notify(chat,tr('Review and save the restored draft in Chat Memory before deleting these messages.'));
      return false;
    }
    const rollback=await ask(chat,new Set(ids),state);
    if (rollback===null || !active(chat) || editing(editor(chat))) return false;
    const rows=lensHistory.list();
    const alternatives=lensHistory.all().filter(r=>lensHistory.hidden(r.id)).map(r=>r.id);
    return {chat,remaining,confirmed:new Set(),revision:state.revision,rollback,rows,alternatives};
  }

  // Some clients issue separate requests in a single action. Ask once and
  // keep a count for duplicate IDs so one failure cannot cancel a success.
  function beforeDelete(chat,ids) {
    let batch=batches.get(chat);
    if (!batch) {
      const remaining=new Map();
      const decision=new Promise(resolve=>setTimeout(()=>{
        batches.delete(chat);
        dialogQueue=dialogQueue.then(()=>preview(chat,remaining)).catch(()=>{
          notify(chat,tr('Could not check the impact on memory. Deletion cancelled.'));
          return false;
        });
        resolve(dialogQueue);
      },24));
      batch={remaining,decision};
      batches.set(chat,batch);
    }
    for (const id of ids) batch.remaining.set(id,(batch.remaining.get(id)||0)+1);
    return batch.decision;
  }

  async function carry({rows,alternatives,confirmed,rollback}) {
    if (rollback || alternatives.some(id=>!confirmed.has(id))) return [];
    let i=rows.length;
    while (i && confirmed.has(rows[i-1].id)) i--;
    if (i===rows.length) return [];
    const result=[];
    if (!i) result.push({id:'_inventory_initial',key:'0'.repeat(64)});
    for (const row of rows.slice(Math.max(0,i-1))) result.push({id:row.id,key:await lensTrackers.fingerprint(row)});
    return result;
  }

  // Reuse Janitor's normal summary API. Re-read the remote copy first and
  // leave a recoverable journal if another client has edited that summary.
  async function reconcile(chat,sync=true) {
    if (!active(chat)) return;
    const later=()=>notify(chat,tr('History updated locally. Open Chat Memory to review and sync the summary.'));
    const current=editor(chat);
    if (editing(current)) return later();
    if (!current && !sync) return;
    const source=current?.source || lensMemorySource.current(chat);
    if (!source || source.busy) return later();
    const journal=new LensMemoryJournal(source);
    try {
      await journal.load();
      if (!active(chat) || current!==editor(chat) || editing(current)) return later();
      if (sync && journal.historyChange && !journal.branchPending && !journal.branchDiscarded && journal.canSave &&
          !(journal.branch && !journal.summary && journal.acknowledged.text)) {
        // A non-local save verifies the server after its local checkpoint.
        // An identical summary would skip that step, so verify it here.
        const remote=lensMemorySource.same(journal.target,journal.acknowledged) ?
          await source.remote() : journal.acknowledged;
        if (!active(chat) || current!==editor(chat) || editing(current)) return later();
        if (lensMemorySource.same(remote,journal.target) || lensMemorySource.same(remote,journal.acknowledged)) {
          await journal.save();
        } else journal.conflict=remote;
      }
      if (!active(chat) || current!==editor(chat) || editing(current)) return later();
      if (current) {
        const render=current.render;
        Object.assign(current,journal,{render,previous:null,conflict:journal.conflict});
        current.render();
      }
      if (sync && journal.historyChange) later();
    } catch { later(); }
  }

  async function commit(plan) {
    const {chat,confirmed,revision,rollback,observer}=plan;
    const ids=[...confirmed];
    let result;
    try {
      if (active(chat)) await lensTrackers.ready();
      const tail=await carry(plan);
      result=await invoke(chat,{type:'memorydelete',ids,revision,rollback,tail,observer});
    } catch {
      for (const id of ids) lensTrackers.removed(chat,id,observer);
      notify(chat,tr('Messages deleted. Check Chat Memory before continuing. Lens could not apply the history change.'));
    }
    lensHistory.removeMany(chat,ids);
    if (!result) return;
    await lensTrackers.changedAfterDelete(chat);
    if (result.changed) await reconcile(chat,result.rolledBack);
    if (result.conflict) notify(chat,tr('Another tab changed the journal. Memories were kept. Review Chat Memory.'));
    else if (plan.failed) notify(chat,tr('Partial deletion. Updated memory for confirmed messages only (')+ids.length+').');
  }
  function queue(chat,run) {
    const job=Promise.resolve(writes.get(chat)).then(run).catch(()=>{
      notify(chat,tr('Check Chat Memory. The history change could not be fully applied.'));
    }).finally(()=>{ if (writes.get(chat)===job) writes.delete(chat); });
    writes.set(chat,job);
    return job;
  }
  function settle(plan,ids,observer) {
    for (const id of ids) {
      const count=plan.remaining.get(id);
      if (!count) continue;
      if (observer) {
        plan.observer=observer;
        plan.confirmed.add(id);
      } else plan.failed=true;
      if (count===1) plan.remaining.delete(id);
      else plan.remaining.set(id,count-1);
    }
    if (!plan.remaining.size && plan.confirmed.size && !plan.finished) {
      plan.finished=true;
      return queue(plan.chat,()=>commit(plan));
    }
  }

  return {
    effects,
    beforeDelete,
    afterDelete:(chat,ids,plan,observer)=>chat===plan.chat && settle(plan,ids,observer),
    failedDelete:(plan,ids)=>settle(plan,ids),
    settled:chat=>writes.get(chat),
    observe(chat,data) {
      if (active(chat) && typeof data.summary==='string') observed={chat,text:data.summary};
    },
    inherited(chat) {
      if (!active(chat) || writes.has(chat)) return;
      // A server snapshot can arrive before the React store updates.
      return queue(chat,()=>{
        const source=active(chat) && lensMemorySource.current(chat);
        if (source && observed?.chat===chat && source.read().text!==observed.text) {
          notify(chat,tr('Open Chat Memory to review this branch once the chat has loaded.'));
          return;
        }
        return reconcile(chat);
      });
    }
  };
})();
