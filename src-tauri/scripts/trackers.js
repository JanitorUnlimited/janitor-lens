// Scene state belongs to this chat. Only settings, field values, stable IDs
// and fingerprints cross the SQLite bridge. Pending generations live in RAM.
const lensTrackers = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const allowed = key=>typeof lensFeatures==="undefined" || lensFeatures.on(key);
  const builtin = {enabled:true, initial:'', min:0, max:100, style:'plain'};
  const presets = [
    {...builtin,enabled:false,id:'participants',name:'Participants',type:'list',color:'#9bbbf3',
      prompt:'Track people physically present in the current scene, including the user character when present. Use their names. Leave out characters who left or were only mentioned.'},
    {...builtin,enabled:false,id:'inventory',name:'Inventory',type:'inventory',color:'#e4b578',
      lookup:false,prompt:'Track items by owner, category and quantity.'}
  ];
  const opening = {id:'_inventory_initial',key:'0'.repeat(64)};
  const defaults = {
    enabled:false, story:false, display:'bar', presentationVersion:1,
    fields:[
      {...builtin, id:'datetime', name:'Date & Time', type:'datetime', color:'#bfa8ef',
        prompt:'Track the in-world day and time. Use relative days or time of day if the calendar or exact hour is unknown. Advance only as the scene warrants.'},
      {...builtin, id:'location', name:'Location', type:'text', color:'#80c9ba',
        prompt:'Current physical location of the scene. Keep it until the characters actually move.'},
      ...presets
    ]
  };
  const chat = () => lensAttachmentChat()?.id;
  const invoke = (chat,op) => (typeof lensAccount!=='undefined' ? lensAccount.invoke : window.__TAURI_INTERNALS__.invoke)('scene_trackers',{chat,op});
  const signal = () => window.dispatchEvent(new Event('lens-trackers-changed'));
  const visibility = () => window.dispatchEvent(new Event('lens-tracker-visibility'));
  const storageError = () => new Error(tr('Could not save scene trackers. Please try again.'));
  const notify = () => lensContext.notify(tr('Could not save scene trackers. Your chat is unchanged.'));
  const plain = text => text.replace(/^\s*<think>[\s\S]*?<\/think>/i,'').replace(/\s+/g,' ').trim();
  const keys = new WeakMap();
  async function fingerprint(row) {
    if (!keys.has(row)) {
      const bytes = new TextEncoder().encode(plain(row.text));
      const hash = await crypto.subtle.digest('SHA-256',bytes);
      keys.set(row,Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join(''));
    }
    return keys.get(row);
  }

  function validate(settings) {
    if (!Array.isArray(settings?.fields) || settings.fields.length > 14 ||
        (settings.story!==undefined && typeof settings.story!=='boolean') ||
        !['hidden','bar','compact','expanded','latest'].includes(settings.display) ||
        typeof settings.enabled !== 'boolean') throw new Error(tr('Invalid scene settings.'));
    const ids = new Set();
    for (const f of settings.fields) {
      if (!/^(datetime|location|participants|inventory|t_[0-9a-f]{12})$/.test(f.id) || ids.has(f.id) ||
          typeof f.name !== 'string' || !f.name.trim() || f.name.length>48 ||
          typeof f.prompt !== 'string' || !f.prompt.trim() || f.prompt.length>500 ||
          typeof f.enabled !== 'boolean' || !['text','number','range','datetime','list','inventory'].includes(f.type) ||
          (f.type === 'inventory') !== (f.id === 'inventory') ||
          (f.id === 'inventory' && typeof f.lookup !== 'boolean') ||
          (f.id === 'participants' && f.type !== 'list') ||
          !['plain','bar','badge'].includes(f.style) || !/^#[0-9a-f]{6}$/i.test(f.color)) {
        throw new Error(tr('Check the tracker name and instructions.'));
      }
      if (f.type === 'range' && (!Number.isFinite(f.min) || !Number.isFinite(f.max) || f.min >= f.max)) {
        throw new Error(tr('The maximum must be greater than the minimum.'));
      }
      if (f.initial && lensScenePrompt.value(f,f.initial) === undefined) throw new Error(tr('Check the initial value.'));
      ids.add(f.id);
    }
    return settings;
  }

  let active;
  const events = typeof BroadcastChannel === 'function' ? new BroadcastChannel('lens-scene-change') : null;
  class Scene {
    constructor(id) {
      this.id = id;
      this.config = defaults;
      this.entries = new Map();
      this.templates = new Map();
      this.pending = [];
      this.replacements = new Map();
      this.tail = Promise.resolve();
      this.loading = true;
    }

    // Serialize updates so the next request sees a just-confirmed turn or edit.
    queue(work) {
      const result = this.tail.then(async ()=>{
        if (!this.current()) throw new Error(tr('The active chat changed.'));
        return work();
      });
      this.tail = result.catch(()=>{});
      return result;
    }
    current() { return active === this && chat() === this.id; }
    change() {
      if (this.current()) signal();
      events?.postMessage(this.id);
    }

    remember({id,key,values,from}) {
      if (from) this.templates.delete(from);
      if (id.startsWith('fork_')) {
        this.templates.set(id,{id,key,values});
        return;
      }
      if (!this.entries.has(id)) this.entries.set(id,new Map());
      this.entries.get(id).set(key,values);
    }
    load() {
      this.loading = true;
      return this.queue(async ()=>{
        try {
          const data = await invoke(this.id,{type:'load'});
          if (!this.current()) return;
          this.config = data?.settings ? validate(data.settings) : structuredClone(defaults);
          this.storedInventory = !!data?.settings?.fields.some(f=>f.id==='inventory');
          // Move the old compact view into the header once. A later choice
          // of compact cards is explicit and survives the next reload.
          if (!this.config.presentationVersion) {
            if (this.config.display === 'compact') this.config.display = 'bar';
            this.config.presentationVersion = 1;
          }
          // Existing chats get the new presets without enabling them or
          // changing a user's other settings. Migrate on the next write.
          for (const preset of presets) {
            if (!this.config.fields.some(f=>f.id===preset.id)) this.config.fields.push({...preset});
          }
          this.entries.clear();
          this.templates.clear();
          this.forkPath = data?.forkPath;
          const stocks = new Map();
          for (const entry of data?.entries || []) {
            const state = entry.values.inventory;
            if (state && Number.isInteger(state.items)) {
              const ref = state.items;
              if (!stocks.has(ref)) stocks.set(ref,lensInventory.items(data.stocks[ref]));
              state.items = stocks.get(ref);
            }
            this.remember(entry);
          }
          await this.sync(lensHistory.all(),null,true);
          signal();
        } finally { this.loading = false; }
      }).catch(()=>{ if (this.current()) lensContext.notify(tr('Could not load scene trackers.')); });
    }

    configure(settings) {
      return this.queue(async ()=>{
        validate(settings);
        await invoke(this.id,{type:'configure',settings}).catch(()=>{throw storageError();});
        const retained = new Set(settings.fields.map(f=>f.id));
        retained.add('story');
        retained.add('web');
        const prune = data => {
          for (const id of Object.keys(data)) if (!retained.has(id)) delete data[id];
        };
        for (const variants of this.entries.values()) for (const data of variants.values()) prune(data);
        for (const item of this.templates.values()) if (item) prune(item.values);
        this.config = settings;
        this.storedInventory = retained.has('inventory');
        this.change();
      });
    }

    values(row) {
      if (!row) return null;
      const variants = this.entries.get(row.id);
      if (!variants) return null;
      if (row === opening) return variants.get(opening.key) ?? null;
      return variants.get(keys.get(row)) || (variants.size === 1 ? variants.values().next().value : null);
    }

    stock(rows, end=rows.length-1, excluded) {
      for (let i=end;i>=0;i--) {
        const row = rows[i];
        if (excluded?.has(row.id)) continue;
        const state = this.values(row)?.inventory;
        if (!state) continue;
        const variants = this.entries.get(row.id);
        const key = variants.has(keys.get(row)) ? keys.get(row) : variants.keys().next().value;
        return {id:row.id,key,state};
      }
      const state = this.values(opening)?.inventory;
      return {...opening,state:state || lensInventory.resolve()};
    }

    inventory(row) {
      const rows = lensHistory.list();
      return this.stock(rows,row ? rows.indexOf(row) : rows.length-1).state;
    }

    // Like inventory, story state belongs to the selected reply, never to
    // the most recently inserted row in the database.
    story(path,replacing,excluded) {
      const rows=path || lensHistory.list();
      for (let i=rows.length-1;i>=0;i--) {
        const row=rows[i];
        // The streaming mask is presentation-only. A later request that
        // explicitly includes this reply has already chosen the variant.
        if (row.id===replacing || excluded?.has(row.id) || (!path && this.replacements.has(row.id))) continue;
        const value=this.values(row)?.story;
        if (value) return value;
      }
      return this.values(opening)?.story;
    }

    async prepareStory(settings,replacing,journal) {
      if (!this.config.story) return;
      // Story updates can run before the first summary and without opting
      // into recall. Only the task and relationship projection is shared.
      const saved=journal || await invoke(this.id,{type:'memoryload'});
      const revision=saved?.revision ?? 0;
      const doc=saved?.document || {events:[]};
      // A failed summary sync can leave an unacknowledged draft on disk.
      // Use the same timeline boundaries as contextual recall.
      if (saved?.document && !saved.branch && !doc.rollbackPending &&
          !lensMemoryRecall.acknowledged(doc)) return;
      const {rows,prefs}=settings;
      const snapshot=this.story(rows,replacing,prefs.excluded);
      return (prior,text)=>{
        const context={time:prior.datetime,participants:prior.participants,location:prior.location,
          text:text?.slice(-3000),through:rows.at(-1)?.id};
        const scoped=lensMemoryRecall.scope(doc,context,rows,prefs,replacing);
        const turn=lensStory.turn(scoped,snapshot,context);
        return {...turn,snapshot,async valid(scene) {
          const current=await invoke(scene.id,{type:'memoryload'});
          const latest=scene.story(rows,replacing,prefs.excluded);
          return allowed('trackers') && allowed('memory') && scene.current() && scene.config.enabled && scene.config.story &&
            (current?.revision ?? 0)===revision &&
            (snapshot===latest || JSON.stringify(snapshot)===JSON.stringify(latest));
        }};
      };
    }

    // The model supplies filters only. Lens chooses the chat, branch and
    // revision before the first request. A lookup can never change a balance.
    inventoryTurn({rows,prefs,allowTools,web},replacing,field) {
      const end = replacing ? rows.length-2 : rows.length-1;
      const {id,key,state} = this.stock(rows,end,prefs.excluded);
      const enabled = !!allowTools && field.lookup;
      // Reading a page suspends calls for this reply. Keep the spending check.
      const paymentPaused = web?.mode==='links' && field.lookup;
      const verified = new Set(), lookups = [];
      const latest = () => this.entries.get(id)?.get(key)?.inventory?.items || [];
      const same = items => JSON.stringify(items) === JSON.stringify(state.items);
      const tool = enabled ? {
        definition:lensInventory.tool,
        current:()=>allowed('inventory') && this.current() && this.config.enabled && this.config.fields.some(f=>f.id==='inventory' && f.enabled && f.lookup),
        execute:async args=>{
          const stored = await invoke(this.id,{type:'inventory',id,key});
          const items = lensInventory.items(stored ?? []);
          if (!same(items)) throw new Error(tr('Inventory changed. Please try again.'));
          const {result,summary} = lensInventory.search({items},args);
          lookups.push(summary);
          for (const item of result.items || []) verified.add(item.id);
          return result;
        }
      } : undefined;
      return {enabled,state,tool,paymentPaused,
        resolve:command=>lensInventory.resolve(state,command,lookups,enabled || paymentPaused ? verified : false),
        check:next=>{
          const items = latest();
          if (same(items)) return next;
          return {...lensInventory.resolve({items}),error:'Inventory changed during the reply. Check items before retrying.'};
        }
      };
    }

    async persist(entries) {
      if (!entries.length || !this.current()) return;
      for (let i=0;i<entries.length;i+=512) {
        if (!this.current()) return;
        const batch = entries.slice(i,i+512);
        const op={type:'save',entries:batch};
        if (batch.some(e=>e.values.web)) op.initial=defaults;
        await invoke(this.id,op).catch(()=>{throw storageError();});
        for (const entry of batch) this.remember(entry);
      }
      this.change();
    }

    update(row,changes) {
      return this.queue(async ()=>{
        if (row !== opening && !lensHistory.list().includes(row)) throw new Error(tr('Open the message again to edit its trackers.'));
        const values = {...this.values(row)};
        for (const f of this.config.fields) {
          if (!Object.hasOwn(changes,f.id)) continue;
          const raw = changes[f.id];
          if (f.id === 'inventory') {
            values.inventory = {...(values.inventory || lensInventory.resolve()),items:lensInventory.items(raw),error:''};
            if (!this.storedInventory) {
              await invoke(this.id,{type:'configure',settings:this.config}).catch(()=>{throw storageError();});
              this.storedInventory = true;
            }
            continue;
          }
          if (typeof raw === 'string' && !raw.trim() && f.type !== 'list') { delete values[f.id]; continue; }
          const value = lensScenePrompt.value(f,raw);
          if (value === undefined) throw new Error(tr('Check the value for ')+f.name+'.');
          values[f.id] = value;
        }
        await this.persist([{id:row.id,key:row === opening ? row.key : await fingerprint(row),values}]);
      });
    }

    // Match completed generations to actual saved messages, not the next
    // POST (which can be an unrelated edit, user message or another reply).
    async sync(rows,edited,fromHistory=false) {
      this.pending = this.pending.filter(p=>performance.now()<p.until);
      if (!this.pending.length && !this.entries.size && !this.templates.size) return;
      const writes = new Map();
      const matched = [];
      const stage = async (row,values,from) => {
        const key = await fingerprint(row);
        writes.set(row.id,{id:row.id,key,values,from});
      };
      for (const p of [...this.pending]) {
        const row = rows.findLast(r=>{
          if (r.role === 'user' || p.before.get(r.id) === r.text) return false;
          const text = plain(r.text);
          const base = p.before.get(r.id);
          return text === p.text || (base && (text === plain(base+' '+p.text) || text === plain(base+p.text)));
        });
        if (!row) continue;
        const values = {};
        if (p.web) values.web=p.web;
        for (const f of this.config.fields) {
          if (p.values[f.id] !== undefined) values[f.id] = p.values[f.id];
        }
        if (p.inventory && values.inventory) {
          values.inventory = p.inventory.check(values.inventory);
          if (values.inventory.error) lensContext.notify(lensInventory.describeError(values.inventory.error));
        }
        if (p.story && this.config.story && this.config.enabled) {
          if (p.values.story) {
            if (await p.story.valid(this).catch(()=>false)) values.story=p.values.story;
            else lensContext.notify(tr('The story changed during this reply. Review Tasks and the memory map.'));
          } else if (p.story.snapshot && (p.before.has(row.id) ||
              !rows.slice(Math.max(0,rows.indexOf(row)-16),rows.indexOf(row)).some(r=>this.values(r)?.story))) {
            // A continuation can replace its own anchor. Periodic copies also
            // let paginated histories open without loading the entire chat.
            values.story=p.story.snapshot;
          }
        }
        // An empty new variant must not fall back to the old variant's values.
        if (Object.keys(values).length || this.entries.has(row.id)) await stage(row,values);
        const preceding = rows[rows.indexOf(row)-1];
        const user = p.user || (preceding?.role === 'user' && p.userText === plain(preceding.text) && preceding);
        if (user && rows.includes(user) && !this.values(user)) {
          const prior = Object.fromEntries(this.config.fields.filter(f=>p.prior[f.id] !== undefined)
            .map(f=>[f.id,p.prior[f.id]]));
          if (Object.keys(prior).length) await stage(user,prior);
        }
        this.pending.splice(this.pending.indexOf(p),1);
        matched.push(p);
      }
      let refreshed = false;
      // Older, unbound templates have no proof of role or order. Never
      // attach them to a later turn just because the wording is identical.
      if (fromHistory && this.templates.size && this.forkPath?.length) {
        const path=this.forkPath;
        const visible=lensHistory.list();
        const match=await lensMemoryBranch.match(path.map(pair=>pair[1]),visible);
        const current=lensHistory.list();
        if (match && this.current() && current.length===visible.length && current.every((r,i)=>r===visible[i])) {
          for (const [index,row] of match.entries()) {
            const template=this.templates.get('fork_'+path[index][0]);
            if (template && template.key===keys.get(row) && !writes.has(row.id) && !this.entries.has(row.id)) {
              writes.set(row.id,{id:row.id,key:template.key,values:template.values,from:template.id});
            }
          }
        }
      }
      for (const row of rows) {
        if (writes.has(row.id)) continue;
        const variants = this.entries.get(row.id);
        if (!variants || keys.has(row) && edited?.id !== row.id) continue;
        const key = await fingerprint(row);
        refreshed = true;
        if (variants?.has(key)) continue;
        // A text edit keeps this row's state, even for an extensive rewrite.
        // Switching to a known alternative restores its own exact snapshot.
        const previous = edited?.id === row.id ? this.values(edited) : null;
        if (previous) await stage(row,previous);
      }
      try {
        if (writes.size) await this.persist([...writes.values()]);
        else if (refreshed && this.current()) signal();
      } finally {
        for (const p of matched) p.reveal();
      }
    }

    async inject(messages,matches,settings,instructions,replacing,journal) {
      await this.tail;
      // An offline regeneration of a sourced answer still needs its own
      // empty snapshot. Otherwise a swipe looks like an edit to the old one.
      const trackSources=settings.web || (replacing && this.values(settings.rows.at(-1))?.web);
      const enabled = this.config.enabled && allowed('trackers');
      if (!this.current() || (!enabled && !trackSources)) return;
      const fields = this.config.fields.filter(f=>enabled && f.enabled && (f.id!=='inventory' || allowed('inventory')));
      let makeStory;
      try { if (enabled && allowed('memory')) makeStory=await this.prepareStory(settings,replacing,journal); }
      catch { lensContext.notify(tr('Could not load tasks and relationships for this reply.')); }
      const tracking=fields.length || makeStory;
      if (!this.current() || (!tracking && !trackSources)) return;
      const field = fields.find(f=>f.id==='inventory');
      const inventory = field && this.inventoryTurn(settings,replacing,field);
      const scene = tracking ? lensScenePrompt.apply(messages,matches,settings,fields.filter(f=>f!==field),
        row=>this.values(row),instructions,inventory,this.values(opening),makeStory) :
        {prior:{},resolve:()=>({})};
      // An earlier swipe may have identical prose. Only match the response
      // against newly saved or changed versions, including inactive slides.
      const before = new Map(lensHistory.all().map(row=>[row.id,row.text]));
      // Only suspend presentation. Keep the saved snapshot available for
      // cancellation and switching back to this alternative.
      let completed = false, timer;
      const start = ()=>{
        if (!replacing || !this.current()) return;
        this.replacements.set(replacing,reveal);
        visibility();
      };
      const reveal = ()=>{
        clearTimeout(timer);
        if (this.replacements.get(replacing) !== reveal) return;
        this.replacements.delete(replacing);
        if (this.current()) visibility();
      };
      const complete = (reply,data)=>{
        if (!this.current()) return;
        const text = plain(reply);
        if (!text) return;
        completed = true;
        // Janitor saves separately after the provider stream ends. Bound the
        // wait in case no matching save arrives (for example a failed PATCH).
        if (replacing) timer = setTimeout(reveal,10000);
        const values = scene.resolve(data), prior = {...scene.prior};
        if (scene.story) {
          try { values.story=scene.story.resolve(data?.story); }
          catch { lensContext.notify(tr('Invalid story changes were skipped. Check Tasks and the memory map.')); }
        }
        if (inventory) {
          prior.inventory = lensInventory.resolve(inventory.state);
          values.inventory = inventory.resolve(data?.inventory);
        }
        const next = {text,values,before,reveal,user:scene.user,userText:scene.userText,prior,inventory,story:scene.story,
          web:settings.web?.metadata(),
          until:performance.now()+120000};
        this.pending = [...this.pending.slice(-3),next];
        // Some transports persist the message before sending the final DONE.
        this.history(lensHistory.all());
      };
      return {start,complete,prior:scene.prior,story:scene.story?.data,inventoryTool:inventory?.tool,
        finish(error) { if (error || !completed) reveal(); }};
    }
    history(rows,edited,fromHistory) {
      this.queue(()=>this.sync(rows,edited,fromHistory)).catch(()=>{if (this.current()) notify();});
    }
  }

  function session() {
    const id = chat();
    if (active?.id !== id) {
      active = id ? new Scene(id) : null;
      active?.load();
    }
    return active;
  }
  window.addEventListener('lens-location',session);
  function invalidate(id) {
    if (!active || active.id!==id) return;
    active=null;
    if (chat()===id) session();
  }
  events?.addEventListener('message',e=>{
    if (e.data?.deleted) return invalidate(e.data.deleted);
    if (active && e.data === active.id && active.current()) active.load();
  });
  session();

  return {
    // Localize only built-in labels in the UI. Editing an unrelated field
    // must never rename a tracker sent to the model or change custom names.
    displayName(field) {
      const preset=defaults.fields.find(f=>f.id===field.id);
      return preset?.name===field.name ? tr(field.name) : field.name;
    },
    settings:()=>structuredClone(session()?.config || defaults),
    configure:settings=>session().configure(structuredClone(settings)),
    values:row=>session()?.values(row) ?? null,
    // Keep can leave a scene snapshot before the first surviving message.
    // It belongs to this timeline, never to the user's configured defaults.
    opening:()=>session()?.values(opening) ?? {},
    fingerprint,
    async snapshots(chat,refs) {
      const scene = session();
      if (!scene || scene.id!==chat) throw new Error(tr('The active chat changed.'));
      await scene.tail;
      if (!scene.current()) throw new Error(tr('The active chat changed.'));
      // Never substitute a different swipe with the same message ID.
      return refs.map(ref=>ref && scene.entries.get(ref.id)?.get(ref.key));
    },
    async memoryRows(rows,history) {
      const scene = session();
      if (!scene) return rows;
      await scene.tail;
      if (!scene.current()) return rows;
      const fields = scene.config.fields.filter(f=>allowed('trackers') && scene.config.enabled && f.enabled && f.type !== 'inventory');
      // Only carry values recorded for this particular version of the turn.
      // Never backfill older events with today's participants or inventory.
      const prepared=await Promise.all(rows.map(async row=>{
        const variants = scene.entries.get(row.id);
        const values = variants?.get(await fingerprint(row));
        if (!values) return row;
        const state = fields.filter(f=>values[f.id] !== undefined).map(f=>[f.name,values[f.id]]);
        return {...row,...(state.length ? {scene:Object.fromEntries(state)} : {}),
          ...(values.story ? {storyTracked:true,storyAfter:values.story} : {})};
      }));
      if (!rows.length || !scene.current()) return rows;
      // Snapshots are cumulative. Compare with the last *selected* snapshot
      // before this slice, never with the current state at the end of the chat.
      const enabled=allowed('trackers') && scene.config.enabled && scene.config.story;
      const path=enabled && history ? history() : [];
      let prior=enabled ? scene.values(opening)?.story : undefined;
      for (let i=path.findIndex(r=>r.id===rows[0].id)-1;i>=0;i--) {
        const variants=scene.entries.get(path[i].id);
        const saved=variants?.get(await fingerprint(path[i]))?.story;
        if (saved) { prior=saved; break; }
      }
      // An excluded turn can still be reflected in later cumulative records.
      // Withhold those task references from this secondary provider.
      const blocked=new Set();
      if (enabled) for (const id of lensContext.read(scene.id).excluded) {
        for (const {story} of scene.entries.get(id)?.values() || []) {
          if (!story) continue;
          for (const item of story.tasks) blocked.add(item.id);
          for (const update of story.updates || []) blocked.add(update.ref);
          for (const ref of story.completed) blocked.add(ref);
        }
      }
      return prepared.map(row=>{
        const {storyAfter,...turn}=row;
        if (!enabled) return turn;
        // These local-only references never enter the serialized turn.
        const result={...turn,storyBefore:prior,storyAfter,blocked};
        if (storyAfter) prior=storyAfter;
        return result;
      });
    },
    inventory:row=>session()?.inventory(row) ?? lensInventory.resolve(),
    story:(...args)=>session()?.story(...args),
    storyChanges(row) {
      const scene=session(), rows=lensHistory.list();
      const i=rows.indexOf(row);
      return scene && i>=0 ? lensStory.changes(scene.story(rows.slice(0,i)),scene.values(row)?.story) : [];
    },
    setInventory:items=>session().update(lensHistory.list().at(-1) || opening,{inventory:items}),
    replacing:row=>session()?.replacements.has(row.id) ?? false,
    update:(row,values)=>session().update(row,values),
    capture(id,web=false) {
      const scene = session();
      if (!scene || scene.id!==id) return null;
      return web || (allowed('trackers') && (scene.loading || scene.config.enabled)) || scene.values(lensHistory.list().at(-1))?.web ? scene : null;
    },
    history(rows,edited,fromHistory) { session()?.history(rows,edited,fromHistory); },
    deleted(ids) {
      for (const id of ids) {
        invalidate(id);
        events?.postMessage({deleted:id});
      }
    },
    removed(id,row,observer) {
      const op = {type:'remove',id:row,observer};
      if (active?.id === id) active.entries.delete(row);
      invoke(id,op).then(()=>events?.postMessage(id)).catch(notify);
    },
    ready:()=>session()?.tail,
    changedAfterDelete(id) {
      events?.postMessage(id);
      if (active?.id===id) return active.load();
    },
    fork(id,target,ids,observer,forkRows) {
      const run = async () => {
        const keys=typeof lensMemoryBranch!=='undefined' && forkRows ? await lensMemoryBranch.keys(forkRows) : undefined;
        await invoke(id,{type:'fork',target,ids,observer,keys});
        if (typeof lensMemoryBranch!=='undefined') lensMemoryBranch.created(target,observer);
        if (active?.id === target) active.load();
        events?.postMessage(target);
      };
      return (active?.id===id ? active.tail.then(run) : run()).catch(notify);
    }
  };
})();
