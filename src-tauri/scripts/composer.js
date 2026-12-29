// Runs in the site's main frame. Leave the existing editor and send action in charge.
const lensDrafts = (() => {
  const t = typeof lensT === 'function' ? lensT : key => key;
  if (window !== window.top) return;
  const site = ['https://janitorai.com', 'https://www.janitorai.com'].includes(location.origin);
  const offline = typeof lensOfflinePreview!=='undefined' && lensOfflinePreview &&
    ((location.protocol === 'tauri:' && location.hostname === 'localhost')
    || location.origin === 'http://tauri.localhost');
  if (!site && !offline) return;

  const marker = /\{\{(image|file):([\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12})\}\}/g;
  const hasMarker = value => /\{\{(?:image|file):/.test(value);
  const tag = ({kind,id}) => '{{' + kind + ':' + id + '}}';
  const chatRoute = () => offline || /^(?:\/[a-z]{2})?\/(?:chat|chats)(?:\/|$)/i.test(location.pathname);
  const scope = () => location.pathname.match(/^(?:\/[a-z]{2})?\/chats?\/([^/]+)/)?.[1] ?? location.pathname;
  const editorSelector = 'textarea,[contenteditable]:not([contenteditable=false])';
  const invoke = (...args) => (typeof lensAccount!=='undefined' ? lensAccount.invoke : window.__TAURI_INTERNALS__.invoke)(...args);
  const text = el => el instanceof HTMLTextAreaElement ? el.value : el.textContent;

  function editorAt(target) {
    const el = target.closest?.(editorSelector);
    if (!el || el.disabled || el.readOnly || el.closest('[role=dialog],dialog')) return;
    if (chatRoute() || el.matches('#message,[placeholder*="message" i],[aria-label*="message" i],[placeholder*="сообщен"],[aria-label*="сообщен"]')) return el;
  }

  function notice(message) {
    if (typeof lensFeedback!=='undefined') return lensFeedback.notify(message);
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.textContent = message;
    box.style.cssText = 'position:fixed;z-index:2147483647;bottom:22px;left:50%;transform:translateX(-50%);background:var(--lens-raised, #262334);color:var(--lens-text, white);padding:12px 18px;font:14px/1.5 system-ui;border-radius:12px;box-shadow:0 6px 24px #0004';
    document.body.append(box);
    setTimeout(() => box.remove(), 3500);
  }

  const composer = '[class*="_chatInputInner_"]';
  const controls = '[class*="_controlsLeft_"]';
  const input = 'textarea[class*="_chatTextarea_"]';
  const textFile = name => /\.(txt|md|markdown)$/i.test(name);
  let pending;
  window.addEventListener('paste', event => {
    const el = editorAt(event.target);
    if (!el || event.defaultPrevented || !event.clipboardData) return;
    const data = event.clipboardData;
    const candidates = data.files.length ? Array.from(data.files)
      : Array.from(data.items, item => item.getAsFile());
    const files = candidates.filter(file => file && (file.type.startsWith('image/') || (site && textFile(file.name))));
    if (!files.length) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    attach(el,files);
  }, true);

  // Use one staging path for clipboard data, the file chooser and dropped files.
  // The native store validates image bytes and text contents before issuing IDs.
  async function attach(el,files) {
    if (!files.length || !el.isConnected || !editorAt(el)) return;
    checkEditors();
    if (site && typeof lensModels!=='undefined' && lensModels.limited()) {
      return notice(t('Choose Proxy in Janitor to send attachments to a model.'));
    }
    if (pending) return notice(t('Wait for the attachments to load.'));
    const draft = text(el);
    const counts = {image:0,file:0};
    for (const [,kind] of draft.matchAll(marker)) counts[kind]++;
    let textBytes = 0;
    for (const part of drafts.get(el)?.parts || []) textBytes += part.textBytes || 0;
    for (const file of files) {
      if (site && textFile(file.name)) {
        if (file.size > 128 * 1024) return notice(t('Choose a text file up to 128 KB.'));
        textBytes += file.size;
        if (++counts.file > 16 || textBytes > 256 * 1024) return notice(t('Attach up to 16 text files totaling 256 KB.'));
      } else {
        if (!/^image\/(png|jpeg|webp)$/.test(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
          return notice(site ? t('Choose PNG, JPEG, WebP, TXT or Markdown files.') : t('Choose PNG, JPEG or WebP images.'));
        }
        if (file.size > 8 * 1024 * 1024) return notice(t('Choose images up to 8 MB each.'));
        if (++counts.image > 16) return notice(t('You can attach up to 16 images per request.'));
      }
    }
    const route = location.href, version = generation;
    pending = el;
    el.focus({preventScroll:true});
    const parts = [];
    let attached = false;
    const done = typeof lensFeedback!=='undefined' ? lensFeedback.progress(t('Preparing attachments…')) : null;
    try {
      for (const file of files) {
        const bytes = await file.arrayBuffer();
        if (site && textFile(file.name)) {
          let text;
          try { text = new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
          catch { return notice(t('Choose a UTF-8 encoded text file.')); }
          parts.push({kind:'file',id:await invoke('store_text',{name:file.name,text}),textBytes:file.size});
        } else {
          parts.push({kind:'image',id:await invoke('store_image',new Uint8Array(bytes))});
        }
      }
      // Never put an attachment in a different chat or overwrite a changed draft.
      if (location.href !== route || version !== generation) return notice(t('Chat changed. Files were not attached.'));
      if (!el.isConnected || document.activeElement !== el || text(el) !== draft) {
        return notice(t('The draft changed. Attach the files again.'));
      }
      (drafts.get(el) || new Draft(el)).add(parts);
      attached = true;
    } catch (error) {
      if (location.href === route) notice(typeof error === 'string' ? t(error) : t('Could not attach the files.'));
    } finally {
      done?.();
      if (!attached) discard(parts.map(p=>p.id));
      pending = null;
    }
  }

  const canIllustrate=()=>typeof lensIllustrations!=='undefined' &&
    (typeof lensFeatures==='undefined' || lensFeatures.on('images'));
  function mountActions(row,add) {
    const images=canIllustrate();
    const label=images ? t('Add files or create an image') : t('Attach images or text files');
    if (add.title!==label) {
      add.title=label;
      add.setAttribute('aria-label',label);
      if (images) add.setAttribute('aria-haspopup','menu');
      else add.removeAttribute('aria-haspopup');
    }
    const trigger=typeof lensToolkit !== 'undefined' && lensToolkit.mount(add);
    if (typeof lensIllustrations!=='undefined') lensIllustrations.mountSelector?.(row,trigger || add);
  }
  for (const event of ['lens-features-changed','lens-locale']) window.addEventListener(event,()=>{
    for (const row of document.querySelectorAll(controls)) addPicker(row);
  });
  function addPicker(row) {
    if (!site || !chatRoute() || !row.closest(composer)) return;
    const existing = row.querySelector('[data-lens-add]');
    if (existing) return mountActions(row,existing);
    const add = document.createElement('button');
    add.type = 'button';
    add.dataset.lensAdd = '';
    add.title = t('Attach images or text files');
    add.setAttribute('aria-label',add.title);
    add.innerHTML = '<svg aria-hidden="true" width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M3 10h14M10 3v14"/></svg>';
    const chooseFile = () => {
      const el = row.closest(composer)?.querySelector(input);
      if (!el || !editorAt(el)) return;
      if (site && typeof lensModels!=='undefined' && lensModels.limited()) {
        return notice(t('Choose Proxy in Janitor to send attachments to a model.'));
      }
      const route = location.href;
      const picker = document.createElement('input');
      picker.type = 'file';
      picker.multiple = true;
      picker.accept = '.png,.jpg,.jpeg,.webp,.txt,.md,.markdown';
      picker.onchange = () => {
        if (route === location.href) attach(el,Array.from(picker.files));
        picker.value = '';
      };
      picker.click();
    };
    add.onclick = event => {
      event.stopPropagation();
      if (canIllustrate() && lensAttachmentChat()) lensIllustrations.menu(add,chooseFile);
      else chooseFile();
    };
    row.prepend(add);
    mountActions(row,add);
  }

  let dropTarget;
  function endDrag() {
    dropTarget?.removeAttribute('data-lens-drop');
    dropTarget = null;
  }
  function drag(event) {
    if (!site || !chatRoute() || viewer || !event.dataTransfer?.types.includes('Files')) return;
    const target = event.target;
    if (target.closest?.('[role=dialog],dialog,input[type=file]')) return;
    const el = target.matches?.('textarea[class*="_autoResizeTextarea_"]') ? target : document.querySelector(input);
    if (!el || !editorAt(el)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'drop') {
      endDrag();
      return attach(el,Array.from(event.dataTransfer.files));
    }
    event.dataTransfer.dropEffect = 'copy';
    const zone = el.closest(composer) || el;
    if (dropTarget !== zone) {
      endDrag();
      dropTarget = zone;
      zone.dataset.lensDrop = '';
    }
  }
  window.addEventListener('dragover',drag,true);
  window.addEventListener('drop',drag,true);
  window.addEventListener('dragleave',event=>{ if (!event.relatedTarget) endDrag(); },true);
  window.addEventListener('dragend',endDrag,true);

  function waitForAttachments(event) {
    if (!pending) return;
    const editor = editorAt(event.target);
    const form = pending.closest('form,[class*="_chatInputInner_"],[class*="_editor_"]');
    if ((event.key === 'Enter' && editor === pending)
        || (event.type === 'submit' && event.target === form)
        || (event.type === 'click' && form?.contains(event.target)
          && event.target.closest('button[type=submit],button:not([type]),[aria-label*="send" i],[aria-label*="Отправить"]'))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      notice(t('Wait for the preview before sending.'));
    }
  }
  for (const type of ['keydown', 'submit', 'click']) window.addEventListener(type, waitForAttachments, true);

  // Keep file contents out of the conversation DOM. A shadow root prevents
  // previews from being mistaken for messages, Markdown or more attachments.
  let viewer;
  const files = new WeakMap();
  function showPreview(node) {
    const data = files.get(node);
    if (!data || viewer) return;
    const host = document.createElement('div');
    host.dataset.lensViewer = '';
    const root = host.attachShadow({mode:'open'});
    root.innerHTML = `
      <style>
        dialog { margin:0; border:none; padding:0; width:100vw; height:100dvh; max-width:none;
          max-height:none; background:transparent; color:#f6f6f8; font:14px/1.5 system-ui,sans-serif; }
        dialog[open] { display:grid; place-items:center; }
        dialog::backdrop { background:#08090dee; }
        img { max-width:100%; max-height:100dvh; object-fit:contain; cursor:zoom-out; }
        section { background:var(--lens-surface,#303137); width:min(740px,94vw); border-radius:16px;
          box-shadow:0 12px 64px #0006; overflow:hidden; }
        h2 { font-size:15px; margin:0; padding:15px 20px; font-weight:550; white-space:nowrap;
          overflow:hidden; text-overflow:ellipsis; border-bottom:1px solid #fff2; }
        pre { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; padding:18px 20px; max-height:64vh;
          overflow:auto; font:14px/1.55 ui-monospace,monospace; }
        button { display:grid; place-items:center; color:inherit; border:1px solid #fff2;
          position:absolute; right:14px; top:14px; width:36px; height:36px;
          border-radius:50%; cursor:pointer; background:#1b1b1eeb; }
        button:hover { background:#3c3c42; }
        @media (pointer:coarse) { button { width:44px; height:44px; top:max(10px,env(safe-area-inset-top)) } }
      </style>
      <dialog aria-label="${t('Attachment preview')}">
        <button type="button" aria-label="${t('Close preview')}">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor"
            stroke-linecap="round" stroke-width="1.7"><path d="M5 5l10 10M5 15 15 5"/></svg>
        </button>
      </dialog>`;
    if (typeof lensFeedback!=='undefined') lensFeedback.style(root);
    viewer = root.querySelector('dialog');
    if (node instanceof HTMLImageElement) {
      const img = document.createElement('img');
      img.src = data;
      img.alt = t('Local image');
      viewer.append(img);
    } else {
      const sheet = document.createElement('section');
      const title = document.createElement('h2');
      const body = document.createElement('pre');
      title.textContent = data.name;
      body.textContent = data.text;
      sheet.append(title,body);
      viewer.append(sheet);
    }
    viewer.onclick = event => {
      if (!event.target.closest('section')) viewer.close();
    };
    viewer.onkeydown = event => event.stopPropagation();
    viewer.onclose = () => { host.remove(); viewer = null; };
    document.body.append(host);
    viewer.showModal();
  }

  function unavailable(node) {
    files.delete(node);
    if (node instanceof HTMLImageElement) {
      node.removeAttribute('src');
      node.alt = t('Image unavailable on this device');
    } else {
      node.querySelector('strong').textContent = t('File unavailable');
      node.removeAttribute('title');
      node.disabled = true;
    }
  }
  let generation = 0;
  const reads = new WeakMap();
  function resolvePreview(node,part) {
    const id = node.dataset.lensId;
    const img = node instanceof HTMLImageElement;
    const version = generation;
    const ticket = {};
    reads.set(node,ticket);
    const active = () => node.isConnected && generation === version && reads.get(node) === ticket;
    invoke(img ? 'load_image' : 'read_text', {id}).then(data => {
      if (!active()) return;
      if (img) {
        node.alt = t('Local image');
        node.src = data;
      } else {
        if (part && !part.textBytes) part.textBytes = new TextEncoder().encode(data.text).byteLength;
        node.querySelector('strong').textContent = data.name;
        node.querySelector('small').textContent = /\.txt$/i.test(data.name) ? t('Text') : 'Markdown';
        node.title = data.name;
        node.disabled = false;
      }
      files.set(node,data);
    }).catch(() => { if (active()) unavailable(node); });
  }
  function refreshPreviews(restore) {
    viewer?.close();
    generation++;
    document.querySelectorAll('[data-lens-attachment][data-lens-id]').forEach(node => {
      unavailable(node);
      if (restore || node.closest('[data-lens-tray]')) resolvePreview(node);
    });
  }
  // A new fork can render before its first history page registers the files.
  // Retry just its missing previews once the native catalog confirms ownership.
  window.addEventListener('lens-files-indexed', event => {
    const ids = new Set(event.detail?.ids);
    for (const node of document.querySelectorAll('[data-lens-attachment][data-lens-id]')) {
      if (ids.has(node.dataset.lensId) && !files.has(node)) resolvePreview(node);
    }
  });
  // WebKit can restore a whole document after another tab cleared its files.
  window.addEventListener('pageshow', event => { if (event.persisted) refreshPreviews(true); });
  function preview(part, compact = false) {
    const {kind,id} = part;
    let node;
    if (kind === 'image') {
      node = document.createElement('img');
      node.alt = t('Local image');
      node.tabIndex = 0;
      node.setAttribute('role','button');
      node.onkeydown = event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          node.click();
        }
      };
      node.style.cssText = 'display:block;cursor:zoom-in;border-radius:10px;background:var(--lens-field,#8882);' + (compact
        ? 'width:64px;height:64px;object-fit:cover;'
        : 'max-width:min(100%,360px);max-height:300px;object-fit:contain;margin:8px 0;');
    } else {
      node = document.createElement('button');
      node.type = 'button';
      node.disabled = true;
      node.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"
        stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8L14 2Zm0 0v6h6M8 12h8M8 16h6"/>
      </svg><strong>${t('Loading…')}</strong><small>${t('Document')}</small>`;
    }
    node.dataset.lensAttachment = '';
    node.dataset.lensId = id;
    node.dataset.lensKind = kind;
    node.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      showPreview(node);
    };
    resolvePreview(node,compact ? part : null);
    return node;
  }

  // Janitor reads serialized messages from the same native field that the
  // user edits. Keep the actual textarea buffer (and its selection, IME,
  // copy & paste and undo history) free of attachment markers.
  const nativeValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  const drafts = new Map();
  // An editor can disappear immediately after Send, before Janitor or the
  // provider confirms it. Hold each in-flight attachment until both settle.
  const transfers = new Map();
  const discard = ids => {
    const ready = [];
    for (const id of ids) {
      const job = transfers.get(id);
      if (job) job.discard = true;
      else ready.push(id);
    }
    if (ready.length) invoke('discard_images', {ids:ready}).catch(() => {});
  };
  function hold(ids) {
    const saved = new Set(ids);
    for (const id of saved) {
      const job = transfers.get(id) || {count:0};
      job.count++;
      transfers.set(id,job);
    }
    return () => {
      const retired = [];
      for (const id of saved) {
        const job = transfers.get(id);
        if (--job.count) continue;
        transfers.delete(id);
        if (job.discard) retired.push(id);
      }
      saved.clear();
      discard(retired);
    };
  }
  // A controlled input can be emptied synchronously just before the site's
  // send handler calls fetch. Let that handler take ownership in this turn.
  const resetting = new Set();
  function retireAfterReset(ids) {
    if (!ids.length) return;
    if (!resetting.size) setTimeout(()=>{
      discard(resetting);
      resetting.clear();
    },0);
    for (const id of ids) resetting.add(id);
  }
  function holdVisible() {
    return hold([...resetting,...Array.from(drafts.values()).flatMap(draft=>[...draft.staged])]);
  }
  const styles = document.createElement('style');
  styles.textContent = `
    button[data-lens-add],button[data-lens-toolkit] {
      display:grid; place-items:center; box-sizing:border-box; width:30px; height:30px; min-height:0;
      border-radius:9px; border:none; background:none; padding:0; flex:0 0 auto;
      color:var(--lens-text,#e3e3e9); cursor:pointer;
    }
    button[data-lens-toolkit][hidden] { display:none; }
    @media (pointer:coarse) {
      button[data-lens-add],button[data-lens-toolkit] { width:44px; height:44px }
    }
    @media (max-width:520px) {
      [class*="_controlsLeft_"]:has(> [data-lens-add]) { min-width:0; gap:2px }
      [class*="_controlsLeft_"]:has(> [data-lens-add]) > :not([data-lens-add],[data-lens-toolkit],[data-lens-illustrate]) {
        flex-shrink:1; min-width:0; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap
      }
    }
    button[data-lens-add]:hover,button[data-lens-toolkit]:hover,
    button[data-lens-toolkit][aria-expanded=true],button[data-lens-attachment]:hover { background:#ffffff10; }
    button[data-lens-toolkit][data-enabled] { color:var(--lens-accent,#d8bbff); background:color-mix(in srgb,currentColor 9%,transparent); }
    [data-lens-drop] { outline:2px dashed var(--lens-accent,#d4bdff); outline-offset:-2px; }
    button[data-lens-attachment] {
      display:grid; grid-template-columns:24px minmax(0,1fr); align-content:center; gap:3px 10px;
      width:222px; max-width:100%; min-height:60px; padding:9px 13px; box-sizing:border-box;
      border:1px solid #fff2; border-radius:10px; text-align:left; color:inherit;
      background:var(--lens-field,#ffffff0d); font:13px/1.3 system-ui,sans-serif; cursor:pointer;
      margin:8px 0;
    }
    button[data-lens-attachment] svg { grid-row:1/3; align-self:center; color:var(--lens-accent,#d4bdff); }
    button[data-lens-attachment] strong { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; font-weight:550; }
    button[data-lens-attachment] small { font-size:12px; color:var(--lens-muted,#b9bbc6); }
    button[data-lens-attachment]:disabled { opacity:.65; cursor:default; }
    [data-lens-tray] {
      display:flex; flex:0 0 auto; align-items:center; gap:9px; box-sizing:border-box;
      max-width:100%; min-width:0; overflow-x:auto; padding:8px 6px 5px;
      scrollbar-width:thin; user-select:none; -webkit-user-select:none;
    }
    [class*="_chatInputInner_"] > [data-lens-tray] {
      align-self:stretch; margin:0; padding:12px 14px 0;
    }
    [class*="_chatInputInner_"]:has(> [data-lens-tray]) {
      background-color:var(--lens-raised,var(--colour-grey-550,#313338)) !important;
    }
    [data-lens-tray] + textarea[class*="_chatTextarea_"] {
      min-height:var(--lens-text-height,56px) !important;
      max-height:var(--lens-text-height,56px) !important;
    }
    [data-lens-tray] + textarea[class*="_autoResizeTextarea_"] { min-height:64px !important; }
    [data-lens-composer-gap] { min-height:var(--lens-composer-height) !important; }
    [data-lens-tray] > span {
      display:flex; flex:0 0 auto; position:relative; border-radius:12px;
      background:var(--lens-field,#ffffff0d); border:1px solid #ffffff24;
    }
    [data-lens-tray] > span > img {
      width:68px; height:68px; object-fit:cover; border-radius:11px;
      color:var(--lens-muted,#d6d6d6); font:11px/1.2 system-ui,sans-serif;
    }
    [data-lens-tray] button[data-lens-attachment] {
      margin:0; border:none; width:min(204px,57vw); height:64px; padding-right:29px;
    }
    [data-lens-tray] button[data-lens-remove] {
      appearance:none; cursor:pointer; position:absolute; right:3px; top:3px;
      border:1px solid #ffffff40; background:#151518df; border-radius:50%;
      width:21px; height:21px; min-height:0; padding:0; margin:0; color:white;
      display:grid; place-items:center; box-shadow:0 1px 3px #0003;
    }
    [data-lens-tray] button[data-lens-remove]:hover { background:#080808; }
    :is([data-lens-tray] button,[data-lens-attachment],[data-lens-add],[data-lens-toolkit]):focus-visible {
      outline:2px solid var(--lens-accent,#d4bdff);
    }
    [data-lens-tray] button[data-lens-remove] svg { width:13px; height:13px; }
  `;
  if (document.head) document.head.append(styles);
  else document.addEventListener('DOMContentLoaded',()=>document.head.append(styles),{once:true});

  class Draft {
    constructor(el) {
      this.el = el;
      this.chat = scope();
      this.staged = new Set();
      this.parts = [];
      this.tray = document.createElement('div');
      this.tray.dataset.lensTray = '';
      this.tray.setAttribute('role','group');
      this.tray.setAttribute('aria-label',t('Attachments'));
      this.textarea = el instanceof HTMLTextAreaElement;
      drafts.set(el,this);
      if (this.textarea) {
        this.original = Object.getOwnPropertyDescriptor(el,'value');
        // Keep any framework-installed setter intact for programmatic updates.
        const initial = el.value;
        Object.defineProperty(el, 'value', {
          configurable:true, enumerable:this.original?.enumerable ?? true,
          get:() => this.message(),
          set:value => this.receive(value == null ? '' : String(value)),
        });
        if (Array.from(initial.matchAll(marker)).length) this.receive(initial);
      } else {
        this.readEditable();
        if (this.parts.length) this.render();
      }
    }

    // The site measures its serialized value and reserves a fixed area for the
    // composer. Measure the visible caption instead and keep the last message
    // above the attachments without moving someone reading older messages.
    layout() {
      if (!this.container || !this.el.isConnected) return;
      const el = this.el;
      const key = [el.clientWidth,innerHeight,nativeValue.get.call(el)].join(':');
      if (key !== this.measured) {
        this.measured = key;
        const top = el.scrollTop;
        el.style.setProperty('--lens-text-height','1px');
        const height = Math.min(Math.max(56,el.scrollHeight),Math.max(80,innerHeight * .28));
        el.style.setProperty('--lens-text-height',height+'px');
        if (top) el.scrollTop = top;
      }
      const list = document.querySelector('[class*="_messagesMain_"] [class*="_scroller_"]');
      const space = list?.lastElementChild;
      if (!space?.matches('div:empty') || !space.style.height) return;
      const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 16;
      this.spacer = space;
      space.dataset.lensComposerGap = '';
      space.style.setProperty('--lens-composer-height',this.container.offsetHeight + 8 + 'px');
      if (atEnd) list.scrollTop = list.scrollHeight;
    }

    message() {
      const plain = nativeValue.get.call(this.el);
      if (this.chat !== scope()) return plain;
      let result = '', offset = 0;
      for (const part of this.parts) {
        result += plain.slice(offset,part.at) + tag(part);
        offset = part.at;
      }
      return result + plain.slice(offset);
    }

    receive(message) {
      const el = this.el;
      // Preserve the caret on controlled-input rerenders.
      if (this.parts.length && this.message() === message && !hasMarker(nativeValue.get.call(el))) return;
      const parts = [];
      let removed = 0;
      const plain = message.replace(marker, (tag,kind,id,offset) => {
        parts.push({kind,id,at:offset-removed});
        removed += tag.length;
        return '';
      });
      this.parts = parts;
      if (this.original?.set) this.original.set.call(el,message);
      if (nativeValue.get.call(el) !== plain) nativeValue.set.call(el,plain);
      this.render(true);
    }

    // A rich-text editor can carry the marker as a non-editable hidden node.
    readEditable() {
      const walker = document.createTreeWalker(this.el,NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (hasMarker(node.data) && !node.parentElement.closest('[data-lens-marker]')) nodes.push(node);
      }
      for (const node of nodes) {
        const fragment = document.createDocumentFragment();
        let pos = 0;
        for (const m of node.data.matchAll(marker)) {
          fragment.append(node.data.slice(pos,m.index),this.markerNode({kind:m[1],id:m[2]}));
          pos = m.index + m[0].length;
        }
        if (pos) {
          fragment.append(node.data.slice(pos));
          node.replaceWith(fragment);
        }
      }
      this.parts = Array.from(this.el.querySelectorAll('[data-lens-marker]'),
        node => ({kind:node.dataset.lensKind,id:node.dataset.lensMarker,node}));
    }

    markerNode(part) {
      const token = document.createElement('span');
      token.hidden = true;
      token.contentEditable = 'false';
      token.dataset.lensKind = part.kind;
      token.dataset.lensMarker = part.id;
      token.textContent = tag(part);
      return token;
    }

    add(parts) {
      for (const part of parts) this.staged.add(part.id);
      if (this.textarea) {
        const at = this.el.selectionStart;
        this.parts.push(...parts.map(part=>({...part,at})));
        this.parts.sort((a,b)=>a.at-b.at);
      } else {
        this.el.prepend(...parts.map(part=>this.markerNode(part)));
        this.readEditable();
      }
      this.changed();
    }

    remove(i, id) {
      const part = this.parts[i];
      if (!part || part.id !== id) return;
      this.parts.splice(i,1);
      part.node?.remove();
      this.el.focus({preventScroll:true});
      this.changed();
    }

    changed() {
      this.render();
      this.el.dispatchEvent(new Event('input',{bubbles:true}));
    }

    render(resetting=false) {
      const removed = [...this.staged].filter(id=>!this.parts.some(part=>part.id===id));
      for (const id of removed) this.staged.delete(id);
      if (resetting) retireAfterReset(removed);
      else discard(removed);
      if (!this.parts.length) return this.detach();
      const items = this.parts.map((part,index)=>{
        const item = document.createElement('span');
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.lensRemove = '';
        button.title = t(part.kind==='image' ? 'Remove image' : 'Remove file');
        button.setAttribute('aria-label',button.title + ' ' + (index + 1));
        button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 4l8 8m0-8-8 8"/></svg>';
        button.onmousedown = e => e.preventDefault();
        button.onclick = () => this.remove(index,part.id);
        item.append(preview(part,true),button);
        return item;
      });
      this.tray.replaceChildren(...items);
      if (this.el.previousElementSibling !== this.tray) this.el.before(this.tray);
      if (!this.container && this.el.matches('textarea[class*="_chatTextarea_"]')) {
        this.container = this.el.closest('[class*="_chatInputContainer_"]');
        if (this.container) {
          this.observer = new ResizeObserver(() => this.layout());
          this.observer.observe(this.container);
        }
      }
      this.layout();
    }

    release(all) {
      if (!this.el.isConnected) return this.detach();
      this.parts = this.parts.filter(part=>{
        if (!all && !this.staged.has(part.id)) return true;
        part.node?.remove();
        return false;
      });
      // Leave Janitor's text and already-saved markers intact on cache clear.
      this.changed();
    }

    detach() {
      discard(this.staged);
      this.staged.clear();
      drafts.delete(this.el);
      this.observer?.disconnect();
      this.el.style.removeProperty('--lens-text-height');
      if (this.spacer) {
        delete this.spacer.dataset.lensComposerGap;
        this.spacer.style.removeProperty('--lens-composer-height');
      }
      this.tray.remove();
      if (this.textarea) {
        if (this.original) Object.defineProperty(this.el,'value',this.original);
        else delete this.el.value;
      }
    }
  }

  let activeChat = scope();
  function checkEditors() {
    const chat = scope();
    const changed = activeChat !== chat;
    if (changed) activeChat = chat;
    for (const draft of [...drafts.values()]) {
      if (!draft.el.isConnected) draft.detach();
      else if (draft.chat !== chat) draft.release(true);
    }
    if (changed) refreshPreviews(true);
  }
  window.addEventListener('lens-location',checkEditors);
  window.addEventListener('popstate',checkEditors);
  window.addEventListener('lens-attachments-cleared',() => {
    for (const draft of [...drafts.values()]) if (draft.staged.size) draft.release(false);
    refreshPreviews(false);
  });

  function discover(el) {
    if (!el?.isConnected || !editorAt(el)) return;
    const draft = drafts.get(el);
    if (!draft) {
      if (Array.from(text(el).matchAll(marker)).length) new Draft(el);
    } else if (draft.textarea) {
      // Text pasted from another editor can itself contain a saved marker.
      if (hasMarker(nativeValue.get.call(el))) draft.receive(el.value);
      else draft.layout();
    } else {
      const ids = draft.parts.map(p=>p.id).join();
      draft.readEditable();
      if (ids !== draft.parts.map(p=>p.id).join()) draft.render();
    }
  }

  for (const type of ['focusin','input']) window.addEventListener(type, event=>{
    const el = editorAt(event.target);
    if (el) discover(el);
  },true);
  window.addEventListener('lens-attachment-error', () => notice(t('The message was sent, but its attachment could not be saved.')));

  // Retain original text nodes, which React may update or remove on regeneration.
  const rendered = new WeakMap();
  function render(node) {
    if (rendered.has(node)) {
      if (node.isConnected && !node.data) return;
      rendered.get(node).remove();
      rendered.delete(node);
    }
    if (!node.isConnected || !hasMarker(node.data)) return;
    if (!chatRoute() && !node.parentElement?.closest('[data-message-id],.message,.chat-message')) return;
    if (node.parentElement?.closest(editorSelector + ',script,style,pre,code,button,[data-jai-image]')) return;
    const content = node.data;
    const wrapper = document.createElement('span');
    wrapper.dataset.jaiImage = '';
    let start = 0;
    for (const match of content.matchAll(marker)) {
      wrapper.append(content.slice(start, match.index), preview({kind:match[1],id:match[2]}));
      start = match.index + match[0].length;
    }
    if (!start) return;
    wrapper.append(content.slice(start));
    rendered.set(node, wrapper);
    node.data = '';
    node.after(wrapper);
  }

  function scan(root) {
    if (root.nodeType === Node.TEXT_NODE) return render(root);
    if (root.nodeType !== Node.ELEMENT_NODE || !root.isConnected) return;
    if (root.matches(controls)) addPicker(root);
    for (const row of root.querySelectorAll(controls)) addPicker(row);
    if (root.matches(editorSelector)) discover(root);
    for (const el of root.querySelectorAll(editorSelector)) discover(el);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (hasMarker(walker.currentNode.data)) render(walker.currentNode);
    }
  }

  new MutationObserver(records => {
    checkEditors();
    for (const record of records) {
      if (record.type === 'characterData') render(record.target);
      if (record.target.matches?.(controls)) addPicker(record.target);
      for (const node of record.removedNodes) if (rendered.has(node)) render(node);
      for (const node of record.addedNodes) scan(node);
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });
  if (document.body) scan(document.body);
  return {hold,holdVisible};
})();
