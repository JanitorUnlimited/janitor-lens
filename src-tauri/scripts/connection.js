// Canonicalize only URLs the native provider bridge accepts. Keep the provider's
// path prefix intact for both the catalog and chat endpoints.
function lensProxyEndpoint(raw) {
  let parsed;
  try { parsed = new URL(raw.trim()); } catch { return null; }
  const { hostname, protocol, port } = parsed;
  const allowed = ['localhost','127.0.0.1'].includes(hostname)
    ? ['http:', 'https:'].includes(protocol) && !['','0','8765','8766'].includes(port)
    : protocol === 'https:' && hostname.includes('.') && !/^(?:[\d.]+|\[.*\])$|\.local(?:host)?$/.test(hostname);
  if (!allowed || parsed.username || parsed.password || /[?#]/.test(parsed.href)) return null;
  const address = parsed.href.replace(/\/+$/, '');
  const base = address.replace(/\/chat\/completions$/, '');
  return /\/(?:completions|responses)$/.test(base) ? null : base + '/chat/completions';
}

// Enhance the original form in place. All prompts, field validation and actions
// continue to belong to Janitor, including any controls added by future builds.
const connectionText=typeof lensT==='function' ? lensT : (text=>text);
class LensProxyEditor {
  constructor(model, url, key) {
    this.model = model;
    this.url = url;
    this.key = key;
    this.events = new AbortController();
    this.keyEndpoint = this.boundEndpoint();
    this.keyCleared = false;
    const bar = this.bar = document.createElement('div');
    bar.setAttribute('data-lens-proxy-picker','');
    bar.style.cssText = 'display:flex;align-items:center;gap:8px;justify-content:space-between;min-width:0;margin:4px 0';
    const hint = this.hint = document.createElement('small');
    hint.style.cssText = 'font:12px/1.4 system-ui,sans-serif;color:var(--lens-muted,#bcbaca)';
    hint.setAttribute('role','status');
    this.describe();
    const anchor = document.createElement('span');
    anchor.setAttribute('data-lens-models','');
    bar.append(hint,anchor);
    // The catalog's own filter must never reach Janitor's form handlers.
    bar.addEventListener('input',event=>event.stopPropagation());
    (model.closest('label') || model).after(bar);
    this.picker = createLensPicker({
      anchor,
      current: () => model.value.trim(),
      load: () => this.load(),
      onCatalog:records=>{
        if (typeof lensCapabilities!=='undefined') lensCapabilities.catalog(this.catalogEndpoint,records);
      },
      select:id => {
        if (!this.matches(model,url,key) || this.catalogEndpoint !== lensProxyEndpoint(url.value)) return;
        this.commitURL(true);
        this.write(model,id);
      }
    });

    const options = {signal:this.events.signal};
    window.addEventListener('lens-locale',()=>this.describe(),options);
    url.addEventListener('input',()=>{
      if (this.writing) return;
      this.picker.invalidate();
      this.guardKey();
    },options);
    key?.addEventListener('input', event=>{
      if (this.writing) return;
      this.picker.invalidate();
      // React may restore a previous value after the destination changed.
      // Only a new user edit can bind a replacement key to the new endpoint.
      if (event.isTrusted) {
        this.keyCleared = false;
        this.keyEndpoint = this.boundEndpoint();
        this.describe();
      }
    },options);
    url.addEventListener('blur',()=>this.commitURL(),options);
    url.addEventListener('keydown',e=>{
      if (e.key==='Enter' && !e.isComposing) this.commitURL();
    },options);
    // Also cover direct submission from a native form or a keyboard shortcut.
    const scope = model.closest('form, [class*="_docsZone_"], [class*="_body_"]') || model.form;
    if (scope?.contains(url)) {
      scope.addEventListener('submit',()=>this.commitURL(),{...options,capture:true});
      scope.addEventListener('click',e=>{
        const button = e.target.closest?.('button');
        if (button && /^(?:Add|Save|Добавить|Сохранить)$/i.test(button.textContent.trim())) this.commitURL();
      },{...options,capture:true});
    }
  }

  matches(model,url,key) {
    return this.bar.isConnected && this.model===model && this.url===url && this.key===key;
  }

  describe() {
    this.hint.textContent = this.keyCleared
      ? connectionText('URL changed. Re-enter the key if required.')
      : connectionText('Use a /v1 base URL or the full chat endpoint.');
    this.hint.style.color = this.keyCleared ? '#efbc85' : 'var(--lens-muted,#bcbaca)';
  }

  write(input,value) {
    if (input.value===value) return;
    // Expanding a base URL on blur can happen when focusing the picker.
    // Notify React without closing the picker for our own equivalent edit.
    this.writing = true;
    try {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    } finally { this.writing = false; }
  }

  boundEndpoint() {
    return lensProxyEndpoint(this.url.value) || this.url.value.trim();
  }

  guardKey() {
    if (!this.key?.value) return;
    if (this.keyCleared || (this.keyEndpoint && this.boundEndpoint()!==this.keyEndpoint)) {
      this.keyCleared = true;
      this.write(this.key,'');
      this.describe();
    }
  }

  commitURL(selected=false) {
    this.guardKey();
    const target = lensProxyEndpoint(this.url.value);
    const raw = this.url.value.trim().replace(/\/+$/,'');
    // Preserve custom manual endpoints. Picking a catalog entry explicitly
    // opts a custom base into the same expansion as a standard /v1 URL.
    if (target && (selected || /\/(?:v1|chat\/completions)$/.test(raw) || raw==='https://api.deepseek.com')) {
      this.write(this.url,target);
    }
    if (!this.keyEndpoint && this.key?.value) this.keyEndpoint = this.boundEndpoint();
  }

  load() {
    const target = lensProxyEndpoint(this.url.value);
    if (!target) throw new Error(connectionText('Use an HTTPS API base URL or a local server with a port. You can also enter a model ID manually.'));
    this.guardKey();
    this.catalogEndpoint = target;
    if (!this.keyEndpoint) this.keyEndpoint = target;
    const token = !this.keyCleared && this.key?.value.trim();
    return window.__TAURI__.core.invoke('list_models',{url:target,key:token || null});
  }

  destroy() {
    this.events.abort();
    this.picker.destroy();
    this.bar.remove();
  }
}
