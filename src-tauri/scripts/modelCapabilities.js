// Display hints only. A missing catalog entry must never disable a request.
// Catalog data may be shared across models at one endpoint. Observed behavior
// belongs to a particular saved profile and exact model, including its suffix.
const lensCapabilities = (() => {
  const t=typeof lensT==='function' ? lensT : ((text,values)=>text.replace(/\{(\w+)\}/g,(_,key)=>values?.[key] ?? _));
  const catalogs=new Map();
  const storage='janitor-lens:model-evidence:1';
  const fields={tools:'Tool calling',vision:'Image input',structured:'Structured output',imageOutput:'Image output'};
  const hints={
    Verified:'Lens observed this working for the selected connection and model.',
    Supported:'The provider lists this capability for the selected model.',
    'Not listed':'The provider omits this capability from its list. You can still try it.',
    Unknown:'Lens has no information about this capability yet.'
  };
  const changed=()=>window.dispatchEvent(new Event('lens-capabilities-changed'));
  (typeof lensAccount!=='undefined' && lensAccount.onStorage || (fn=>window.addEventListener('storage',fn)))(e=>{ if (e.key===storage) changed(); });
  const key=p=>JSON.stringify([p.id,p.origin,p.model]);
  const month=30*24*3600000;
  function evidence() {
    try {
      const records=JSON.parse(localStorage.getItem(storage));
      if (Array.isArray(records)) return records.filter(item=>item && Date.now()-item.at<month);
    } catch {}
    return [];
  }
  function verify(profile,feature) {
    if (!profile || !Object.hasOwn(fields,feature)) return;
    const id=key(profile);
    const records=evidence().filter(r=>r.id!==id || r.feature!==feature);
    records.unshift({id,feature,at:Date.now()});
    try { localStorage.setItem(storage,JSON.stringify(records.slice(0,128))); } catch { return; }
    changed();
  }
  function catalog(url,items,image=false) {
    if (image) url='image:'+url;
    const models=new Map();
    for (const entry of items) {
      if (entry?.id) models.set(entry.id,entry);
      else if (typeof entry==='string') models.set(entry,{id:entry});
    }
    catalogs.delete(url);
    if (catalogs.size>=8) catalogs.delete(catalogs.keys().next().value);
    catalogs.set(url,models);
    changed();
  }
  function vision(profile,image=false) {
    if (!profile) return;
    if (!image && evidence().some(r=>r.id===key(profile) && r.feature==='vision')) return true;
    return catalogs.get((image?'image:':'')+profile.url)?.get(profile.model)?.vision;
  }
  function describe(p) {
    const record=p?.model && catalogs.get(p.url)?.get(p.model);
    const verified=p?.model ? evidence().filter(r=>r.id===key(p)) : [];
    const details=Object.entries(fields).map(([field,label])=>{
      const state=verified.some(r=>r.feature===field) ? 'Verified' :
        record?.[field]===true ? 'Supported' : record?.[field]===false ? 'Not listed' : 'Unknown';
      return {field,label:t(label),state};
    });
    if (record?.context) details.push({field:'context',label:t('Context window'),state:record.context.toLocaleString(t.locale || 'en-US')});
    return details;
  }
  function indicate(node,{state,label},includeLabel=false) {
    node.textContent=includeLabel ? label+' · '+t(state) : t(state);
    node.title=t(hints[state] || '');
    node.toggleAttribute('data-ok',state==='Verified' || state==='Supported');
    node.toggleAttribute('data-unlisted',state==='Not listed');
  }
  function toolSample() {
    const code=crypto.randomUUID().slice(0,8);
    const payload={messages:[{role:'user',content:'Call echo_code with the exact code '+code+'.'}],
      tools:[{type:'function',function:{name:'echo_code',description:'Echo this code.',
        parameters:{type:'object',properties:{code:{type:'string'}},required:['code']}}}]};
    return {payload,passed:message=>{
      const call=message?.tool_calls?.[0]?.function;
      return call?.name==='echo_code' && JSON.parse(call.arguments).code===code;
    }};
  }
  function visionSample() {
    // Generate a fresh challenge locally. The answer is never in the prompt.
    const colors=['red','green','blue','yellow','black','white'];
    const squares=Array.from(crypto.getRandomValues(new Uint8Array(4)),n=>colors[n%colors.length]);
    const canvas=document.createElement('canvas');
    canvas.width=320;
    canvas.height=80;
    const ctx=canvas.getContext('2d');
    squares.forEach((color,i)=>{ ctx.fillStyle=color; ctx.fillRect(i*80,0,80,80); });
    const payload={messages:[{role:'user',content:[
      {type:'text',text:'Four adjacent squares may repeat colors. List their four colors left to right, using only red, green, blue, yellow, black or white. No other words.'},
      {type:'image_url',image_url:{url:canvas.toDataURL('image/png')}}
    ]}]};
    return {payload,passed:message=>typeof message?.content==='string' &&
      message.content.toLowerCase().match(/[a-z]+/g)?.join(' ')===squares.join(' ')};
  }
  async function probe(p,feature,signal) {
    const sample=feature==='vision' ? visionSample() : toolSample();
    const response=await lensBridge.checkModel({url:p.url,model:p.model,key:lensModelRoutes.keyOf(p.profile)},sample.payload,signal);
    if (!response.ok) {
      await response.body?.cancel();
      return t('Check failed (HTTP {code}). No result was recorded.',{code:response.status});
    }
    const data=await response.json();
    if (signal.aborted || !sample.passed(data?.choices?.[0]?.message)) return t('Inconclusive. This check did not confirm support.');
    verify(p,feature);
    return t('{feature} verified.',{feature:t(fields[feature])});
  }
  const context=(url,model)=>catalogs.get(url)?.get(model)?.context;
  return {verify,catalog,describe,indicate,probe,vision,context};
})();
