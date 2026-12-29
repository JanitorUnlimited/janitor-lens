// Janitor greys out its header during proxy editing. Its own close handler
// already asks before discarding edits, so keep that handler in control.
(() => {
  const style = document.createElement('style');
  style.textContent = `
    [class*="_panel_"] > [class*="_header_"]:has(button:is([aria-label="Close panel"],[aria-label="Закрыть панель"])) {
      position:relative; z-index:5;
    }
    [class*="_panel_"] [class*="_headerLeft_"] > button:is(
      [aria-label="Close panel"], [aria-label="Collapse panel"], [aria-label="Expand panel"],
      [aria-label="Закрыть панель"], [aria-label="Свернуть панель"], [aria-label="Развернуть панель"]
    ) { pointer-events:auto !important; cursor:pointer; position:relative; }
    [class*="_header_"][class*="_panelBlurred_"]:has(button:is([aria-label="Close panel"],[aria-label="Закрыть панель"])) {
      opacity:1 !important;
    }
    [class*="_header_"][class*="_panelBlurred_"]:has(button:is([aria-label="Close panel"],[aria-label="Закрыть панель"])) > :not([class*="_headerLeft_"]) {
      opacity:.4;
    }
  `;
  document.head.append(style);
  // Embedded browsers may ignore modifier clicks on links.
  function openLink(event) {
    if (event.defaultPrevented || !((event.button === 0 && (event.metaKey || event.ctrlKey)) || event.button === 1)) return;
    const link = event.target.closest?.('a[href]');
    if (!link || link.origin !== location.origin || link.hasAttribute('download')) return;
    event.preventDefault();
    event.stopPropagation();
    window.open(link.href, '_blank', 'noopener');
  }
  document.addEventListener('click', openLink, true);
  document.addEventListener('auxclick', openLink, true);
})();
