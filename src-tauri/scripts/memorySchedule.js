// Scheduling uses the active story's clock, never a wall-clock timer. Derive
// completion on read so a different branch or earlier reply can undo it.
const lensTaskSchedule = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  function parse(input,story=false) {
    if (typeof input!=='string') return;
    const value=input.trim();
    const day=value.match(/^(?:(?:day|день)\s*#?\s*(\d{1,8})|(\d{4}-\d{2}-\d{2}))(?=$|[\s,T])/iu);
    if (!day) return;
    const iso=day[2];
    let index=Number(day[1]);
    if (iso) {
      const ms=Date.parse(iso+'T00:00:00Z');
      if (!Number.isFinite(ms) || !new Date(ms).toISOString().startsWith(iso)) return;
      index=ms/86400000;
    }
    const tail=value.slice(day[0].length);
    const clock=tail.match(/^(?:[Tt]|,?\s+)([01]?\d|2[0-3]):([0-5]\d)(?:\s*([ap]m))?\b/i);
    if (!story && tail!==(clock?.[0] || '')) return;
    let minutes, label=iso || 'Day '+index;
    if (clock) {
      let hour=Number(clock[1]);
      if (clock[3]) {
        if (hour<1 || hour>12) return;
        hour=hour%12+(/^p/i.test(clock[3])?12:0);
      }
      minutes=60*hour+Number(clock[2]);
      label+=' '+String(hour).padStart(2,'0')+':'+clock[2];
    }
    return {index,minutes,label,iso:!!iso};
  }
  function normalize(entry) {
    const schedule={};
    for (const key of ['deferUntil','completeAt']) {
      const raw=entry[key];
      if (raw===undefined || raw==='') continue;
      if (entry.kind!=='task') throw new Error(tr('Only tasks can have a schedule.'));
      const time=parse(raw);
      if (!time) throw new Error(tr('Use Day 3 or YYYY-MM-DD, with an optional time such as 14:30.'));
      schedule[key]=time.label;
    }
    const start=parse(schedule.deferUntil), end=parse(schedule.completeAt);
    if (start && end && (start.iso!==end.iso || end.index<start.index ||
      (end.index===start.index && (end.minutes ?? 0)<=(start.minutes ?? 0)))) {
      throw new Error(tr('Use the same calendar and set completion after the deferral ends.'));
    }
    return schedule;
  }
  function inspect(entry,storyTime) {
    if (entry.done) return {status:'completed'};
    const now=parse(storyTime,true);
    const reached=value=>{
      const target=parse(value);
      if (!target || !now || now.iso!==target.iso) return;
      if (now.index!==target.index) return now.index>target.index;
      if (target.minutes===undefined) return true;
      if (now.minutes!==undefined) return now.minutes>=target.minutes;
    };
    if (entry.deferUntil) {
      const active=reached(entry.deferUntil);
      if (!active) return {status:'deferred',waiting:active===undefined};
    }
    if (entry.completeAt) {
      const done=reached(entry.completeAt);
      return {status:done?'completed':'scheduled',waiting:done===undefined};
    }
    return {status:'open'};
  }
  function current() {
    if (typeof lensFeatures!=='undefined' && !lensFeatures.on('trackers')) return '';
    const settings=lensTrackers.settings();
    const field=settings.enabled && settings.fields.find(f=>f.id==='datetime' && f.enabled);
    if (!field) return '';
    for (const row of lensHistory.list().reverse()) {
      if (lensTrackers.replacing(row)) continue;
      const value=lensTrackers.values(row)?.datetime;
      if (value) return value;
    }
    return lensTrackers.opening?.()?.datetime || field.initial || '';
  }
  function label(entry,now) {
    const {status,waiting}=inspect(entry,now);
    if (status==='completed') return entry.done?tr('Completed'):tr('Completed at ')+entry.completeAt;
    const details=[];
    if (status==='deferred') details.push(tr('Deferred until ')+entry.deferUntil);
    if (entry.completeAt) details.push(tr('Auto-complete at ')+entry.completeAt);
    if (waiting) details.push(tr('Waiting for story time'));
    return details.join(' · ');
  }
  return {normalize,current,inspect,label,status:(entry,time)=>inspect(entry,time).status};
})();
