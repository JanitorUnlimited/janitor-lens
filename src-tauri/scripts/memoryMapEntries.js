// Character-owned entries have no message range. Editing a shared memory
// from any participant's card updates that same entry, including its audience.
const entryText = typeof lensT === 'function' ? lensT : text=>text;
class LensMapEntries {
  constructor(editor,ui) {
    this.editor=editor;
    this.draft=editor.draft;
    this.ui=ui;
    this.types={
      memory:{label:entryText('Story memory'),prompt:'What happened?',example:entryText('Five years ago, the court stripped him of his title.')},
      note:{label:entryText('Story note'),prompt:'Background',example:entryText('His sister has been looking for him for five years.')},
      task:{label:entryText('Task'),prompt:'What needs to happen?',example:entryText('Buy water and bring it back to camp.')}
    };
  }
  taskCounts() {
    const counts=new Map();
    const now=lensTaskSchedule.current();
    for (const e of this.draft.allEntries) {
      if (e.kind!=='task' || !['open','scheduled'].includes(lensTaskSchedule.status(e,now))) continue;
      const linked=new Set([e.owner,...e.participants].map(n=>this.draft.resolve(n)));
      for (const name of linked) if (name) counts.set(name,(counts.get(name) || 0)+1);
    }
    return counts;
  }
  show(form,name) {
    const {element,button}=this.ui;
    const toolbar=element('div','','add-entries');
    for (const [kind,type] of Object.entries(this.types)) {
      const add=button(type.label,()=>this.editor.go(()=>this.edit(kind)),'outline','plus');
      add.id='add'+kind[0].toUpperCase()+kind.slice(1);
      add.setAttribute('aria-label',entryText('Add '+kind));
      toolbar.append(add);
    }
    form.append(toolbar);
    const entries=this.draft.entries(name);
    if (!entries.length) return;
    const now=lensTaskSchedule.current();
    const open=entries.filter(e=>lensTaskSchedule.status(e,now)!=='completed');
    const completed=entries.filter(e=>lensTaskSchedule.status(e,now)==='completed');
    if (open.length) {
      const list=element('div','','entry-list');
      if (open.length>4 && new Set(open.map(e=>e.kind)).size>1) {
        const filters=element('div','','entry-filters');
        const choose=kind=>{
          for (const option of filters.children) option.setAttribute('aria-pressed',String(option.dataset.kind===kind));
          list.replaceChildren();
          this.populate(list,kind?open.filter(e=>e.kind===kind):open);
        };
        for (const [kind,label] of Object.entries({'':entryText('All'),memory:entryText('Memories'),note:entryText('Notes'),task:entryText('Tasks')})) {
          if (kind && !open.some(e=>e.kind===kind)) continue;
          const option=button(label,()=>choose(kind));
          option.dataset.kind=kind;
          option.setAttribute('aria-pressed',String(!kind));
          filters.append(option);
        }
        form.append(filters);
      }
      this.populate(list,open);
      form.append(list);
    }
    if (completed.length) {
      const details=element('details','','completed');
      details.append(element('summary',entryText('Completed tasks · ')+completed.length));
      const list=element('div','','entry-list');
      this.populate(list,completed);
      details.append(list);
      form.append(details);
    }
  }
  populate(list,entries,limit=4) {
    const {element,button,icon}=this.ui;
    const {editor,draft}=this;
    const now=lensTaskSchedule.current();
    let offset=0;
    const more=button(entryText('Show more'),()=>append(8),'accent');
    const append=limit=>{
      more.remove();
      for (const entry of entries.slice(offset,offset+limit)) {
        const {id,kind,visibility,owner,time,location,participants}=entry;
        const state=lensTaskSchedule.status(entry,now), done=state==='completed';
        const row=element('div','','entry-row '+kind+(done?' done':' '+state));
        if (kind==='task') {
          const toggle=button('',()=>editor.go(()=>{
            // A task checked off early can also be past its automatic deadline.
            const reopen=done && lensTaskSchedule.status({...entry,done:false},now)==='completed';
            draft.saveEntry({id,done:!done,...(reopen?{completeAt:''}:{})});
            editor.profile(editor.focus);
          }),'task-toggle');
          toggle.setAttribute('role','checkbox');
          toggle.setAttribute('aria-checked',String(done));
          toggle.title=done?entryText('Reopen task'):entryText('Complete task');
          toggle.setAttribute('aria-label',toggle.title+' · '+entry.text.slice(0,80));
          toggle.innerHTML=icon(done?'checked':'unchecked');
          row.append(toggle);
        }
        const item=button('',()=>editor.go(()=>{
          const current=draft.allEntries.find(e=>e.id===id);
          this.edit(kind,current);
        }),'edit-entry');
        const label=element('small');
        if (kind!=='task') label.innerHTML=icon(kind);
        const audience=visibility==='hidden'?entryText('Only me'):visibility==='selected'?entryText('Restricted'):'';
        const who=[owner,...participants].filter(Boolean).map(n=>draft.resolve(n) || n).filter(n=>n!==editor.focus);
        const origin=draft.origins.get(id);
        const by=!owner && kind==='task'?entryText('Unassigned'):null;
        const source=origin?.completedByModel?entryText('Completed by model'):origin?.kind==='model'?entryText('Model'):
          origin?.kind==='scene'?entryText('Saved scene'):'';
        label.append(element('span',[editor.taskList?'':this.types[kind].label,by,...who,source,audience,time,location].filter(Boolean).join(' · ')));
        item.append(label,element('span',entry.text,'entry-text'));
        if (entry.description) item.append(element('small',entry.description));
        if (entry.due) item.append(element('small',entryText('Due · ')+entry.due,'when'));
        if (kind==='task' && (entry.completeAt || entry.deferUntil)) {
          item.append(element('small',lensTaskSchedule.label(entry,now),'when'));
        }
        row.append(item);
        list.append(row);
      }
      offset+=limit;
      if (offset<entries.length) list.append(more);
    };
    append(limit);
  }
  // Existing names are suggestions, so a past event can introduce a new
  // character even before they have a profile or have appeared in the chat.
  suggest(input,except,single=false) {
    const {editor,draft}=this;
    const {element,button}=this.ui;
    const choices=element('div','','suggestions');
    input.parentElement.after(choices);
    const candidates=[...new Set([...editor.present,...draft.graph.characters].map(p=>draft.resolve(p) || p))];
    const render=()=>{
      const values=input.value.split(',').map(s=>s.trim());
      const last=values.at(-1), query=draft.fold(last);
      const picked=new Set(values.map(s=>draft.key(s)));
      choices.replaceChildren();
      for (const name of candidates) {
        if (name===except || picked.has(draft.key(name))) continue;
        if (query && ![name,...draft.profile(name).aliases].some(n=>draft.fold(n).includes(query))) continue;
        choices.append(button(name,()=>{
          input.value=single?name:[...values.slice(0,-1).filter(Boolean),name,''].join(', ');
          input.dispatchEvent(new Event('input',{bubbles:true}));
          input.focus();
        }));
        if (choices.childElementCount===4) break;
      }
      choices.hidden=!choices.childElementCount;
    };
    input.oninput=render;
    render();
  }
  edit(kind,entry) {
    const {editor,draft}=this;
    const {get}=editor;
    const {icon,button,element}=this.ui;
    const owner=entry ? draft.resolve(entry.owner) || entry.owner : editor.focus;
    const type=this.types[kind];
    const task=kind==='task', memory=kind==='memory', assign=task && editor.taskList;
    const back=()=>editor.profile(draft.resolve(editor.focus) || draft.resolve(owner) || draft.graph.characters[0]);
    const translateMarkup=entryText.html || entryText;
    const form=editor.form(translateMarkup(`
      <div class="row"><button id="back" class="icon" type="button" aria-label="${assign?'Back to tasks':'Back to character'}">${icon('back')}</button>
        <h3 class="title">${entry?'Edit':'New'} ${kind}</h3>
        <button id="removeEntry" class="icon danger" type="button" title="Delete ${kind}" aria-label="Delete ${kind}">${icon('trash')}</button>
      </div>
      <p class="meta" id="entryOwner"></p>
      <label>${type.prompt}<textarea id="entryText" rows="${task?3:4}" maxlength="4096"></textarea></label>
      ${assign?`<div class="name-field"><label>Assigned to<input id="assignee" maxlength="128" placeholder="Choose or enter a name"></label></div>`:''}
      <div class="entry-place" id="entryPlace">
        <label>${task?'Set on':'When'}<input id="entryTime" maxlength="256" placeholder="Optional"></label>
        <label>Location<input id="entryLocation" maxlength="256" placeholder="Optional"></label>
      </div>
      ${task?`<details class="linked" id="progressFields">
        <summary>Progress and deadline</summary>
        <label>Current progress or outcome<textarea id="progressText" rows="2" maxlength="512"></textarea></label>
        <label>Due (no automatic completion)<input id="taskDue" maxlength="128" placeholder="Optional"></label>
      </details>`:''}
      <details class="linked" id="otherPeople">
        <summary>Linked characters</summary>
        <div class="name-field"><label>${memory?'Other participants':'Also show on these cards'}
          <input id="entryPeople" maxlength="8255" placeholder="Names separated by commas"></label></div>
      </details>
      ${task?`<details class="linked schedule" id="schedule">
        <summary>Schedule</summary>
        <div class="entry-place">
          <label>Defer until<input id="deferUntil" maxlength="32" placeholder="Day 3"></label>
          <label>Auto-complete at<input id="completeAt" maxlength="32" placeholder="Day 4 18:00"></label>
        </div>
        <p class="hint" id="scheduleHint"></p>
      </details>`:''}
      <label id="finished" class="tick"><input id="entryDone" type="checkbox"><span>Completed</span></label>
      <div class="audience">
        <label>Visibility<select id="entryVisibility" aria-describedby="audienceHint">
          <option value="context">Story context</option>
          <option value="selected">Selected characters</option>
          <option value="hidden">Only me</option>
        </select></label>
        <div class="name-field" id="audienceNames"><label>Known by
          <input id="entryReaders" maxlength="8255" placeholder="Names separated by commas"></label></div>
        <p id="audienceHint" class="hint"></p>
      </div>
      <div class="buttons"><button type="button" id="cancel">Cancel</button>
        <button type="submit" class="outline" id="done">${icon('check')}Done</button></div>`),()=>{
      entry=draft.saveEntry({id:entry?.id,kind,owner:assign?get('assignee').value:owner,text:get('entryText').value,
        ...(task?{description:get('progressText').value,due:get('taskDue').value,deferUntil:get('deferUntil').value.trim(),completeAt:get('completeAt').value.trim()}:{}),
        visibility:get('entryVisibility').value,knownBy:get('entryReaders').value,
        time:get('entryTime').value,location:get('entryLocation').value,
        participants:get('entryPeople').value,done:get('entryDone').checked});
    });
    get('entryOwner').textContent=assign?'':owner;
    const scene=draft.taskSource(entry?.id);
    if (scene) {
      const source=element('details','','linked');
      source.id='taskSource';
      source.append(element('summary',entryText('From ')+(scene.title || entryText('saved scene'))),
        element('p',scene.text));
      get('entryOwner').after(source);
    }
    if (task && draft.automatic(entry?.id) && draft.data.map.entries.some(e=>e.id===entry.id) &&
        draft.originalStory().origins.has(entry.id)) {
      const revert=button(entryText('Restore original task'),()=>editor.confirm(
        entryText('Replace your edits with the automatic task for this reply?'),entryText('Restore'),()=>{
          draft.restoreTask(entry.id);
          back();
        }),'accent','restore');
      revert.id='restoreTask';
      form.append(revert);
    }
    if (assign) {
      get('assignee').value=owner || '';
      if (entry?.id.startsWith('thread-')) get('assignee').placeholder=entryText('Unassigned');
      this.suggest(get('assignee'),null,true);
    }
    get('entryText').placeholder=type.example;
    get('entryText').value=entry?.text || '';
    get('entryPlace').hidden=kind==='note';
    get('entryTime').value=entry?.time || '';
    get('entryLocation').value=entry?.location || '';
    get('otherPeople').open=memory || !!entry?.participants.length;
    get('entryPeople').value=entry?.participants.map(n=>draft.resolve(n) || n).join(', ') || '';
    get('finished').hidden=!task;
    get('entryDone').checked=!!entry?.done;
    if (task) {
      this.schedule(entry);
      get('progressText').value=entry?.description || '';
      get('taskDue').value=entry?.due || '';
      get('progressFields').open=!!(entry?.description || entry?.due);
      if (entry) this.history(entry,scene);
    }
    get('entryReaders').value=entry?.knownBy.join(', ') || '';
    const visibility=get('entryVisibility');
    visibility.value=entry?.visibility || 'context';
    const hints={
      context:task?entryText('Completed tasks leave the active list. Linked memories can still show their outcome.'):
        entryText('Lens can include this as background when relevant.'),
      selected:entryText('Lens shares this only when every tracked participant is listed here. Without participants it stays local.'),
      hidden:entryText('Lens keeps this entry on this device. The model may still see names and relationships elsewhere.')
    };
    const update=()=>{
      get('audienceNames').hidden=visibility.value!=='selected';
      get('audienceHint').textContent=hints[visibility.value];
    };
    visibility.onchange=update;
    update();
    this.suggest(get('entryPeople'),owner);
    this.suggest(get('entryReaders'));
    get('removeEntry').hidden=!entry;
    get('removeEntry').onclick=()=>{
      const automatic=task && draft.automatic(entry.id) && draft.originalStory().origins.has(entry.id);
      const message=automatic?entryText('Remove this task and any manual changes? You can restore the original in Tasks → Dismissed.'):
        entryText('Delete this '+kind+' from the map?');
      editor.confirm(message,entryText('Delete'),()=>{
        draft.removeEntry(entry.id);
        back();
      });
    };
    get('back').onclick=get('cancel').onclick=()=>{
      if (editor.edited) editor.confirm(entryText('Discard changes to this '+kind+'?'),entryText('Discard'),back);
      else back();
    };
    form.onsubmit=e=>{ e.preventDefault(); editor.go(back); };
    const validate=()=>get('done').disabled=!get('entryText').value.trim();
    form.addEventListener('input',validate);
    validate();
    get('entryText').focus({preventScroll:true});
  }
  history(entry,origin) {
    const {element}=this.ui;
    const {draft,editor}=this;
    const history=element('details','','linked');
    const add=(label,text)=>{
      const row=element('details');
      row.append(element('summary',label),element('p',text));
      history.append(row);
    };
    for (const e of draft.source.events) {
      if (e!==origin && e.taskRefs?.includes(entry.id)) add(e.title || entryText('Saved scene'),e.text);
    }
    // Read changes on demand from existing selected snapshots. Nothing is
    // appended to the story, and discarded variants cannot enter this list.
    const ref=entry.version || entry.id;
    let last='',done=false;
    const excluded=lensContext.read(editor.chat).excluded;
    for (const row of lensHistory.list()) {
      const state=lensTrackers.values(row)?.story;
      if (!state || lensTrackers.replacing(row)) continue;
      const change=state.updates?.find(u=>u.ref===ref) || state.updates?.find(u=>u.ref===entry.id);
      const text=[change?.description,change?.due].filter(Boolean).join(' · ');
      const complete=state.completed.includes(ref) || state.completed.includes(entry.id);
      if (!excluded.has(row.id) && ((text && last!==text) || (complete && !done))) {
        add([complete && entryText('Completed'),text].filter(Boolean).join(' · '),
          lensMemoryArchive.clean(row.text).slice(0,1200));
      }
      last=text;
      done=complete;
    }
    if (!history.childElementCount) return;
    history.prepend(element('summary',entryText('Task history')));
    editor.get('progressFields').after(history);
  }
  schedule(entry) {
    const {get}=this.editor;
    const start=get('deferUntil'), end=get('completeAt'), hint=get('scheduleHint');
    start.value=entry?.deferUntil || '';
    end.value=entry?.completeAt || '';
    get('schedule').open=!!(start.value || end.value);
    const now=lensTaskSchedule.current();
    const refresh=()=>{
      const current={kind:'task',deferUntil:start.value.trim(),completeAt:end.value.trim()};
      hint.classList.remove('warn');
      try {
        const schedule=lensTaskSchedule.normalize(current);
        const {waiting,status}=lensTaskSchedule.inspect(schedule,now);
        hint.classList.toggle('warn',!!waiting);
        get('finished').querySelector('span').textContent=schedule.completeAt?entryText('Completed manually'):entryText('Completed');
        hint.textContent=waiting ? entryText('Waiting for a matching Date & Time tracker value. Use the same calendar and clock.') :
          status==='completed' ? entryText('Already completed in story time. Clear the deadline to reopen this task.') :
          entryText('Use Day 3 or YYYY-MM-DD, with an optional time like 18:00. ')+(now?entryText('Story time is ')+now+'.':entryText('Set the Date & Time tracker to run the schedule.'));
      } catch (e) {
        hint.classList.add('warn');
        hint.textContent=e.message;
      }
    };
    start.oninput=end.oninput=refresh;
    refresh();
  }
}
