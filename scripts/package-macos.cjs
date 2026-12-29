// Build one edition without installing it or touching an existing workspace.
// Only the archive should remain discoverable in the build tree. Leaving a
// second .app here makes Spotlight list the same edition twice.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {prepareUpdates} = require('./release-assets.cjs');

const root = path.resolve(__dirname, '..');
const native = path.join(root, 'src-tauri');
const edition = process.argv[2];
assert.equal(process.platform, 'darwin', 'App bundles require macOS');
assert.ok(edition === 'dev' || edition === 'public', 'Choose dev or public');
const dev = require('../src-tauri/tauri.conf.json');
const config = edition === 'dev' ? dev : require('../src-tauri/tauri.public.conf.json');
assert.equal(config.productName, edition === 'dev' ? 'Lens Dev' : 'Lens');
assert.notEqual(dev.identifier, require('../src-tauri/tauri.public.conf.json').identifier);
assert.equal(dev.version, require('../package.json').version);
const packageUpdate = prepareUpdates(process.argv.slice(3), edition, config, dev.version);

function run(cmd, ...args) {
  execFileSync(cmd, args, {cwd:root, stdio:'inherit'});
}
function read(cmd, ...args) {
  return execFileSync(cmd, args, {cwd:root,encoding:'utf8'}).trim();
}

// Panic locations in third-party crates can otherwise include the
// developer's absolute home directory even with release symbols stripped.
const home = require('node:os').homedir();
const flags = process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ||
  (process.env.RUSTFLAGS || '').split(/\s+/).filter(Boolean);
flags.push('--remap-path-prefix='+home+'=/builder', '--remap-path-prefix='+root+'=/lens');
process.env.CARGO_ENCODED_RUSTFLAGS=flags.join('\x1f');
delete process.env.RUSTFLAGS;
const options = ['--bundles','app','--ci'];
if (edition === 'public') options.push('--config',path.join(native,'tauri.public.conf.json'));
run(process.execPath, 'scripts/run.cjs', 'tauri', 'build', ...options, '--', '--locked');

const target = path.resolve(root, process.env.CARGO_TARGET_DIR || 'src-tauri/target');
const bundle = path.join(target, 'release/bundle/macos', config.productName + '.app');
const plist = key => read('/usr/bin/plutil','-extract',key,'raw',path.join(bundle,'Contents/Info.plist'));
assert.equal(plist('CFBundleIdentifier'),config.identifier);
assert.equal(plist('CFBundleShortVersionString'),dev.version);
assert.equal(plist('CFBundleName'),config.productName);
const exe = plist('CFBundleExecutable');
assert.equal(exe,config.mainBinaryName || 'janitor-lens');
// Check the packaged binary, including the embedded Tauri ACL and UI.
const binary = fs.readFileSync(path.join(bundle,'Contents/MacOS',exe));
assert.ok(binary.includes(config.identifier), 'Executable belongs to another edition');
assert.ok(!binary.includes(home+'/'), 'A local build path remains in the executable');
for (const asset of ['/index.html','/cache.html','/sidebar.html','/settings.js']) {
  assert.ok(binary.includes(asset), 'Missing required resource '+asset);
}
for (const entry of ['open_demo','check_message','copy_for_browser','/demo.html','/demo.js','/demo.css','Test image paste locally']) {
  assert.equal(binary.includes(entry),edition==='dev','Wrong developer resources for '+edition+' ('+entry+')');
}
if (edition==='public') assert.ok(!binary.includes(dev.identifier),'Development profile in public bundle');
const arch = read('/usr/bin/lipo','-archs',path.join(bundle,'Contents/MacOS',exe)).split(' ').join('-');

// Local builds use an ad hoc signature. Never replace a configured Developer ID.
if (!process.env.APPLE_SIGNING_IDENTITY && !process.env.APPLE_CERTIFICATE &&
    !config.bundle.macOS?.signingIdentity && !dev.bundle.macOS?.signingIdentity) {
  run('/usr/bin/codesign','--force','--sign','-',bundle);
}
run('/usr/bin/codesign','--verify','--deep','--strict',bundle);
const dist = path.join(root,'dist');
fs.mkdirSync(dist,{recursive:true});
const archive = path.join(dist, [config.productName.replaceAll(' ','-'),dev.version,'macOS',arch].join('-')+'.zip');
const pending = archive+'.'+process.pid+'.tmp.zip';
run('/usr/bin/ditto','-c','-k','--norsrc','--noextattr','--keepParent',bundle,pending);
run('/usr/bin/unzip','-tq',pending);
fs.renameSync(pending,archive);
console.log('Created '+archive);
try {
  // Sign exactly what the user will install, after all changes to the bundle.
  if (packageUpdate) packageUpdate({bundle, arch, dist});
} finally {
  fs.rmSync(bundle,{recursive:true});
}
