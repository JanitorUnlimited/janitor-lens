// One transient editor, isolated from the website's composer and save handlers.
const illustrationText=typeof lensT==='function' ? lensT : ((text,values)=>text.replace(/\{(\w+)\}/g,(_,key)=>values?.[key] ?? _));
class LensIllustrationUI {
  constructor(store,row,selection,selected=null) {
    this.store=store;
    this.chat=store?.chat.id || lensAttachmentChat()?.id;
    this.row=row;
    this.selection=selection;
    this.selected=selected;
    this.library=new lensIllustrationPrompt.Library();
    this.references=[];
    this.host=document.createElement('div');
    this.host.dataset.lensIllustrator='';
    this.root=this.host.attachShadow({mode:'open'});
    this.root.innerHTML=(illustrationText.html || (markup=>markup))(LensIllustrationUI.template);
    lensFeedback.style(this.root);
    this.get=id=>this.root.getElementById(id);
    this.dialog=this.root.querySelector('dialog');
    this.dialog.oncancel=e=>{
      if (this.job) { e.preventDefault(); this.stop(); }
      else if (this.appearance?.editing && !this.viewing) { e.preventDefault(); this.appearance.edit(null); }
      else if (this.editing && !this.managing) { e.preventDefault(); this.form(); }
    };
    this.dialog.onclose=()=>{ this.stop(); this.host.remove(); };
    this.dialog.addEventListener('keydown',e=>{
      e.stopPropagation();
      if (e.repeat && e.key==='Enter' && e.target===this.get('generate')) e.preventDefault();
    });
    this.dialog.addEventListener('click',e=>{
      if (!e.target.closest('#moreActions')) this.get('moreActions').open=false;
      const action=e.target.closest('button')?.id;
      if (!action || !e.isTrusted || (action==='generate' && e.detail>1)) return;
      e.stopPropagation();
      this.action(action);
    });
    const {get}=this;
    get('cardNames').parentElement.ontoggle=e=>{
      if (e.target.open) this.appearance?.expand();
    };
    get('style').onchange=()=>{
      this.usePreset(get('style').value);
      this.remember();
    };
    get('aspect').onchange=()=>this.remember();
    get('referenceMode').onchange=()=>{
      this.referencePreference=get('referenceMode').value;
      this.remember();
      this.controls();
    };
    get('contextSize').onchange=()=>{
      this.sceneDetails();
      this.remember();
    };
    get('sendRefs').onchange=()=>{
      get('referenceMode').value=get('sendRefs').checked ? 'image' : 'writer';
      this.controls();
    };
    get('saved').onchange=()=>{
      const preset=this.library.get(get('saved').value);
      if (preset) {
        get('prompt').value=preset.prompt;
        this.written=this.renderFailed=false;
        this.source=null;
        this.setReferences(preset.references || [],'image');
      }
      this.controls();
    };
    get('prompt').oninput=()=>{ get('saved').value=''; this.renderFailed=false; this.controls(); };
    this.excerpt();
  }

  sceneDetails() {
    const {get,row,chat,selected}=this;
    get('sceneDetails').hidden=!row;
    if (!row) { this.appearance=this.scenePreview=null; return; }
    let data;
    try { data=lensIllustrationPrompt.sources(chat,row,selected,Number(get('contextSize').value)); }
    catch (e) {
      this.appearance=this.scenePreview=null;
      get('sceneDetails').hidden=true;
      this.status(e.message,true);
      return;
    }
    get('contextCount').textContent=illustrationText('Context · {count}',{count:data.context.length});
    const previous=this.scenePreview?.cards;
    this.scenePreview={context:data.context,cards:data.cards};
    if (JSON.stringify(previous)===JSON.stringify(data.cards)) return;
    const label=card=>card.name || illustrationText(card.role==='character' ? 'Character' : 'Persona');
    get('cardNames').textContent=data.cards.length ?
      illustrationText('Character appearance')+' · '+data.cards.map(label).join(', ') : illustrationText('No descriptions available');
    this.appearance=new LensAppearancePanel(this,data.cards);
    this.controls();
  }

  excerpt() {
    const {get,row,selected}=this;
    const group=selected?.length>1;
    get('excerpt').hidden=!row || group;
    get('messages').hidden=!group;
    get('messages').open=false;
    get('excerpts').replaceChildren();
    if (!group) {
      if (row) get('excerpt').textContent=this.selection || lensMemoryArchive.clean(row.text).slice(0,400);
      return;
    }
    get('total').textContent=illustrationText('{count} messages · Attach to last',{count:selected.length});
    for (const source of selected) {
      const p=document.createElement('p');
      p.dir='auto';
      const snippet=lensMemoryArchive.clean(source.text).trim();
      p.textContent=snippet.length>200 ? snippet.slice(0,200)+'…' : snippet;
      get('excerpts').append(p);
    }
  }

  static manage(library,id,done) {
    const ui=new LensIllustrationUI();
    ui.library=library;
    ui.managing=done;
    ui.options(id);
    ui.editPreset(false,!id);
    const closeDisabled=()=>{ if (!lensFeatures.on('images')) ui.close(); };
    window.addEventListener('lens-features-changed',closeDisabled);
    ui.dialog.addEventListener('close',()=>window.removeEventListener('lens-features-changed',closeDisabled),{once:true});
    document.body.append(ui.host);
    ui.dialog.showModal();
    ui.get('name').focus();
  }

