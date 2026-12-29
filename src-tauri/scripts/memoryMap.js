// The memory map and chat-wide task list share one editor session. Both use
// the journal's optimistic revision and draft. Saves stay on this device.
const lensMemoryMap = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const translateMarkup=tr.html || tr;
  const {icon,markup} = lensMapView;
  const chat = ()=>lensAttachmentChat()?.id;
  const element = (tag,text,cls='')=>{
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = text;
    return node;
  };
  const button = (text,action,cls='',symbol)=>{
    const el = element('button','',cls);
    el.type='button';
    if (symbol) el.innerHTML=icon(symbol);
    el.append(text);
    el.onclick=action;
    return el;
  };
  const count = (n,title)=>tr('{count} '+title+(n===1?'':'s')).replace('{count}',n);
  function present(settings) {
    const field = settings.enabled && settings.fields.find(f=>f.id==='participants' && f.enabled);
    if (!field) return [];
    for (const row of lensHistory.list().reverse()) {
      if (lensTrackers.replacing(row)) continue;
      const people = lensTrackers.values(row)?.participants;
      if (Array.isArray(people)) return people;
    }
    return lensScenePrompt.value(field,lensTrackers.opening?.()?.participants ?? field.initial) || [];
  }

  let opened;
  class Editor {
    constructor(trigger,id) {
      this.trigger=trigger;
      this.chat=id;
      this.subject=tr('Memory map');
      this.host=document.createElement('div');
      this.host.dataset.lensMemoryMap='';
      this.root=this.host.attachShadow({mode:'open'});
      this.root.innerHTML=markup();
      if (typeof lensFeedback!=='undefined') lensFeedback.style(this.root);
      this.get=id=>this.root.getElementById(id);
      this.dialog=this.root.querySelector('dialog');
      this.inspector=this.get('inspector');
      this.query=this.get('query');
      this.results=this.get('results');
    }
    active() { return opened===this && this.chat===chat(); }
    async invoke(op) {
      if (!this.active()) throw new Error(tr('The active chat changed.'));
      return (typeof lensAccount!=='undefined' ? lensAccount.invoke : window.__TAURI_INTERNALS__.invoke)('scene_trackers',{chat:this.chat,op});
    }
    async start(preferred) {
      await lensTrackers.ready();
      if (!this.active()) return;
      const session=lensMemoryPanel.session(this.chat);
      if (session?.busy || session?.preview || session?.conflict || session?.stale || (session?.branchPending && session.dirty)) {
        throw new Error(tr('Finish reviewing the current changes in Chat Memory first.'));
      }
      this.parent=session?.dirty ? session : null;
      const data=this.parent || await this.invoke({type:'memoryload'});
      if (!this.active()) return;
      this.revision=data.revision;
      this.draft=new LensMapDraft(data.document || LensMapDraft.empty(),lensTrackers.story());
      this.entries=new LensMapEntries(this,{element,button,icon});
      this.readScene();
      document.body.append(this.host);
      this.trigger?.setAttribute('aria-expanded','true');
      const get=this.get;
      this.mount();
      this.updateStory=async ()=>{
        await lensTrackers.ready();
        if (!this.active() || this.busy || this.edited || !get('question').hidden) return;
        const snapshot=lensTrackers.story();
        this.readScene();
        if (JSON.stringify(this.draft.snapshot)!==JSON.stringify(snapshot)) {
          this.draft.snapshot=snapshot;
          this.draft.refresh();
          this.profile(this.draft.resolve(this.focus) || this.draft.graph.characters[0]);
        } else if (get('taskList')) this.list();
        else this.draw();
      };
      window.addEventListener('lens-trackers-changed',this.updateStory);
      window.addEventListener('lens-tracker-visibility',this.updateStory);
      window.addEventListener('lens-history-changed',this.updateStory);
      this.dialog.oncancel=e=>{ e.preventDefault(); this.requestClose(); };
      this.dialog.onkeydown=e=>{
        e.stopPropagation();
        if (e.key==='Escape') {
          e.preventDefault();
          if (!this.results.hidden) this.hideSearch();
          else this.requestClose();
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='s') {
          e.preventDefault();
          if (!get('save').disabled && get('question').hidden) this.save();
        }
      };
      this.dialog.onmousedown=e=>e.stopPropagation();
      this.dialog.onclick=e=>{
        if (e.target!==this.dialog) return;
        const r=this.dialog.getBoundingClientRect();
        if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) this.requestClose();
      };
      this.root.addEventListener('pointerdown',e=>{ if (!get('find').contains(e.target)) this.hideSearch(); });
      get('close').onclick=()=>this.requestClose();
      get('new').onclick=()=>this.go(()=>this.create());
      get('undo').onclick=()=>{
        if (!this.edited) this.draft.undo();
        this.profile(this.draft.resolve(this.focus) || this.draft.graph.characters[0]);
      };
      get('recall').onchange=()=>{
        this.draft.change(d=>d.recall=get('recall').checked);
        this.actions();
      };
      get('save').textContent=this.parent ? tr('Apply to draft') : tr('Save changes');
      get('save').onclick=()=>this.save();
      get('no').onclick=()=>this.confirm();
      this.dialog.showModal();
      const names=this.draft.graph.characters;
      this.profile(this.draft.resolve(preferred) || this.present.map(p=>this.draft.resolve(p)).find(Boolean) || names[0]);
      if (data.branchPending) get('notice').textContent=tr('Load earlier messages in this branch to see saved scenes.');
      if (names.length) get('mapTitle').focus({preventScroll:true});
      this.hideSearch();
    }
    readScene() {
      const settings=lensTrackers.settings();
      const enabled=typeof lensFeatures==='undefined' || lensFeatures.on('trackers');
      this.storyEnabled=enabled && settings.enabled && settings.story;
      this.present=enabled ? present(settings) : [];
    }
    mount() {
      this.canvas=createLensMemoryCanvas(this.get('canvas'),{
        select:name=>this.go(()=>this.profile(this.draft.resolve(name))),
        editLink:(a,b)=>this.go(()=>this.relationship(a,b)),
        connect:(a,b)=>this.go(()=>this.relationship(a,b))
      });
      this.search();
    }
    create() { this.profile(''); }
    close() {
      if (opened!==this) return;
      opened=null;
      window.removeEventListener('lens-trackers-changed',this.updateStory);
      window.removeEventListener('lens-tracker-visibility',this.updateStory);
      window.removeEventListener('lens-history-changed',this.updateStory);
      this.canvas?.destroy();
      this.dialog.close();
      this.host.remove();
      this.trigger?.setAttribute('aria-expanded','false');
      if (this.trigger?.isConnected) this.trigger.focus({preventScroll:true});
    }
    requestClose() {
      if (this.busy) return;
      if (!this.get('question').hidden) return this.confirm();
      if (!this.edited && !this.draft.dirty) return this.close();
      this.confirm(tr('Discard unsaved changes?'),tr('Discard'),()=>this.close());
    }
    confirm(message,label,action) {
      const question=this.get('question');
      question.hidden=!message;
      this.root.querySelector('footer').hidden=!!message;
      this.get('workspace').inert=this.root.querySelector('header').inert=!!message;
      this.get('yes').onclick=null;
      if (!message) return;
      this.hideSearch();
      question.querySelector('p').textContent=message;
      this.get('yes').textContent=label;
      this.get('yes').onclick=()=>{this.confirm();action();};
      this.get('no').focus();
    }
    actions() {
      const dirty=this.edited || this.draft.dirty;
      const recall=this.draft.data.recall;
      this.get('recall').checked=recall;
      const hint=this.parent ? tr('Apply here, then save in Chat Memory.') :
        this.storyEnabled ? (recall?tr('Include saved scenes and notes with story updates.'):tr('Story updates stay on for tasks and relationships.')) :
        recall ? tr('Lens can send relevant entries and links to your model.') :
        tr('Use this map in replies, even before the first summary.');
      this.get('recallHint').textContent=this.get('recallRow').title=hint;
      this.get('undo').disabled=this.busy || (!this.edited && !this.draft.history.length);
      const status=dirty ? tr('Unsaved changes') : '';
      if (this.get('saved').textContent!==status) this.get('saved').textContent=status;
      this.get('save').disabled=this.busy || !dirty;
      if (typeof lensFeedback!=='undefined') lensFeedback.busy(this.get('save'),this.busy);
    }
    draw() {
      const graph=this.draft.graph;
      this.get('counts').textContent=count(graph.characters.length,'character')+' · '+count(graph.relations.length,'link');
      this.get('empty').hidden=graph.characters.length>0;
      this.canvas.draw(graph,this.focus,{present:this.present.map(p=>this.draft.resolve(p) || p),
        tasks:this.entries.taskCounts()});
      this.actions();
    }
    // A single commit path covers the Save button, switching characters,
    // creating an edge and submitting a form with the keyboard.
    go(action) {
      if (this.busy || !this.get('question').hidden) return;
      this.hideSearch();
      this.get('notice').textContent='';
      try {
        if (this.edited) {
          this.commit();
          this.edited=false;
        }
        action();
        return true;
      } catch (e) {
        this.get('notice').textContent=e.message || tr('Check the character details.');
        return false;
      }
    }
    form(html,commit) {
      this.get('notice').textContent='';
      this.edited=false;
      this.commit=commit;
      const form=document.createElement('form');
      form.autocomplete='off';
      form.innerHTML=html;
      this.inspector.replaceChildren(form);
      this.inspector.scrollTop=0;
      form.oninput=()=>{
        this.get('notice').textContent='';
        this.edited=true;
        this.actions();
      };
      form.onsubmit=e=>{ e.preventDefault(); this.go(()=>this.profile(this.focus)); };
      this.draw();
      return form;
    }
    profile(name='') {
      this.focus=name;
      const draft=this.draft, get=this.get;
      const profile=draft.profile(name);
      const creating=!name;
      const form=this.form(translateMarkup(`
        <div class="row"><h3 class="title"></h3>
          <button type="button" class="icon" id="editName" aria-label="Edit name and aliases" title="Edit name and aliases">${icon('edit')}</button></div>
        <button id="editAliases" type="button" class="accent" aria-controls="identity"></button>
        <p id="subtitle" class="meta"></p>
        <div id="identity" class="editor">
          <label>Character name<input id="name" maxlength="128" placeholder="Character name"></label>
          <label>Aliases<input id="aliases" placeholder="Other names, separated by commas"></label>
        </div>
        <div id="options" class="buttons"></div>`),()=>{
          this.focus=draft.edit(name,get('name').value,get('aliases').value);
        });
      form.querySelector('h3').textContent=name || tr('New character');
      get('subtitle').textContent=this.present.some(p=>draft.resolve(p)===name) ? tr('In this scene') : '';
      const aliases=get('editAliases');
      aliases.textContent=profile.aliases.length ? profile.aliases.join(', ')+'  +' : tr('+ Add alias');
      aliases.title=tr('Edit name and aliases');
      aliases.hidden=creating;
      get('editName').hidden=creating;
      get('editName').setAttribute('aria-controls','identity');
      get('editName').setAttribute('aria-expanded','false');
      const identity=field=>{
        get('identity').hidden=!field;
        aliases.hidden=creating || !!field;
        get('editName').setAttribute('aria-expanded',String(!!field));
        if (field) get(field).focus();
      };
      get('editName').onclick=()=>identity(get('identity').hidden ? 'name' : null);
      aliases.onclick=()=>identity('aliases');
      get('identity').hidden=!creating;
      get('name').value=name;
      get('aliases').value=profile.aliases.join(', ');
      const done=button(creating?tr('Add to map'):tr('Done'),null,'outline','check');
      done.type='submit';
      if (creating) {
        const suggestions=this.present.filter(p=>!draft.resolve(p));
        if (suggestions.length) {
          const chips=element('div','','suggestions');
          for (const p of suggestions) chips.append(button(p,()=>{
            get('name').value=p;
            get('name').dispatchEvent(new Event('input',{bubbles:true}));
            get('aliases').focus();
          }));
          get('identity').firstElementChild.after(chips);
        }
        if (draft.graph.characters.length) get('options').append(button(tr('Cancel'),()=>this.profile(draft.graph.characters[0])));
        else get('name').placeholder=tr('Enter the first character’s name');
        done.disabled=true;
        form.addEventListener('input',()=>done.disabled=!get('name').value.trim());
        get('options').append(done);
        get('name').focus();
        return;
      }
      get('options').hidden=true;
      get('options').append(done);
      form.addEventListener('input',()=>get('options').hidden=false);
      const proposals=draft.suggestions(name);
      if (proposals.length) {
        const chips=element('div','','suggestions');
        chips.append(element('small',tr('Suggested aliases')));
        for (const alias of proposals) chips.append(button('+ '+alias,()=>{
          identity('aliases');
          const input=get('aliases');
          const labels=input.value.split(',').map(s=>s.trim()).filter(Boolean);
          if (!labels.some(s=>draft.fold(s)===draft.fold(alias))) labels.push(alias);
          input.value=labels.join(', ');
          input.dispatchEvent(new Event('input',{bubbles:true}));
        }));
        get('identity').before(chips);
      }
      this.entries.show(form,name);
      const scenes=draft.scenes(name);
      if (scenes.length) {
        const details=element('details','','group');
        details.append(element('summary',tr('Related scenes · ')+scenes.length));
        let offset=0;
        const load=button(tr('Show earlier scenes'),()=>{
          load.remove();
          for (const scene of scenes.slice(offset,offset+10)) {
            const row=element('details');
            row.append(element('summary',scene.title || tr('Untitled scene')),
              element('small',[scene.time,scene.location].filter(Boolean).join(' · ')),
              element('p',scene.text));
            details.append(row);
          }
          offset+=10;
          if (offset<scenes.length) details.append(load);
        });
        load.click();
        form.append(details);
      }
      const group=element('div','','group');
      const head=element('div','','row');
      const add=button(tr('Add'),()=>this.go(()=>this.relationship(this.focus,'')),'accent','plus');
      add.id='addLink';
      add.setAttribute('aria-label',tr('Add relationship'));
      head.append(element('h3',tr('Relationships')),add);
      group.append(head);
      const links=draft.graph.relations.filter(r=>r.from===name || r.to===name);
      for (const edge of links) {
        const item=button('',()=>this.go(()=>this.relationship(edge.from===name?this.focus:edge.from,edge.to===name?this.focus:edge.to)));
        const description=element('div',edge.from+' → '+edge.to);
        description.append(element('small',edge.relation));
        const override=draft.link(edge.from,edge.to,draft.overrides);
        if (override && !override.editId) description.append(element('small',tr('Locked')));
        item.innerHTML=icon('arrow');
        item.prepend(description);
        group.append(item);
      }
      if (!links.length) group.append(element('p',draft.graph.characters.length>1 ?
        tr('Drag one character onto another or choose Add to connect them.') :
        tr('Choose Add to connect this character to someone new.'),'hint'));
      for (const edge of draft.inferred.relations) {
        if (edge.from!==name && edge.to!==name || draft.link(edge.from,edge.to)) continue;
        group.append(button(tr('Restore ')+edge.from+' → '+edge.to,()=>this.go(()=>{
          draft.unlink(edge.from,edge.to,true);
          this.profile(this.focus);
        }),'accent','restore'));
      }
      form.append(group);
      if (profile.manual) {
        const reset=scenes.length>0 || draft.inferred.characters.includes(name) ||
          draft.entries(name).some(e=>draft.automatic(e.id));
        const remove=button(reset?tr('Reset character'):tr('Remove character'),()=>{
          this.confirm((reset?tr('Reset '):tr('Remove '))+name+tr(' and remove their manual entries and links? Saved scenes and automatic updates will stay intact.'),
            reset?tr('Reset'):tr('Remove'),()=>{
              draft.remove(name);
              this.profile(draft.resolve(name) || draft.graph.characters[0]);
            });
        },'danger',reset?'restore':'trash');
        remove.id='removePerson';
        form.append(remove);
      }
    }
    relationship(a,b) {
      const draft=this.draft,get=this.get;
      const from=draft.resolve(a), to=draft.resolve(b);
      if (!from) return this.profile(this.focus);
      const edge=to && draft.link(from,to);
      const manual=to && draft.link(from,to,draft.overrides);
      const prior=to && draft.link(from,to,draft.inferred.relations);
      const back=()=>this.profile(this.focus);
      const form=this.form(translateMarkup(`
        <div class="row"><button id="back" class="icon" type="button" aria-label="Back to character">${icon('back')}</button>
          <h3 class="title">${edge?'Edit relationship':'New relationship'}</h3></div>
        <div class="editor">
          <label>From<input id="from" readonly></label>
          <label>To<input id="to" maxlength="128" placeholder="Choose or enter a new name"></label>
          <div class="suggestions" id="choices"></div>
          <label>Relationship<input id="relation" maxlength="256" placeholder="e.g. trusts, owes a favor to"></label>
          <label class="tick"><input type="checkbox" id="both">Both directions</label>
          <label class="tick"><input type="checkbox" id="locked">Lock against story updates</label>
          <p id="reverse" class="hint"></p>
        </div>
        <div class="buttons"><button type="button" id="cancel">Cancel</button><button type="submit" class="outline" id="done">Done</button></div>
        <div id="origin" class="group"></div>`),()=>{
          draft.connect(from,get('to').value,get('relation').value,get('both').checked,get('locked').checked);
          this.focus=from;
        });
      get('from').value=from;
      get('to').value=to || '';
      get('to').readOnly=!!to;
      get('relation').value=edge?.relation || '';
      get('locked').checked=!!manual && !manual.editId;
      get('back').onclick=get('cancel').onclick=back;
      const preview=()=>{
        const value=get('to').value.trim(), target=draft.resolve(value);
        const reverse=target && draft.link(target,from);
        const current=target && draft.link(from,target);
        const notes=[];
        if (!to && target && current) notes.push(tr('Current link · ')+current.relation);
        if (!to && value && !target) notes.push(tr('This will add ')+value+tr(' to the map.'));
        if (reverse) notes.push(target+' → '+from+' · '+reverse.relation+(get('both').checked?tr(' (will be replaced)'):''));
        get('reverse').textContent=notes.join(' · ');
        const choices=get('choices');
        choices.replaceChildren();
        if (!to) {
          const pool=[...new Set([...draft.graph.characters,...this.present.map(p=>draft.resolve(p)||p)])];
          for (const p of pool.filter(p=>p!==from && draft.fold(p).includes(draft.fold(value))).slice(0,8)) {
            choices.append(button(p,()=>{
              get('to').value=p;
              get('relation').value=draft.link(from,p)?.relation || '';
              form.oninput();
              preview();
              get('relation').focus();
            }));
          }
        }
        choices.hidden=!choices.childElementCount;
      };
      get('to').oninput=get('both').onchange=preview;
      preview();
      const origin=get('origin');
      if (prior) {
        const source=draft.source.events.find(e=>e.id===prior.event);
        const model=prior.event===undefined;
        origin.append(element('p',(model?tr('Model'):source?.title || tr('Saved scene'))+' · '+prior.relation,'hint'));
        if (manual) origin.append(button(model?tr('Use model relationship'):tr('Use scene relationship'),()=>{
          draft.unlink(from,to,true); back();
        },'accent','restore'));
        else origin.append(element('p',tr('New story events can change unlocked relationships.'),'hint'));
      }
      if (edge) origin.append(button(tr('Remove relationship'),()=>{
        this.confirm(tr('Remove ')+from+' → '+to+tr('? The other direction will stay unchanged.'),tr('Remove'),()=>{
          draft.unlink(from,to); back();
        });
      },'danger','trash'));
      origin.hidden=!origin.childElementCount;
      get(to?'relation':'to').focus();
    }
    hideSearch() {
      this.results.hidden=true;
      this.query.setAttribute('aria-expanded','false');
      this.query.removeAttribute('aria-activedescendant');
    }
    search() {
      let index=0, options=[];
      const point=pos=>{
        if (!options.length) return;
        index=(pos+options.length)%options.length;
        options.forEach((b,i)=>b.setAttribute('aria-selected',String(index===i)));
        this.query.setAttribute('aria-activedescendant',options[index].id);
        options[index].scrollIntoView({block:'nearest'});
      };
      this.query.oninput=this.query.onfocus=this.query.onclick=()=>{
        const s=this.draft.fold(this.query.value);
        this.results.replaceChildren();
        const matches=this.draft.graph.characters.filter(p=>[p,...this.draft.profile(p).aliases].some(n=>this.draft.fold(n).includes(s)));
        options=matches.slice(0,40).map((name,i)=>{
          const b=button(name,()=>{
            this.query.value='';
            this.go(()=>this.profile(this.draft.resolve(name) || this.focus));
          });
          b.setAttribute('role','option');
          b.id='result'+i;
          b.tabIndex=-1;
          b.onmousedown=e=>e.preventDefault();
          const names=this.draft.profile(name).aliases;
          if (names.length) b.append(element('small',names.join(', ')));
          return b;
        });
        this.results.append(...options);
        if (!options.length) this.results.append(element('p',tr('No matching characters.'),'hint'));
        this.results.hidden=false;
        this.query.setAttribute('aria-expanded','true');
        point(0);
      };
      this.query.onkeydown=e=>{
        if (e.key==='Tab') return this.hideSearch();
        if (!['ArrowDown','ArrowUp','Enter'].includes(e.key)) return;
        e.preventDefault();
        if (this.results.hidden) return this.query.oninput();
        if (e.key==='Enter') options[index]?.click();
        else point(index+(e.key==='ArrowDown'?1:-1));
      };
    }

    async save() {
      if (!this.go(()=>{})) return;
      if (!this.draft.dirty) { this.actions(); return; }
      this.busy=true;
      this.actions();
      this.dialog.inert=true;
      try {
        await lensTrackers.ready();
        if (!this.active()) return;
        if (JSON.stringify(this.draft.snapshot)!==JSON.stringify(lensTrackers.story())) {
          this.draft.snapshot=lensTrackers.story();
          this.draft.refresh();
          this.profile(this.draft.resolve(this.focus) || this.draft.graph.characters[0]);
          throw new Error(tr('The active reply changed. Review your edits before saving.'));
        }
        const session=lensMemoryPanel.session(this.chat);
        if (session?.busy || session?.preview || session?.conflict || session?.stale ||
            (this.parent && (session!==this.parent || session.branchPending)) ||
            (!this.parent && session?.dirty) || (session && this.revision!==session.revision)) {
          throw new Error(tr('Chat Memory changed. Reopen ')+this.subject+tr(' to get the latest version.'));
        }
        const updated=this.draft.apply(this.draft.source);
        LensMemoryJournal.validateDocument(updated);
        if (this.parent) {
          this.parent.checkpoint();
          this.parent.document=updated;
          this.parent.changed();
          this.parent.render();
        } else {
          const result=await this.invoke({type:'memorysave',revision:this.revision,document:updated});
          if (!this.active()) return;
          // A panel opened before the map may already have adopted a remote
          // summary. Keep that opening text and change only the local fields.
          const visible=lensMemoryPanel.session(this.chat);
          if (visible && !visible.dirty && !visible.busy && visible.revision===this.revision) {
            visible.document=this.draft.apply(visible.document);
            visible.revision=result.revision;
            visible.previous=null;
            visible.render();
          }
        }
        this.close();
        lensContext.notify(this.parent ? tr('Changes added to your Chat Memory draft.') : this.subject+tr(' saved.'));
      } catch (e) {
        this.get('notice').textContent=String(e).includes('another tab') ?
          tr('Another tab saved changes. Reopen ')+this.subject+tr(' before editing again.') :
          e.message || tr('Could not save these changes. Check the entries and try again.');
      } finally {
        this.busy=false;
        this.dialog.inert=false;
        this.actions();
      }
    }
  }

  window.addEventListener('lens-story-reset',()=>opened?.close());
  window.addEventListener('lens-location',()=>{
    if (opened && !opened.active()) opened.close();
  });
  return {Editor,element,button,async open(trigger,preferred,View=Editor) {
    if (opened || !chat() || (typeof lensFeatures!=='undefined' && !lensFeatures.on('memory'))) return;
    const editor=opened=new View(trigger,chat());
    const done=typeof lensFeedback!=='undefined' ? lensFeedback.progress(tr('Opening ')+editor.subject+'…') : null;
    try { await editor.start(preferred); }
    catch (e) {
      if (!editor.active()) return;
      editor.close();
      lensContext.notify(e.message || tr('Could not open ')+editor.subject+tr(' for this chat.'));
    } finally { done?.(); }
  }};
})();
