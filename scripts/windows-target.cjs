const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

const target = 'x86_64-pc-windows-msvc';
const updater = 'windows-x86_64';

function setupName(product,version) {
  return product.replaceAll(' ','-')+'-'+version+'-Windows-x86_64-setup.exe';
}

function peMachine(bytes) {
  assert.ok(bytes.length > 64 && bytes.toString('ascii',0,2)==='MZ','Expected an executable');
  const offset = bytes.readUInt32LE(60);
  assert.ok(offset >= 64 && offset + 24 <= bytes.length && bytes.readUInt32LE(offset)===0x4550,'Invalid PE header');
  return bytes.readUInt16LE(offset+4);
}

function installerInfo(bytes,version,commit) {
  // The NSIS bootstrapper can be 32-bit even when the installed app is 64-bit.
  assert.ok([0x014c,0x8664].includes(peMachine(bytes)), 'Unsupported installer architecture');
  assert.ok(bytes.includes(Buffer.from('NullsoftInst')), 'Expected an NSIS installer');
  assert.match(commit,/^[0-9a-f]{40}$/);
  return {version,commit,target,sha256:createHash('sha256').update(bytes).digest('hex')};
}

function checkInstalled(directory,dev=false) {
  const config = require('../src-tauri/tauri.conf.json');
  const edition = dev ? config : require('../src-tauri/tauri.public.conf.json');
  const exe = path.join(directory,(edition.mainBinaryName || 'janitor-lens')+'.exe');
  const bytes = fs.readFileSync(exe);
  assert.equal(peMachine(bytes),0x8664,'Lens must be a Windows x64 executable');
  assert.ok(bytes.includes(edition.identifier),'Wrong Lens edition');
  assert.ok(fs.statSync(path.join(directory,'uninstall.exe')).isFile());
  assert.ok(bytes.includes('__TAURI_BUNDLE_TYPE_VAR_NSS') && !bytes.includes('__TAURI_BUNDLE_TYPE_VAR_UNK'),
    'Expected the installed NSIS executable');
  for (const [src,file] of Object.entries(config.bundle.resources)) {
    assert.ok(fs.readFileSync(path.join(directory,file)).equals(fs.readFileSync(path.resolve(__dirname,'../src-tauri',src))),
      'Missing or outdated '+file);
  }
  for (const asset of ['/index.html','/cache.html','/sidebar.html','/settings.js']) {
    assert.ok(bytes.includes(asset),'Missing '+asset);
  }
  for (const marker of ['/demo.html','/demo.js','/demo.css','Test image paste locally']) {
    assert.equal(bytes.includes(marker),dev,'Wrong edition resources: '+marker);
  }
  if (!dev) assert.ok(!bytes.includes(config.identifier),'Development identifier found');
}

if (require.main===module) checkInstalled(process.argv[2],process.argv[3]==='dev');
module.exports={target,updater,setupName,peMachine,installerInfo,checkInstalled};
