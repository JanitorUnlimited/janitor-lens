// An open Memory editor has a working document. Generating only changes this
// draft. The last acknowledged Janitor copy travels with the local journal
// so a network failure between the two saves can be retried after a restart.
const journalText = typeof lensT === 'function' ? lensT : text=>text;
class LensMemoryJournal {
  constructor(source) {
    this.source = source;
    this.newIds = new Set();
    this.staged = new Map();
    this.archived = new Set();
    this.defaultPrompt = lensMemoryEngine.defaultPrompt;
    this.busy = this.progress = this.error = this.status = '';
    this.dirty = false;
    this.render = ()=>{};
  }
  invoke(op) {
    if (this.stale) throw new Error(journalText('Reopen Chat Memory to review the current story.'));
    return (typeof lensAccount!=='undefined' ? lensAccount.invoke : window.__TAURI_INTERNALS__.invoke)('scene_trackers',{chat:this.source.chat,op});
  }
  recap(events) {
    return [this.document.base,...events.map(e=>e.text)].filter(t=>t.trim()).join('\n\n');
  }
  summaryBefore(index) { return this.recap(this.document.events.slice(0,index)); }
  get summary() { return this.recap(this.document.events); }
  get target() {
    const text = this.summary;
    return {text,through:text ? this.document.through : null};
  }
  get acknowledged() {
    return {text:this.document.remote,through:this.document.remoteThrough};
  }
  acknowledge(remote) {
    // Saving a shorter recap may update the server watermark before Janitor
    // refreshes its queue. Keep using the loaded branch through that gap.
    const former=Number(this.document.remoteThrough);
    if (Number(remote.through)<former) this.replayThrough=Math.max(this.replayThrough || 0,former);
    else if (Number(remote.through)>=this.replayThrough) this.replayThrough=0;
    this.document.remote = remote.text;
    this.document.remoteThrough = remote.through;
  }
  useBase(remote) {
    this.document = {...this.document,prompt:this.document?.prompt ?? '',base:remote.text,events:[],
      baseThrough:remote.through,through:remote.through};
    delete this.document.mapOnly;
    this.acknowledge(remote);
    this.newIds.clear();
    this.staged.clear();
  }

  async load() {
    const {document,revision,archived,branch,branchPending,branchSummary,branchDiscarded} = await this.invoke({type:'memoryload'});
    this.revision = revision;
    this.archived = new Set(archived);
    this.wasArchiving = !!document?.archive;
    let remote = this.source.read();
    this.branchPending=!!branchPending;
    this.branchDiscarded=!!branchDiscarded;
    this.branch=!!branch;
    this.historyChange=!!(branch || document?.rollbackPending);
    if (this.historyChange) {
      this.document=document;
      if (this.branchPending) {
        this.branchSummary=branchSummary;
        this.status=journalText('Load the earlier messages in this branch to match its memories.');
      } else this.reviewHistory(remote,branchSummary);
    } else if (!document || document.mapOnly) {
      // The header can save character details before the user ever opens
      // this panel. Adopt Janitor's actual summary on first contact.
      this.document = document;
      this.useBase(remote);
    }
    else {
      this.document = document;
      // The panel may be showing a stale copy after a save in a second tab.
      if (!lensMemorySource.same(this.acknowledged,remote)) {
        try { remote = await this.source.remote(); }
        catch { this.error = journalText('Could not verify the Janitor summary. Check the connection before saving.'); }
      }
      if (lensMemorySource.same(this.target,remote)) this.acknowledge(remote);
      else if (!lensMemorySource.same(this.acknowledged,remote)) this.conflict = remote;
      else {
        this.dirty = true;
        this.status = journalText('Local draft restored. Save to retry syncing with Janitor.');
      }
    }
    this.updateCount();
  }

  reviewHistory(remote,branchSummary) {
    // A fork can arrive with the parent's full summary or no summary.
    // Preserve the local prefix and never adopt the discarded ending.
    delete this.document.mapOnly;
    if (lensMemorySource.same(this.target,remote) || lensMemorySource.same(this.acknowledged,remote) ||
        (this.branch && remote.text===branchSummary) || !remote.text) {
      this.acknowledge(remote);
      this.dirty=true;
      this.status=this.branchDiscarded ? journalText('Import skipped. Save when ready to sync this branch with Janitor.') :
        journalText('History changed. Save to sync the revised summary with Janitor.');
    } else this.conflict=remote;
  }

