// Only authored entries and explicit corrections belong to the draft. The
// current reply and the timeline contribute a read-only layer underneath.
const draftText = typeof lensT === 'function' ? lensT : text=>text;
class LensMapDraft {
  static empty() {
    return {mapOnly:true,base:'',baseThrough:null,remote:'',remoteThrough:null,
      through:null,events:[],prompt:'',map:{people:[],relations:[]}};
  }

  constructor(document,snapshot) {
    this.source = document;
    this.snapshot = snapshot;
    this.history = [];
    this.data = {map:structuredClone(document.map || {people:[],relations:[]}),
      aliases:structuredClone(document.aliases || []),recall:!!document.recall};
    this.migrateStates();
    this.original = JSON.stringify(this.data);
    this.refresh();
  }
  // A former status is background, not evidence that someone is still
  // somewhere or owes an unfinished task. Migrate only the working copy.
  migrateStates() {
    const map = this.data.map;
    map.entries ??= [];
    const ids = new Set(map.entries.map(e=>e.id));
    let serial=0;
    for (const person of map.people) {
      const text=person.state.trim();
      if (!text || map.entries.length>=512) continue;
      let id;
      do { id='legacy-'+serial++; } while (ids.has(id));
      map.entries.push({id,kind:'note',owner:person.name,text,visibility:'context',
        knownBy:[],time:'',location:'',participants:[],done:false});
      person.state='';
    }
  }
  refresh() {
    const {map,aliases} = this.data;
    const {events} = this.source;
    const projection=lensStory.project(this.apply(this.source),this.snapshot);
    this.originalProjection=undefined;
    this.allEntries=projection.entries;
    this.origins=projection.origins;
    this.modelLinks=projection.relations;
    // Live changes come after the saved scenes, before manual overrides.
    const suggestions=this.snapshot?.aliases || [];
    const timeline=this.modelLinks.length || suggestions.length
      ? [...events,{relations:this.modelLinks,aliases:suggestions}] : events;
    this.overrides=lensStory.overrides(map,aliases,this.modelLinks);
    this.graph = lensMemoryGraph.build(timeline,aliases,{...map,relations:this.overrides,entries:this.allEntries});
    this.inferred = lensMemoryGraph.build(timeline,aliases);
    this.labels = new Map(this.graph.characters.map(name=>[this.fold(name),name]));
    // Older journals can contain ambiguous nicknames. Resolve them with the
    // same precedence as retrieval, including explicit character names.
    const names = new Set(aliases.map(a=>this.fold(a.name)));
    this.aliases = new Map();
    for (const entry of aliases) for (const alias of entry.aliases) {
      const key=this.fold(alias), owner=this.fold(entry.name);
      if (names.has(key)) continue;
      this.aliases.set(key,this.aliases.has(key) && this.aliases.get(key)!==owner ? null : owner);
    }
  }
  fold(s) { return (s || '').normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase(); }
  key(s) { return this.fold(this.aliases.get(this.fold(s)) || s); }
  resolve(name) { return this.labels.get(this.key(name)); }
  profile(name) {
    const key = this.key(name);
    const person = this.data.map.people.find(p=>this.key(p.name)===key);
    const aliases = this.data.aliases.find(p=>this.key(p.name)===key)?.aliases || [];
    return {name:this.resolve(name) || name,aliases,manual:!!person};
  }
  link(from,to,list=this.graph.relations) {
    const a=this.key(from), b=this.key(to);
    return list.find(e=>this.key(e.from)===a && this.key(e.to)===b);
  }
  suggestions(name) {
    const owner=this.key(name), found=new Map();
    const add=({name,alias})=>{
      const key=this.key(alias);
      if (this.key(name)!==owner || key===owner || this.aliases.has(key) || alias.includes(',')) return;
      if (!found.has(key)) found.set(key,alias);
    };
    for (const a of this.snapshot?.aliases || []) add(a);
    for (const e of this.source.events) for (const a of e.aliases || []) add(a);
    return [...found.values()].slice(0,8);
  }
  scenes(name) {
    const key = this.key(name);
    return this.source.events.filter(e=>[...e.participants,...(e.knownBy || []),
      ...(e.relations || []).flatMap(r=>[r.from,r.to])].some(s=>this.key(s)===key)).reverse();
  }
  entries(name) {
    const key=this.key(name);
    // Let an editor modify its copy, then commit atomically via saveEntry.
    return structuredClone(this.allEntries.filter(e=>this.key(e.owner)===key ||
      e.participants.some(p=>this.key(p)===key)).reverse());
  }
  automatic(id) { return /^(auto|thread)-/.test(id); }
  originalStory() {
    if (this.originalProjection) return this.originalProjection;
    const {map}=this.data;
    const clean={...map,dismissed:[],entries:map.entries.filter(e=>!this.automatic(e.id))};
    this.originalProjection=lensStory.project({...this.apply(this.source),map:clean},this.snapshot);
    return this.originalProjection;
  }
  taskSource(id) {
    if (!id?.startsWith('thread-')) return;
    return this.origins.get(id)?.source || this.originalStory().origins.get(id)?.source;
  }
  entryNames(values,except='') {
    const names=new Map();
    const list=typeof values==='string' ? values.split(',').filter(s=>s.trim()) : values;
    for (const value of list) {
      const name=this.name(value), key=this.key(name);
      if (key!==except && !names.has(key)) names.set(key,this.resolve(name) || name);
    }
    if (names.size>64) throw new Error(draftText('Use up to 64 names per list.'));
    return [...names.values()];
  }
  saveEntry(input) {
    const index=input.id ? this.data.map.entries.findIndex(e=>e.id===input.id) : -1;
    const previous=input.id && this.allEntries.find(e=>e.id===input.id);
    if (input.id && !previous) throw new Error(draftText('This entry is no longer on the map.'));
    const source={...previous,...input};
    const {kind,visibility=previous?.visibility ?? 'context',done=previous?.done ?? false}=source;
    if (!['memory','note','task'].includes(kind)) throw new Error(draftText('Choose an entry type.'));
    if (!['context','selected','hidden'].includes(visibility)) throw new Error(draftText('Choose who can know this entry.'));
    if (typeof done!=='boolean' || (done && kind!=='task')) throw new Error(draftText('Only tasks can be completed.'));
    const text=(source.text || '').trim();
    const time=(source.time || '').trim(), location=(source.location || '').trim();
    if (!text || text.length>4096) throw new Error(draftText('Write an entry of up to 4,096 characters.'));
    if (time.length>256 || location.length>256) throw new Error(draftText('Use up to 256 characters for each scene detail.'));
    const unassigned=kind==='task' && input.id?.startsWith('thread-') && !source.owner?.trim();
    const name=unassigned ? '' : this.name(source.owner || ''), owner=this.resolve(name) || name;
    const participants=this.entryNames(source.participants || [],this.key(owner));
    const knownBy=visibility==='selected' ? this.entryNames(source.knownBy || []) : [];
    if (visibility==='selected' && !knownBy.length) throw new Error(draftText('Choose at least one character who knows this entry.'));
    const entry={id:input.id || crypto.randomUUID(),kind,owner,text,visibility,knownBy,time,location,participants,done};
    if (kind==='task') {
      const authored=this.data.map.entries[index];
      const detailsChanged=['description','due'].some(k=>input[k]!==undefined &&
        input[k].trim()!==(previous?.[k] || ''));
      const reopened=this.origins.get(entry.id)?.completedByModel && !done;
      if (previous?.version) entry.version=previous.version;
      // Do not bake automatic progress into manual changes such as a
      // checklist toggle. New details retire patches on older replies.
      for (const key of ['description','due']) {
        const value=(detailsChanged || reopened ? source[key] : authored?.[key])?.trim();
        if (value && value.length>(key==='due'?128:512)) throw new Error(draftText('Task details are too long.'));
        if (value) entry[key]=value;
      }
      if ((detailsChanged && previous) || reopened) entry.version=crypto.randomUUID();
      if (this.origins.get(entry.id)?.completedByModel) {
        // Reopening retires this completion. A simple text correction keeps
        // completion on its reply so it can still be rolled back.
        if (!detailsChanged || !done) entry.done=false;
      }
    }
    if (source.deferUntil || source.completeAt) Object.assign(entry,lensTaskSchedule.normalize(source));
    this.change(d=>{
      if (index<0) d.map.entries.push(entry);
      else d.map.entries[index]=entry;
    });
    return structuredClone(this.allEntries.find(e=>e.id===entry.id) || entry);
  }
  removeEntry(id) {
    this.change(d=>{
      d.map.entries=d.map.entries.filter(e=>e.id!==id);
      if (this.automatic(id) && this.allEntries.some(e=>e.id===id)) {
        d.map.dismissed=[...new Set([...(d.map.dismissed || []),id])];
      }
    });
  }
  restoreTask(id) {
    if (!this.automatic(id)) return;
    this.change(d=>{
      d.map.entries=d.map.entries.filter(e=>e.id!==id);
      if (d.map.dismissed) {
        d.map.dismissed=d.map.dismissed.filter(key=>key!==id);
        if (!d.map.dismissed.length) delete d.map.dismissed;
      }
    });
  }
  get dirty() { return this.original!==JSON.stringify(this.data); }
  change(edit) {
    const copy = structuredClone(this.data);
    edit(copy);
    if (JSON.stringify(this.data)===JSON.stringify(copy)) return;
    if (copy.map.people.length>256 || copy.map.relations.length>1024) throw new Error(draftText('This map can hold 256 custom characters and 1,024 relationship changes.'));
    if (copy.map.entries.length>512) throw new Error(draftText('This map can hold up to 512 manual entries.'));
    if (copy.map.dismissed?.length>1024) throw new Error(draftText('Restore some dismissed tasks before removing more.'));
    if (copy.aliases.length>64) throw new Error(draftText('Use aliases for up to 64 characters.'));
    this.history.push(this.data);
    if (this.history.length>24) this.history.shift();
    this.data = copy;
    this.refresh();
  }
  undo() {
    if (!this.history.length) return;
    this.data = this.history.pop();
    this.refresh();
  }
  name(value) {
    const name = value.trim().replace(/\s+/gu,' ');
    if (!name || name.length>128 || name.includes(',')) throw new Error(draftText('Enter one name of up to 128 characters without commas.'));
    return name;
  }
  edit(oldName,input,otherNames='') {
    const name = this.name(input), old = this.key(oldName);
    const same = s=>this.key(s)===old;
    const duplicate = this.resolve(name);
    if (duplicate && !same(duplicate)) throw new Error(draftText('This name already belongs to ')+duplicate+'.');
    if (oldName && !same(name) && this.allEntries.some(e=>e.knownBy.some(s=>this.key(s)===this.key(name)))) {
      throw new Error(name+draftText(' already has access to a private entry. Check its readers before renaming this character.'));
    }
    const labels = otherNames.split(',').filter(s=>s.trim()).map(s=>this.name(s));
    // Keep references to earlier names in the timeline without changing it.
    const automaticName=this.modelLinks.some(r=>same(r.from) || same(r.to)) ||
      this.allEntries.some(e=>this.automatic(e.id) && (same(e.owner) || e.participants.some(same)));
    if (oldName && this.fold(oldName)!==this.fold(name) && (this.scenes(oldName).length || automaticName)) labels.push(oldName);
    const aliases = [...new Map(labels.map(a=>[this.fold(a),a])).values()].filter(a=>this.fold(a)!==this.fold(name));
    if (aliases.length>64) throw new Error(draftText('Use up to 64 aliases per character.'));
    for (const alias of aliases) {
      const match = this.resolve(alias);
      if (!same(alias) && this.allEntries.some(e=>[e.owner,...e.participants,...e.knownBy]
          .some(label=>this.key(label)===this.key(alias)))) {
        throw new Error(alias+draftText(' already belongs to a character in a map entry.'));
      }
      if (match && !same(match) && (this.profile(match).manual || this.data.aliases.some(a=>this.key(a.name)===this.key(match)) ||
          this.data.map.relations.some(e=>[e.from,e.to].some(s=>this.key(s)===this.key(match))))) {
        throw new Error(alias+draftText(' already belongs to ')+match+'.');
      }
    }
    this.change(d=>{
      d.aliases = d.aliases.filter(a=>!same(a.name));
      if (aliases.length) d.aliases.push({name,aliases});
      const p = d.map.people.find(p=>same(p.name));
      if (p) p.name=name;
      else d.map.people.push({name,state:''});
      const rename=s=>same(s) ? name : s;
      for (const e of d.map.entries) {
        e.owner=rename(e.owner);
        e.participants=e.participants.map(rename);
        e.knownBy=e.knownBy.map(rename);
      }
      for (const r of d.map.relations) {
        if (same(r.from)) r.from=name;
        if (same(r.to)) r.to=name;
        if (this.fold(r.from)===this.fold(r.to)) throw new Error(draftText('Remove the link between these names before merging them.'));
      }
    });
    return this.resolve(name);
  }
  remove(name) {
    const target = this.key(name);
    const keep = label=>this.key(label)!==target;
    this.change(d=>{
      d.map.people = d.map.people.filter(p=>keep(p.name));
      d.map.relations = d.map.relations.filter(r=>keep(r.from) && keep(r.to));
      d.map.entries=d.map.entries.filter(e=>keep(e.owner));
      for (const e of d.map.entries) {
        e.participants=e.participants.filter(keep);
        e.knownBy=e.knownBy.filter(keep);
        if (e.visibility==='selected' && !e.knownBy.length) e.visibility='hidden';
      }
      d.aliases = d.aliases.filter(a=>keep(a.name));
    });
  }
  connect(from,target,relation,both=false,locked=true) {
    const name = this.name(target);
    const to = this.resolve(name) || name;
    const label = relation.trim();
    if (!this.resolve(from) || this.key(from)===this.key(to)) throw new Error(draftText('Choose a different character.'));
    if (!label || label.length>256) throw new Error(draftText('Enter a relationship of up to 256 characters.'));
    this.change(d=>{
      if (!this.resolve(to)) d.map.people.push({name:to,state:''});
      const upsert = (a,b)=>{
        let link = this.link(a,b,d.map.relations);
        if (!link) {
          link={from:a,to:b};
          d.map.relations.push(link);
        }
        link.relation=label;
        if (locked) delete link.editId;
        else link.editId=crypto.randomUUID();
      };
      upsert(from,to);
      if (both) upsert(to,from);
    });
    return to;
  }
  unlink(from,to,restore=false) {
    // An empty override hides a story link. Removing the override restores
    // the latest version from the timeline, including later regenerations.
    this.change(d=>{
      const override = this.link(from,to,d.map.relations);
      if (override) d.map.relations.splice(d.map.relations.indexOf(override),1);
      if (!restore && this.link(from,to,this.inferred.relations)) d.map.relations.push({from,to,relation:''});
    });
  }
  apply(document) {
    const {map,aliases,recall} = this.data;
    const result = {...document,map,aliases,recall};
    if (!recall && document.lookups) result.lookups=false;
    return result;
  }
}