  async show(item,group) {
    document.body.append(this.host);
    this.dialog.showModal();
    const settings=lensIllustrationPrompt.preferences(this.chat);
    if (['landscape','square','portrait'].includes(settings.aspect)) this.get('aspect').value=settings.aspect;
    if ([0,3,5,10].includes(settings.contextSize)) this.get('contextSize').value=settings.contextSize;
    if (['image','writer','both'].includes(settings.referenceMode)) this.referencePreference=settings.referenceMode;
    this.options(settings.style);
    this.models();
    if (!this.routes.promptTarget?.model && this.routes.imageTarget) this.direct=true;
    this.form();
    await this.work(illustrationText('Loading presets…'),async signal=>{
      await this.library.update();
      if (signal.aborted) return;
      this.options(settings.style);
      if (!item && !this.direct) this.usePreset(this.get('style').value);
    });
    if (!this.dialog.open) return;
    if (item) this.view(item,group);
    else this.get(this.direct ? 'prompt' : 'request').focus();
  }

  models() {
    this.routes=new lensModelRoutes.Routes(this.chat);
    this.appearance?.render();
    this.controls();
  }

  options(style,saved) {
    const {get}=this;
    for (const [direct,key,id] of [[false,'style',style],[true,'saved',saved]]) {
      const field=get(key);
      const old=id || field.value;
      field.replaceChildren();
      if (direct) field.add(new Option(illustrationText('Saved prompts…'),''));
      for (const p of this.library.options(direct)) field.add(new Option(p.id==='automatic' ? illustrationText('Automatic') : p.name,p.id));
      if (old && [...field.options].some(o=>o.value===old)) field.value=old;
    }
  }

  usePreset(id) {
    const refs=this.library.get(id)?.references || [];
    if (refs.length || this.presetRefs) this.setReferences(refs);
    this.presetRefs=!!refs.length;
    this.controls();
  }
  remember() {
    if (this.original || this.managing) return;
    const {get}=this;
    lensIllustrationPrompt.remember(this.chat,{style:get('style').value,aspect:get('aspect').value,
      referenceMode:this.referencePreference,contextSize:Number(get('contextSize').value)});
  }
  status(text='',error=false) {
    if (error) {
      const http=/^Image generation failed \(HTTP (\d{3})\)\.$/.exec(text);
      const extension=/^Save the illustration as a \.([a-z]+) file\.$/.exec(text);
      if (http) text=illustrationText('Image generation failed (HTTP {code}).',{code:http[1]});
      else if (extension) text=illustrationText('Save the illustration as a .{ext} file.',{ext:extension[1]});
      else text=illustrationText(text);
    }
    this.get('status').textContent=text;
    this.get('status').classList.toggle('error',error);
  }
  referenceMode() {
    if (this.referencePreference) return this.referencePreference;
    if (this.direct) return 'image';
    const {promptTarget,imageTarget}=this.routes;
    if (lensCapabilities.vision(imageTarget,true)===false) return 'writer';
    return lensCapabilities.vision(promptTarget) ? 'both' : 'image';
  }
  setReferences(refs,mode) {
    this.references=refs;
    this.get('referenceMode').value=mode || this.referenceMode();
    this.thumbnails('refList',refs);
    this.controls();
  }
  thumbnails(id,refs) {
    const target=this.get(id);
    target.replaceChildren();
    for (const [i,ref] of refs.entries()) {
      const chip=document.createElement('span'),img=document.createElement('img');
      img.alt='';
      chip.title=ref.note || illustrationText(ref.role);
      chip.append(img,(i+1)+' · '+illustrationText(ref.role));
      target.append(chip);
      lensIllustrationReferences.read(ref.id).then(url=>{
        if (chip.isConnected) img.src=url;
      }).catch(()=>{
        chip.className='error';
        chip.replaceChildren(illustrationText('Missing · {role}',{role:illustrationText(ref.role)}));
      });
    }
  }
  async pickReferences() {
    const refs=this.editing ? this.edit.references : this.references;
    try {
      const result=await lensIllustrationReferences.pick(refs,{avatars:this.chat ? lensIllustrationPrompt.avatars : null});
      if (!this.dialog.open || !result) return;
      this.status();
      if (this.editing) {
        this.edit.references=result;
        this.thumbnails('presetList',result);
      } else {
        this.presetRefs=false;
        this.setReferences(result,refs.length ? this.get('referenceMode').value : null);
      }
    } catch (e) { this.status(e.message || illustrationText('Could not open references.'),true); }
  }

