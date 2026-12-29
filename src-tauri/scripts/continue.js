// Keep Janitor's native continuation flow. Only arm a one-shot direction when
// the user actually invokes it, never on a menu open or a regular Send.
(() => {
  const t = typeof lensT === 'function' ? lensT : key => key;
  const options = [
    ['Continue', 'Continue the current scene naturally from the last reply without repeating it.', 'M6 4l12 8-12 8z'],
    ['Next action', 'Advance the scene by one meaningful action. Stay in the present moment.', 'M4 5l11 7-11 7zM20 5v14'],
    ['Advance time', 'Skip ahead to the next significant event. Convey the passage of time naturally without inventing decisions for the user.', 'M12 7v5l3 2M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9'],
    ['Expand scene', 'Elaborate on the current moment with sensory details and character reactions. Keep the scene in the present.', 'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5'],
    ['Custom direction…', null, 'M4 16L17 3l4 4L8 20H4zM14 6l4 4'],
  ];
  const enabled = () => /^(?:\/[a-z]{2})?\/chats?\/[^/]+/.test(location.pathname) &&
    (typeof lensFeatures==='undefined' || lensFeatures.on('continue'));
  const scope = '[class*="_messagesMain_"],[data-chat-message-id],[data-message-id]';
  const actions = 'button,[role=button],[class*="_continue" i],[data-action="continue"],[data-testid*="continue" i],[aria-label^="continue" i],[title^="continue" i],[aria-label^="Продолжить"],[title^="Продолжить"]';
  const exclude = 'a,dialog,[role=dialog],[role=menu],form,[data-lens-attachment]';
  const available = el => el?.isConnected && !el.closest(':disabled,[aria-disabled=true]') &&
    el.getClientRects().length && getComputedStyle(el).visibility==='visible';

  // Some builds only provide an unlabelled fast-forward icon. Check the
  // silhouette of both triangles, avoiding single arrows, stars and swipes.
  function fastForward(svg) {
    if (svg.matches('[data-icon="forward"],[data-icon="fast-forward"],.lucide-fast-forward')) return true;
    const paths = [...svg.querySelectorAll('path,polygon')];
    if (!paths.length || paths.length > 2) return false;
    try {
      const {x,y,width,height} = svg.getBBox();
      if (!(width > height && width < 2.5 * height)) return false;
      const hit = (u,v) => paths.some(p => p.isPointInFill(new DOMPoint(x + width*u,y + height*v)));
      return [0,.5].every(n => hit(n+.1,.25) && hit(n+.4,.5) && hit(n+.1,.75)
        && !hit(n+.4,.25) && !hit(n+.4,.75));
    } catch { return false; }
  }

  function identify(el) {
    const aria = el.getAttribute('aria-label');
    const label = (el===current && added.get('aria-label')===aria ? '' : aria) ||
      el.title || el.dataset.tooltipContent || el.textContent.trim();
    if (/^(»|⏩|>>)$/.test(label)) return !!el.closest('[class*="_messageFooter"]');
    if (label) return /^continue(?:\b|$)/i.test(label) && !/^continue (?:chat|reading|to)\b/i.test(label) ||
      /^продолжить(?: (?:ответ|сцену|генерацию|сообщение|историю|повествование))?[.…]*$/i.test(label);
    if (/continue/i.test([el.dataset.action,el.dataset.testid,el.className].join(' '))) return true;
    const svg = el.querySelector('svg');
    return svg && fastForward(svg);
  }

  function find() {
    if (!enabled() || document.querySelector('[data-lens-picking]')) return;
    const candidates = document.querySelectorAll(`:is(${scope}) :is(${actions},svg)`);
    for (let i=candidates.length-1;i>=0;i--) {
      const item = candidates[i];
      // Plain clickable icon wrappers need a recognizable fast-forward glyph.
      if (item.closest(exclude)) continue;
      let el = item;
      if (item instanceof SVGSVGElement) {
        el = item.parentElement;
        if (item.closest(actions) || el?.childElementCount !== 1 ||
          getComputedStyle(el).cursor !== 'pointer' || !fastForward(item)) continue;
      } else {
        if (!item.matches('button') && item.parentElement.closest('button,[role=button]')) continue;
        if (!(item instanceof HTMLElement) || item.querySelector('button,[role=button]') || !identify(item)) continue;
      }
      if (el instanceof HTMLElement && available(el)) return el;
    }
  }

  // Janitor owns the button. Keep its React handlers and original labels,
  // and remove only the attributes Lens supplied when this control changes.
  let current, scheduled, replay;
  const added = new Map();
  function supply(name,value) {
    if (!current.hasAttribute(name)) {
      added.set(name,value);
      current.setAttribute(name,value);
    }
  }
  function mount() {
    scheduled = null;
    const next = find();
    if (next===current) return;
    for (const [name,value] of added) {
      if (current.getAttribute(name)===value) current.removeAttribute(name);
    }
    added.clear();
    current=next;
    if (!current) return;
    supply('aria-haspopup','dialog');
    if (!current.title && !current.textContent.trim()) supply('aria-label',t('Continue options'));
    if (!current.matches('button')) {
      supply('role','button');
      supply('tabindex','0');
    }
  }

  // Intercept before delegated site handlers. Only the chosen option replays
  // a single native click, so opening or cancelling never starts a generation.
  function activate(event) {
    if (event.type==='click' && replay?.target===event.target) {
      lensContext.arm(replay.direction);
      return;
    }
    if (event.type==='keydown' && (!['Enter',' '].includes(event.key) || event.isComposing)) return;
    if (!event.target.closest?.(scope) || !event.target.closest(actions+',svg')) return;
    const target=find();
    if (!target || !target.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) open(target,target);
  }
  window.addEventListener('lens-locale',()=>{
    if (current && added.has('aria-label') && current.getAttribute('aria-label')===added.get('aria-label')) {
      added.set('aria-label',t('Continue options'));
      current.setAttribute('aria-label',added.get('aria-label'));
    }
  });
  window.addEventListener('click',activate,true);
  window.addEventListener('keydown',activate,true);

  function refresh(records) {
    if (scheduled || (!current && !enabled())) return;
    if (records.some(r => r.type === 'attributes' || [...r.addedNodes,...r.removedNodes]
      .some(n => n.nodeType === 1 && (n.matches(actions+',svg') || n.querySelector(actions+',svg'))))) {
      scheduled = requestAnimationFrame(mount);
    }
  }
  new MutationObserver(refresh).observe(document,{subtree:true,childList:true,attributes:true,
    attributeFilter:['disabled','aria-disabled','aria-label','title','data-lens-picking']});
  mount();
  const dismiss = ()=>document.querySelector('[data-lens-directions]')?.shadowRoot?.querySelector('dialog')?.close();
  window.addEventListener('lens-features-changed',()=>{
    if (!enabled()) dismiss();
    mount();
  });
  window.addEventListener('lens-location',()=>{ dismiss(); mount(); });

  function open(anchor,target=find()) {
    if (!enabled() || document.querySelector('[data-lens-directions]')) return;
    const path = location.pathname;
    const source = ()=>{
      const history=typeof lensHistory!=='undefined' ? lensHistory : null;
      const owner=target?.closest(history?.messageSelector || '[data-message-id],[data-chat-message-id]');
      return history?.identify(owner)?.row || owner?.dataset.messageId || owner?.dataset.chatMessageId;
    };
    const row=source();
    const host = document.createElement('div');
    host.dataset.lensDirections = '';
    const root = host.attachShadow({mode:'open'});
    root.innerHTML = `
      <style>
        * { box-sizing:border-box; }
        dialog { position:fixed; margin:0; padding:6px; border:1px solid var(--lens-line,#4d5058);
          background:var(--lens-surface,#303137); color:var(--lens-text,#f4f4f8); width:218px;
          max-width:calc(100vw - 20px); max-height:calc(100vh - 20px); border-radius:14px;
          font:14px/1.45 system-ui,sans-serif; text-align:left; box-shadow:0 12px 40px #0006; }
        dialog::backdrop { background:transparent; }
        button { display:flex; align-items:center; gap:11px; background:none; border:none;
          border-radius:9px; color:inherit; font:inherit; padding:9px 11px; cursor:pointer; }
        dialog > button { width:100%; }
        button:hover,button:focus-visible { background:#ffffff12; outline:none; }
        form { padding:8px; }
        textarea { display:block; width:100%; resize:vertical; min-height:86px; color:inherit;
          background:var(--lens-field,#25262c); border:1px solid var(--lens-line,#555762);
          font:inherit; border-radius:9px; margin:10px 0; padding:9px; }
        textarea:focus { outline:1px solid var(--lens-accent,#d4bdff); }
        footer { display:flex; justify-content:flex-end; gap:6px; }
        button[type=submit] { background:var(--lens-accent,#d4bdff); color:#241d2e; font-weight:550; }
        p { margin:8px; }
        @media (pointer:coarse),(max-width:480px) {
          button { min-height:44px; }
          textarea { font-size:16px; }
        }
      </style>
      <dialog aria-label="${t('Continue options')}"></dialog>`;
    if (typeof lensFeedback!=='undefined') lensFeedback.style(root);
    const menu = root.querySelector('dialog');
    function position() {
      const box = anchor?.isConnected && anchor.getBoundingClientRect();
      const viewport = window.visualViewport;
      const width = viewport?.width || innerWidth, height = viewport?.height || innerHeight;
      const x = viewport?.offsetLeft || 0, y = viewport?.offsetTop || 0;
      menu.style.maxWidth=width-20+'px';
      menu.style.maxHeight=height-20+'px';
      const left = box ? box.left - x - 10 : (width - menu.offsetWidth)/2;
      const top = !box ? (height - menu.offsetHeight)/2 :
        box.top-y > menu.offsetHeight + 16 ? box.top-y - menu.offsetHeight - 6 : box.bottom-y + 6;
      menu.style.left = x+Math.max(10,Math.min(left,width-menu.offsetWidth-10)) + 'px';
      menu.style.top = y+Math.max(10,Math.min(top,height-menu.offsetHeight-10)) + 'px';
    }
    function unavailable() {
      menu.innerHTML = `<p role="status">${t('Continue is unavailable. Scroll to the latest reply and try again.')}</p><button type="button">${t('Close')}</button>`;
      menu.querySelector('button').onclick = () => menu.close();
      position();
    }
    function choose(direction) {
      if (!menu.open) return;
      if (!direction || path !== location.pathname || find()!==target || source()!==row) return unavailable();
      menu.close();
      replay = {target,direction};
      try { target.click(); }
      finally { replay = null; }
    }
    function custom() {
      menu.style.width = '344px';
      menu.innerHTML = `<form>
        <label>${t('Custom direction')}<textarea required maxlength="1200" placeholder="${t('How should the scene continue?')}"></textarea></label>
        <footer><button type="button">${t('Cancel')}</button><button type="submit">${t('Continue')}</button></footer>
      </form>`;
      position();
      const field = menu.querySelector('textarea');
      menu.querySelector('button').onclick = () => menu.close();
      menu.querySelector('form').onsubmit = event => {
        event.preventDefault();
        if (field.value.trim()) choose(field.value.trim());
      };
      field.focus();
    }
    menu.onclick = event => { if (event.target === menu) menu.close(); };
    menu.onkeydown = event => {
      event.stopPropagation();
      if (event.target.tagName !== 'BUTTON' || !['ArrowUp','ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...menu.querySelectorAll('button')];
      const offset = event.key === 'ArrowDown' ? 1 : -1;
      buttons[(buttons.indexOf(event.target)+offset+buttons.length)%buttons.length].focus();
    };
    menu.onclose = () => {
      window.removeEventListener('resize',position);
      window.visualViewport?.removeEventListener('resize',position);
      window.visualViewport?.removeEventListener('scroll',position);
      host.remove();
    };
    if (target) {
      for (const [label,direction,icon] of options) {
        const button = document.createElement('button');
        button.type = 'button';
        button.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"
          stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8">
          <path d="${icon}"/></svg>${t(label)}`;
        button.onclick = direction ? () => choose(direction) : custom;
        menu.append(button);
      }
    } else unavailable();
    document.body.append(host);
    menu.showModal();
    window.addEventListener('resize',position);
    window.visualViewport?.addEventListener('resize',position);
    window.visualViewport?.addEventListener('scroll',position);
    position();
  }
})();
