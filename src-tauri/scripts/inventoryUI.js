// The same editor manages the active inventory and individual message snapshots.
// The item list stays local. Only categories requested for display go on cards.
const lensInventoryUI = ({get,icon,open,dialog,symbol,save}) => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const translateMarkup=tr.html || tr;
  const panel = get('tracking');
  const style = document.createElement('style');
  style.textContent = `
    #inventoryOptions { border-bottom:1px solid var(--line); padding-bottom:12px; margin-bottom:8px }
    #inventoryOptions .hint { margin-top:0 }
    #inventoryFilter { min-width:0; height:36px; text-overflow:ellipsis }
    #addItem { flex:none; gap:5px; padding:7px; color:var(--accent); margin-right:-7px }
    #addItem svg { color:inherit }
    #inventoryList { max-height:min(50dvh,420px); overflow:auto; scrollbar-width:thin; overscroll-behavior:contain;
      margin:2px -8px -6px; padding:3px; scroll-padding-top:36px }
    #inventoryList h3 { display:flex; align-items:center; gap:8px; margin:6px 0 0; padding:6px;
      position:sticky; top:-3px; background:var(--lens-surface,#303137); z-index:1 }
    #inventoryList h3:first-child { margin-top:0 }
    #inventoryList h3 small { text-transform:none; letter-spacing:0; font-weight:400 }
    #inventoryList h3::after { content:''; height:1px; flex:1; background:var(--line) }
    #inventoryList button { width:100%; padding:10px 6px; text-align:left; gap:8px }
    #inventoryList .details { flex:1; min-width:0; display:grid; grid-template-columns:minmax(0,1fr); gap:2px }
    #inventoryList .details > span:first-child { font-weight:530 }
    #inventoryList .details small { display:flex; align-items:center; gap:4px }
    #inventoryList .details small svg { width:13px; height:13px }
    #inventoryList .tags { display:flex; flex-wrap:wrap; gap:4px; margin-top:3px }
    #inventoryList .tags:empty { display:none }
    #inventoryList .tags span { font-size:11px; color:var(--accent); padding:1px 6px;
      border-radius:6px; background:color-mix(in srgb,var(--accent) 10%,transparent) }
    #inventoryList strong { font-weight:550; font-size:13px; font-variant-numeric:tabular-nums;
      white-space:nowrap; min-width:42px; text-align:center; color:var(--accent);
      background:var(--lens-raised,#ffffff0a); padding:3px 7px; border-radius:7px }
    #inventoryList button > svg { width:15px }
    #inventoryDetails { font-size:13px; color:var(--dim) }
    #inventoryDetails summary { cursor:pointer }
    #inventoryDetails p { margin-top:5px }
    #inventoryList .hint { margin:12px 5px }
    #tracking #inventoryItem .save { flex-wrap:wrap }
    #tracking #inventoryItem button { padding:8px 10px }
    #deleteItem { margin:0 auto 0 -8px; color:#ffabab }
    #inventoryItem .hint { margin:0 }
  `;
  dialog.getRootNode().append(style);

  const categoryName = value=>value[0].toUpperCase()+value.slice(1);
  const title = value=>tr(categoryName(value));
  const ownerTitle = name=>name==='user'?tr('You'):name==='char'?tr('Character'):name;
  const itemCount = n=>tr(n===1?'{count} item':'{count} items').replace('{count}',n);
  const options = lensInventory.categories.map(c=>`<option value="${c}">${categoryName(c)}</option>`).join('');

  function manager(field,row,mode='inventory') {
    const items = lensTrackers.inventory(row).items;
    panel.innerHTML = translateMarkup(`
      <div id="inventory">
        <div id="inventoryBrowser">
          <div id="inventoryOptions">
            <label class="row"><span>Allow model lookups</span><input id="inventoryLookup" type="checkbox"></label>
            <p class="hint" id="lookupHelp">Live lookups require Chat Completions with tools. Replies appear all at once. A lookup adds one provider request.</p>
            <p id="inventoryPaused" class="hint">Enable Inventory in Scene Tracking to use it in replies.</p>
          </div>
          <p class="hint" id="inventoryScope">Edit the inventory at this point in the chat.</p>
          <div class="row">
            <select id="inventoryFilter" aria-label="Filter by category"><option value="">All categories</option>${options}</select>
            <button type="button" id="addItem">${symbol('add')}Add item</button>
          </div>
          <div id="inventoryList"></div>
        </div>
        <form id="inventoryItem" hidden autocomplete="off">
          <label>Item name<input name="name" required maxlength="80" placeholder="Gold coins">
            <span class="hint">Use one name, such as US Dollars. Put other names in Tags.</span>
          </label>
          <div class="pair">
            <label>Category<select name="category">${options}</select></label>
            <label>Quantity<input name="quantity" type="number" min="1" max="2147483647" step="1" required></label>
          </div>
          <label>Owner<input name="owner" required maxlength="48" placeholder="user, char or a name">
            <span class="hint">Use “user” for your persona, “char” for the main character or enter another character’s name.</span>
          </label>
          <label>Tags<input name="tags" maxlength="154" placeholder="Optional, separated by commas">
            <span class="hint">Enter up to six tags of 24 characters each, separated by commas. Example tags include usd, $, bucks, cash.</span>
          </label>
          <div class="save">
            <button type="button" id="deleteItem">Delete</button>
            <button type="button" id="cancelItem">Cancel</button>
            <button type="submit" id="saveItem">Save item</button>
          </div>
        </form>
      </div>`);
    const filter = get('inventoryFilter');
    const list = get('inventoryList');
    const form = get('inventoryItem');
    const add = get('addItem');
    const lookup = get('inventoryLookup');
    get('inventoryOptions').hidden = !!row || mode === 'bag';
    get('inventoryScope').hidden = !row;
    get('inventoryPaused').hidden = field.enabled;
    lookup.checked = !!field.lookup;
    const warning=typeof lensModelRoutes!=='undefined' && (lensModelRoutes.limited() ?
      tr('Choose Proxy in Janitor to use model lookups.') :
      new lensModelRoutes.Routes(lensAttachmentChat()?.id).toolWarning);
    if (warning) {
      get('lookupHelp').textContent = warning;
    } else if (!lookup.checked) {
      get('lookupHelp').textContent = tr('The model can request categories for its next turn. Live lookups require Chat Completions with tools and can add one provider request.');
    }
    lookup.onchange = ()=>{
      const settings = lensTrackers.settings();
      settings.fields.find(f=>f.id === field.id).lookup = lookup.checked;
      save(()=>lensTrackers.configure(settings),()=>reopen(filter.value),()=>lookup.checked=!!field.lookup,
        lookup.closest('label').querySelector('span'));
    };
    add.disabled = items.length >= 128;
    if (add.disabled) add.title = tr('This inventory holds up to 128 items.');
    add.onclick = ()=>edit();
    filter.onchange = showList;
    showList();

    function showList() {
      list.replaceChildren();
      list.scrollTop=0;
      for (const category of lensInventory.categories) {
        if (filter.value && filter.value!==category) continue;
        const group=items.filter(item=>item.category===category);
        if (!group.length) continue;
        const heading=document.createElement('h3');
        const count=document.createElement('small');
        count.textContent=itemCount(group.length);
        heading.append(title(category),count);
        list.append(heading);
        for (const item of group) renderItem(item);
      }
      if (!list.childElementCount) {
        const hint = document.createElement('p');
        hint.className = 'hint';
        hint.textContent = filter.value ? tr('No items in this category.') : tr('Add an item to set a starting balance or record a possession.');
        list.append(hint);
      }
    }

    function renderItem(item) {
      const button = document.createElement('button');
      button.type = 'button';
      button.innerHTML = `<span class="details"><span dir="auto"></span><small>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" aria-hidden="true">
          <circle cx="8" cy="5" r="3"/><path d="M2.5 14a5.5 4.5 0 0 1 11 0"/>
        </svg><bdi></bdi></small><span class="tags"></span></span>
        <strong></strong>${icon('right')}`;
      button.querySelector('.details span').textContent = item.name;
      const owner=ownerTitle(item.owner);
      button.querySelector('bdi').textContent=owner;
      button.querySelector('small').title=tr('Owner · ')+owner;
      button.setAttribute('aria-label',item.name+tr(', quantity ')+item.quantity+tr(', owner ')+owner);
      button.querySelector('strong').textContent = '× '+item.quantity;
      for (const tag of item.tags) {
        const chip = document.createElement('span');
        chip.textContent = tag;
        button.querySelector('.tags').append(chip);
      }
      button.onclick = ()=>edit(item,button);
      list.append(button);
    }

    function reopen(category) {
      open(mode,row);
      const select = get('inventoryFilter');
      select.value = category;
      select.onchange();
    }

    function edit(item,trigger=add) {
      const feedback = panel.querySelector('[role=alert]');
      feedback.textContent = '';
      get('inventoryBrowser').hidden = true;
      form.hidden = false;
      const {name,owner,category,quantity,tags} = form.elements;
      name.value = item?.name || '';
      owner.value = item?.owner || 'user';
      category.value = item?.category || filter.value || 'other';
      quantity.value = item?.quantity ?? 1;
      tags.value = item?.tags.join(', ') || '';
      name.focus();
      const commit = (next,selected)=>save(()=>{
        if (JSON.stringify(items) !== JSON.stringify(lensTrackers.inventory(row).items)) {
          throw new Error(tr('Inventory changed. Reopen it before making edits.'));
        }
        return row ? lensTrackers.update(row,{inventory:next}) : lensTrackers.setInventory(next);
      },()=>reopen(selected),null,next.length<items.length ? remove : get('saveItem'));
      get('cancelItem').onclick = ()=>{
        feedback.textContent = '';
        form.hidden = true;
        get('inventoryBrowser').hidden = false;
        trigger.focus();
      };
      const remove = get('deleteItem');
      remove.hidden = !item;
      remove.textContent = tr('Delete');
      let confirming=false;
      remove.onclick = ()=>{
        if (!confirming) {
          confirming=true;
          remove.textContent = tr('Confirm delete');
          return;
        }
        commit(items.filter(i=>i.id !== item.id),filter.value);
      };
      form.onsubmit = e=>{
        e.preventDefault();
        const updated = {...item,name:name.value.trim(),owner:owner.value.trim(),category:category.value,
          quantity:quantity.valueAsNumber,tags:tags.value.split(',').map(t=>t.trim()).filter(Boolean)};
        const next = item ? items.map(i=>i.id === item.id ? updated : i) : [...items,updated];
        commit(next,filter.value && updated.category);
      };
    }
  }

  function message(form,row,field,beforeOpen) {
    const state = lensTrackers.values(row)?.inventory;
    const button = document.createElement('button');
    button.id = 'messageInventory';
    button.type = 'button';
    button.className = 'row';
    button.innerHTML = symbol('inventory')+'<span></span><small></small>'+icon('right');
    button.querySelector('span').textContent = lensTrackers.displayName?.(field) ?? field.name;
    button.querySelector('small').textContent = itemCount((state || lensTrackers.inventory(row)).items.length);
    button.onclick = ()=>{
      beforeOpen();
      open('inventory',row);
    };
    form.append(button);
    const details=document.createElement('details');
    details.id='inventoryDetails';
    details.innerHTML=translateMarkup('<summary>Details</summary>');
    function hint(text,warning=false) {
      const p = document.createElement('p');
      p.className = warning ? 'hint warning' : 'hint';
      p.textContent = text;
      (warning ? form : details).append(p);
    }
    if (!state) return;
    if (state.lookups?.length) hint(tr('Model lookups · ')+state.lookups.join(' / '));
    if (state.prepare?.length) hint(tr('Next reply · ')+state.prepare.map(title).join(', '));
    if (state.error) hint(lensInventory.describeError(state.error),true);
    if (details.childElementCount>1) form.append(details);
  }

  function display(state) {
    if (!state?.show?.length) return '';
    return state.show.map(category=>{
      const items = state.items.filter(i=>i.category === category);
      return title(category)+' · '+(items.map(i=>i.name+' × '+i.quantity+' ('+i.owner+')').join(', ') || tr('Empty'));
    }).join('\n');
  }
  return {manager,message,display};
};