  controls() {
    if (this.managing) return;
    const {get,direct,routes}=this;
    const writer=routes.promptTarget, image=routes.imageTarget;
    get('describe').setAttribute('aria-pressed',String(!direct));
    get('manual').setAttribute('aria-pressed',String(!!direct));
    get('instructions').hidden=!!direct;
    get('exact').hidden=!direct;
    get('editSaved').hidden=!get('saved').value;
    get('editStyle').textContent=get('style').value===lensIllustrationPrompt.automatic.id ? illustrationText('+ New') : illustrationText('Edit');
    get('rewrite').hidden=!direct || !this.written;
    const describing=!direct && this.row && this.appearance?.pending.length;
    const editing=!!this.appearance?.editing && !direct;
    for (const id of ['manual','editStyle','contextSize']) get(id).disabled=editing;
    get('generate').textContent=describing ? illustrationText('Describe appearance') :
      (direct ? this.renderFailed : this.writeFailed) ? illustrationText('Retry') :
      direct ? illustrationText('Generate image') : illustrationText('Write prompt');
    get('generate').disabled=editing || (!direct && this.row && this.appearance?.loading) ||
      (!describing && (!image?.model || (direct ? !get('prompt').value.trim() : !writer?.model)));
    get('regenerate').disabled=!image?.model;
    get('setup').hidden=!!image?.model && (direct || !!writer?.model);
    const missing=[!direct && !writer?.model && illustrationText('Image prompt'), !image?.model && illustrationText('Image generation')].filter(Boolean);
    get('setup').textContent=illustrationText('Set up {roles} in Models',{roles:missing.join(illustrationText(' and '))});
    const host=p=>new URL(p.url).host;
    const mode=get('referenceMode').value, refs=this.references.length;
    // Capability hints are fallible. Keep the chosen destinations intact
    // even if switching models makes one of them appear incompatible.
    get('unsupported').hidden=!refs || !((!direct && mode!=='image' && lensCapabilities.vision(writer)===false) ||
      (mode!=='writer' && lensCapabilities.vision(image,true)===false));
    get('refRouting').hidden=!refs || !!direct;
    get('manualRouting').hidden=!refs || !direct;
    get('sendRefs').checked=mode!=='writer';
    get('refNote').textContent=refs && direct ? (mode==='writer' ? illustrationText('Only the prompt goes to the image model.') :
      illustrationText('Refer to the images by number in your prompt. Reference notes are for the writer only.')) : '';
    get('pickRefs').textContent=refs ? illustrationText('Edit') : illustrationText('+ Add');
    get('route').textContent=describing ? illustrationText('Character appearance')+' → '+host(routes.chatTarget) : [
      !direct && writer?.model && (this.row ? illustrationText('Scene and instructions') : illustrationText('Description'))+(refs && mode!=='image'?illustrationText(' + images'):'')+' → '+host(writer),
      image?.model && illustrationText('Prompt')+(refs && mode!=='writer'?illustrationText(' + images'):'')+' → '+host(image)
    ].filter(Boolean).join('  ·  ');
    get('route').title=describing ? routes.chatTarget.model : [!direct && writer?.model,image?.model].filter(Boolean).join(' → ');
    const again=this.item?.references?.length && this.item.referenceMode!=='writer';
    get('model').textContent=image?.model ? illustrationText(again?'Regenerate with references':'Regenerate')+' · '+image.model+' · '+host(image) : illustrationText('Choose an image model in Lens Settings.');
  }

  screen(id,title) {
    this.editing=id==='editor';
    this.viewing=id==='viewer';
    for (const name of ['compose','editor','viewer']) this.get(name).hidden=id!==name;
    this.get('title').textContent=title;
    this.get('back').hidden=!this.editing || !!this.managing;
    this.get('content').scrollTop=0;
    this.status();
    this.controls();
  }
  form() {
    this.screen('compose',this.previousPrompt && !this.direct ? illustrationText('Reinterpret') : this.row ? illustrationText('Illustrate') : illustrationText('Create image'));
    if (!this.direct) this.sceneDetails();
    this.get('request').placeholder=this.row ? illustrationText('Optional. What should the image focus on?') : illustrationText('Describe the image you want to create…');
  }
  editPreset(direct,newItem=false) {
    const {get,library}=this;
    const preset=newItem ? null : library.get(get(direct ? 'saved':'style').value);
    const current=direct && get('referenceMode').value==='writer' ? [] : this.references;
    this.edit={direct,id:preset?.id,references:preset?.references || (newItem && !this.managing ? current : [])};
    this.screen('editor',direct ? illustrationText('Image prompt preset') : illustrationText('Art direction'));
    get('name').value=preset?.name || '';
    get('template').value=preset?.prompt || (direct ? get('prompt').value : '');
    get('kind').textContent=direct ? illustrationText('This prompt goes directly to the image model.') :
      illustrationText('Describe how you want the images to look. The writer also gets the scene and your request.');
    get('copyPreset').hidden=get('removePreset').hidden=!preset;
    this.thumbnails('presetList',this.edit.references);
    get('name').focus();
  }
  savePreset(action) {
    const {direct,id,references}=this.edit;
    const {get,library}=this;
    const remove=action==='removePreset';
    if (remove && !this.confirm(action)) return;
    this.work(illustrationText('Saving preset…'),async signal=>{
      let item;
      if (remove) await library.update(library.get(id));
      else item=await library.save(action==='copyPreset' ? null : id,get('name').value,get('template').value,direct,references);
      if (signal.aborted) return;
      if (this.managing) {
        this.managing(item?.id);
        this.dialog.close();
        return;
      }
      this.options(direct ? null : item?.id,direct ? item?.id : null);
      if (direct && item) get('prompt').value=item.prompt;
      this.presetRefs=!!item?.references?.length;
      this.setReferences(item?.references || [],direct ? 'image' : this.references.length && get('referenceMode').value);
      this.remember();
      this.form();
      this.status(remove ? illustrationText('Preset removed.') : illustrationText('Preset saved on this device.'));
    });
  }
  confirm(action) {
    if (this.pending===action) { this.pending=null; return true; }
    this.pending=action;
    this.status(illustrationText('Click again to confirm. This cannot be undone.'),true);
    return false;
  }
  stop() {
    this.job?.abort();
  }
  close() {
    this.stop();
    this.dialog.close();
  }
  async work(text,fn) {
    if (this.job) return;
    const {get}=this;
    const controller=this.job=new AbortController();
    get('content').inert=true;
    lensFeedback.busy(get('status'),true);
    get('stop').hidden=false;
    get('back').disabled=true;
    this.status(text);
    try {
      const result=await fn(controller.signal);
      if (get('status').textContent===text) this.status();
      if (!controller.signal.aborted) return result;
    } catch (e) {
      if (!controller.signal.aborted) this.status(typeof e==='string' ? e : e.message || illustrationText('Image request failed.'),true);
    } finally {
      if (controller.signal.aborted) this.status(illustrationText('Canceled.'));
      // Do not make a second billable call when only a local save failed.
      get('content').inert=!!this.unsaved;
      lensFeedback.busy(get('status'),false);
      get('stop').hidden=true;
      get('back').disabled=false;
      this.job=null;
    }
  }

