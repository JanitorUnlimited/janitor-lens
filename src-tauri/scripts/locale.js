// Used both in the private Janitor integration and in bundled windows. Keys
// are the complete English source strings. Never walk the site's own DOM.
function lensTranslator(catalog, version, initial) {
  const bindings = new Set();
  const normalize = tag => /^ru(?:$|[-_])/i.test(tag || '') ? 'ru' : 'en';
  let locale = normalize(initial);
  const format = (text, vars) => vars ? text.replace(/\{([a-zA-Z_]\w*)\}/g,
    (token,key)=>Object.hasOwn(vars,key) ? String(vars[key]) : token) : text;
  function t(key,vars) {
    if (typeof key !== 'string') return key;
    const table=catalog[locale];
    const result=table && Object.hasOwn(table,key) ? table[key] : key;
    return format(result,vars);
  }
  const escape = s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  const edges = (s,fn)=>s.replace(/^(\s*)([\s\S]*?)(\s*)$/,(_,before,value,after)=>before+fn(value)+after);
  const markup = s=>edges(s,key=>{
    if (!key) return key;
    const plain=key.replace(/&(?:amp|gt|lt|quot|#39|apos);/g,v=>({'&amp;':'&','&gt;':'>','&lt;':'<','&quot;':'"','&#39;':"'",'&apos;':"'"})[v]);
    const translated=t(plain);
    return translated===plain ? key : escape(translated);
  });
  t.html = html=>locale==='en' ? html : html.replace(/<!--[\s\S]*?-->|<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+/g,
    part=>part[0]==='<' ? part.replace(/\b(aria-label|title|placeholder|alt)=(["'])(.*?)\2/g,
      (_,name,q,body)=>name+'='+q+markup(body)+q) : markup(part));
  function redraw() {
    for (const binding of bindings) {
      const {node,attr,source,last}=binding;
      if (!node.isConnected || (attr ? node.getAttribute(attr) : node.data)!==last) {
        bindings.delete(binding);
        continue;
      }
      const next=edges(source,key=>t(key));
      if (next!==last) {
        if (attr) node.setAttribute(attr,next);
        else node.data=next;
        binding.last=next;
      }
    }
  }
  // Bind only constant controls before filling in any chat or profile values.
  t.bind = root=>{
    function add(node,attr,source) {
      if (source && Object.values(catalog).some(table=>Object.hasOwn(table,source.trim())))
        bindings.add({node,attr,source,last:source});
    }
    const walk=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n=root;n;n=walk.nextNode()) {
      if (n.nodeType===Node.TEXT_NODE) add(n,null,n.data);
      else if (n.getAttribute) for (const attr of ['aria-label','title','placeholder','alt'])
        add(n,attr,n.getAttribute(attr));
    }
    redraw();
  };
  t.set = tag=>{
    const next=normalize(tag);
    if (next===locale) return;
    locale=next;
    redraw();
    window.dispatchEvent(new CustomEvent('lens-locale',{detail:locale}));
  };
  t.version=version;
  Object.defineProperty(t,'locale',{get:()=>locale});
  return t;
}
