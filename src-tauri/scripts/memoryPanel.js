// Extend only the live Chat Memory section. The site's tabs, resizing,
// collapse and close actions remain native. Leave the stock editor intact
// if a site update removes the integration point or storage cannot open.
const lensMemoryPanel = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const panelSelector = '[data-section="memory"][class*="_panel_"]';
  const actions = '[class*="_docsMemoryActions_"]';
  const css = document.createElement('style');
  css.textContent = `
    [data-section="memory"][data-lens-memory-panel] > [class*="_footer_"],
    [data-section="memory"][data-lens-memory-panel] [data-lens-native-summary] { display:none !important }
  `;
  document.head.append(css);

  let editor, draft, scheduled = false;
  function detach() {
    if (!editor) return;
    const {host,zone,panel,view,journal} = editor;
    journal.render = ()=>{};
    journal.cancel();
    draft = (journal.dirty || journal.preview || journal.busy === 'saving') && !journal.stale ? journal : null;
    view?.destroy();
    host.remove();
    zone.removeAttribute('data-lens-native-summary');
    panel.removeAttribute('data-lens-memory-panel');
    editor = null;
  }

  async function mount() {
    scheduled = false;
    const id = lensAttachmentChat()?.id;
    if (typeof lensFeatures!=='undefined' && !lensFeatures.on('memory')) return detach();
    const panel = id && document.querySelector(panelSelector);
    const zone = panel?.querySelector(actions)?.closest('[class*="_docsZone_"]');
    if (editor && editor.zone === zone && editor.journal.source.current()) return;
    detach();
    if (draft && !draft.source.current()) draft = null;
    if (!zone) return;
    const source = lensMemorySource.locate(zone,id);
    if (!source) return;
    const host = document.createElement('div');
    host.dataset.lensMemory = '';
    const journal = draft?.source.store === source.store && !draft.stale ? draft : new LensMemoryJournal(source);
    const pending = editor = {zone,host,panel,journal};
    const done=typeof lensFeedback!=='undefined' ? lensFeedback.progress(tr('Opening Chat Memory…')) : null;
    try {
      if (!journal.document) await journal.load();
      else journal.updateCount();
      if (editor !== pending || !zone.isConnected || !source.current() || !panel.matches(panelSelector)) return;
      pending.view = createLensMemoryUI(host,journal);
      journal.render = pending.view.refresh;
      zone.before(host);
      zone.dataset.lensNativeSummary = '';
      panel.dataset.lensMemoryPanel = '';
      draft = null;
    } catch {
      if (editor !== pending) return;
      detach();
      lensContext.notify(tr('Could not open the local journal. The Janitor summary is still available.'));
    } finally { done?.(); }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(mount);
  }
  new MutationObserver(records=>{
    if (editor && !editor.zone.isConnected) return schedule();
    for (const record of records) {
      if (record.type==='attributes' || [...record.addedNodes].some(el=>
        el.matches?.(panelSelector+','+actions) || el.querySelector?.(actions))) return schedule();
    }
  }).observe(document.body,{subtree:true,childList:true,attributeFilter:['data-section']});
  window.addEventListener('lens-locale',()=>{
    if (!editor?.view || editor.journal.busy) return;
    detach();
    schedule();
  });
  window.addEventListener('lens-story-reset',()=>{
    if (editor) editor.journal.stale=true;
    detach();
    draft=null;
    schedule();
  });
  window.addEventListener('lens-location',schedule);
  window.addEventListener('lens-features-changed',schedule);
  window.addEventListener('lens-history-changed',()=>{
    if (editor?.view && editor.journal.source.current()) {
      editor.journal.updateCount();
      editor.view.refresh();
    }
  });
  schedule();
  return {
    session(chat) {
      const current = editor?.journal ?? draft;
      if (current?.document && current.source.chat===chat && current.source.current()) return current;
    }
  };
})();