  async run(prior=null) {
    const {get,chat,row,routes,selection,references,previousPrompt}=this;
    const direct=this.direct || !!prior;
    if (!direct && row && this.appearance?.pending.length) return this.appearance.generate();
    const spec={chat,row:prior ? null : row,selected:prior ? null : this.selected,selection,previousPrompt,
      request:get('request').value.trim(),subject:get('subject').value,
      aspect:prior?.aspect || get('aspect').value,preset:this.library.get(get('style').value),
      references:prior ? prior.references || [] : references, referenceMode:prior?.referenceMode || get('referenceMode').value};
    const busy=direct ? illustrationText('Creating image…') : illustrationText('Writing image prompt…');
    get('generate').textContent=busy;
    get('generate').disabled=true;
    const draftReady=await this.work(busy,async signal=>{
      if (!direct) {
        if (spec.row && !this.scenePreview) throw new Error(illustrationText('Context changed. Try again.'));
        spec.contextSize=Number(get('contextSize').value);
        spec.scenePreview=this.scenePreview;
        if (row) await this.appearance.apply(spec,signal);
        spec.settings=await lensIllustrationSettings.load(chat);
        const prompt=await lensIllustrationPrompt.write(spec,routes.promptTarget,signal);
        if (signal.aborted) return;
        // Freeze the destination the user accepted, even when it came
        // from the capability hint. A model change must not add recipients.
        if (references.length && !this.original) {
          this.referencePreference=spec.referenceMode;
          this.remember();
        }
        this.source={subject:spec.subject,request:spec.request,style:spec.preset.name,styleId:spec.preset.id,selection};
        get('prompt').value=prompt;
        get('saved').value='';
        this.written=this.direct=true;
        this.writeFailed=this.renderFailed=false;
        this.form();
        return true;
      }
      const prompt=prior?.prompt || get('prompt').value.trim();
      this.storageEpoch=await this.store.call('epoch');
      if (signal.aborted) return;
      const anchor=prior?.anchor ?? this.editAnchor ?? await lensIllustrationPrompt.anchor(spec.row);
      const sources=prior ? prior.sources : spec.selected ?
        await Promise.all(spec.selected.map(lensIllustrationPrompt.anchor)) : this.original?.sources;
      const image=await lensIllustrationPrompt.generate({...spec,prompt},routes.imageTarget,signal);
      if (signal.aborted) return;
      const source=prior || this.source;
      const data={id:crypto.randomUUID(),image,anchor,sources,prompt,model:routes.imageTarget.model,
        subject:source?.subject || '',request:source?.request || '',style:source?.style || '',
        styleId:source?.styleId || '',selection:source?.selection || selection || '',aspect:spec.aspect,
        references:spec.references,referenceMode:spec.referenceMode};
      this.unsaved=data;
      await this.persist(signal);
    });
    if (!prior && !this.unsaved && !this.viewing && get('status').classList.contains('error')) {
      if (direct) this.renderFailed=true;
      else {
        this.writeFailed=true;
        this.sceneDetails();
      }
    }
    this.controls();
    // Focus only after work() has lifted the inert state of the editor.
    if (draftReady && this.dialog.open) get('prompt').focus();
  }
  async persist(signal) {
    this.status(illustrationText('Saving illustration…'));
    const data=this.unsaved;
    try {
      const item=await this.store.save(data,this.storageEpoch);
      this.unsaved=null;
      if (signal.aborted) return;
      this.get('retrySave').hidden=true;
      this.view(item,true,data.image);
    } catch {
      this.get('retrySave').hidden=false;
      throw new Error(illustrationText('Image created but not saved. Retry saving before closing this window.'));
    }
  }

