// Read only the ID of the signed-in profile. Never inspect credentials, login
// forms, session cookies, or another user's public profile.
function lensSession(t, observer) {
  const native=window.__TAURI_INTERNALS__?.invoke;
  const page=crypto.randomUUID();
  const call = (command,fields={})=>native(command,{observer,page,...fields});
  // During initial navigation WebKit may still report the previous URL to
  // the native side. Retry registration briefly, never a provider request.
  let unloaded=false;
  window.addEventListener('pagehide',()=>{unloaded=true},{once:true});
  const documentReady=(async()=>{
    for (const delay of [0,100,350]) {
      if (delay) await new Promise(resolve=>setTimeout(resolve,delay));
      if (unloaded) return false;
      try { await call('lens_document'); return true; } catch {}
    }
    return false;
  })();
  const currentLang=()=>document.documentElement?.lang?.trim() ||
    location.pathname.match(/^\/([a-z]{2})(?:\/|$)/)?.[1] || navigator.language || 'en';
  let language, owner, detected, locked=false, profile, readyResolve;
  const ready=new Promise(resolve=>{readyResolve=resolve});
  function locale() {
    const tag=currentLang();
    t.set(tag);
    if (language===t.locale) return;
    language=t.locale;
    const requested=language;
    documentReady.then(ok=>{
      if (ok && !unloaded && requested===language)
        call('lens_locale',{locale:requested}).catch(()=>{});
    });
  }
  function watchLanguage() {
    if (document.documentElement) {
      new MutationObserver(locale).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
      locale();
    } else document.addEventListener('readystatechange',watchLanguage,{once:true});
  }
  watchLanguage();
  // A restored background tab must not set the language of the active
  // window. Announce the tab's language again when it is brought forward.
  window.addEventListener('lens-layout',()=>{language=undefined; locale()});
  const prefix='janitor-lens:';
  const allowed=key=>typeof key==='string' && key.startsWith(prefix);
  const physical=key=>{
    if (!allowed(key) || !profile || locked) throw new Error(t('Wait for your Janitor profile.'));
    return profile.original ? key : 'lens-account:'+profile.space+':'+key;
  };
  function keys() {
    try { return Object.keys(window.localStorage); } catch { return []; }
  }
  // Scope only our own calls. Janitor keeps its original Storage object.
  const storage=new Proxy(Object.create(null),{
    get(_,name) {
      if(name==='getItem') return key=>profile && !locked ? window.localStorage.getItem(physical(key)) : null;
      if(name==='removeItem') return key=>window.localStorage.removeItem(physical(key));
      if(name==='setItem') return (key,value)=>window.localStorage.setItem(physical(key),value);
    },
    ownKeys(){
      if(!profile || locked) return [];
      const base=physical(prefix);
      return keys().filter(key=>key.startsWith(base)).map(key=>prefix+key.slice(base.length));
    },
    getOwnPropertyDescriptor(){return {configurable:true,enumerable:true}}
  });
  const normalize = value=>{
    const id=Number.isSafeInteger(value) ? String(value) : value;
    return typeof id==='string' && /^(?:[1-9]\d{0,19}|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i.test(id)
      ? id.toLowerCase() : null;
  };
  const emit=()=>window.dispatchEvent(new Event('lens-profile'));
  let request=0, binding;
  function leave() {
    if (locked) return;
    locked=true;
    request++;
    profile=null;
    readyResolve(false);
    emit();
    // A new document gets fresh JS closures, model routes and transcript.
    call('lens_profile',{id:null,legacy:false}).catch(()=>{}).finally(()=>location.replace('/'));
  }
  async function identify(value) {
    const id=normalize(value);
    if (!id || locked || detected===id) return;
    if (owner && owner!==id || detected && detected!==id) { leave(); return; }
    detected=id;
    const ticket=++request;
    try {
      if(!await documentReady) throw new Error('Document unavailable');
      binding=call('lens_profile',{id,legacy:keys().some(allowed)});
      const selected=await binding;
      if (ticket!==request || locked || !selected?.space) return;
      profile=selected;
      owner=id;
      readyResolve(true);
      call("profile_ready").catch(()=>{});
      emit();
      window.dispatchEvent(new Event('lens-history-changed'));
    } catch {
      if (ticket!==request) return;
      detected=null;
      emit();
    }
  }
  // The site's own /profiles/mine is sufficient. Never issue a second request.
  function mine(input,method) {
    try {
      if ((method || 'GET').toUpperCase()!=='GET') return false;
      const url=new URL(input, location.href);
      return url.origin===location.origin && /^\/hampter\/profiles\/mine\/?$/.test(url.pathname);
    } catch { return false; }
  }
  function accept(data) {
    const user=data?.data ?? data;
    identify(user?.profile?.id ?? user?.id);
  }
  const fetch=window.fetch;
  window.fetch=function(input,init) {
    const req=input instanceof Request;
    const response=fetch.apply(this,arguments);
    if(mine(req ? input.url : input,init?.method || (req && input.method))) {
      response.then(r=>{
        if (r.status===401 && !r.redirected && (!r.url || mine(r.url)) && (owner || detected)) { leave(); return; }
        if (r.ok && !r.redirected && (!r.url || mine(r.url))) return r.clone().json().then(accept);
      }).catch(()=>{});
    }
    return response;
  };
  const xhr=XMLHttpRequest.prototype;
  const open=xhr.open;
  xhr.open=function(method,url) {
    const result=open.apply(this,arguments);
    if (mine(url,method)) this.addEventListener('loadend',()=>{
      if (!mine(this.responseURL)) return;
      if (this.status===401 && (owner || detected)) { leave(); return; }
      if (this.status!==200) return;
      try {accept(this.responseType==='json' ? this.response : JSON.parse(this.responseText))} catch {}
    },{once:true});
    return result;
  };
  // Janitor can reuse an already-loaded MobX profile without another GET.
  let seenAuth=false, userStore;
  function scan() {
    if (locked || document.hidden) return;
    if (seenAuth && userStore && userStore.isAuth===false) { leave(); return; }
    if (/^(?:\/[a-z]{2})?\/(?:login|sign-in|sign-up|auth)(?:\/|$)/.test(location.pathname)) {
      if (owner) leave();
      return;
    }
    for(const el of document.querySelectorAll('[data-chat-header], [class*="_chatInputInner_"] textarea, a[href^="/"][href$="/profile-settings"], #root > :first-child, main, header, nav')) {
      const key=Object.keys(el).find(k=>k.startsWith('__reactFiber$'));
      let node=key && el[key];
      for(let i=0;node && i<36;i++,node=node.return) {
        const props=node.memoizedProps;
        const store=props?.chatStore?.userStore ?? props?.summaryStore?.chatStore?.userStore ??
          props?.userStore ?? props?.store?.userStore ?? props?.value?.userStore;
        if(!store) continue;
        if (store.isAuth===false && seenAuth && store===userStore) { leave(); return; }
        if (store.isAuth!==false && normalize(store.profile?.id)) {
          seenAuth=true;
          userStore=store;
          identify(store.profile.id);
          return;
        }
      }
    }
  }
  setInterval(scan,1200);
  document.addEventListener('visibilitychange',scan);
  window.addEventListener('pageshow',e=>{if(e.persisted) location.reload(); else scan()});
  function onStorage(handler) {
    window.addEventListener('storage',e=>{
      if (!profile || locked) return;
      if (e.key==null) return handler(e);
      const base=physical(prefix);
      if (e.key.startsWith(base)) handler({key:prefix+e.key.slice(base.length),newValue:e.newValue,oldValue:e.oldValue});
    });
  }
  function mount(root) {
    function render(){
      if (!root.isConnected) return;
      const p=document.createElement('p');
      p.className='hint';
      p.textContent=t(profile ? (profile.original ? 'This account uses your previous Lens data.' :
        'This account has separate local data.') : 'Waiting for your signed-in Janitor profile. Local data is locked.');
      root.replaceChildren(p);
    }
    window.addEventListener('lens-profile',render);
    window.addEventListener('lens-locale',render);
    render();
  }
  const invoke=async(command,args)=>{
    if(!profile && !locked) {
      scan();
      if(!profile) await Promise.race([ready,new Promise(resolve=>setTimeout(resolve,15000))]);
    }
    // Keep early history observations pending while the owner is choosing
    // a profile in the native migration dialog.
    if (!profile && binding && !locked) await binding.catch(()=>{});
    if (locked || !profile) throw new Error(t('Wait for your Janitor profile.'));
    const result=await native(command,args);
    if (locked) throw new Error(t('Wait for your Janitor profile.'));
    return result;
  };
  return {storage,invoke,mount,onStorage, get available(){return !!profile && !locked}};
}
