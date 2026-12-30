// Inputs stay inside the current chat. Only edited or generated visual text
// crosses the boundary to the prompt writer and the account's SQLite cache.
const lensIllustrationAppearance=(()=>{
  const t=typeof lensT==='function' ? lensT : (text=>text);
  const defaultInstructions=`Write a visual description of the character based on their established physical appearance and anatomical proportions. Omit personality traits, biography, behavioral instructions and
other non-visual information. Return single paragraph of plain text without headings and lists. If there are several characters, write a visual description of each as single separate paragraph.`;
  const changed=()=>new Error(t('Scene details changed. Review them and try again.'));
  const invalid=()=>new Error(t('Could not separate the visual descriptions. Try again or describe one profile at a time.'));
  const input=(...items)=>items.find(s=>typeof s==='string' && s.trim() &&
    !/^\[?(?:hidden|redacted|private|undefined|null)\]?$/i.test(s.trim()))?.trim();
  const key=({role,id})=>({role,id});
  const identity=card=>card.role+':'+card.id;
  const prepareCharacter=Symbol('prepare character');
  const present=profile=>profile && !profile.is_deleted && !profile.deleted;
  const persona=(info,id)=>info.personas?.find?.(p=>String(p?.id)===id) ??
    (String(info.chat.persona?.id)===id ? info.chat.persona : null);
  const isDefault=p=>p?.is_default===true || p?.id==='profile';
  const missingPersona=()=>new Error(t('No saved appearance for this persona. Add a description manually.'));

  // Return a capability for the character. Janitor only prepares the actual
  // request after the user checks the character and clicks Describe.
  function source(chat,card,target) {
    const store=lensModelRoutes.chatStoreFor?.(chat);
    const info=store?.chatInfo;
    if (String(info?.chat?.id)!==chat || !card.id) return;
    const {role,id}=card;
    if (role==='character') {
      const p=info.character ?? info.chat.character;
      if (!present(p) || String(p.id ?? info.chat.character_id ?? info.chat.characterId)!==id ||
          p.allow_proxy===false || p.allow_proxies===false || p.allowProxy===false ||
          p.is_proxy_allowed===false || p.proxy_allowed===false) return;
      return lensAppearanceRequest.supported(store,target) ? prepareCharacter : undefined;
    }
    const match=p=>String(p?.id)===id;
    const p=persona(info,id);
    if (!present(p)) return;
    // The profile is authoritative for the default persona. The copy
    // inside an old chat can still have its pre-edit appearance.
    const owner=store.userStore?.profile;
    if (isDefault(p) && info.chat.user_id!=null) {
      if (!owner?.id || String(owner.id)!==String(info.chat.user_id)) return;
      return input(owner.profile);
    }
    const full=store.userPersonaStore?.personas?.find?.(match);
    if (full && !present(full)) return;
    const active=match(store.activePersona) ? store.activePersona : null;
    if (full) return input(full.appearance,full.description);
    return input(active?.appearance,p.appearance,p.description);
  }

  // Regenerate may follow a profile edit in another tab. Refresh just
  // this source without replacing Janitor's settings or the saved visual.
  async function refreshPersona(chat,card,target) {
    const store=lensModelRoutes.chatStoreFor(chat);
    const info=store?.chatInfo;
    if (String(info?.chat?.id)!==chat) throw changed();
    const p=persona(info,card.id);
    if (!present(p)) throw changed();
    const owner=store.userStore?.profile;
    const profile=store.userStore?.endpoints?.api?.profile;
    const list=store.userPersonaStore;
    const failed=()=>new Error(t('Could not refresh this persona. Reopen the chat and try again.'));
    if (isDefault(p) && typeof profile?.my==='function') {
      const ownerId=owner?.id;
      if (!ownerId || String(ownerId)!==String(info.chat.user_id)) throw changed();
      let updated;
      try { updated=await profile.my(undefined,{cached:false,expectedAuthUserId:ownerId}); }
      catch { throw failed(); }
      if (updated?.id!==ownerId || store.userStore.profile?.id!==ownerId ||
          !isDefault(persona(store.chatInfo,card.id))) throw changed();
      return input(updated.profile);
    }
    if (!isDefault(p) && typeof list?.getPersonas==='function') {
      try { await list.getPersonas({silent:true}); } catch { throw failed(); }
    }
    return source(chat,card,target);
  }

  const cached=async (cards,after)=>{
    if (!cards.length) return [];
    const data=cards.map((card,i)=>after ? {...key(card),before:card.saved ?? null,text:after[i]} : key(card));
    const result=await lensWebInvoke('illustration_library',{action:after?'saveAppearance':'readAppearance',data});
    if (!Array.isArray(result) || result.length!==cards.length ||
        result.some(x=>x!==null && typeof x!=='string')) throw new Error(t('Could not access the reference library.'));
    return result;
  };

  function split(raw,labels,inputs) {
    const text=lensMemoryArchive.clean(raw).trim();
    const groups=[...text.matchAll(/^\s*(?:\*\*)?\{\{(char|user\d*)\}\}(?:\*\*)?[ \t]*:?[ \t]*(?:\*\*)?/gmi)];
    let parts;
    if (labels.length===1 && !groups.length) parts=[text];
    else {
      if (groups.length!==labels.length || text.slice(0,groups[0].index).trim()) throw invalid();
      const byRole=new Map(groups.map((g,i)=>[g[1].toLowerCase(),text.slice(g.index+g[0].length,groups[i+1]?.index).trim()]));
      parts=labels.map(label=>byRole.get(label));
    }
    if (parts.some((s,i)=>!s || s.length>16000 || s.includes('\0') || /\{\{(?:user\d*|char)\}\}/i.test(s) ||
        inputs.some(raw=>raw.length>200 && s.includes(raw)) ||
        /^(?:(?:api |provider |proxy )?(?:error|ошибка)\s*(?:\d{3})?[:：]|http\s*\d{3}\b|\{"error"|\x60\x60\x60)/i.test(s) ||
        labels[i]!=='char' && /\n\s*\n/.test(s))) throw invalid();
    return parts;
  }

  async function describe(spec,cards,target,signal,regenerate) {
    const {chat,row,selected}=spec;
    const verify=()=>{
      lensIllustrationPrompt.check(chat,row,signal,selected);
      const current=lensIllustrationPrompt.sources(chat,row,selected).cards;
      if (!cards.length || cards.some(c=>!current.some(x=>identity(x)===identity(c) && x.name===c.name))) throw changed();
      return lensIllustrationPrompt.connection(chat,'chatTarget',target);
    };
    verify();
    const {appearanceInstructions}=await lensIllustrationSettings.load(chat);
    verify();
    const refreshing=regenerate && cards.length===1 && cards[0].role==='persona';
    const refreshed=refreshing && await refreshPersona(chat,cards[0],target);
    if (refreshing && !refreshed) throw missingPersona();
    if (refreshing) verify();
    const sources=cards.map(c=>source(chat,c,target));
    if (!refreshing && sources.some(s=>!s)) throw changed();
    const inputs=refreshing ? [refreshed] : [...sources];
    const character=sources.indexOf(prepareCharacter);
    if (character>=0) {
      // Keep the site's preparation stable. Only the chat model needs the user's prompt.
      const result=await lensAppearanceRequest.prepare(lensModelRoutes.chatStoreFor(chat),target,defaultInstructions,signal,verify);
      inputs[character]=input(result);
      if (!inputs[character]) throw changed();
    }
    const check=()=>{
      const route=verify();
      if (cards.some((c,i)=>source(chat,c,target)!==sources[i])) throw changed();
      return route;
    };
    let user=0;
    const labels=cards.map(c=>c.role==='character'?'char':(++user===1?'user':'user'+user));
    const format=cards.length>1 ? '\n\nFor routing, prefix each input’s group of paragraphs with its exact label on a separate line, once per group. Keep the labels in this order: '+labels.map(x=>'{{'+x+'}}:').join(' ') : '';
    const messages=[{role:'system',content:(appearanceInstructions?.trim() || defaultInstructions)+format},
      {role:'user',content:inputs.map((s,i)=>'{{'+labels[i]+'}}: '+s).join('\n\n')}];
    const response=await lensBridge.completion(check(),messages,signal);
    const parts=split(await lensMemorySource.completion(response,t('Describe appearance')),labels,inputs);
    check();
    return parts;
  }
  return {source,cached,describe,defaultInstructions};
})();

// A panel belongs to one exact scene preview. A late cache read cannot
// replace the controls after a new scene or persona has been selected.
class LensAppearancePanel {
  constructor(ui,cards) {
    this.ui=ui;
    this.cards=cards.map(card=>({...card}));
    this.t=typeof lensT==='function' ? lensT : (text=>text);
    this.loading=this.cards.length>0;
    this.render();
    if (this.loading) this.load();
  }
  async load() {
    const {ui}=this;
    try {
      const results=await lensIllustrationAppearance.cached(this.cards);
      this.cards.forEach((card,i)=>{card.saved=results[i];});
    } catch (e) {
      this.failed=true;
      ui.status(typeof e==='string'?e:e.message,true);
    }
    if (ui.appearance!==this || !ui.dialog.open) return;
    this.loading=false;
    this.render();
    ui.controls();
    if (ui.get('cardNames').parentElement.open) this.expand();
  }
  // The persona list is only needed when the user expands this panel.
  async expand() {
    const {ui}=this;
    if (this.loading || this.requested || this.failed || this.editing ||
        !this.cards.some(c=>c.role==='persona' && !c.saved && !this.available(c))) return;
    const personas=lensModelRoutes.chatStoreFor(ui.chat)?.userPersonaStore;
    if (typeof personas?.getPersonas!=='function') return;
    this.requested=this.loading=true;
    this.render();
    ui.controls();
    try { await personas.getPersonas({silent:true}); }
    catch { /* Leave manual input and any existing local descriptions usable. */ }
    if (ui.appearance!==this || !ui.dialog.open) return;
    this.loading=false;
    this.render();
    ui.controls();
  }
  check(signal) {
    const {ui}=this;
    lensIllustrationPrompt.check(ui.chat,ui.row,signal,ui.selected);
    if (ui.appearance!==this || !ui.dialog.open ||
      JSON.stringify(ui.scenePreview.cards)!==JSON.stringify(lensIllustrationPrompt.sources(ui.chat,ui.row,ui.selected).cards))
      throw new Error(this.t('Scene details changed. Review them and try again.'));
  }
  available(card) {
    const {ui}=this;
    return !!(card.id && !this.failed && ui.routes.chatTarget?.model &&
      lensIllustrationAppearance.source(ui.chat,card,ui.routes.chatTarget));
  }
  get pending() {
    return this.cards.filter(c=>c.checked && !c.saved);
  }
  render() {
    const {ui,t}=this;
    const container=ui.get('cards');
    container.replaceChildren();
    if (this.loading) { container.textContent=t('Loading descriptions…'); return; }
    const make=(tag,text,cls='')=>{
      const el=document.createElement(tag);
      el.className=cls;
      if (text) el.textContent=text;
      return el;
    };
    const button=(name,fn)=>{
      const b=make('button',t(name),'ghost');
      b.type='button';
      b.onclick=e=>{if (e.isTrusted && !ui.job) fn();};
      return b;
    };
    const model=ui.routes.chatTarget;
    const hasDescriptions=this.cards.some(c=>c.saved || c.cleared);
    if (model?.model && this.cards.some(c=>this.available(c))) {
      const hint=make('p',t('Describe selected profiles with the chat model. Saved descriptions are shared across chats on this device.'));
      hint.append(' · '+new URL(model.url).host);
      container.append(hint);
    }
    for (const card of this.cards) {
      const group=make('div',null,'look');
      const line=make('div',null,'row');
      const who=t(card.role==='character'?'Character':card.optional?'Current persona':'Persona');
      const label=make('label'), check=make('input');
      check.type='checkbox';
      const text=card.saved;
      card.checked??=!!text && !card.optional;
      check.checked=card.checked;
      const available=this.available(card);
      if (!available && !text) card.checked=check.checked=false;
      check.disabled=!!this.editing || !(available || text);
      check.onchange=()=>{ card.checked=check.checked; ui.controls(); };
      label.append(check,make('span',card.name?who+' · '+card.name:who));
      line.append(label);
      group.append(line);
      if (this.editing===card) {
        const area=make('textarea');
        area.dir='auto';
        area.rows=5;
        area.maxLength=16000;
        area.setAttribute('aria-label',who+' · '+t('Visual description'));
        area.value=this.draft;
        const actions=make('div',null,'row lookActions');
        const cancel=button('Cancel',()=>this.edit(null));
        const save=button('Save',()=>this.save(card,area.value.trim()));
        save.className='accent';
        save.disabled=!area.value.trim();
        area.oninput=()=>{this.draft=area.value;save.disabled=!area.value.trim();};
        if (card.saved) actions.append(button('Clear',()=>this.save(card,null)));
        actions.append(cancel,save);
        group.append(area,actions);
      } else {
        if (text) {
          const preview=make('p',text,'lookText');
          preview.dir='auto';
          group.append(preview);
        } else group.append(make('p',available?t('Check to generate a description.') :
          !model?.model ? t('Chat connection unavailable. Choose a proxy in Lens Settings → Models.') :
          card.role==='character' ? t('Automatic description is unavailable for this character. Add a visual description manually.') :
          t('No saved appearance for this persona. Add a description manually.')));
        if (!this.editing && !this.failed) {
          // A cleared description can be regenerated individually even
          // when its checkbox is off. New scenes still offer one batch action.
          if (text || (hasDescriptions && available)) {
            const regenerate=button('Regenerate',()=>this.generate(card));
            regenerate.disabled=!model?.model || (card.role==='character' && !available);
            line.append(regenerate);
          }
          line.append(button(text?'Edit':'Add manually',()=>this.edit(card,text)));
        }
      }
      container.append(group);
    }
  }
  edit(card,text='') {
    this.editing=card;
    this.draft=text;
    this.render();
    this.ui.controls();
    this.ui.get('cards').querySelector('textarea')?.focus();
  }
  async save(card,value) {
    const {ui,t}=this;
    await ui.work(t('Saving…'),async signal=>{
      this.check(signal);
      await lensIllustrationAppearance.cached([card],[value]);
      if (signal.aborted) return;
      card.checked=!!value && (!card.saved || card.checked);
      card.cleared=value===null;
      card.saved=value;
      this.edit(null);
    });
  }
  async generate(single=null) {
    const {ui,t}=this;
    const cards=single ? [single] : this.pending;
    if (!cards.length || this.editing) return;
    ui.get('cardNames').parentElement.open=true;
    const ready=await ui.work(t('Describing appearance…'),async signal=>{
      this.check(signal);
      const parts=await lensIllustrationAppearance.describe(ui,cards,ui.routes.chatTarget,signal,!!single);
      this.check(signal);
      // Regeneration is a draft until Save. Cancel preserves a manual edit.
      if (single) {
        this.edit(single,parts[0]);
      } else {
        await lensIllustrationAppearance.cached(cards,parts);
        if (signal.aborted) return;
        cards.forEach((c,i)=>{c.saved=parts[i];});
        this.render();
        ui.status(t('Descriptions saved. Review them before writing the prompt.'));
      }
      return true;
    });
    ui.controls();
    if (ready) {
      ui.get('cardNames').scrollIntoView({block:'start'});
      ui.get('cards').querySelector('textarea')?.focus();
    }
  }
  async apply(spec,signal) {
    this.check(signal);
    const chosen=this.cards.filter(c=>c.checked && c.saved);
    if (chosen.length) {
      const text=await lensIllustrationAppearance.cached(chosen);
      this.check(signal);
      if (chosen.some((c,i)=>text[i]!==c.saved))
        throw new Error(this.t('Appearance changed in another tab. Reopen Illustrate.'));
    }
    spec.appearances=chosen.map(({role,id,saved})=>({role,id,description:saved}));
  }
}
