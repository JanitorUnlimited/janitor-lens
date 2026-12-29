// Build a per-user x64 installer. Signing stays on the maintainer's machine.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {setupName,installerInfo,target} = require('./windows-target.cjs');
require('./release-assets.cjs').takeSigningCredentials(process.env);
const root = path.resolve(__dirname,'..');
const dev = process.argv[2]==='dev';
assert.ok(dev || process.argv[2]==='public','Choose dev or public');
assert.ok(process.platform==='win32' && process.arch==='x64','Build on a Windows x64 host with MSVC');
const config = require('../src-tauri/tauri.conf.json');
const edition = dev ? config : require('../src-tauri/tauri.public.conf.json');
const {version} = require('../package.json');
assert.equal(config.version,version);
assert.equal(edition.productName,dev?'Lens Dev':'Lens');
const native = path.join(root,'src-tauri');
const output = path.resolve(root,process.env.CARGO_TARGET_DIR || 'src-tauri/target',target,'release/bundle/nsis');
const dist = path.join(root,'dist');
const flags = process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') || (process.env.RUSTFLAGS || '').split(/\s+/).filter(Boolean);
flags.push('--remap-path-prefix='+require('node:os').homedir()+'=/builder','--remap-path-prefix='+root+'=/lens');
process.env.CARGO_ENCODED_RUSTFLAGS=flags.join('\x1f');
delete process.env.RUSTFLAGS;
const options=['--target',target,'--bundles','nsis','--ci'];
if (!dev) options.push('--config',path.join(native,'tauri.public.conf.json'));
execFileSync(process.execPath,['scripts/run.cjs','tauri','build',...options,'--','--locked'],{cwd:root,stdio:'inherit'});
const filename=edition.productName+'_'+version+'_x64-setup.exe';
const bytes=fs.readFileSync(path.join(output,filename));
const setup=setupName(edition.productName,version);
fs.mkdirSync(dist,{recursive:true});
if (!dev && process.env.GITHUB_ACTIONS==='true') {
  const info=installerInfo(bytes,version,process.env.GITHUB_SHA);
  fs.writeFileSync(path.join(dist,setup+'.json'),JSON.stringify(info,null,2)+'\n');
}
fs.writeFileSync(path.join(dist,setup),bytes);
console.log('Created '+setup);
