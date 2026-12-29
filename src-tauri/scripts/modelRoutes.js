// Janitor owns the profile list, API keys and the prompt. Lens keeps only
// references to saved profiles. Resolve each credential from that profile at
// request time, never from a saved assignment or from a different provider.
const lensModelRoutes = (() => {
  const t=typeof lensT==='function' ? lensT : (text=>text);
  const prefix = 'janitor-lens:models:1:';
  const chat = () => lensAttachmentChat()?.id;
  const local = url=>typeof lensBridge!=='undefined' && !!lensBridge?.isRelay?.(url);
  const valid = value => typeof value==='string' && value.trim().length && value.length<=512 && !/[\x00-\x1f\x7f]/.test(value);
  function* stores(id) {
    if (!id || id!==chat()) return;
    const source=lensMemorySource.current(id);
    if (source) yield {store:source.store.chatStore,user:source.store.userStore};
    // The summary panel need not have mounted. Find the current chat's
    // user store through the same component tree as the transcript.
    for (const selector of ['[data-chat-header]','[class*="_messageDisplayWrapper_"]','[class*="_chatInputInner_"] textarea','textarea']) {
      const element=document.querySelector(selector);
      if (!element) continue;
      const key=Object.keys(element).find(k=>k.startsWith('__reactFiber$'));
      let node=key && element[key];
      for (let i=0; node && i<32; i++,node=node.return) {
        const props=node.memoizedProps;
        const store=props?.chatStore ?? props?.summaryStore?.chatStore;
        if (String(store?.chatInfo?.chat?.id)!==id) continue;
        const user=store.userStore ?? store.summaryStore?.userStore ?? props.userStore;
        yield {store,user};
      }
    }
  }
  function configFor(id) {
    for (const {user} of stores(id)) if (user?.config) return user.config;
  }
  function chatStoreFor(id) {
    for (const {store} of stores(id)) if (String(store?.chatInfo?.chat?.id)===id) return store;
  }
  const proxy = cfg=>cfg?.api==='openai' && cfg.open_ai_mode==='proxy';
  function limited() {
    const cfg=configFor(chat());
    if (cfg?.api) return !proxy(cfg);
    const tag=document.querySelector('[data-chat-header] [class*="_apiTag_"]');
    return /\b(?:jllm|janitorllm)\b/i.test(tag?.textContent || '');
  }
  function endpoint(url) {
    if (typeof url!=='string') return null;
    if (!/\/(?:v1|chat\/completions)\/*$/.test(url) && !/^https:\/\/api\.deepseek\.com\/*$/.test(url)) return null;
    return local(url) ? url : lensProxyEndpoint(url);
  }
  const keyOf = p=>typeof p?.apiKey==='string' ? p.apiKey.trim() : '';
  const label = p=>p.name?.trim?.() || new URL(p.url).host;
  function connections(cfg) {
    if (!cfg) return [];
    const list=Array.isArray(cfg.proxyConfigurations) ? [...cfg.proxyConfigurations] : [];
    if (proxy(cfg) && cfg.selectedProxyConfigId==null && cfg.open_ai_reverse_proxy) {
      list.unshift({id:'_current',name:t('Current proxy'),apiUrl:cfg.open_ai_reverse_proxy,
        apiKey:cfg.reverseProxyKey,model:cfg.openAiModel});
    }
    const result=[];
    for (const profile of list) {
      const id=String(profile?.id ?? '');
      const url=endpoint(profile?.apiUrl);
      if (!url || !valid(id) || result.some(p=>p.id===id)) continue;
      const model=valid(profile.model) ? profile.model.trim() : '';
      result.push({id,url,origin:new URL(url).origin,name:profile.name,model,profile:{apiKey:keyOf(profile)}});
    }
    return result;
  }
  const selected=(cfg,list)=>proxy(cfg) && list.find(p=>p.id===String(cfg.selectedProxyConfigId ?? '_current')) || null;
  const scope=(p)=>p && p.id!=='_current' ? JSON.stringify([p.id,p.origin]) : '';
  const changed=()=>window.dispatchEvent(new Event('lens-models-changed'));
  const storage=(id)=>prefix+'chat:'+id;
  function read(k) {
    try { return JSON.parse(localStorage.getItem(k)); } catch { return null; }
  }
  function assignment(p,model) {
    return {id:p.id,origin:p.origin,model:model.trim()};
  }
  function resolve(list,ref) {
    if (!ref || !valid(ref.model)) return null;
    const p=list.find(p=>p.id===ref.id && p.origin===ref.origin);
    return p ? {...p,model:ref.model.trim()} : null;
  }
  class Routes {
    constructor(id,config=configFor(id)) {
      this.id=id;
      this.loaded=!!config;
      this.list=connections(config);
      this.active=selected(config,this.list);
      this.defaultKey=scope(this.active) && prefix+'default:'+scope(this.active);
      const personal=read(storage(id));
      const defaults=this.defaultKey && read(this.defaultKey);
      this.shared=!!defaults && !personal;
      const saved=personal || defaults || {};
      // Janitor changes its own active proxy when a user selects one on the
      // site. A previously pinned chat route must never undo that change.
      this.chatRef=scope(this.active) && saved.base===scope(this.active) && saved.chat || null;
      this.memoryRef=saved.memory || null;
      this.promptRef=saved.prompt || null;
      this.imageRef=saved.image || null;
      // The optional Lens browser relay handles chat completions only.
      this.imageProfiles=this.list.filter(p=>!local(p.url));
      this.chatTarget=this.chatRef ? resolve(this.list,this.chatRef) : this.active;
      this.memoryTarget=this.memoryRef ? resolve(this.list,this.memoryRef) : this.chatTarget;
      this.promptTarget=this.promptRef ? resolve(this.list,this.promptRef) : this.chatTarget;
      // Never send an image request until its own model has been chosen.
      this.imageTarget=resolve(this.imageProfiles,this.imageRef);
    }
    get missingChat() {
      return this.loaded && !this.chatTarget?.model;
    }
    // Keep both tool surfaces in step with the actual chat request. A
    // model override or the local relay bypasses previous request formats.
    get toolWarning() {
      if (this.missingChat) return t('Chat connection unavailable. Choose a proxy in Lens Settings → Models.');
      if (!this.chatRef && !local(this.active?.url) && typeof lensToolManager!=='undefined' &&
          typeof lensTransport==='function' && !lensToolManager.compatible(lensTransport())) {
        return t('Tool calls are paused. Use Reset format in Lens Settings → Models.');
      }
      return '';
    }
    save(selection,share) {
      const live=new Routes(this.id);
      if (!this.id || this.id!==chat() || !live.loaded || scope(live.active)!==scope(this.active)) throw new Error(t('The active proxy changed. Reopen Models.'));
      // A disabled role isn't submitted by Models. Retain its assignment
      // without requiring a hidden or temporarily missing provider to validate.
      const refs={};
      for (const role of ['chat','memory','prompt','image']) {
        if (Object.hasOwn(selection,role)) refs[role]=selection[role];
      }
      for (const ref of Object.values(refs)) {
        if (!ref) continue;
        const before=resolve(this.list,ref), now=resolve(live.list,ref);
        if (!now || !before || now.url!==before.url || keyOf(now.profile)!==keyOf(before.profile)) {
          throw new Error(t('This proxy changed. Reopen Models and check the connection.'));
        }
      }
      for (const role of ['memory','prompt','image']) {
        if (!Object.hasOwn(refs,role)) refs[role]=live[role+'Ref'];
      }
      const data=JSON.stringify({base:scope(live.active),...refs});
      const custom=Object.values(refs).some(Boolean);
      try {
        if (share && this.defaultKey) {
          if (custom) localStorage.setItem(this.defaultKey,data);
          else localStorage.removeItem(this.defaultKey);
          localStorage.removeItem(storage(this.id));
        } else if (custom || (this.defaultKey && read(this.defaultKey))) localStorage.setItem(storage(this.id),data);
        else localStorage.removeItem(storage(this.id));
      } catch { throw new Error(t('Unable to save these model preferences.')); }
      changed();
    }
    memory() {
      const target=this.memoryTarget;
      if (!target?.model) return null;
      return {id:target.id,apiUrl:target.url,apiKey:keyOf(target.profile),model:target.model,
        custom:!!(this.memoryRef || this.chatRef)};
    }
  }

  function snapshot(id,request) {
    const routes=new Routes(id);
    const from=routes.active;
    // While Janitor remounts its chat store we cannot authenticate a saved
    // override. Do not silently send that chat to its original endpoint.
    if (!routes.loaded) {
      const saved=read(storage(id));
      const origin=new URL(request.url).origin;
      const matches=data=>{
        if (!data?.chat) return false;
        try { return JSON.parse(data.base)[1]===origin; } catch { return false; }
      };
      if (saved) return matches(saved) ? {missing:true} : undefined;
      try {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith(prefix+'default:') && matches(read(key))) return {missing:true};
        }
      } catch {}
      return;
    }
    if (!from || endpoint(request.url)!==from.url) return;
    const target=routes.chatTarget;
    if (!target) return {missing:true};
    const bearer=request.headers.get('authorization')?.replace(/^Bearer(?:\s+|$)/i,'').trim() || '';
    return {id,from:from.model,verified:bearer===keyOf(from.profile),override:!!routes.chatRef,target,
      // Never reuse the source headers when switching profiles.
      destination:target.id!==from.id ? {url:target.url,key:keyOf(target.profile)} : null};
  }
  (typeof lensAccount!=='undefined' && lensAccount.onStorage || (fn=>window.addEventListener('storage',fn)))(e=>{ if (e.key?.startsWith(prefix)) changed(); });
  return {Routes,assignment,resolve,limited,snapshot,label,keyOf,valid,chatStoreFor,
    forget(id) { try { localStorage.removeItem(storage(id)); } catch {} }};
})();