  syncChoice() {
    if (!this.viewing || !this.item) return;
    const {get,store}=this;
    const list=this.list();
    const index=list.findIndex(i=>i.id===this.item.id);
    if (index<0) return;
    const item=this.item=list[index];
    const hidden=item.anchor && !store.items.some(i=>i.anchor===item.anchor && i.active);
    get('activate').hidden=!item.anchor || item.active;
    get('activate').textContent=hidden ? illustrationText('Show in chat') : illustrationText('Set as active');
    get('hide').hidden=!item.active;
    get('previous').hidden=get('next').hidden=list.length<2;
    get('count').textContent=list.length>1 ? (index+1)+' / '+list.length : '';
    get('caption').textContent=[item.active ? illustrationText('Active') : hidden ? illustrationText('Hidden') : '',item.styleId==='automatic' ? illustrationText('Automatic') : item.style,item.model].filter(Boolean).join(' · ');
  }
  async view(item,group,src) {
    const {get,store}=this;
    this.item=item;
    this.group=group;
    this.screen('viewer',illustrationText('Illustration'));
    this.syncChoice();
    get('original').textContent=item.prompt;
    get('details').open=get('moreActions').open=false;
    get('result').removeAttribute('src');
    try {
      const url=src || await store.read(item.id);
      if (this.item?.id===item.id && this.dialog.open && this.viewing) get('result').src=url;
    } catch { if (this.item?.id===item.id) this.status(illustrationText('Image unavailable. Reopen Saved images.'),true); }
  }
  list() { return this.store.items.filter(i=>!this.group || i.anchor===this.item.anchor); }

  // Reopen the exact variant, even from the all-images gallery. Never borrow
  // a different message as the source when the original has been edited.
  revise(item,reinterpret) {
    this.work(illustrationText('Opening illustration…'),async signal=>{
      let row=null;
      if (item.anchor) {
        const candidate=lensHistory.list().find(r=>r.id===item.anchor.split(':')[0]);
        if (candidate && !lensHistory.hidden(candidate.id) && await lensIllustrationPrompt.anchor(candidate)===item.anchor) row=candidate;
        if (!row && reinterpret) throw new Error(illustrationText('Open the original message variant to reinterpret it.'));
      }
      const selected=reinterpret ? await lensIllustrationPrompt.restore(this.chat,item,signal) : null;
      if (signal.aborted) return;
      const {get}=this;
      this.row=row;
      this.selected=selected;
      this.original=item;
      this.selection=item.selection || '';
      this.excerpt();
      this.previousPrompt=reinterpret ? item.prompt : null;
      this.editAnchor=item.anchor;
      this.source=item;
      this.written=this.renderFailed=this.writeFailed=false;
      this.direct=!reinterpret;
      get('request').value=item.request || '';
      get('prompt').value=item.prompt;
      get('subject').value=item.subject || 'scene';
      get('saved').value='';
      get('aspect').value=item.aspect;
      const preset=this.library.get(item.styleId) || this.library.options(false).find(p=>p.name===item.style);
      get('style').value=preset?.id || lensIllustrationPrompt.automatic.id;
      this.setReferences(item.references || [],item.referenceMode || null);
      this.form();
      if (reinterpret) this.status(illustrationText('The writer will use the previous prompt to compose a different version.'));
      get(reinterpret ? 'request':'prompt').focus();
    });
  }

  action(action) {
    const {get,item}=this;
    if (action==='close') return this.close();
    if (action==='stop') return this.stop();
    if (this.job) return;
    if (action!==this.pending) this.pending=null;
    if (action==='setup') return lensAdvanced.settings('models');
    if (action==='back' || action==='cancelPreset') return this.managing ? this.close() : this.form();
    if (action==='editStyle') return this.editPreset(false,get('style').value===lensIllustrationPrompt.automatic.id);
    if (action==='editSaved' || action==='savePrompt') return this.editPreset(true,action==='savePrompt');
    if (action==='pickRefs' || action==='presetRefs') return this.pickReferences();
    if (['savePreset','copyPreset','removePreset'].includes(action)) return this.savePreset(action);
    if (action==='rewrite') {
      this.previousPrompt=get('prompt').value.trim();
      this.direct=false;
      this.form();
      get('request').focus();
      return;
    }
    if (action==='describe' || action==='manual') {
      // Edit prompt can open an old image without its source messages.
      // Restore and display the exact selection before offering to write.
      if (action==='describe' && this.original?.sources && !this.selected) {
        return this.work(illustrationText('Opening illustration…'),async signal=>{
          const sources=await lensIllustrationPrompt.restore(this.chat,this.original,signal);
          if (signal.aborted) return;
          this.selected=sources;
          this.row=sources.at(-1);
          this.direct=false;
          this.excerpt();
          this.form();
        });
      }
      this.direct=action==='manual';
      this.form();
      return;
    }
    if (action==='retrySave') return this.work(illustrationText('Saving illustration…'),signal=>this.persist(signal));
    if (action==='generate') return this.run();
    if (action==='regenerate') return this.run(item);
    if (action==='download') return this.work(illustrationText('Exporting…'),()=>this.store.export(item.id));
    if (action==='editPrompt' || action==='reinterpret') return this.revise(item,action==='reinterpret');
    if (action==='activate' || action==='hide') {
      return this.work(illustrationText('Updating…'),async()=>{
        await this.store.choose(item.id,action==='hide');
        this.status(action==='hide' ? illustrationText('Hidden. Restore from + → Saved images.') : illustrationText('Active version saved.'));
      });
    }
    if (action==='addLibrary') {
      get('moreActions').open=false;
      return this.work(illustrationText('Opening reference…'),async signal=>{
        const image=await this.store.read(item.id);
        if (signal.aborted) return;
        const added=await lensIllustrationReferences.add(image,item.style && item.style!=='Automatic' ? item.style : illustrationText('Illustration'));
        if (added) this.status(illustrationText('Saved to the Reference Library.'));
      });
    }
    const list=this.list(), index=list.findIndex(i=>i.id===item.id);
    if (action==='previous' || action==='next') {
      this.view(list[(index+(action==='next'?1:-1)+list.length)%list.length],this.group);
    } else if (action==='delete' && this.confirm(action)) {
      this.work(illustrationText('Deleting…'),async signal=>{
        await this.store.remove(item.id);
        if (signal.aborted) return;
        const remaining=this.list();
        if (remaining.length) this.view(remaining[Math.max(0,index-1)],this.group);
        else this.close();
      });
    }
  }
}

