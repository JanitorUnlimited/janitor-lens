const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');

// Use the production order, including the observer that Rust builds separately.
// Keep the synthetic observer token. No native capability is needed in WebKit.
const read = file=>readFileSync(resolve(__dirname,'../../src-tauri',file),'utf8');
const list = read('src/browser.rs').match(/let source\s*=\s*\[([\s\S]*?)\]\s*\.join\(/)?.[1];
if (!list) throw Error('Could not find the integration scripts in browser.rs');
const scripts = list.split(',').map(entry=>entry.trim()).filter(Boolean).map(entry=>{
  if (entry==='&observer') return read('scripts/attachments.js');
  const file = entry.match(/^include_str!\("\.\.\/(scripts\/[\w-]+\.js)"\)$/)?.[1];
  if (!file) throw Error('Unknown integration entry in browser.rs: '+entry);
  return read(file);
}).join('\n');
const bootstrap = read('scripts/bootstrap.js');

// Attach optional probes inside the private closure, after all modules load.
function integration(probe='',platform=false,dev=true) {
  const build=dev ? {dev,port:8765,otherPort:8766,name:'Lens Dev'} : {dev,port:8766,otherPort:8765,name:'Lens'};
  const strings=platform && Object.assign({},...['chat','media','story','shell','account',...(dev?['dev']:[])].map(name=>require('../../ui/locales/ru-'+name+'.json')));
  const setup=platform ? 'const lensBuild='+JSON.stringify(build)+';\n'+read('scripts/locale.js')+'\nconst lensT=lensTranslator('+JSON.stringify({ru:strings})+',"'+require('../../package.json').version+'",navigator.language);\n'+read('scripts/account.js')+'\nconst lensAccount=lensSession(lensT,"__LENS_OBSERVER__");' : '';
  return bootstrap.replace('/* LENS_PLATFORM */',()=>setup).replace('/* LENS_INTEGRATION */',()=>scripts+'\n'+probe);
}

module.exports={integration};
