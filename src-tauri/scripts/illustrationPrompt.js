// Context goes only to the prompt writer. References have their own explicit
// destination, independent of attachments, memory and ordinary chat requests.
const lensIllustrationPrompt = (() => {
  const t=typeof lensT==='function' ? lensT : (text=>text);
  const brief=`You are an art director preparing a prompt for an image generation model.

Interpret the user's request within the provided narrative context. Identify the intended subject, moment and underlying tone. Preserve established details and relationships unless the user requests otherwise.

Follow the user's artistic direction and preferences when provided. Use each visual reference according to its assigned purpose. Account for unwanted elements through omission or positive descriptions of suitable alternatives.

Describe the resulting image in clear, concrete visual terms. Include only details that contribute to the intended image.

Return a single self-contained image prompt without commentary.`;
  // Reserve a new ID so edited built-ins from older versions stay editable.
  const automatic={id:'automatic',name:'Automatic',direct:false,prompt:''};
  const preference=id=>'janitor-lens:illustrate:1:'+id;
  function preferences(id) {
    try { return JSON.parse(localStorage.getItem(preference(id))) || {}; } catch { return {}; }
  }
  function remember(id,{style,aspect}) {
    try { localStorage.setItem(preference(id),JSON.stringify({style,aspect})); } catch {}
  }
  function forget(id) {
    try { localStorage.removeItem(preference(id)); } catch {}
  }

  class Library {
    constructor() { this.saved=[]; }
    async update(before=null,after=null) {
      const result=await lensWebInvoke('illustration_presets',{before,after});
      if (!Array.isArray(result)) throw new Error(t('Could not load image presets.'));
      this.saved=result;
    }
    get(id) { return id===automatic.id ? automatic : this.saved.find(s=>s.id===id); }
    options(direct) {
      return [...(direct ? [] : [automatic]),...this.saved.filter(s=>s.direct===direct)];
    }
    async save(id,name,text,direct,references=[]) {
      name=name.trim();
      const prompt=text.trim();
      if (!name || !prompt) throw new Error(t('Give the preset a name and a prompt.'));
      if (this.options(direct).some(s=>s.id!==id && s.name.toLowerCase()===name.toLowerCase()))
        throw new Error(t('Choose a different preset name.'));
      const item={id:id || crypto.randomUUID(),name,prompt,direct,references};
      await this.update(this.get(id),item);
      return item;
    }
  }

  const clip=(s,n)=>s.length<=n ? s : s.slice(0,n).replace(/[\uD800-\uDBFF]$/,'')+'…';
  const clean=s=>lensMemoryArchive.clean(s).trim();
  const anchor=async row=>row ? row.id+':'+await lensTrackers.fingerprint(row) : '';
  const enabled=key=>typeof lensFeatures==='undefined' || lensFeatures.on(key);
  function check(chat,row,signal,selected) {
    if (signal.aborted) throw signal.reason;
    if (!enabled('images')) throw new Error(t('Image generation is disabled in Features.'));
    if (lensAttachmentChat()?.id!==chat) throw new Error(t('Reopen the image editor in this chat.'));
    if (!row && !selected) return;
    const path=lensHistory.list();
    if (!path.includes(row) || lensTrackers.replacing(row))
      throw new Error(t('This message changed. Select the saved reply and open Illustrate again.'));
    if (!selected) return;
    const ids=new Set(selected);
    const ordered=path.filter(r=>ids.has(r));
    const {excluded}=lensContext.read(chat);
    if (row!==selected.at(-1) || selected.length!==ordered.length ||
        ordered.some((r,i)=>r!==selected[i] || excluded.has(r.id) || lensTrackers.replacing(r))) {
      throw new Error(t('A selected message changed or was excluded. Select the messages again.'));
    }
    if (selected.length>8192) throw new Error(t('Choose up to 8,192 messages for one illustration.'));
  }

  // Store just the anchors. Reinterpret can use the exact original selection,
  // but must never fall back to unrelated nearby turns after a swipe or edit.
  async function restore(chat,item,signal) {
    if (!item.sources) return null;
    const path=new Map(lensHistory.list().map(row=>[row.id,row]));
    const selected=item.sources.map(key=>path.get(key.split(':')[0]));
    if (selected.some(r=>!r) || item.anchor!==item.sources.at(-1) ||
        (await Promise.all(selected.map(anchor))).some((key,i)=>key!==item.sources[i])) {
      throw new Error(t('Load the original messages and select the saved replies to reinterpret this image.'));
    }
    check(chat,selected.at(-1),signal,selected);
    return selected;
  }

  async function scene(chat,row,selection,selected) {
    const prefs=lensContext.read(chat);
    lensContext.ensureResolved?.(prefs);
    if (prefs.excluded.has(row.id)) throw new Error(t('Include this message in context before illustrating it, or use Prompt.'));
    const path=lensHistory.list();
    const end=path.indexOf(row);
    if (end<0) throw new Error(t('Select the saved reply first.'));
    const rows=path.slice(0,end+1).filter(r=>!prefs.excluded.has(r.id));
    const tail=rows.slice(-6);
    const turns=selected || tail;
    const tracking=enabled('trackers'), memory=enabled('memory');
    const state={};
    if (tracking) {
      const refs=await Promise.all(tail.map(async r=>({id:r.id,key:await lensTrackers.fingerprint(r)})));
      const snapshots=await lensTrackers.snapshots(chat,refs);
      const settings=lensTrackers.settings();
      for (const f of settings.fields) {
        if (!settings.enabled || !f.enabled || !['datetime','location','participants'].includes(f.id)) continue;
        for (const values of snapshots.slice().reverse()) {
          if (values?.[f.id]!==undefined) { state[f.id]=values[f.id]; break; }
        }
      }
    }
    const names=new Map();
    try {
      for (const r of lensMemorySource.current(chat)?.turns(true) || []) names.set(r.id,r.speaker);
    } catch { /* Optional display names can be unavailable during a page load. */ }
    const describe=r=>({role:r.role,speaker:names.get(r.id),text:clip(clean(r.text),r===row || selected ? 16000 : 1600)});
    const result={scene:state,preceding:turns.slice(0,-1).map(describe),moment:describe(row),focus:selection || undefined};
    // Use only dated, branch-safe scenes that have ended before this moment.
    // The global summary and today's graph may contain future developments.
    const journal=memory && await lensMemoryRecall.load(chat);
    if (journal?.document?.recall && !journal.branch && !journal.document.rollbackPending) {
      const context={participants:state.participants || [],location:state.location,time:state.datetime,
        text:selection || result.moment.text,through:row.id,recentIds:turns.map(r=>r.id)};
      const doc=lensMemoryRecall.scope(journal.document,context,rows,prefs,null);
      const first=selected?.[0] || row;
      const prior=rows.slice(0,rows.indexOf(first));
      const older=id=>/^\d+$/.test(first.id) && /^\d+$/.test(id) ? BigInt(id)<BigInt(first.id) :
        prior.some(r=>r.id===id);
      doc.events=doc.events.filter(e=>!e.detached && older(e.to));
      result.background=lensMemoryGraph.select(doc,context,undefined,2).map(e=>clip(clean(e.text),600));
    }
    const current=lensContext.read(chat);
    lensContext.ensureResolved?.(current);
    const now=lensHistory.list().filter(r=>!current.excluded.has(r.id));
    if ((tracking && !enabled('trackers')) || (memory && !enabled('memory')) ||
        [...current.excluded].some(id=>!prefs.excluded.has(id)) ||
        now.length<rows.length || rows.some((r,i)=>r!==now[i])) {
      throw new Error(t('Context changed. Try again.'));
    }
    return result;
  }

  function connection(chat,role,expected) {
    const p=new lensModelRoutes.Routes(chat)[role];
    if (!p?.model) throw new Error(t('Choose a model in Lens Settings → Models.'));
    const key=lensModelRoutes.keyOf(p.profile);
    if (!expected || p.id!==expected.id || p.url!==expected.url || p.model!==expected.model ||
      key!==lensModelRoutes.keyOf(expected.profile)) throw new Error(t('Model settings changed. Reopen the image editor.'));
    return {url:p.url,model:p.model,key:key || null};
  }
  async function avatars() {
    const chat=lensAttachmentChat()?.id;
    if (!chat) return [];
    const sources=lensAvatars.snapshot(chat,{character:true,persona:true});
    const items=await Promise.allSettled(sources.map(async ref=>({
      role:ref.label.startsWith('Character') ? 'Character' : 'Persona',
      name:ref.label,image:await lensAvatars.resolve(ref)
    })));
    if (chat!==lensAttachmentChat()?.id) throw new Error(t('The chat changed.'));
    return items.filter(i=>i.status==='fulfilled').map(i=>i.value);
  }

  // Keep four writer previews plus the text well inside the 8 MiB chat relay.
  // The image endpoint gets the original library data instead.
  async function preview(url) {
    if (url.length<=1024*1024) return url;
    const img=new Image();
    img.src=url;
    await img.decode();
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,768/Math.max(img.naturalWidth,img.naturalHeight));
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',0.85);
  }
  async function pixels(references,writer) {
    try {
      return await Promise.all(references.map(async ref=>{
        const url=await lensIllustrationReferences.read(ref.id);
        if (!url) throw new Error();
        return writer ? preview(url) : url;
      }));
    } catch {
      throw new Error(t('A reference is unavailable. Edit References to replace or remove it.'));
    }
  }

  async function write({chat,row,selection,selected,request,subject,preset,aspect,settings,previousPrompt,
                        references=[],referenceMode='image'},target,signal) {
    check(chat,row,signal,selected);
    if (!row && !request && !previousPrompt) throw new Error(t('Describe the image you want.'));
    const writer=references.length && referenceMode!=='image';
    // Don't buy a prompt that depends on an already deleted library item.
    if (references.length && !writer) {
      const available=new Set((await lensIllustrationReferences.list()).map(item=>item.id));
      if (references.some(ref=>!available.has(ref.id))) {
        throw new Error(t('A reference is unavailable. Edit References to replace or remove it.'));
      }
    }
    const images=writer ? await pixels(references,true) : [];
    const story=row ? await scene(chat,row,selection,selected) : undefined;
    const prefs=settings?.custom ?? settings?.defaults;
    const input={request,subject,aspect,story,artDirection:preset?.prompt || undefined,
      preferred:prefs?.preferred || undefined,avoid:prefs?.avoid || undefined};
    if (previousPrompt) {
      input.task='Propose a different visual interpretation of the same moment. Preserve the requested details and art direction.';
      input.previousPrompt=previousPrompt;
    }
    if (references.length) {
      input.references=references.map(({role,note},i)=>({image:i+1,role,note:note || undefined}));
      input.referenceUse=referenceMode==='writer'
        ? 'Describe relevant visual features in words. The image model will receive only your text.'
        : 'The image model receives the references in order. Specify the role of each image by number in the prompt.';
    }
    const text=JSON.stringify(input);
    const content=images.length ? [{type:'text',text},...images.map(url=>({type:'image_url',image_url:{url}}))] : text;
    const messages=[{role:'system',content:settings?.instructions || brief},{role:'user',content}];
    check(chat,row,signal,selected);
    const response=await lensBridge.completion(connection(chat,'promptTarget',target),messages,signal);
    const prompt=clean(await lensMemorySource.completion(response,t('Image prompt generation')));
    if (!prompt || prompt.length>16000) throw new Error(t('The image prompt is empty or too long. Edit it manually or try a shorter preset.'));
    return prompt;
  }
  async function generate({chat,row,selected,prompt,aspect,references=[],referenceMode},target,signal) {
    check(chat,row,signal,selected);
    if (!prompt.trim() || prompt.length>16000) throw new Error(t('Enter an image prompt up to 16,000 characters.'));
    const images=references.length && referenceMode!=='writer' ? await pixels(references,false) : undefined;
    check(chat,row,signal,selected);
    const id=crypto.randomUUID();
    const abort=()=>window.__TAURI__.core.invoke('lens_cancel',{id}).catch(()=>{});
    signal.addEventListener('abort',abort,{once:true});
    try {
      return await lensWebInvoke('generate_illustration',{chat,id,prompt,aspect,...(images && {references:images}),
        ...connection(chat,'imageTarget',target)});
    } finally { signal.removeEventListener('abort',abort); }
  }
  return {Library,automatic,brief,avatars,preferences,remember,forget,anchor,restore,write,generate};
})();