LensIllustrationUI.template=`
<style>
  * { box-sizing:border-box }
  [hidden] { display:none !important }
  dialog { --line:var(--lens-line,#ffffff24); --accent:var(--lens-accent,#d5bcff); --muted:var(--lens-muted,#bcbec9);
    --field:var(--lens-field,#25262c); color-scheme:dark; color:var(--lens-text,#f4f3fa); background:var(--lens-surface,#303137);
    width:min(484px,100vw - 24px); max-width:none; padding:0; max-height:calc(100dvh - 26px); margin:auto;
    border-radius:20px; border:1px solid var(--line); font:14px/1.45 system-ui,sans-serif;
    box-shadow:0 20px 80px #0006; overflow:hidden; text-align:left }
  dialog[open] { display:flex; flex-direction:column }
  dialog:has(#viewer:not([hidden])) { width:min(710px,100vw - 24px) }
  dialog::backdrop { background:#08090da8 }
  #content { min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin }
  section { padding:18px 22px 20px }
  :is(header,footer,.row) { display:flex; align-items:center; gap:9px; min-width:0 }
  header { padding:13px 18px 13px 22px; border-bottom:1px solid var(--line) }
  #title { font-weight:620; font-size:17px; flex:1 }
  header svg { color:var(--accent); width:21px; height:21px; fill:none; stroke:currentColor; stroke-width:1.75; stroke-linejoin:round; stroke-linecap:round }
  footer { margin-top:17px; flex-wrap:wrap; justify-content:flex-end }
  button,select,input,textarea { font:inherit; border:1px solid transparent; background:var(--field); color:inherit; border-radius:10px; min-width:0 }
  input:not([type=checkbox]),textarea,select { width:100%; padding:9px 10px; border-color:var(--line); font-size:13px }
  textarea { display:block; line-height:1.55; resize:vertical; min-height:86px; max-height:48dvh }
  button,select,summary { cursor:pointer }
  select { height:37px; text-overflow:ellipsis }
  .row button { flex-shrink:0 }
  #saved { flex:1 }
  button { padding:8px 12px; font-size:13px; font-weight:550 }
  button:hover { background:#ffffff19 }
  button:disabled { opacity:.48; cursor:default }
  button:focus-visible,select:focus-visible,textarea:focus,input:focus { outline:2px solid var(--accent); outline-offset:1px }
  button.accent { background:var(--accent); color:#252331; min-width:104px }
  button.accent:hover { filter:brightness(1.07) }
  .ghost { color:var(--muted); background:none; padding-inline:8px }
  button.icon { width:32px; height:32px; padding:0; font-size:20px; line-height:1 }
  .modes { background:var(--field); border-radius:11px; padding:3px; margin-bottom:16px }
  .modes button { flex:1; padding:6px; background:none; color:var(--muted); border-radius:8px }
  .modes button[aria-pressed=true] { color:inherit; background:var(--lens-raised,#ffffff14); box-shadow:0 1px 5px #0002 }
  .label { font-weight:550; display:block; margin-bottom:7px; font-size:13px }
  .grid { display:grid; grid-template-columns:2fr 3fr; gap:13px }
  .grid > * { min-width:0 }
  .spaced { margin-top:15px }
  p,summary,#count { margin:7px 0 0; font-size:12px; color:var(--muted); overflow-wrap:anywhere }
  p:empty { display:none }
  #excerpt,#messages { padding-inline-start:12px; border-inline-start:2px solid var(--accent); margin:0 0 15px;
    font-size:13px; color:var(--muted) }
  #excerpt,#excerpts p { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden }
  #total { font-size:13px; color:inherit; margin:0 }
  #excerpts { max-height:23dvh; overflow:auto; overscroll-behavior:contain }
  #excerpts p { margin:9px 0; font-size:13px }
  #excerpts p:last-child { color:var(--lens-text,#f4f3fa) }
  #sceneDetails { margin:0 0 14px; padding:0 0 11px; border-bottom:1px solid var(--line) }
  #sceneDetails select { height:32px; padding-block:4px }
  #sceneDetails summary { margin-top:8px }
  #cards { font-size:12px; color:var(--muted); overflow-wrap:anywhere }
  #cards label { flex:1; display:flex; align-items:center; gap:7px; min-width:90px; cursor:pointer; font-size:13px; color:var(--lens-text,#f4f3fa) }
  #cards input { accent-color:var(--accent); margin:0 }
  .look { background:var(--field); border-radius:11px; margin-top:8px; padding:7px 10px 10px }
  .look .row { flex-wrap:wrap; gap:5px }
  .look button { padding:5px; font-size:12px }
  .look button.ghost { color:var(--accent) }
  .look p { margin-top:4px; white-space:pre-wrap }
  .lookText { max-height:18dvh; overflow:auto }
  .look textarea { margin-block:8px }
  .lookActions { justify-content:flex-end }
  .between { justify-content:space-between; font-size:13px; font-weight:550; gap:6px }
  .between select { width:auto; font-weight:400; max-width:64% }
  #pickRefs,#presetRefs { color:var(--accent); background:color-mix(in srgb,var(--accent) 9%,transparent) }
  .refs { display:flex; gap:6px; flex-wrap:wrap }
  .refs:not(:empty) { margin:9px 0 }
  .refs span { display:flex; align-items:center; gap:6px; border-radius:10px; background:var(--field); padding:4px 9px 4px 4px; font-size:12px }
  .refs img { width:36px; height:36px; object-fit:cover; border-radius:7px }
  #refRouting { color:var(--muted); font-weight:400 }
  #manualRouting { color:var(--muted); font-size:13px; cursor:pointer }
  #sendRefs { margin:0; accent-color:var(--accent) }
  #setup { width:100%; background:color-mix(in srgb,var(--accent) 9%,transparent); color:var(--accent); margin-top:12px }
  #route { flex:0 0 100%; margin:0 0 6px; text-align:left }
  #prompt,#template { min-height:155px }
  #result { width:100%; display:block; object-fit:contain; max-height:50dvh; border-radius:12px }
  #result:not([src]) { min-height:160px; background:var(--field) }
  @media(prefers-reduced-motion:no-preference) {
    #result[src], #exact:not([hidden]), #instructions:not([hidden]), #editor:not([hidden]) { animation:lens-fade .14s ease-out }
    #moreActions[open] div { animation:lens-appear .14s ease-out }
  }
  #caption { flex:1; margin:0 }
  #original { white-space:pre-wrap; max-height:22dvh; overflow:auto }
  #moreActions { margin-right:auto; position:relative }
  #moreActions summary { list-style:none; margin:0; background:var(--field); border-radius:10px; padding:8px 12px; font-size:13px }
  #moreActions summary::-webkit-details-marker { display:none }
  #moreActions[open] div { position:absolute; bottom:calc(100% + 5px); width:195px; background:var(--field); border:1px solid var(--line); border-radius:12px; padding:5px; box-shadow:0 4px 20px #0005 }
  #moreActions button { display:block; text-align:left; width:100% }
  #model { text-align:right }
  #notice { padding:10px 22px 14px; border-top:1px solid var(--line); gap:8px }
  #notice:has(#status:empty):has(#retrySave[hidden]) { display:none }
  #status { flex:1; margin:0 }
  .error,#delete,#removePreset { color:#ffb5bd }
  #delete,#removePreset { margin-right:auto }
  @media(pointer:coarse),(max-width:440px) {
    button,button.icon,select { min-height:44px }
    button.icon { min-width:44px }
    input:not([type=checkbox]),textarea,select { font-size:16px }
    #total { line-height:44px }
    #moreActions summary { padding-block:12px }
  }
  @media(max-width:440px) {
    dialog,dialog:has(#viewer:not([hidden])) { width:100vw; height:100dvh; max-height:100dvh; border-radius:0; border:0;
      padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left) }
    #content { flex:1 }
    #content > section:not([hidden]) { min-height:100%; display:flex; flex-direction:column }
    #compose footer { margin-top:auto }
    #route { max-height:12dvh; overflow:auto; margin:0 }
    #content > section > * { flex:none }
    section { padding:14px }
    header { padding:10px 14px }
    .grid,.row,footer { gap:6px }
    button { padding:8px }
    select { padding:8px 5px }
    #notice { padding:9px 12px 12px }
    #viewer footer { display:grid; grid-template-columns:1fr 1fr }
    #moreActions { grid-column:1; grid-row:1 }
    #moreActions+button:not([hidden]),#hide:not([hidden]) { grid-column:2; grid-row:1 }
    #regenerate { grid-column:1/-1 }
    #refRouting { flex-wrap:wrap }
    #refRouting select { flex:1; min-width:min(175px,100%); max-width:100% }
  }
  @media(max-width:350px) {
    .grid { grid-template-columns:1fr }
  }
  @media(max-width:360px) {
    #exact .row { flex-wrap:wrap }
    #saved { flex:1 0 100% }
  }
  @media(max-width:440px) and (min-height:420px) {
    #content { scroll-padding-bottom:calc(80px + 12dvh) }
    #compose footer { position:sticky; bottom:0; margin-bottom:-14px; padding:10px 0 14px;
      border-top:1px solid var(--line); background:var(--lens-surface,#303137) }
  }
</style>
<dialog aria-labelledby="title">
  <header>
    <button class="icon ghost" id="back" aria-label="Back" hidden>‹</button>
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m3 17 5-5 4 4 4-5 5 6"/><circle cx="9" cy="9" r="1"/></svg>
    <span id="title">Illustrate</span><button class="icon ghost" id="close" aria-label="Close">×</button>
  </header>
  <div id="content">
    <section id="compose">
      <p id="excerpt" dir="auto"></p>
      <details id="messages" hidden><summary id="total"></summary><div id="excerpts"></div></details>
      <div class="row modes"><button id="describe">Describe</button><button id="manual">Prompt</button></div>
      <div id="instructions">
        <div id="sceneDetails" hidden>
          <label class="row between"><span id="contextCount"></span>
            <select id="contextSize" aria-label="Previous messages">
              <option value="0">Selected only</option><option value="3">Up to 3 earlier</option>
              <option value="5" selected>Up to 5 earlier</option><option value="10">Up to 10 earlier</option>
            </select>
          </label>
          <details>
            <summary id="cardNames"></summary>
            <p>Only checked visual descriptions go to the prompt writer.</p>
            <div id="cards"></div>
          </details>
        </div>
        <label for="request" class="label">What would you like to see?</label>
        <textarea id="request" maxlength="4000" rows="3" dir="auto"></textarea>
        <div class="grid spaced">
          <label><span class="label">Subject</span>
            <select id="subject"><option value="scene">Scene</option><option value="character">Character</option>
            <option value="object">Object</option><option value="location">Location</option><option value="pov">First person</option></select>
          </label>
          <div><label class="label" for="style">Art direction</label>
            <div class="row"><select id="style"></select><button id="editStyle">+ New</button></div>
          </div>
        </div>
      </div>
      <div id="exact" hidden>
        <div class="row"><select aria-label="Saved prompts" id="saved"></select><button id="editSaved">Edit</button><button id="savePrompt">Save preset</button></div>
        <label for="prompt" class="label spaced">Image prompt</label>
        <textarea id="prompt" maxlength="16000" dir="auto" rows="7" placeholder="Enter the exact prompt for the image model…"></textarea>
        <p>The image model receives the exact prompt. Chat history stays out of the image request.</p>
      </div>
      <div class="row between spaced">References<button id="pickRefs">+ Add</button></div>
      <div id="refList" class="refs"></div>
      <label class="row between" id="refRouting" hidden>Send images to
        <select id="referenceMode"><option value="image">Image model</option><option value="both">Both models</option><option value="writer">Prompt writer only</option></select>
      </label>
      <label class="row" id="manualRouting" hidden><input type="checkbox" id="sendRefs">Send references to the image model</label>
      <p id="refNote"></p>
      <p class="error" id="unsupported" hidden>A selected model may not support images. Check reference destinations.</p>
      <label class="row between spaced">Aspect ratio
        <select id="aspect" style="width:49%"><option value="auto">Auto</option><option value="landscape">Landscape</option>
        <option value="portrait">Portrait</option><option value="square">Square</option></select>
      </label>
      <button id="setup" hidden></button>
      <footer>
        <p id="route"></p>
        <button id="rewrite" hidden>Rewrite prompt</button>
        <button class="accent" id="generate" aria-describedby="route">Write prompt</button>
      </footer>
    </section>
    <section id="editor" hidden>
      <label for="name" class="label">Name</label>
      <input id="name" type="text" maxlength="64" autocomplete="off" dir="auto">
      <label for="template" class="label spaced">Preset prompt</label>
      <textarea id="template" dir="auto" rows="9" maxlength="16000"></textarea>
        <div class="row between spaced">References<button id="presetRefs">Choose</button></div>
        <div id="presetList" class="refs"></div>
      <p id="kind"></p><p>Saved presets are available in all chats on this device.</p>
      <footer><button id="removePreset" class="ghost">Delete preset</button>
        <button id="cancelPreset" class="ghost">Cancel</button><button id="copyPreset">Save as new</button>
        <button id="savePreset" class="accent">Save</button></footer>
    </section>
    <section id="viewer" hidden>
      <img alt="Generated illustration" id="result">
      <div class="row spaced"><p id="caption"></p><button class="icon" aria-label="Previous image" id="previous">‹</button>
        <span id="count"></span><button class="icon" aria-label="Next image" id="next">›</button></div>
      <details id="details"><summary>Image prompt</summary><p dir="auto" id="original"></p></details>
      <footer>
        <details id="moreActions"><summary aria-label="More image actions">•••</summary>
          <div><button id="addLibrary">Save to library</button><button id="download">Download</button>
          <button id="delete">Delete</button></div>
        </details>
        <button id="activate">Set as active</button><button id="hide">Hide from chat</button>
        <button id="editPrompt">Edit prompt</button><button id="reinterpret">Reinterpret</button>
        <button class="accent" id="regenerate">Regenerate</button>
      </footer>
      <p id="model"></p>
    </section>
  </div>
  <div class="row" id="notice"><p role="status" id="status"></p><button id="retrySave" hidden>Retry saving</button><button id="stop" hidden>Stop</button></div>
</dialog>`;
