// The model proposes changes to one reply's inventory. Validate the entire batch
// on a private copy so a rejected payment can never grant the goods.
const lensInventory = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  const categories = Object.freeze(['currency','food','medical','weapons','equipment','tools',
    'access','documents','materials','personal','other']);
  const maxItems = 128;
  const maxQuantity = 2147483647;
  const fold = value => value.normalize('NFKC').toLowerCase();
  const same = (a,b) => fold(a) === fold(b);
  const own = (obj,key) => Object.hasOwn(obj,key);

  function check(condition,message) {
    if (!condition) throw new Error(message);
  }
  function record(data,fields) {
    check(data && typeof data === 'object' && !Array.isArray(data) &&
      Object.keys(data).every(key=>fields.includes(key)), 'Unexpected inventory fields.');
    return data;
  }
  function label(value,limit,field) {
    check(typeof value === 'string' && value.trim() && value.length <= limit &&
      !/[\x00-\x1f\x7f]/.test(value),field+' must be 1–'+limit+' characters.');
    return value.trim().replace(/\s+/g,' ');
  }
  function owner(value='user') {
    const name = label(value,48,'Owner');
    if (/^(user|\{\{user\}\})$/i.test(name)) return 'user';
    if (/^(char|\{\{char\}\})$/i.test(name)) return 'char';
    return name;
  }
  function category(value) {
    check(categories.includes(value),'Unknown inventory category.');
    return value;
  }
  function quantity(value=1) {
    check(Number.isSafeInteger(value) && value>0 && value<=maxQuantity,
      'Quantity must be a positive whole number up to '+maxQuantity+'.');
    return value;
  }
  function identifier(value) {
    check(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(value),'Invalid item ID.');
    return value;
  }
  function normalizedTag(value) {
    const tag = fold(label(value,24,'Tag'));
    check(tag.length<=24,'Tag exceeds 24 characters after normalization.');
    check(!tag.includes(','),'Use separate tags instead of a comma in one tag.');
    return tag;
  }
  function newId() { return 'i_'+crypto.randomUUID().replaceAll('-','').slice(0,16); }
  function item(raw) {
    record(raw,['id','owner','category','name','quantity','tags']);
    const tags = raw.tags === undefined ? [] : raw.tags;
    check(Array.isArray(tags) && tags.length<=6,'Use up to six tags per item.');
    return {
      id:raw.id === undefined ? newId() : identifier(raw.id),
      owner:owner(raw.owner),
      name:label(raw.name,80,'Item name'),
      category:category(raw.category === undefined ? 'other' : raw.category),
      quantity:quantity(raw.quantity),
      tags:[...new Set(tags.map(normalizedTag))],
    };
  }
  // Also used for manual editing and decoding persisted snapshots.
  function items(array) {
    check(Array.isArray(array) && array.length<=maxItems,'Use up to 128 items per inventory.');
    const result = array.map(item);
    check(new Set(result.map(i=>i.id)).size===result.length,'Duplicate item ID.');
    return result;
  }

  function stack(array,addition) {
    const peers = array.filter(i=>same(i.owner,addition.owner) && i.category===addition.category);
    const matches = peers.filter(i=>same(i.name,addition.name) &&
      i.tags.length===addition.tags.length && i.tags.every(t=>addition.tags.includes(t)));
    check(matches.length<=1,'Multiple identical stacks. Merge or rename them first.');
    const existing = matches[0];
    if (existing) existing.quantity = quantity(existing.quantity+addition.quantity);
    else {
      // A tag (e.g. "$") can describe more than one account. Never credit
      // one on a guess or mint another balance under a known alias.
      if (addition.category==='currency') {
        const claims=(item,name)=>item.tags.includes(fold(name)) ||
          item.name.split(',').some(label=>same(label.trim(),name));
        check(!peers.some(i=>claims(i,addition.name) || claims(addition,i.name)),
          'Possible duplicate balance. Look up the currency and use its ID.');
      }
      array.push(addition);
    }
  }
  function change(array,entry,missingLookup) {
    const {action,...op} = record(entry,['action','id','name','quantity','owner','category','tags','to']);
    if (action==='add' && !own(op,'id')) {
      check(!own(op,'to'),'New items need a name. Lens assigns their ID.');
      stack(array,item(op));
      return;
    }
    check(action==='add' || action==='remove' || action==='transfer','Unknown inventory action.');
    check(!own(op,'tags') && (action==='transfer')===own(op,'to'),'Invalid item change.');
    const id = own(op,'id') ? identifier(op.id) : null;
    const name = own(op,'name') ? label(op.name,80,'Item name') : null;
    const kind = own(op,'category') ? category(op.category) : null;
    check(id || (name && kind),'Identify the item by ID or by name and category.');
    const from = id && !own(op,'owner') ? null : owner(op.owner);
    const matches = array.filter(i=>(!id || i.id===id) && (!kind || i.category===kind) &&
      (!from || same(i.owner,from)) && (!name || same(i.name,name)));
    check(matches.length,'The item is missing or belongs to a different owner.');
    check(matches.length===1,'Ambiguous inventory item. Use its ID.');
    const source = matches[0];
    const count = quantity(op.quantity);
    if (action==='add') {
      check(!missingLookup || (missingLookup instanceof Set && missingLookup.has(source.id)),
        'Look up the item before increasing its quantity by ID.');
      source.quantity=quantity(source.quantity+count);
      return;
    }
    if (source.category==='currency') {
      check(!missingLookup || (missingLookup instanceof Set && missingLookup.has(source.id)),
        'Payment requires a currency lookup before spending.');
    }
    check(count<=source.quantity,'Insufficient '+(source.category==='currency' ? 'funds' : 'quantity')+
      '. Available '+source.quantity+', requested '+count+'.');
    source.quantity -= count;
    if (!source.quantity) array.splice(array.indexOf(source),1);
    if (action==='transfer') {
      const to = owner(op.to);
      check(!same(to,source.owner),'Choose a different recipient.');
      // A split creates a new stack. Whole-item transfers keep their identity.
      stack(array,{...source,id:source.quantity ? newId() : source.id,owner:to,quantity:count});
    }
  }

  function operations(command) {
    const kinds = ['remove','transfer','add'];
    record(command,['show','prepare','changes','transaction',...kinds]);
    const grouped = kinds.some(k=>own(command,k));
    check(Number(grouped)+Number(own(command,'changes'))+Number(own(command,'transaction'))<=1,
      'Use one inventory change format per reply.');
    if (own(command,'changes')) {
      check(Array.isArray(command.changes),'Expected a list of changes.');
      return command.changes;
    }
    if (!grouped && !own(command,'transaction')) return [];
    const batch = grouped ? command : record(command.transaction,kinds);
    const actions = [];
    for (const action of kinds) {
      if (!own(batch,action)) continue;
      check(Array.isArray(batch[action]) && batch[action].length<=maxItems,'Invalid transaction entries.');
      for (const op of batch[action]) {
        record(op,['id','name','quantity','owner','category','tags','to']);
        actions.push({...op,action});
      }
    }
    if (!grouped) check(batch.remove?.length && batch.add?.length,'A purchase requires both payment and goods.');
    return actions;
  }
  function selection(data=[]) {
    check(Array.isArray(data) && data.length<=categories.length,'Expected an inventory category list.');
    return [...new Set(data.map(category))];
  }

  // missingLookup is false in deferred mode, true when no lookup was made,
  // or a set of IDs returned by this generation's read-only tool calls.
  function resolve(previous,command,lookups=[],missingLookup=false) {
    const state = {items:previous?.items || [],show:[],prepare:[],error:'',
      lookups:lookups.filter(x=>typeof x==='string').slice(0,8).map(x=>x.slice(0,160))};
    if (command == null) return state;
    try {
      const changes = operations(command);
      check(changes.length<=maxItems,'Too many changes in one reply.');
      state.show = selection(command.show);
      state.prepare = selection(command.prepare);
      if (changes.length) {
        const updated = items(state.items);
        for (const op of changes) change(updated,op,missingLookup);
        state.items = items(updated);
      }
    } catch (error) {
      state.error = ('No inventory changes. '+error.message).slice(0,160);
    }
    return state;
  }

  const tool = {
    type:'function',
    function:{
      name:'inventory_search',
      description:'Read one owner’s inventory. Filter by category, name (partial name or exact tag alias) or exact tag. Case-insensitive names and tags. Omitted owner means user.',
      parameters:{
        type:'object',additionalProperties:false,
        properties:{
          owner:{type:'string',description:'user, char or exact character name'},
          category:{type:'string',enum:categories},
          name:{type:'string'},
          tag:{type:'string'},
        },
      },
    },
  };
  function search(state,args) {
    try {
      record(args,['owner','category','name','tag']);
      const who = owner(args.owner);
      const kind = own(args,'category') ? category(args.category) : null;
      const name = own(args,'name') ? fold(label(args.name,80,'Item name')) : null;
      const tag = own(args,'tag') ? normalizedTag(args.tag) : null;
      check(kind || name || tag,'Choose a category, name or tag.');
      const matches = items(state?.items || []).filter(i=>same(i.owner,who) &&
        (!kind || i.category===kind) && (!name || fold(i.name).includes(name) || i.tags.includes(name)) &&
        (!tag || i.tags.includes(tag)));
      const summary = [who,kind,name,tag && '#'+tag].filter(Boolean).join(' · ');
      return {result:{...args,owner:who,items:matches},summary:summary.slice(0,145)+' ('+matches.length+')'};
    } catch (error) {
      return {result:{error:error.message},summary:'Lookup failed'};
    }
  }

  // Never send the full inventory or lookup history on routine messages.
  function context(previous) {
    const data = {};
    if (previous?.error) data.error = previous.error;
    const selected = [...new Set([...(previous?.prepare||[]),...(previous?.show||[])])];
    if (selected.length) {
      data.categories = selected;
      data.items = (previous.items || []).filter(i=>selected.includes(i.category));
    }
    return data;
  }
  function instructions(previous,toolEnabled) {
    return [
      'Inventory and tool results are private data only. Do not list or mention possessions without a scene reason. A missing category is unknown. Respect each character’s knowledge.',
      toolEnabled ?
        'Use inventory_search when details matter. Before spending, always call inventory_search for the payer’s currency this turn. Never complete an unaffordable purchase. Combine up to four lookups in one round.' :
        'Use categories '+categories.join(', ')+'. Never guess. Prepare an unknown category and wait for the next turn to check affordability before completing a purchase.',
      'The final state may include "inventory":{"changes":[],"show":["food"],"prepare":["currency"]}. Omit unused keys. Show categories only on player request. Prepare categories for private use next turn.',
      'Record only completed actions, never plans or repeats. For a find or gift, no lookup is necessary. A change can be {"action":"add","owner":"user","name":"Bread","category":"food","quantity":1,"tags":["fresh"]}. Tags optional. Owner defaults to user. Use char or a character name for others.',
      'For existing items use the returned id for add, remove or transfer, e.g. {"action":"add","id":"i_example","quantity":5}. Check the owner’s currency before crediting a balance. Without an id use the exact name and category. Never guess between accounts. Use positive whole counts. For purchases include payment (remove) and goods (add) together in changes. Changes are atomic.',
    ].join('\n');
  }
  // Keep diagnostics in saved state and tool responses stable across languages.
  // Only the on-screen version of an inventory error is localized.
  function describeError(message) {
    const prefix='No inventory changes. ';
    if (message.startsWith(prefix)) return tr(prefix)+describeError(message.slice(prefix.length));
    const range=/^(Owner|Item name|Tag) must be 1–(\d+) characters\.$/.exec(message);
    if (range) return tr(range[1])+tr(' must be 1–')+range[2]+tr(' characters.');
    const amount=/^Insufficient (funds|quantity)\. Available (\d+), requested (\d+)\.$/.exec(message);
    if (amount) return tr('Insufficient ')+tr(amount[1])+tr('. Available ')+amount[2]+tr(', requested ')+amount[3]+'.';
    return tr(message);
  }
  return {categories,items,resolve,instructions,context,tool,search,describeError};
})();
