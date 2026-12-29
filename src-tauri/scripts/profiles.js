// Keep existing per-chat compatibility choices on upgrade. New chats use
// Janitor's normal request format without a second provider or format menu.
const lensChat = () => location.pathname.match(/^(?:\/[a-z]{2})?\/chats?\/([^/]+)/)?.[1];
const lensKey = () => 'janitor-lens:format:' + lensChat();
function lensOptions() {
  if (!lensChat()) return null;
  try {
    const old = JSON.parse(localStorage.getItem(lensKey()));
    if (old && ['standard','modern','minimal','plain','responses','completions'].includes(old.mode)) {
      return {mode:old.mode, buffered:old.buffered===true};
    }
  } catch { /* Leave unsupported or corrupt preferences inactive. */ }
  return null;
}
function lensResetTransport() {
  if (lensChat()) localStorage.removeItem(lensKey());
}
function lensTransport() {
  const options = lensOptions();
  if (options?.mode === 'responses' || options?.mode === 'completions') {
    return {protocol:options.mode, mode:options.mode === 'responses' ? 'standard' : 'plain', buffered:true};
  }
  return options;
}

(() => {
  let editor;
  function sync() {
    const model = document.getElementById('proxy-model');
    const url = document.getElementById('proxy-url');
    const key = document.getElementById('proxy-key');
    if (editor?.matches(model,url,key)) return;
    editor?.destroy();
    editor = null;
    if (model instanceof HTMLInputElement && url instanceof HTMLInputElement &&
        (!key || key instanceof HTMLInputElement)) {
      editor = new LensProxyEditor(model,url,key);
    }
  }
  new MutationObserver(sync).observe(document.body,{childList:true,subtree:true});
  sync();
})();
