// The task list projects the same branch-local entries as character cards.
// Use the map editor's draft, save and undo paths, without a second task store.
const lensMemoryTasks = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const translateMarkup=tr.html || tr;
  const {Editor,element,button}=lensMemoryMap;
  const {icon}=lensMapView;
  const headings={open:'Open',scheduled:'Scheduled',deferred:'Deferred',completed:'Completed'};
  const style=`
    .tasks #workspace { display:flex }
    .tasks #inspector { flex:1; min-width:0; border:none; padding:16px 20px }
    .tasks #counts { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
    .tasks:has(#saved:not(:empty)) #recallHint { display:none }
    .tasks #new span { display:block }
    .tasks #find { display:none }
    .tasks #taskFilter { display:grid; gap:9px; margin-bottom:16px }
    .tasks #taskFilter .entry-filters { gap:3px; background:var(--well); padding:3px; border-radius:10px }
    .tasks #taskFilter button { display:flex; flex:1 0 auto; gap:5px; padding:5px 8px; border-radius:8px }
    .tasks #taskFilter button[aria-pressed=true] { box-shadow:0 1px 3px #0002; color:var(--ink) }
    .tasks #taskFilter small { color:inherit; font-size:11px; opacity:.85; font-variant-numeric:tabular-nums }
    .tasks #taskList { display:grid; gap:17px }
    .tasks #storyHint { margin-top:14px; text-align:center }
    .tasks #taskList h3 { margin-bottom:10px; font-size:13px }
    .tasks #taskList section h3 { display:flex; align-items:center; gap:6px }
    .tasks #taskList section h3::before { content:''; width:6px; height:6px; background:var(--tone,var(--accent)); border-radius:50% }
    .tasks #taskList .scheduled { --tone:#99d8bf }
    .tasks #taskList .deferred { --tone:#e3bf84 }
    .tasks #taskList .completed { --tone:var(--muted) }
    .tasks #taskList .completed .entry-row { background:transparent; border:1px solid var(--line) }
    .tasks #taskList .completed .task-toggle { color:var(--muted) }
    .tasks #taskList summary { font-size:13px; font-weight:550 }
    .tasks #taskList .when { color:var(--tone,var(--muted)); margin:1px 0 }
    .tasks .entry-row { align-items:center; gap:3px; padding:0 6px }
    .tasks .entry-row .edit-entry { text-align:left }
    .tasks .entry-row .entry-text { font-size:14px }
    .tasks #taskList .task-toggle { padding:9px }
    .tasks #dismissed button { display:flex; text-align:left; justify-content:flex-start; width:100%;
      gap:8px; padding:7px 4px; font-size:13px; overflow-wrap:anywhere }
    .tasks #dismissed svg { flex:none; color:var(--accent) }
    .tasks .no-tasks { display:grid; justify-items:center; text-align:center; gap:9px; margin:34px auto }
    .tasks .no-tasks svg { width:32px; height:32px; color:var(--accent) }
    .tasks #taskList .no-tasks h3 { margin:0 }
    .tasks .no-tasks p { max-width:32ch }
    .tasks #schedule .entry-place { margin-top:7px }
    .tasks #inspector .name-field { gap:5px }
    .tasks #inspector #entryPlace { display:none }
    .tasks #inspector .tick { margin-top:2px }
    .tasks #inspector form { padding-bottom:5px }
    @media(min-width:501px) {
      dialog.tasks { width:min(580px,100vw - 24px); height:min(675px,100dvh - 26px) }
    }
    @media(max-width:500px){
      .tasks #inspector { padding:12px }
      .tasks #taskFilter button { flex-basis:28%; min-width:max-content; padding:4px; white-space:nowrap }
      .tasks #storyHint { display:none }
      .tasks #bottom { padding-inline:8px }
      .tasks #taskList .task-toggle { padding:7px }
    }
  `;

  class Tasks extends Editor {
    mount() {
      const {get}=this;
      this.subject=tr('Tasks');
      this.taskList=true;
      delete this.host.dataset.lensMemoryMap;
      this.host.dataset.lensTasks='';
      this.dialog.classList.add('tasks');
      this.root.append(element('style',style));
      get('canvas').remove();
      get('mapTitle').textContent=this.subject;
      this.root.querySelector('header > svg').outerHTML=icon('tasks');
      get('new').setAttribute('aria-label',tr('Add task'));
      get('new').querySelector('span').textContent=tr('Add task');
      get('close').setAttribute('aria-label',tr('Close tasks'));
      this.filter='all';
    }
    create() {
      this.filter='all';
      this.searchText='';
      this.entries.edit('task');
    }
    draw() {
      const now=lensTaskSchedule.current();
      this.get('counts').textContent=now?tr('Story time · ')+now:tr('This chat · All characters');
      this.get('new').hidden=!!this.get('entryText');
      this.actions();
    }
    profile() {
      this.edited=false;
      this.focus=null;
      this.get('notice').textContent='';
      this.inspector.innerHTML=translateMarkup(`
        <div id="taskFilter">
          <input type="search" id="taskQuery" aria-label="Find task or character" placeholder="Find task or character" autocomplete="off">
          <div class="entry-filters" role="group" aria-label="Task status"></div>
        </div>
        <div id="taskList"></div>
        <p id="storyHint" class="hint">To let the model manage tasks, enable Story updates in Lens Settings → Trackers.</p>`);
      const input=this.get('taskQuery');
      input.value=this.searchText || '';
      input.oninput=()=>{
        this.searchText=input.value;
        this.list();
      };
      this.list();
      this.inspector.scrollTop=0;
    }
    list() {
      const {get,draft}=this;
      const list=get('taskList'), filters=get('taskFilter').lastElementChild;
      get('storyHint').hidden=!!this.storyEnabled || (typeof lensFeatures!=='undefined' && !lensFeatures.on('trackers'));
      list.replaceChildren();
      filters.replaceChildren();
      const now=lensTaskSchedule.current();
      const query=draft.fold(this.searchText);
      const matches=s=>draft.fold(s).includes(query);
      const groups={open:[],scheduled:[],deferred:[],completed:[]};
      const match=entry=>{
        if (!query) return true;
        const source=draft.taskSource(entry.id);
        const names=[entry.owner,...entry.participants,...(source?.participants || [])];
        return [entry.text,entry.description,entry.due,entry.location,source?.title,...names,...names.map(n=>draft.resolve(n))].some(matches);
      };
      for (const entry of [...draft.allEntries].reverse()) {
        if (entry.kind!=='task') continue;
        if (!match(entry)) continue;
        groups[lensTaskSchedule.status(entry,now)].push(entry);
      }
      const active=groups.open.length+groups.scheduled.length+groups.deferred.length;
      const all=active+groups.completed.length;
      for (const [key,label] of Object.entries({all:'All',...headings})) {
        const count=key==='all'?all:groups[key].length;
        const item=button(tr(label),()=>{
          this.filter=key;
          this.list();
          get('taskFilter').querySelector('[aria-pressed=true]').focus({preventScroll:true});
        });
        item.setAttribute('aria-pressed',String(this.filter===key));
        item.append(element('small',String(count)));
        filters.append(item);
      }
      for (const [key,label] of Object.entries(headings)) {
        if (this.filter!=='all' && this.filter!==key) continue;
        const entries=groups[key];
        if (!entries.length) continue;
        const collapse=key==='completed' && this.filter==='all' && active;
        const group=element(collapse?'details':'section','',key);
        group.append(element(collapse?'summary':'h3',tr(label)+' · '+entries.length));
        const rows=element('div','','entry-list');
        this.entries.populate(rows,entries,16);
        group.append(rows);
        list.append(group);
      }
      if (this.filter==='all' && draft.data.map.dismissed?.length) {
        const ids=new Set(draft.data.map.dismissed);
        const dismissed=draft.originalStory().entries.filter(e=>ids.has(e.id) && match(e));
        if (dismissed.length) {
          const group=element('details');
          group.id='dismissed';
          group.append(element('summary',tr('Dismissed · ')+dismissed.length));
          for (const item of dismissed) {
            const restore=button([draft.resolve(item.owner) || item.owner,item.text].filter(Boolean).join(' · '),
              ()=>this.go(()=>{ draft.restoreTask(item.id); this.list(); }),'','restore');
            restore.title=tr('Restore task');
            restore.setAttribute('aria-label',tr('Restore task · ')+item.text);
            group.append(restore);
          }
          list.append(group);
        }
      }
      if (!list.childElementCount) {
        const empty=element('div','','no-tasks');
        empty.innerHTML=icon('tasks');
        const none=!query && this.filter==='all';
        empty.append(element('h3',none?tr('No tasks yet'):query?tr('No matching tasks'):tr('No '+this.filter+' tasks')),
          element('p',none?tr('Add a task for a character. Tasks from replies and saved memories also appear here.'):
            query?tr('Try a different search or status.'):tr('Choose All to see tasks with other statuses.'),'hint'));
        list.append(empty);
      }
      this.draw();
    }
  }
  return {open:trigger=>lensMemoryMap.open(trigger,undefined,Tasks)};
})();
