// The site also serves sign-in and intermediate pages. Keep the browser's own
// networking and editor there. Enable Lens only once JanitorAI's UI exists.
(() => {
  if (window !== window.top || !['https://janitorai.com', 'https://www.janitorai.com'].includes(location.origin)) return;
  function ready() {
    if (!document.body || /^(?:\/[a-z]{2})?\/(?:sign-in|sign-up|login|auth)(?:\/|$)/.test(location.pathname)) return false;
    if (/^(?:\/[a-z]{2})?\/chats?\/[^/]+/.test(location.pathname) && document.getElementById('root')) return true;
    return /janitor\s*ai/i.test(document.title) || document.querySelector(
      'a[href^="/"][href*="/characters/"], a[href^="/"][href*="/chats/"], textarea, [contenteditable="true"]'
    );
  }

  function start() {
    if (!ready()) return;
    watcher.disconnect();
    document.removeEventListener('readystatechange',start);
    /* LENS_PLATFORM */
    const localStorage=typeof lensAccount!=='undefined' ? lensAccount.storage : window.localStorage;
    /* LENS_INTEGRATION */
  }

  // Deferred scripts run after the parser reaches interactive, but before
  // DOMContentLoaded. They may issue the only request for a chat's history.
  const watcher = new MutationObserver(start);
  watcher.observe(document, { subtree:true, childList:true });
  document.addEventListener('readystatechange',start);
  start();
})();
