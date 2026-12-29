(() => {
  const t = window.lensT || (key => key);
  if (Object.hasOwn(t,'bind')) {
    t.bind(document.body);
    t.bind(document.querySelector('title'));
  }
  const root = document.documentElement;
  if (window.lensBuild?.dev) root.dataset.dev='';
  const tabs = document.querySelector('#tabs');
  const template = document.querySelector('#tab');
  const status = document.querySelector('[role=status]');
  const control = name => document.querySelector('[data-action="' + name + '"]');
  const { invoke } = window.__TAURI__.core;
  let active;
  let version = 0;

  function render(state) {
    root.dataset.lensTheme = state.theme;
    root.toggleAttribute('data-lens-inset', state.inset);
    control('back').disabled = !state.back;
    control('forward').disabled = !state.forward;

    // Keep each tab's controls, focus and scroll position across title updates.
    const focused = document.activeElement.closest('li');
    const index = [...tabs.children].indexOf(focused);
    const rows = new Map([...tabs.children].map(row => [row.dataset.id, row]));
    const open = new Set(state.pages.map(page => page.id));
    for (const [id, row] of rows) if (!open.has(id)) row.remove();
    state.pages.forEach(({ id, title }, i) => {
      const row = rows.get(id) || template.content.firstElementChild.cloneNode(true);
      const select = row.firstElementChild;
      const close = row.lastElementChild;
      const name = title.trim() || 'JanitorAI';
      row.dataset.id = id;
      row.classList.toggle('active', id === state.active);
      if (id === state.active) select.setAttribute('aria-current', 'page');
      else select.removeAttribute('aria-current');
      if (select.textContent !== name) select.textContent = select.title = name;
      close.title = t('Close Tab');
      close.setAttribute('aria-label', t('Close') + ' ' + name);
      if (row !== tabs.children[i]) tabs.insertBefore(row, tabs.children[i] || null);
    });
    if (focused && !focused.isConnected) {
      const next = tabs.children[index] || tabs.lastElementChild;
      (next?.firstElementChild || control('new')).focus();
    }
    if (active !== state.active) {
      active = state.active;
      tabs.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
    }
  }

  async function refresh() {
    const request = ++version;
    try {
      const state = await invoke('sidebar_state');
      if (request !== version) return;
      render(state);
      status.textContent = '';
    } catch {
      if (request === version) status.textContent = t('Could not load open tabs.');
    }
  }

  async function dispatch(action, id) {
    status.textContent = '';
    try {
      if (action === 'updates') {
        if (window.lensBuild?.dev === false) await invoke('open_updates');
        return;
      }
      await invoke('sidebar_action', id === undefined ? { action } : { action, id });
    } catch {
      status.textContent = t('Could not complete that action. Try again.');
    }
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button && !button.disabled) dispatch(button.dataset.action, button.closest('li')?.dataset.id);
  });
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (event.key === 'Escape' && !event.repeat) {
      event.preventDefault();
      return dispatch('toggle');
    }
    const row = event.target.closest('li');
    if (!row) return;
    const next = {
      ArrowDown: row.nextElementSibling, ArrowUp: row.previousElementSibling,
      Home: tabs.firstElementChild, End: tabs.lastElementChild,
    }[event.key];
    if (!next) return;
    event.preventDefault();
    (event.target === row.lastElementChild ? next.lastElementChild : next.firstElementChild).focus();
  });

  window.addEventListener('lens-sidebar-refresh', refresh);
  window.addEventListener('lens-locale', refresh);
  if (window.lensBuild?.dev === false) {
    let revision = 0;
    async function refreshUpdates() {
      const request = ++revision;
      const info = await invoke('update_status').catch(() => null);
      if (request === revision) control('updates').hidden = info?.state !== 'available';
    }
    window.addEventListener('lens-update-changed', refreshUpdates);
    refreshUpdates();
  }
  refresh();
})();