  async discardBranch() {
    if (!this.branchPending || this.busy || this.stale || this.source.busy) return;
    this.busy='discarding';
    this.status=this.error='';
    this.render();
    try {
      this.source.check();
      const remote=this.source.read();
      const result=await this.invoke({type:'memorydropbranch',revision:this.revision});
      this.revision=result.revision;
      this.branchPending=false;
      this.branchDiscarded=true;
      this.previous=null;
      // Keep local edits, including a summary typed while matching was pending.
      this.reviewHistory(remote,this.branchSummary);
      this.branchSummary=undefined;
    } catch (e) {
      this.error=e.message || (typeof e==='string' && e) || journalText('Reopen Chat Memory to review this branch.');
    } finally {
      this.busy='';
      this.updateCount();
      this.render();
    }
  }

  get recovery() { return !!this.conflict; }
  get needsAnchor() {
    return !this.document.through && !!this.document.base.trim() && this.count>0;
  }
  get notice() {
    if (this.conflict) return journalText('The summary on Janitor changed. Choose which version to use before saving.');
    if (this.historyError) return this.historyError;
    if (this.needsAnchor) return journalText('No message boundary is saved. Generate from the beginning or mark the current story as covered.');
    if (this.source.busy) return journalText('Wait for the current generation to finish.');
    return '';
  }
  get provider() { return this.source.model; }
  get canRegenerate() {
    return !!this.provider && !this.busy && !this.preview && !this.conflict && !this.source.busy && !this.stale && !this.branchPending;
  }
  get canGenerate() { return this.canRegenerate && this.count>0; }
  get canSave() { return this.dirty && !this.busy && !this.preview && !this.conflict && !this.source.busy && !this.stale && !this.branchPending; }
  get canUndo() { return !!this.previous; }
  inspect(event) { return lensMemoryArchive.inspect(this,event); }
  rows() {
    // When the draft rolls back the last scene, Janitor's queue can still
    // omit the messages covered by its saved summary. Use the loaded branch.
    const through=this.document.through;
    const saved=Math.max(this.replayThrough || 0,Number(this.document.remoteThrough || 0));
    const all = this.source.turns(Number(through || 0)<saved);
    if (!through) return all;
    const index = all.findIndex(row=>row.id === through);
    if (index >= 0) return all.slice(index+1);
    // Janitor uses increasing IDs for its own summary watermark. A deleted
    // or excluded last turn must not cause a replay of the entire chat.
    return all.filter(row=>Number(row.id) > Number(through));
  }
  updateCount() {
    this.historyError = '';
    try { this.count = this.rows().length; }
    catch (e) { this.count = 0; this.historyError = e.message; }
  }
  changed() {
    this.dirty = true;
    this.status = this.error = '';
  }
  checkpoint() {
    this.previous = {document:structuredClone(this.document),ids:new Set(this.newIds),
      staged:new Map(this.staged),dirty:this.dirty};
  }
  undo() {
    if (!this.previous || this.busy) return;
    this.document = this.previous.document;
    this.newIds = this.previous.ids;
    this.staged = this.previous.staged;
    this.dirty = this.previous.dirty;
    this.previous = null;
    this.status = this.error = '';
    this.updateCount();
    this.render();
  }
  removal(ids) {
    const {events,baseThrough,through}=this.document;
    const kept=events.filter(e=>!ids.has(e.id));
    const rewind=ids.has(events.at(-1)?.id);
    return {
      events:kept,
      through:rewind ? kept.at(-1)?.to ?? baseThrough ?? null : through,
      summary:this.recap(kept)
    };
  }
  removeMany(ids) {
    if (!ids.size || this.busy || this.preview || this.stale) return;
    const {events,through}=this.removal(ids);
    if (events.length+ids.size!==this.document.events.length) return;
    this.checkpoint();
    this.document.events=events;
    this.document.through=through;
    for (const id of ids) {
      this.newIds.delete(id);
      this.staged.delete(id);
    }
    this.changed();
    this.updateCount();
    this.render();
  }
  anchor() {
    if (this.busy || !this.needsAnchor || this.conflict) return;
    const last = this.rows().at(-1);
    if (!last) return;
    this.checkpoint();
    this.document.through = this.document.baseThrough = last.id;
    this.changed();
    this.updateCount();
    this.render();
  }
  importRemote() { this.resolve(true); }
  keepLocal() { this.resolve(false); }
  resolve(useRemote) {
    if (!this.conflict || this.busy) return;
    if (useRemote) this.useBase(this.conflict);
    else this.acknowledge(this.conflict);
    this.previous = this.conflict = null;
    this.changed();
    this.updateCount();
    this.render();
  }

