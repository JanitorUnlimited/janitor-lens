// Build current relationships from this branch's journal. Apply the user's
// explicit map last, keeping the original scene history available for review.
const lensMemoryGraph = (() => {
  const clean = s => typeof s === 'string' ? s.normalize('NFKC').trim().replace(/\s+/gu,' ') : '';
  const fold = s => clean(s).toLowerCase();
  const unique = values => [...new Set(values.filter(Boolean))];
  const tokens = s => fold(s).match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  const phrase = s => ' '+tokens(s).join(' ')+' ';
  const tag = s => fold(s).replace(/^#/,'');
  const has = (text,name) => {
    const term = phrase(name);
    return term.length>2 && text.includes(term);
  };

  // Explicit names outrank nicknames. An ambiguous nickname must never merge
  // two people or grant access to either one's private scenes.
  class Names {
    constructor(aliases=[]) {
      this.labels = new Map();
      this.links = new Map();
      for (const {name} of aliases) if (clean(name)) this.labels.set(fold(name),clean(name));
      for (const {name,aliases:list} of aliases) {
        const owner = fold(name);
        if (!owner) continue;
        for (const alias of list || []) {
          const key = fold(alias);
          if (!key || this.labels.has(key)) continue;
          this.links.set(key,this.links.has(key) && this.links.get(key)!==owner ? null : owner);
        }
      }
    }
    key(name) {
      const key = fold(name);
      return this.links.get(key) || key;
    }
    name(raw) {
      const key = this.key(raw);
      if (!key) return '';
      if (!this.labels.has(key)) this.labels.set(key,this.spelling?.get(key) || clean(raw));
      return this.labels.get(key);
    }
    list(values=[]) { return unique(values.map(v=>this.name(v))); }
    mentioned(text) {
      const hits = new Set();
      for (const [key,label] of this.labels) if (has(text,key)) hits.add(label);
      for (const [key,owner] of this.links) if (owner && has(text,key)) hits.add(this.labels.get(owner));
      return hits;
    }
  }

  function project(events,names,map,editor=false) {
    const edges = new Map();
    let pending = [];
    // The user's spelling takes precedence over capitalization in old prose.
    if (map) names.spelling = new Map(map.people.map(p=>[fold(p.name),clean(p.name)]));
    function apply(links,event) {
      for (const edge of links || []) {
        const from = names.name(edge.from), to = names.name(edge.to);
        if (!from || !to || from===to) continue;
        const key = JSON.stringify([from,to]);
        const relation = clean(edge.relation);
        edges.delete(key);
        if (relation) edges.set(key,{from,to,relation,event});
      }
    }
    for (const event of events) {
      if (editor) for (const a of event.aliases || []) names.name(a.name);
      names.list(event.participants);
      names.list(event.knownBy);
      // Omitted means no update. An explicit empty list closes all threads.
      if (Array.isArray(event.pending)) pending = unique(event.pending.map(clean));
      apply(event.relations,event.id);
    }
    const states = new Map();
    if (map) {
      for (const person of map.people) {
        const name = names.name(person.name);
        const state = person.state.trim();
        if (editor && name && state) states.set(name,{name,state});
      }
      // Editing shows the entire cast. Retrieval only registers people from
      // entries after the audience check, including for name matching.
      if (editor) for (const entry of map.entries || []) {
        names.name(entry.owner);
        names.list(entry.participants);
      }
      // A blank override suppresses just this direction. Deleting the
      // override restores whatever the selected history currently supports.
      apply(map.relations,null);
    }
    const graph = {characters:[...names.labels.values()],relations:[...edges.values()],pending};
    if (map && editor) graph.states = [...states.values()];
    return graph;
  }

  // Never resolve fictional dates against the host clock. Only compare dates
  // in the same known calendar. A weekday alone cannot establish chronology.
  const weekdays = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday',
    'воскресенье','понедельник','вторник','среда','четверг','пятница','суббота'];
  function day(value) {
    const s = fold(value);
    const iso = s.match(/^(\d{4}-\d{2}-\d{2})(?:\b|t)/);
    if (iso) {
      const n = Date.parse(iso[1]+'T00:00:00Z');
      if (Number.isFinite(n) && new Date(n).toISOString().startsWith(iso[1])) return {kind:'iso',n:n/86400000};
    }
    const ordinal = s.match(/^(?:day|день)\s*#?\s*(\d{1,8})\b/u);
    if (ordinal) return {kind:'day',n:Number(ordinal[1])};
    const weekday = weekdays.indexOf(tokens(s)[0]);
    if (weekday!==-1) return {kind:'week',n:weekday%7};
  }
  function sameDay(left,right) {
    return !!left && left.kind===right?.kind && left.n===right.n;
  }
  function clock(value) {
    const match = fold(value).match(/(?:^|[^\d])([01]?\d|2[0-3]):([0-5]\d)\s*(am|pm)?\b/);
    if (!match) return;
    const [,hour,minute,suffix] = match;
    if (suffix && (hour<1 || hour>12)) return;
    const h = suffix ? (hour%12 + (suffix==='pm' ? 12 : 0)) : Number(hour);
    return h*60+Number(minute);
  }

  function restrictedTo(event) {
    if (event.knownBy?.length) return event.knownBy;
    if (event.tags?.some(t=>['secret','private'].includes(tag(t)))) return event.participants || [];
  }

  // knownBy is an explicit audience. A secret with no audience falls back to
  // its participants. Names mentioned in text or supplied by a tool are never
  // witnesses. A trusted POV may restrict a scene to a single narrator.
  function access(names,context) {
    const audience = names.list(context.pov ? [context.pov] : context.participants);
    const now = day(context.time);
    const at = clock(context.time);
    return event=>{
      if (!event.detached && context.through!=null && /^\d+$/.test(context.through) && /^\d+$/.test(event.to) &&
          BigInt(event.to)>BigInt(context.through)) return false;
      const then = day(event.time);
      if (then && then.kind!=='week' && then.kind===now?.kind) {
        if (then.n>now.n || (then.n===now.n && clock(event.time)>at)) return false;
      }
      const restriction = restrictedTo(event);
      if (!restriction) return true;
      const readers = names.list(restriction);
      return !!audience.length && audience.every(name=>names.links.get(fold(name))!==null && readers.includes(name));
    };
  }

  const filler = new Set(tokens('a an the and or this that his her their my me we us they i you he she was were am is are do did does where when who what how why tell remember about from in of for to by on with at as had have has it please yesterday today '+
    'в у за нам был была были как кто откуда что или я ты он она помнишь мы они это вчера сегодня мне него его её где когда расскажи о на и'));
  const relative = new Map([['yesterday',-1],['вчера',-1],['today',0],['сегодня',0]]);

  // With weekday-only trackers, an earlier Saturday can belong to a
  // different week. Stop at the first dated scene outside this interval.
  function weekdayRange(events,today,target) {
    let start = events.length;
    for (let i=events.length-1;i>=0;i--) {
      const when = day(events[i].time);
      if (!when) continue;
      if (sameDay(when,target)) start = i;
      else if (start<events.length || !sameDay(when,today)) break;
    }
    return events.slice(start);
  }

  function rank(events,names,context,filters,limit,manual=false) {
    if (!Number.isInteger(limit) || limit<=0) return [];
    const query = clean(filters?.query);
    const input = tokens(query || context.text);
    const current = names.list(context.participants);
    const requested = names.list(filters?.characters);
    const mentioned = names.mentioned(phrase(query || context.text));
    const terms = unique([...input,...tokens([...mentioned].join(' '))].filter(t=>!filler.has(t))).slice(-32);
    const place = fold(filters?.location), here = fold(context.location);
    const label = tag(filters?.tag);
    const time = fold(filters?.time);
    // Explicit tool filters must not inherit a hard date constraint from
    // the user's question. It may be looking for an earlier explanation.
    const relativeDay = relative.get(time || ((!filters || query) && input.find(t=>relative.has(t))));
    const today = day(context.time);
    let target = day(time);
    if (relativeDay!=null) {
      if (!today) return [];
      const n = today.n+relativeDay;
      target = {...today,n:today.kind==='week' ? (n+7)%7 : n};
      // Backstory may be entered in any order, unlike sequential chat turns.
      if (today.kind==='week' && !manual) events = weekdayRange(events,today,target);
    }
    const recent = new Set((context.recentIds || []).map(String));
    const ranked = [];
    for (const event of events) {
      if (!filters && (recent.has(String(event.from)) || recent.has(String(event.to)))) continue;
      const tags = manual ? [event.kind] : (event.tags || []).map(tag);
      const location = fold(event.location);
      if (label && !tags.includes(label)) continue;
      if (place && location!==place && !has(phrase(location),place)) continue;
      const when = day(event.time);
      if (target ? !sameDay(target,when) : time && !has(phrase(event.time),time)) continue;

      const cast = new Set(names.list(event.participants));
      if (manual) cast.add(names.name(event.owner));
      for (const edge of event.relations || []) {
        cast.add(names.name(edge.from));
        cast.add(names.name(edge.to));
      }
      // Character filters can ask for notes about multiple people at once.
      // Shared scenes and memories must still include the entire cast.
      const individual = manual && event.kind!=='memory' && requested.length;
      if (individual ? !requested.some(name=>cast.has(name)) : !requested.every(name=>cast.has(name))) continue;

      const relations = (event.relations || []).map(edge=>edge.relation);
      const heading = new Set(tokens([event.title,...tags,location,event.time,...relations,...(event.pending || [])].join(' ')));
      const story = new Set(terms.length ? tokens(event.text) : []);
      const hits = terms.reduce((n,t)=>n+(heading.has(t) ? 4 : story.has(t) ? 2 : 0),0);
      let named = 0;
      for (const name of mentioned) if (cast.has(name)) named++;
      // A lookup must match its filter, even if an unrelated event happened
      // at this location or shares a participant with the present scene.
      if (query && !hits && !named && relativeDay==null) continue;
      const together = current.filter(name=>cast.has(name)).length;
      const local = here && here===location;
      const score = Math.min(hits,20) + Math.min(named,3)*8 + (local ? 5 : 0) +
        Math.min(together,3) + (target ? 12 : 0);
      if (score || filters && (requested.length || place || time || label) ||
          manual && !filters && !current.length && !mentioned.size) {
        ranked.push({event,score:score+Number(sameDay(today,when)),direct:!!(hits || named || target),local});
      }
    }
    // Stable sort after reversing gives recency the tie-break.
    let matches = ranked.reverse().sort((a,b)=>b.score-a.score);
    if (!filters && !manual) {
      // Avoid filling the prompt with unrelated memories simply because
      // the protagonist appears in almost every scene.
      if (matches.some(r=>r.direct)) matches = matches.filter(r=>r.direct);
      else if (matches.some(r=>r.local)) matches = matches.filter(r=>r.local);
      else matches = matches.slice(0,1);
    }
    return matches.slice(0,limit).map(r=>r.event);
  }

  function accessible(document,context={},names=new Names(document.aliases)) {
    return document.events.filter(access(names,context));
  }

  function select(document,context={},filters,limit=4) {
    const names = new Names(document.aliases);
    const events = accessible(document,context,names);
    for (const e of events) {
      names.list(e.participants);
      for (const {from,to} of e.relations || []) { names.name(from); names.name(to); }
    }
    return rank(events,names,context,filters,limit);
  }

  // A tool can identify the subject but cannot grant itself access. Require
  // every actual participant, even when a narrator is also available.
  function visibleEntries(document,context,history=false) {
    const entries = document.map?.entries;
    if (!entries?.length) return [];
    const audience = [...(context.participants || [])];
    if (context.pov) audience.push(context.pov);
    const known = audience.length && audience.every(name=>clean(name));
    const allow = access(new Names(document.aliases),{...context,pov:null,participants:audience});
    const active=e=>!e.done && (!(e.deferUntil || e.completeAt) ||
      ['open','scheduled'].includes(lensTaskSchedule.status(e,context.time)));
    return entries.filter(e=>(history || active(e)) && (e.visibility==='context' ||
      e.visibility==='selected' && known && e.knownBy?.length) && allow(e));
  }

  // Resolve only the IDs linked by this scene, after checking the audience.
  // Never expose local IDs or put completed tasks back on the active list.
  function taskStatus(document,context,event) {
    if (!event.taskRefs?.length) return;
    const ids=new Set(event.taskRefs);
    const tasks=[];
    for (const e of visibleEntries(document,context,true)) {
      if (e.kind!=='task' || !ids.has(e.id)) continue;
      const status=e.done ? 'completed' : (e.deferUntil || e.completeAt) ? lensTaskSchedule.status(e,context.time) : 'open';
      const item={text:e.text.slice(0,128),status};
      if (e.owner) item.owner=e.owner;
      if (e.description && status==='completed') item.details=e.description.slice(0,240);
      if (e.due && status!=='completed') item.due=e.due;
      tasks.push(item);
      if (tasks.length>=4) break;
    }
    return tasks.length ? tasks : undefined;
  }

  function entriesFor(document,context,names) {
    // Older maps used a single free-form status. Keep it as background
    // without asserting that the character is still doing it.
    const legacy = (document.map?.people || []).filter(p=>p.state?.trim())
      .map(p=>({kind:'note',owner:p.name,text:p.state.trim()}));
    const entries = [...legacy,...visibleEntries(document,context)];
    for (const entry of entries) {
      names.name(entry.owner);
      names.list(entry.participants);
    }
    return entries;
  }

  // No local IDs or message ranges: manual memories have no source turns.
  function entryData(entry,names,limit) {
    const text = entry.text.trim();
    const item = {kind:entry.kind,owner:names.name(entry.owner),
      text:text.length<=limit ? text : text.slice(0,limit-1).replace(/[\uD800-\uDBFF]$/,'')+'…'};
    if (entry.description) item.description=entry.description;
    if (entry.due) item.due=entry.due;
    if (entry.time) item.time=entry.time;
    if (entry.completeAt) item.completeAt=entry.completeAt;
    if (entry.location) item.location=entry.location;
    for (const key of ['participants','knownBy']) {
      if (entry[key]?.length) item[key]=names.list(entry[key]).slice(0,8);
      if (entry[key]?.length>8) item.partial=true;
    }
    if (text.length>limit) item.partial=true;
    return item;
  }

  // Explicit dates, places and tags only return matching entries or scenes.
  function lookup(document,context,filters) {
    const names = new Names(document.aliases);
    const graph = project(accessible(document,context,names),names,document.map);
    const entries = rank(entriesFor(document,context,names),names,context,filters,12,true)
      .map(e=>entryData(e,names,4096));
    if (filters.time || filters.location || filters.tag || (!filters.query && !filters.characters?.length))
      return entries.length ? {entries,relations:[]} : undefined;
    const requested = names.list(filters.characters);
    const mentioned = names.mentioned(phrase(filters.query));
    const terms = new Set(tokens(filters.query).filter(t=>!filler.has(t)));
    const matches = (people,text)=>!filters.query || people.some(p=>mentioned.has(p)) ||
      tokens(text).some(t=>terms.has(t));
    const relations = graph.relations.filter(({from,to,relation})=>
      requested.every(p=>p===from || p===to) && matches([from,to],relation))
      .map(({from,to,relation})=>({from,to,relation}));
    if (entries.length || relations.length) return {entries,relations};
  }

  function active(document,context={},story) {
    const names = new Names(document.aliases);
    const events = accessible(document,context,names);
    const graph = project(events,names,document.map);
    // The tracker already supplies current relationships and actionable
    // tasks. Reserve this budget for background notes and saved scenes.
    const entries = entriesFor(document,context,names).filter(e=>!story || e.kind!=='task');
    const present = names.list(context.participants);
    const mentions = names.mentioned(phrase(context.text));
    const focus = name=>mentions.has(name) ? 3 : present.includes(name) ? 1 : 0;
    const weight = edge=>focus(edge.from)+focus(edge.to);
    const result = {participants:[],relations:[],pending:[],memories:[]};
    if (entries.length) result.entries = [];
    // Count serialized characters, including JSON escapes. Reserve room for
    // prose so a crowded scene cannot consume the whole recall allowance.
    let used = JSON.stringify(result).length;
    function append(field,item,cap) {
      const size = JSON.stringify(item).replace(/[<>]/g,'\\u003c').length + (result[field].length ? 1 : 0);
      if (used+size>cap) return false;
      used+=size;
      result[field].push(item);
      return true;
    }
    for (const name of present) append('participants',name,800);
    // A small manual cast also works before the first scene is recorded or
    // without Participants. Never treat these names as actual witnesses.
    const fallback = !present.length && !mentions.size;
    for (const entry of rank(entries,names,context,undefined,fallback ? 3 : 6,true)) {
      if (!append('entries',entryData(entry,names,360),1500) && !result.entries.length)
        append('entries',entryData(entry,names,96),1500);
    }
    const hasEntries = result.entries?.length;
    const edges = story ? [] : graph.relations.reverse().filter(e=>weight(e) || (fallback && e.event===null))
      .sort((a,b)=>weight(b)-weight(a));
    for (const {from,to,relation} of edges) {
      append('relations',{from,to,relation},hasEntries ? 2500 : 1850);
      if (result.relations.length>=(fallback ? 4 : 12)) break;
    }
    for (const thread of graph.pending) append('pending',thread,hasEntries ? 3000 : 2400);
    for (const e of rank(events,names,context,undefined,4)) {
      // Keep the exact prose prefix for matching a summary already present
      // in the outbound request. Normalize for ranking only.
      const text = e.text.trim();
      const memory = {
        id:e.id,title:e.title,time:e.time,location:e.location,participants:names.list(e.participants),
        text:text.length<=850 ? text : text.slice(0,849).replace(/[\uD800-\uDBFF]$/,'')+'…'
      };
      const tasks=taskStatus(document,context,e);
      if (tasks) memory.tasks=tasks;
      const restriction = restrictedTo(e);
      if (restriction) memory.knownBy = names.list(restriction);
      else if (e.tags?.some(t=>tag(t)==='global')) memory.global = true;
      append('memories',memory,5000);
    }
    return result;
  }

  return {
    build:(events,aliases,map)=>project(events,new Names(aliases),map,true),
    canonical:(name,aliases)=>new Names(aliases).name(name),
    resolver:aliases=>{
      const names=new Names(aliases);
      return name=>names.name(name);
    },
    isAccessible:(event,context={},aliases)=>access(new Names(aliases),context)(event),
    accessible,visibleEntries,select,lookup,active,taskStatus
  };
})();
