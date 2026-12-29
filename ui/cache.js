(() => {
  const t = window.lensT || ((key, vars) => key.replace(/\{(\w+)\}/g, (token,k) => vars?.[k] ?? token));
  const { invoke } = window.__TAURI__.core;
  const find = id => document.getElementById(id);
  const list = find('chats');
  const unassigned = find('unassigned');
  const dialog = document.querySelector('dialog');
  const cancel = find('cancel');
  const confirm = find('confirm');
  const notice = find('notice');
  const refresh = find('refresh');
  let request = 0;
  let selected;
  let loading = false;
  let clearing = false;

  function size(bytes) {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let unit = 0;
    while (bytes >= 1024 && unit < units.length - 1) {
      bytes /= 1024;
      ++unit;
    }
    return (Math.round(bytes * 10) / 10).toLocaleString(t.locale || 'en',{useGrouping:false}) + ' ' + t(units[unit]);
  }

  function usage({bytes,files,shared,illustrations}) {
    return size(bytes) + ' · ' +
      counted(files,'file') + (shared ? ' · ' + t('{n} shared',{n:shared}) : '') +
      (illustrations ? ' · ' + counted(illustrations,'illustration') : '');
  }

  const scopes = find('scopes');
  const options = [...scopes.querySelectorAll('input')];
  const counted = (n,label) => t('{n} '+label+(n===1 ? '' : 's'),{n});
  function records({story,web,preferences}) {
    return [
      story?.journal && (story.scenes ? counted(story.scenes,'scene') : t('Journal')),
      story?.sources && counted(story.sources,'archive'),
      story?.tracking && (story.snapshots ? counted(story.snapshots,'snapshot') : t('Trackers')),
      web && counted(web,'web result'), preferences && t('Settings')
    ].filter(Boolean).join(' · ');
  }
  function describe() {
    const entry=selected;
    const scope=options.find(input=>input.checked)?.value;
    const older=entry.id===null;
    const files=scope==='files' || scope==='all';
    const story=scope==='story' || scope==='all';
    const impact=[];
    find('question').textContent=t(older ? 'Clear unassigned files?' : 'Manage local data');
    confirm.textContent=t({files:'Clear files',story:'Clear story data',web:'Clear web cache',all:'Remove local data'}[scope]);
    if (older) {
      impact.push('These files are not linked to a chat yet. Deleting them may break attachments in older chats. This cannot be undone.');
    } else {
      if (files) {
        if (entry.files) {
          const amount=size(Math.max(0,entry.bytes-(entry.shared_bytes || 0)));
          impact.push(t(entry.illustrations ? 'Removes {amount} of illustrations, their prompts and attachments.' :
            'Removes {amount} of saved attachments.',{amount}));
          impact.push('Shared files stay in known chats. Open older forks first.');
        }
        impact.push('Unsent attachments will be lost.');
      }
      if (story && entry.story) impact.push('Deletes memory, archives, map, tasks, trackers, inventory, saved web sources and unsaved story edits.');
      if (scope==='web') impact.push('Clears temporary web results. Saved source lists stay available.');
      if (scope==='all') impact.push('Resets chat settings, exclusions and web cache.');
      impact.push('Janitor messages, synced summary and shared library stay intact.');
    }
    find('impact').textContent=impact.map(key=>t(key)).join(' ');
  }
  scopes.onchange=describe;

  function ask(entry,label) {
    selected=entry;
    const older=entry.id===null;
    const details=older ? [usage(entry)] : [];
    const name=older ? '' : label+' · ID '+entry.id;
    find('target').textContent=[name,...details].filter(Boolean).join(' · ');
    scopes.hidden=older;
    const available={files:entry.files>0,story:!!entry.story,web:entry.web>0,all:!older};
    for(const input of options) {
      input.disabled=input.parentElement.hidden=!available[input.value];
      input.checked=false;
    }
    options.find(input=>!input.disabled).checked=true;
    describe();
    find('failure').textContent='';
    confirm.disabled=loading;
    dialog.showModal();
    dialog.scrollTop=0;
  }

  function render(summary) {
    find('total').textContent = t('{usage} on this device',{usage:usage(summary)});
    const entries = summary.chats.map(chat => ({
      ...chat, untitled:!chat.title.trim(), title:chat.title.trim() || t('Untitled chat'),
    })).sort((a,b) => Number(b.current) - Number(a.current));
    const groups = new Map();
    for (const {title, id} of entries) {
      if (!groups.has(title)) groups.set(title, []);
      groups.get(title).push(id);
    }
    const previous = document.activeElement?.closest('li')?.dataset.id;
    const rows = document.createDocumentFragment();
    let restore;
    for (const chat of entries) {
      const row = find('chat').content.firstElementChild.cloneNode(true);
      const button = row.querySelector('button');
      const peers = groups.get(chat.title);
      let label = chat.title;
      if (peers.length > 1) {
        let length=6;
        while (length<chat.id.length && peers.some(id=>id!==chat.id && id.endsWith(chat.id.slice(-length)))) length++;
        label+=' #'+chat.id.slice(-length);
        row.querySelector('code').textContent='#'+chat.id.slice(-length);
      } else if (chat.untitled) {
        label+=' #'+chat.id;
        row.querySelector('code').textContent='#'+chat.id;
      }
      row.dataset.id = chat.id;
      row.querySelector('bdi').textContent = chat.title;
      row.querySelector('.name').title = label;
      row.querySelector('.name span').textContent = t('Current');
      row.querySelector('.name span').hidden = !chat.current;
      button.textContent = t('Manage');
      row.querySelector('.details').textContent = chat.files ? usage(chat) : '';
      row.querySelector('.story').textContent=records(chat);
      button.setAttribute('aria-label', t('Manage local data for {name}',{name:label}));
      button.onclick = () => ask(chat, label);
      if (chat.id === previous) restore = button;
      rows.append(row);
    }
    list.replaceChildren(rows);
    find('assigned').hidden = !entries.length;
    const older = { ...summary.unassigned, id:null };
    unassigned.hidden = !older.files;
    unassigned.querySelector('.details').textContent = usage(older);
    unassigned.querySelector('button').onclick = () => ask(older);
    find('empty').hidden = !!summary.files || !!entries.length;
    find('contents').hidden = false;
    if (previous) (restore || refresh).focus({ preventScroll:true });

    // A background update must never silently change what the user agreed to clear.
    if (dialog.open) {
      const now = selected.id === null ? older : entries.find(chat => chat.id === selected.id);
      if (!now || ['files','shared','illustrations','bytes','title','revision','web','preferences'].some(field => now[field] !== selected[field]) || now.story?.revision!==selected.story?.revision) {
        dialog.close();
        notice.textContent = t('The files changed. Review the updated list before clearing.');
        refresh.focus();
      }
    }
  }

  async function load() {
    if (clearing) return;
    const version = ++request;
    loading = true;
    confirm.disabled = true;
    refresh.setAttribute('aria-busy', 'true');
    try {
      const summary = await invoke('cache_summary');
      if (version !== request) return;
      notice.textContent = '';
      render(summary);
    } catch {
      if (version !== request) return;
      if (dialog.open) dialog.close();
      find('total').textContent = t('Storage unavailable');
      find('contents').hidden = true;
      notice.textContent = t('Could not load local storage. Refresh to retry pending cleanup.');
    } finally {
      if (version === request) {
        loading = false;
        confirm.disabled = false;
        refresh.removeAttribute('aria-busy');
      }
    }
  }

  confirm.onclick = async () => {
    if (!dialog.open || loading || clearing) return;
    clearing = cancel.disabled = confirm.disabled = true;
    confirm.setAttribute('aria-busy','true');
    find('failure').textContent = '';
    try {
      const scope=options.find(input=>input.checked).value;
      await invoke('clear_attachment_cache', {id:selected.id,scope,revision:selected.revision || '',
        storyRevision:selected.story?.revision || null});
      dialog.close();
      refresh.focus();
    } catch {
      find('failure').textContent = t('Could not clear local data. Refresh to review or retry pending cleanup.');
    } finally {
      clearing = cancel.disabled = confirm.disabled = false;
      confirm.removeAttribute('aria-busy');
      if (dialog.open) cancel.focus();
      await load();
    }
  };
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (clearing) event.preventDefault(); };
  refresh.onclick = load;
  window.addEventListener('lens-locale',()=>{
    // Reopen the confirmation in one language, including dynamic warnings.
    if (dialog.open && !clearing) dialog.close();
    load();
  });
  window.addEventListener('focus', load);
  window.addEventListener('lens-cache-changed', load);
  load();
})();