  cancel() { this.controller?.abort(); }
  verifyTurns(turns,scene) {
    this.source.check();
    const current = scene ? this.source.sceneTurns(scene) : this.rows();
    if ((scene && turns.length!==current.length) ||
        turns.some((t,i)=>t.id!==current[i]?.id || t.text!==current[i]?.text || t.role!==current[i]?.role)) {
      throw new Error(journalText('The selected messages changed. Generate memories again.'));
    }
  }
  review(accept) {
    if (!this.preview || this.busy) return;
    const {scene,replacement,turns} = this.preview;
    this.preview = null;
    this.status = this.error = '';
    if (accept) {
      try {
        this.verifyTurns(turns,scene);
        const index = this.document.events.indexOf(scene);
        if (index<0) throw new Error(journalText('This scene has changed. Try again.'));
        this.checkpoint();
        this.document.events[index] = replacement;
        this.staged.set(scene.id,turns);
        this.changed();
        this.status = journalText('Scene updated in your draft. Save to sync with Janitor.');
      } catch (e) { this.error = e.message; }
    }
    this.updateCount();
    this.render();
  }

  async generate(scene) {
    const index = scene && this.document.events.indexOf(scene);
    if (scene ? !this.canRegenerate || index<0 : !this.canGenerate) return;
    const controller = this.controller = new AbortController();
    this.busy = 'generating';
    this.status = this.error = '';
    this.render();
    try {
      this.source.check();
      const request = this.source.requester();
      const profile = this.source.profile?.();
      const context = profile && typeof lensCapabilities!=='undefined' ?
        lensCapabilities.context?.(profile.apiUrl,profile.model.trim()) : undefined;
      const turns = scene ? this.source.sceneTurns(scene) : this.rows();
      const rows = await lensTrackers.memoryRows(turns,()=>this.source.turns(true));
      const {events,through} = await lensMemoryEngine.generate({
        rows,previous:this.summaryBefore(index),prompt:this.document.prompt,request,context,signal:controller.signal,
        rewrite:!!scene,earlier:this.document.events.slice(0,index),aliases:this.document.aliases,corrections:this.document.map?.relations,
        map:this.document.map,
        progress:(count,total)=>{
          this.progress = journalText('Reading messages · ')+count+' / '+total;
          this.render();
        }
      });
      controller.signal.throwIfAborted();
      this.verifyTurns(turns,scene);
      if (scene) {
        const replacement = {...events[0],id:scene.id};
        // A rewrite must not silently make a private memory public.
        if (scene.knownBy?.length) replacement.knownBy = [...scene.knownBy];
        const privateTag = scene.tags.find(t=>/^#?(secret|private)$/i.test(t));
        if (privateTag && !scene.knownBy?.length) {
          replacement.knownBy = [...scene.participants];
          if (!replacement.tags.includes(privateTag)) replacement.tags = [privateTag,...replacement.tags.slice(0,63)];
          if (!scene.participants.length) replacement.participants = [];
        }
        this.preview = {scene,turns,replacement};
        return;
      }
      if (!events.length) {
        this.status = journalText('No completed events yet. Try again after the scene has progressed.');
        return;
      }
      this.checkpoint();
      for (const event of events) {
        this.newIds.add(event.id);
        this.staged.set(event.id,lensMemoryArchive.range(turns,event));
      }
      this.document.events.push(...events);
      this.document.through = through;
      this.changed();
      this.status = journalText('Review the new scenes before saving. Only their prose will be shared with Janitor.');
    } catch (e) {
      if (!controller.signal.aborted) this.error = e.message || journalText('Could not generate memories. Check your connection.');
    } finally {
      this.busy = this.progress = '';
      this.controller = null;
      this.updateCount();
      this.render();
    }
  }

  async persist(sources=[],confirmed=false) {
    try {
      const document={...this.document};
      if (confirmed) delete document.rollbackPending;
      const result = await this.invoke({type:'memorysave',revision:this.revision,document,sources,
        ...(confirmed && this.branch ? {acknowledgeBranch:true} : {})});
      if (confirmed) {
        delete this.document.rollbackPending;
        this.branch=this.historyChange=this.branchDiscarded=false;
      }
      this.revision = result.revision;
      this.wasArchiving = !!this.document.archive;
      this.archived = new Set(this.document.events.filter(e=>this.wasArchiving && this.archived.has(e.id)).map(e=>e.id));
      for (const source of sources) this.archived.add(source.event);
      this.staged.clear();
      this.previous = null;
    } catch (e) {
      this.stale = String(e).includes('another tab');
      throw new Error(this.stale ? journalText('Another tab saved changes. Copy your draft and reopen Memory.') :
        journalText('Could not save the local journal. Check the size of your entries and try again.'));
    }
  }

  static validateDocument(doc) {
    const check = (entries=[],limit=128)=>{
      if (!Array.isArray(entries) || entries.length>64 ||
          entries.some(v=>typeof v!=='string' || !v.trim() || Array.from(v).length>limit)) {
        throw new Error(journalText('Use up to 64 entries of ')+limit+journalText(' characters each.'));
      }
    };
    const aliases = doc.aliases || [];
    check(aliases.map(a=>a.name));
    const owners = new Map();
    for (const entry of aliases) {
      check(entry.aliases);
      for (const label of [entry.name,...entry.aliases]) {
        const key = label.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
        if (owners.has(key) && owners.get(key)!==entry) throw new Error(journalText('Use each name or alias for one character only.'));
        owners.set(key,entry);
      }
    }
    const key = name=>lensMemoryGraph.canonical(name,aliases).toLowerCase();
    if (doc.map) {
      const dismissed=doc.map.dismissed;
      if (dismissed!==undefined && (!Array.isArray(dismissed) || dismissed.length>1024 ||
          new Set(dismissed).size!==dismissed.length ||
          dismissed.some(id=>typeof id!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)))) {
        throw new Error(journalText('Check removed tasks on the memory map.'));
      }
      const people = new Set(), links = new Set();
      for (const person of doc.map.people) {
        const name = key(person.name);
        if (!name || people.has(name)) throw new Error(journalText('An alias joins two characters with separate profiles. Check the memory map.'));
        people.add(name);
      }
      for (const link of doc.map.relations) {
        const from = key(link.from), to = key(link.to), pair = JSON.stringify([from,to]);
        if (from===to || links.has(pair)) throw new Error(journalText('These aliases conflict with a relationship on the memory map.'));
        links.add(pair);
      }
      if (doc.map.entries!==undefined) {
        const entries=doc.map.entries, ids=new Set();
        if (!Array.isArray(entries) || entries.length>512) throw new Error(journalText('Use up to 512 entries per map.'));
        const fits=(v,limit)=>typeof v==='string' && Array.from(v).length<=limit;
        for (const entry of entries) {
          const schedule=entry && ['deferUntil','completeAt'].filter(k=>Object.hasOwn(entry,k));
          if (schedule?.length) {
            const normalized=lensTaskSchedule.normalize(entry);
            if (schedule.some(k=>!normalized[k] || entry[k]!==normalized[k])) throw new Error(journalText('Check the task schedule.'));
          }
          const versioned=entry && Object.hasOwn(entry,'version');
          const details=entry && ['description','due'].filter(k=>Object.hasOwn(entry,k));
          if (details?.some(k=>entry.kind!=='task' || !fits(entry[k],k==='due'?128:512)))
            throw new Error(journalText('Check the entries on the memory map.'));
          if (!entry || Object.keys(entry).length!==10+schedule.length+Number(versioned)+details.length || typeof entry.id!=='string' ||
              (versioned && (entry.kind!=='task' || typeof entry.version!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(entry.version))) ||
              !/^[a-zA-Z0-9_-]{1,128}$/.test(entry.id) || ids.has(entry.id) ||
              !['memory','task','note'].includes(entry.kind) || typeof entry.done!=='boolean' ||
              (entry.done && entry.kind!=='task')) throw new Error(journalText('Check the entries on the memory map.'));
          ids.add(entry.id);
          if (!(entry.owner==='' && entry.kind==='task' && entry.id.startsWith('thread-'))) check([entry.owner]);
          if (!fits(entry.text,4096) || !entry.text.trim()) throw new Error(journalText('Write 1 to 4,096 characters for each map entry.'));
          if (!fits(entry.time,256) || !fits(entry.location,256)) throw new Error(journalText('Use up to 256 characters for each time and location.'));
          if (!Array.isArray(entry.participants) || !Array.isArray(entry.knownBy) ||
              !['context','selected','hidden'].includes(entry.visibility) ||
              (entry.visibility==='selected')!==(entry.knownBy.length>0)) {
            throw new Error(journalText('Check who can access each entry on the memory map.'));
          }
          check(entry.participants);
          check(entry.knownBy);
        }
        if (new TextEncoder().encode(JSON.stringify(doc)).length>8*1024*1024) {
          throw new Error(journalText('The memory journal exceeds 8 MiB. Shorten the entries before saving.'));
        }
      }
    }
    for (const event of doc.events) {
      if (!event.text.trim()) throw new Error(journalText('Write a summary for each scene or remove empty scenes.'));
      for (const labels of [event.tags,event.participants,event.knownBy]) check(labels);
      check(event.pending,256);
      if (event.relations?.length>64) throw new Error(journalText('Use up to 64 relationship changes per scene.'));
      for (const {from,to,relation} of event.relations || []) {
        if (!from.trim() || !to.trim() || from.length>128 || to.length>128 || relation.length>256 ||
            key(from)===key(to)) {
          throw new Error(journalText('Choose two different characters for each relationship and use a description of up to 256 characters.'));
        }
      }
    }
  }

