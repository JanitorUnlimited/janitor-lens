// Janitor still owns the transcript, its Customize preferences and the swipe
// slider. Size the contents of virtual rows, never [data-index] or a slide.
const lensChatLayout = (() => {
  const root = document.documentElement;
  const chat = () => lensAttachmentChat()?.id;
  const feature = key => typeof lensFeatures === 'undefined' || lensFeatures.on(key);
  const enabled = () => lensContext.read(chat()).adaptive;
  const style = document.createElement('style');
  const turn = 'html[data-lens-adaptive] [data-lens-speaker]';
  const plainContent = turn+' [class*="_messageContent_"]:not([class*="_hasDecoration_"],:has([class*="_hasDecoration_"]))';
  const prose = 'html[data-lens-markdown] [class*="_messagesMain_"] [class*="_messageBody_"]';
  const paragraph = 'p:not([class*="_messageBody_"] :is(li,blockquote,pre,td,th) p)';
  style.textContent = `
    html[data-lens-adaptive] {
      --lens-gutter:clamp(14px,16vw - 128px,210px);
      --lens-footer:30px;
    }
    html[data-lens-adaptive][data-lens-narrow] {
      --lens-gutter:max(14px,(100% - 51rem)/2);
    }
    html[data-lens-adaptive] [class*="_messagesWrapper_"] { padding-inline:0 !important }
    html[data-lens-adaptive] [class*="_messagesMain_"] {
      width:100% !important; max-width:none !important;
      -webkit-text-size-adjust:100%; text-size-adjust:100%;
    }
    html[data-lens-adaptive] [class*="_messagesMain_"] [class*="_scroller_"] {
      box-sizing:border-box; padding-inline:var(--lens-gutter) !important;
    }
    html[data-lens-adaptive] [data-lens-input-space] { height:var(--lens-input-space) !important }
    html[data-lens-adaptive] [class*="_chatInputContainer_"] { padding-inline:0 !important }
    html[data-lens-adaptive] [class*="_chatInputWrapper_"] { padding-bottom:max(10px,env(safe-area-inset-bottom)) !important }
    html[data-lens-adaptive] [class*="_chatInputWrapper_"] [class*="_chatInputInner_"] {
      box-sizing:border-box; width:calc(100% - 2 * var(--lens-gutter)) !important; max-width:none !important;
      margin-inline:auto !important;
    }
    html[data-lens-adaptive] textarea[class*="_chatTextarea_"] { padding-block:6px !important }
    ${turn} {
      box-sizing:border-box; position:relative; padding:10px 0 8px !important;
      overflow-wrap:anywhere; min-width:0;
    }
    ${turn}:has([class*="_messageFooter_"]) {
      padding-bottom:calc(6px + var(--lens-footer)) !important;
    }
    ${turn} [class*="_messageContent_"] {
      box-sizing:border-box; gap:13px !important; min-width:0;
    }
    ${plainContent} [class*="_messageAvatarImage_"] {
      width:38px !important; height:38px !important; object-fit:cover;
    }
    ${turn} [class*="_messageBody_"] {
      min-width:0; max-width:100%; position:relative;
    }
    ${turn} [class*="_messageNameContainer"] {
      min-height:1.6em; padding-inline-end:4.5rem;
    }
    /* A short side rule identifies the player's turn without painting over
       the chat wallpaper, name color or any custom text/background colors. */
    html[data-lens-adaptive] [data-lens-speaker=user] [class*="_messageBody_"]::before {
      content:''; position:absolute; inset-inline-start:-9px; top:.25em; width:2px;
      height:1.1em; border-radius:2px; opacity:.75;
      background:color-mix(in srgb,currentColor 50%,var(--lens-accent,currentColor));
      pointer-events:none;
    }
    ${turn} > [class*="_messageControls_"] {
      top:7px; right:0; opacity:1;
    }
    ${turn} [class*="_messageFooter_"] {
      bottom:calc(0px - var(--lens-footer)); min-height:0;
    }
    ${turn} :is([class*="_messageControls_"],[class*="_messageFooter_"]) button {
      opacity:.68;
    }
    ${turn}:is(:hover,:focus-within)
      :is([class*="_messageControls_"],[class*="_messageFooter_"]) button:enabled { opacity:1 }
    html[data-lens-adaptive] [class*="_messagesMain_"] [data-lens-stars],
    html[data-lens-adaptive] [data-lens-stars] + :is([class*="_divider" i],[class*="_separator" i],[role=separator]) {
      display:none !important;
    }
    html[data-lens-adaptive] [class*="_messageFooterWithRating_"] [class*="_messageFooterActions_"] { margin-inline-start:0 }
    ${turn} [class*="_messageBody_"] :is(pre,table) {
      max-width:100%; overflow-x:auto;
    }
    ${turn} [class*="_messageBody_"] :is(img,video) { max-width:100% }
    ${turn} [class*="_messageBody_"] p:last-child {
      margin-bottom:0 !important; padding-bottom:0 !important;
    }
    @media (prefers-reduced-motion:no-preference) {
      ${turn} :is([class*="_messageControls_"],[class*="_messageFooter_"]) button {
        transition:opacity .14s,background-color .14s;
      }
    }
    @media (pointer:coarse) {
      html[data-lens-adaptive] { --lens-footer:46px }
      ${turn} [class*="_messageNameContainer"] {
        min-height:42px; padding-inline-end:90px;
      }
      ${turn} :is([class*="_messageControls_"],[class*="_messageFooter_"]) button {
        min-width:44px; min-height:44px;
      }
    }
    @media (max-width:600px) {
      /* Move the avatar onto the byline so the full width is available
         for reading on touch screens. Leave decorated avatars alone. */
      ${plainContent}:has([class*="_messageNameContainer"]) {
        position:relative; --lens-avatar:30px;
      }
      ${plainContent}:has([class*="_messageNameContainer"])
        [class*="_messageAvatarContainer_"] {
        position:absolute; inset-inline-start:0; top:0; z-index:1;
      }
      ${plainContent}
        [class*="_messageAvatarImage_"] { width:var(--lens-avatar,30px) !important; height:var(--lens-avatar,30px) !important }
      ${plainContent}
        [class*="_messageAvatarContainer_"]:not([hidden]) ~ [class*="_messageBody_"]
        [class*="_messageNameContainer"] {
        padding-inline-start:calc(var(--lens-avatar,0px) * 1.35); min-height:max(var(--lens-footer),34px);
      }
    }

    /* Decorate only the site's rendered Markdown. No extra spans in the
       prose, no re-parsing raw Markdown and no changes to copied text. */
    ${prose} {
      --lens-rule:color-mix(in srgb,currentColor 22%,transparent);
      --lens-paper:color-mix(in srgb,currentColor 6%,transparent);
    }
    ${prose} p { text-wrap:pretty; hanging-punctuation:none }
    /* Janitor can keep literal newlines or render a break as <br> followed
       by a newline. Preserve soft breaks once, and separate prose blocks
       without expanding list items, quotes, or preformatted text. */
    ${prose} ${paragraph}:not(:has(br)) {
      white-space:pre-line; text-wrap:pretty;
    }
    ${prose} p + ${paragraph} { margin-block-start:1em }
    ${prose} p:first-child { margin-top:0 }
    ${prose} em { opacity:.9 }
    ${prose} strong { font-weight:650 }
    ${prose} blockquote {
      margin:.75em 0; padding:.12em 1em; border:0; border-inline-start:3px solid var(--lens-rule);
    }
    ${prose} hr {
      width:26%; height:1px; margin:1.45em auto; border:0;
      background:linear-gradient(to right,transparent,var(--lens-rule),transparent);
    }
    ${prose} :is(ol,ul) {
      margin-block:.6em; padding-inline-start:1.45em;
    }
    ${prose} li+li { margin-top:.22em }
    ${prose} :not(pre)>code {
      padding:.1em .33em; background:var(--lens-paper); border-radius:.34em; overflow-wrap:anywhere;
    }
    ${prose} pre {
      max-width:100%; overflow-x:auto; padding:.85em 1em; border-radius:10px;
    }
    ${prose} table {
      display:block; max-width:100%; overflow-x:auto; border-collapse:collapse;
    }
    ${prose} :is(th,td) {
      padding:.45em .7em; border-bottom:1px solid var(--lens-rule);
    }
    html[data-lens-markdown] [data-lens-ooc] { opacity:.8 }
  `;
  document.head.append(style);

  const main = '[class*="_messagesMain_"]';
  const input = '[class*="_chatInputContainer_"]';
  const scroller = main+' [class*="_scroller_"]';
  const selector = main+' :is('+lensHistory.messageSelector+')';
  let composer, spacer;
  // The site's fixed tail spacer leaves a large gap for a one-line draft.
  // Follow the actual editor height, including growing drafts and previews.
  function sizeSpacer() {
    if (!composer?.isConnected || !spacer?.isConnected || !composer.offsetHeight) return;
    const height = (composer.offsetHeight + 8)+'px';
    if (spacer.style.getPropertyValue('--lens-input-space') === height) return;
    const list = spacer.parentElement;
    const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 16;
    spacer.style.setProperty('--lens-input-space',height);
    spacer.toggleAttribute('data-lens-input-space',true);
    if (atEnd) list.scrollTop = list.scrollHeight;
  }
  const resize = new ResizeObserver(sizeSpacer);
  function followComposer(container,tail) {
    if (composer === container && spacer === tail) return;
    resize.disconnect();
    spacer?.removeAttribute('data-lens-input-space');
    spacer?.style.removeProperty('--lens-input-space');
    composer = container;
    spacer = tail;
    if (composer && spacer) {
      resize.observe(composer);
      sizeSpacer();
    }
  }

  // Restrict detection to Janitor's footer. Some builds use an unlabelled
  // star strip inside the same group as More, Continue and the swipe arrows.
  function hideStars(footer) {
    const group = '[class*="_rating" i],[class*="_messageRating" i],[class*="_stars" i],[class*="_starRating" i],[aria-label~="rating" i],[aria-label~="Рейтинг"],[aria-label~="Оценка"],[data-testid*="rating" i]';
    const star = '[aria-label$=" star" i],[aria-label$=" stars" i],[title$=" star" i],[title$=" stars" i],[aria-label^="Rate " i],[aria-label^="Оценить "],[aria-label$=" звезда"],[aria-label$=" звезды"],[aria-label$=" звёзды"],[aria-label$=" звезд"],[aria-label$=" звёзд"],svg[data-icon="star"],svg[class~="star" i]';
    const keep = '[title="More" i],[aria-label="More actions" i],[aria-label*="continue" i],[aria-label*="regenerate" i],[aria-label*="Продолжить"],[aria-label*="Перегенерировать"],[aria-label*="действия"],[title="Ещё"],[title="Еще"]';
    const stars = new Set();
    for (const el of footer.querySelectorAll('*')) {
      const glyphs = !el.childElementCount && /^[☆★⭐]{1,5}$/.test(el.textContent.trim());
      if (!glyphs && !el.matches(group+','+star)) continue;
      const target = el.closest('button,[role=radio]') || el;
      if (target===footer || !footer.contains(target)) continue;
      if (!target.matches(keep) && !target.querySelector(keep)) stars.add(target);
    }
    // Some Janitor builds use five identical, unlabelled SVG buttons.
    for (const el of footer.querySelectorAll('div,span')) {
      if (el.childElementCount!==5 || el.querySelector(keep)) continue;
      const paths=Array.from(el.children,node=>node.querySelector('svg path')?.getAttribute('d'));
      if (paths[0] && paths.every(path=>path===paths[0])) stars.add(el);
    }
    for (const el of footer.querySelectorAll('[data-lens-stars]')) if (!stars.has(el)) el.removeAttribute('data-lens-stars');
    for (const el of stars) el.toggleAttribute('data-lens-stars',true);
  }

  // Track the first visible row so that late-loading previews above it
  // don't drag the reader away. Let the site handle list and swipe changes.
  let list, anchor;
  function remember() {
    anchor = null;
    if (!list || list.scrollHeight-list.clientHeight-list.scrollTop<16) return;
    const top = list.getBoundingClientRect().top;
    for (const row of list.querySelectorAll('[data-lens-speaker]')) {
      const box = row.getBoundingClientRect();
      if (box.bottom<=top || !box.height) continue;
      anchor = {row,top:box.top,scroll:list.scrollTop};
      break;
    }
  }
  function restore() {
    if (anchor?.row.isConnected && list?.isConnected && list.scrollTop===anchor.scroll) {
      const shift = anchor.row.getBoundingClientRect().top-anchor.top;
      if (Math.abs(shift)>=1) list.scrollTop+=shift;
    }
    remember();
  }
  const measured = new ResizeObserver(restore);
  const mounted = new Set();
  function followList(next) {
    if (list===next) return;
    list?.removeEventListener('scroll',remember);
    measured.disconnect();
    mounted.clear();
    anchor = null;
    list = next;
    list?.addEventListener('scroll',remember,{passive:true});
  }
  let scheduled = false;
  function markAside(p) {
    // A parenthetical aside is prose unless the author labels it OOC.
    p.toggleAttribute('data-lens-ooc',/^\s*[\[(]?\s*OOC(?:\s*:|\]|\))/i.test(p.textContent));
  }
  function refresh() {
    scheduled = false;
    const story = root.hasAttribute('data-lens-adaptive');
    const markdown = root.hasAttribute('data-lens-markdown');
    if (!story && !markdown) return;
    if (story) {
      followComposer(document.querySelector(input),document.querySelector(scroller+' > div:empty:last-child[style*="height"]'));
      followList(document.querySelector(scroller));
      for (const footer of document.querySelectorAll(main+' [class*="_messageFooterWithRating_"]')) hideStars(footer);
    }
    const stale = new Set(mounted);
    for (const wrapper of document.querySelectorAll(selector)) {
      // Prefer the innermost wrapper on builds with both an ID and a <li>.
      if (wrapper.querySelector(lensHistory.messageSelector)) {
        wrapper.removeAttribute('data-lens-speaker');
        continue;
      }
      const role = story && lensHistory.identify(wrapper)?.row.role;
      if (role === 'assistant' || role === 'user') {
        if (wrapper.dataset.lensSpeaker !== role) wrapper.dataset.lensSpeaker = role;
        stale.delete(wrapper);
        if (list && !mounted.has(wrapper)) {
          mounted.add(wrapper);
          measured.observe(wrapper);
        }
      } else wrapper.removeAttribute('data-lens-speaker');
      if (markdown) {
        for (const p of wrapper.querySelectorAll('[class*="_messageBody_"] p')) markAside(p);
      }
    }
    for (const row of stale) {
      measured.unobserve(row);
      mounted.delete(row);
      if (anchor?.row===row) anchor=null;
    }
    if (!anchor) remember();
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(refresh);
  }
  const watched = [lensHistory.messageSelector,input,scroller].join(',');
  const observer = new MutationObserver(records=>{
    for (const record of records) {
      if (record.type==='characterData') {
        if (!root.hasAttribute('data-lens-markdown')) continue;
        const paragraph=record.target.parentElement?.closest('[class*="_messageBody_"] p');
        if (paragraph) markAside(paragraph);
        continue;
      }
      if (record.type === 'attributes' || record.target.parentElement?.closest(lensHistory.messageSelector)
          || record.target.matches?.(watched) || composer?.isConnected === false
          || [...record.addedNodes,...record.removedNodes].some(el=>el.matches?.(watched) || el.querySelector?.(watched))) {
        schedule();
        return;
      }
    }
  });
  function active() {return !!chat() && feature('reading') && enabled()}
  function mount() {
    observer.disconnect();
    const on = active();
    const markdown = !!chat() && feature('markdown');
    root.toggleAttribute('data-lens-adaptive',on);
    root.toggleAttribute('data-lens-narrow',on && typeof lensFeatures!=='undefined' && !!lensFeatures.narrow?.());
    root.toggleAttribute('data-lens-markdown',markdown);
    if (!on) {
      followComposer(null,null);
      followList(null);
      for (const row of document.querySelectorAll('[data-lens-speaker]')) row.removeAttribute('data-lens-speaker');
      for (const rating of document.querySelectorAll('[data-lens-stars]')) rating.removeAttribute('data-lens-stars');
    }
    if (!markdown) for (const p of document.querySelectorAll('[data-lens-ooc]')) p.removeAttribute('data-lens-ooc');
    if (!on && !markdown) return;
    observer.observe(document.body,{subtree:true,childList:true,characterData:markdown,attributeFilter:['data-message-id','data-chat-message-id','data-index']});
    refresh();
  }
  window.addEventListener('lens-history-changed',schedule);
  window.addEventListener('lens-location',mount);
  window.addEventListener('lens-features-changed',mount);
  window.addEventListener('storage',()=>{
    if (active() !== root.hasAttribute('data-lens-adaptive')) mount();
  });
  mount();
  return {enabled,setEnabled(adaptive) {
    const id = chat();
    if (!id) return;
    lensContext.save(id,{...lensContext.read(id),adaptive});
    mount();
  }};
})();
