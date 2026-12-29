// Build one edition without installing it or touching an existing workspace.
// Only the archive should remain discoverable in the build tree. Leaving a
// second .app here makes Spotlight list the same edition twice.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {parseTarget, zipName, verifyBundle} = require('./macos-targets.cjs');
const {takeSigningCredentials} = require('./release-assets.cjs');
takeSigningCredentials(process.env);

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
const target = parseTarget(process.argv.slice(3));

function run(cmd, ...args) {
  execFileSync(cmd, args, {cwd:root, stdio:'inherit'});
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
const cross = target.node !== process.arch;
if (cross) options.push('--target',target.rust);
if (edition === 'public') options.push('--config',path.join(native,'tauri.public.conf.json'));
run(process.execPath, 'scripts/run.cjs', 'tauri', 'build', ...options, '--', '--locked');

const output = path.resolve(root, process.env.CARGO_TARGET_DIR || 'src-tauri/target');
const bundle = path.join(output, cross ? target.rust : '', 'release/bundle/macos', config.productName + '.app');
try {
  // Include toolchain-specific third-party notices when Rust provides them.
  const local = !process.env.APPLE_SIGNING_IDENTITY && !process.env.APPLE_CERTIFICATE &&
    !config.bundle.macOS?.signingIdentity && !dev.bundle.macOS?.signingIdentity;
  if (local) {
    const rustc = process.env.RUSTC || 'rustc';
    const sysroot = execFileSync(process.execPath,['scripts/run.cjs',rustc,'--print','sysroot'],{encoding:'utf8',cwd:root}).trim();
    const notice = path.join(sysroot,'share/doc/rust/COPYRIGHT-library.html');
    if (fs.existsSync(notice)) fs.copyFileSync(notice,path.join(bundle,'Contents/Resources/Rust-library.html'));
    run('/usr/bin/codesign','--force','--sign','-',bundle);
  }
  const executable = verifyBundle(bundle,config,dev.version,target.arch);
  const binary = fs.readFileSync(executable);
  assert.ok(binary.includes(config.identifier), 'Executable belongs to another edition');
  assert.ok(!binary.includes(home+'/'), 'A local build path remains in the executable');
  for (const asset of ['/index.html','/cache.html','/sidebar.html','/settings.js']) {
    assert.ok(binary.includes(asset), 'Missing required resource '+asset);
  }
  for (const entry of ['open_demo','check_message','copy_for_browser','/demo.html','/demo.js','/demo.css','Test image paste locally']) {
    assert.equal(binary.includes(entry),edition==='dev','Wrong developer resources for '+edition+' ('+entry+')');
  }
  if (edition==='public') assert.ok(!binary.includes(dev.identifier),'Development profile in public bundle');
  const dist = path.join(root,'dist');
  fs.mkdirSync(dist,{recursive:true});
  const archive = path.join(dist,zipName(config.productName,dev.version,target.arch));
  const pending = archive+'.'+process.pid+'.tmp.zip';
  run('/usr/bin/ditto','-c','-k','--norsrc','--noextattr','--keepParent',bundle,pending);
  run('/usr/bin/unzip','-tq',pending);
  fs.renameSync(pending,archive);
  console.log('Created '+archive);
} finally {
  fs.rmSync(bundle,{recursive:true,force:true});
}