  async save() {
    if (!this.canSave) return;
    this.busy = 'saving';
    this.error = this.status = '';
    this.render();
    let prepared = false, confirmed = false;
    try {
      this.source.check();
      LensMemoryJournal.validateDocument(this.document);
      if (!this.summary) this.document.through = this.document.baseThrough = null;
      const target = this.target;
      const localOnly = lensMemorySource.same(target,this.acknowledged);
      const sources = await lensMemoryArchive.prepare(this);
      this.source.check();
      await this.persist(sources,localOnly);
      prepared = true;
      if (!localOnly) {
        const remote = await this.source.remote();
        if (!lensMemorySource.same(remote,target)) {
          if (!lensMemorySource.same(remote,this.acknowledged)) {
            this.conflict = remote;
            this.previous = null;
            return;
          }
          if (!await this.source.write(remote,target)) throw new Error();
        }
        confirmed = true;
        this.acknowledge(target);
        await this.persist([],true);
      }
      this.dirty = false;
      this.previous = null;
      this.newIds.clear();
      this.status = localOnly ? journalText('Saved in Lens. The summary is unchanged.') : journalText('Saved in Lens and Janitor.');
      const missing = this.document.events.length-this.archived.size;
      if (this.document.archive && missing) this.status += journalText(' Scenes without archived sources: ')+missing+journalText('. Load their messages and regenerate to archive them.');
    } catch (e) {
      this.error = !prepared || this.stale ? e.message : confirmed ?
        journalText('Janitor saved the summary. Reopen Memory to verify the local copy.') :
        journalText('Saved locally. Janitor could not confirm the update. Save again to retry.');
    } finally {
      this.busy = '';
      this.updateCount();
      this.render();
    }
  }
}
