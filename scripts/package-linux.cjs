// Build the two public Linux artifacts in one pass from a shared Rust binary.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const linux = require('./linux-targets.cjs');
require('./release-assets.cjs').takeSigningCredentials(process.env);

const root = path.resolve(__dirname,'..');
const dev = process.argv[2]==='dev';
assert.ok(dev || process.argv[2]==='public','Choose dev or public');
assert.ok(process.platform==='linux' && process.arch==='x64','Build on an x86-64 Linux host');
const {version} = require('../package.json');
assert.equal(require('../src-tauri/tauri.conf.json').version,version);
const product = dev ? 'Lens Dev' : 'Lens';
const binary = dev ? 'janitor-lens-dev' : 'janitor-lens';
const dist = path.join(root,'dist');
const bundles = path.resolve(root,process.env.CARGO_TARGET_DIR || 'src-tauri/target','release/bundle');
const flags = process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') || (process.env.RUSTFLAGS || '').split(/\s+/).filter(Boolean);
flags.push('--remap-path-prefix='+os.homedir()+'=/builder','--remap-path-prefix='+root+'=/lens');
process.env.CARGO_ENCODED_RUSTFLAGS=flags.join('\x1f');
delete process.env.RUSTFLAGS;
process.env.NO_STRIP='true'; // Rust already strips its executable.
const options=['--bundles','deb,appimage','--ci'];
if (!dev) options.push('--config',JSON.stringify({
  ...require('../src-tauri/tauri.public.conf.json'),productName:'Janitor Lens',mainBinaryName:binary
}));
function run(tool,args) {
  execFileSync(tool,args,{cwd:root,stdio:'inherit'});
}
function field(file,key) {
  return execFileSync('dpkg-deb',['-f',file,key],{encoding:'utf8'}).trim();
}
function writeNotices(image) {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'lens-appimage-'));
  try {
    execFileSync(image,['--appimage-extract'],{cwd:tmp,stdio:['ignore','ignore','inherit']});
    run('python3',['scripts/linux-licenses.py',path.join(tmp,'squashfs-root'),image+'.txt']);
  } finally {
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
function prepareDeb(source,output) {
  assert.equal(field(source,'Package'),binary);
  assert.equal(field(source,'Architecture'),'amd64');
  const revision = version.replace('-','~'); // a preview must sort before the stable version
  const old = field(source,'Version');
  assert.ok([version,revision].includes(old),'Unexpected package version: '+old);
  if (old===revision) return fs.copyFileSync(source,output);
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'lens-deb-'));
  try {
    run('dpkg-deb',['--raw-extract',source,tmp]);
    const control=path.join(tmp,'DEBIAN/control');
    const text=fs.readFileSync(control,'utf8');
    fs.writeFileSync(control,text.replace(/^Version: .*$/m,'Version: '+revision));
    run('dpkg-deb',['--build','--root-owner-group',tmp,output]);
    assert.equal(field(output,'Version'),revision);
    run('dpkg',['--compare-versions',revision,'lt',version.split('-')[0]]);
  } finally {
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
run(process.execPath,['scripts/run.cjs','tauri','build',...options,'--','--locked']);
fs.mkdirSync(dist,{recursive:true});
for (const {ext} of linux.targets) {
  const folder=path.join(bundles,ext.toLowerCase());
  const matches=fs.readdirSync(folder).filter(file=>file.endsWith('.'+ext) &&
    file.includes(version) && /dev/i.test(file)===dev);
  assert.equal(matches.length,1,'Expected exactly one '+ext+' for '+version+' in '+folder);
  const source=path.join(folder,matches[0]);
  const file=path.join(dist,linux.name(product,version,ext));
  if (ext==='deb') prepareDeb(source,file);
  else {
    fs.copyFileSync(source,file);
    fs.chmodSync(file,0o755);
    writeNotices(file);
  }
  const info=linux.packageInfo(fs.readFileSync(file),version,process.env.GITHUB_SHA || '0'.repeat(40),ext);
  if (!dev && process.env.GITHUB_ACTIONS==='true') fs.writeFileSync(file+'.json',JSON.stringify(info,null,2)+'\n');
  console.log('Created '+path.basename(file));
}
