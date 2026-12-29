const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

// Artifact names are also used by the updater shipped with RC4.
const targets = [
  {rust:'aarch64-apple-darwin', arch:'arm64', updater:'darwin-aarch64', node:'arm64'},
  {rust:'x86_64-apple-darwin', arch:'x86_64', updater:'darwin-x86_64', node:'x64'}
];

function parseTarget(args, host = process.arch) {
  const target = args.length === 0 ? targets.find(t=>t.node === host) :
    args.length === 2 && args[0] === '--target' && targets.find(t=>t.rust === args[1]);
  assert.ok(target, 'Use --target aarch64-apple-darwin or --target x86_64-apple-darwin');
  return target;
}

function zipName(product, version, arch) {
  return [product.replaceAll(' ','-'),version,'macOS',arch].join('-')+'.zip';
}

function verifyBundle(bundle, config, version, arch) {
  const contents = path.join(bundle,'Contents');
  const plist = field => execFileSync('/usr/bin/plutil',
    ['-extract',field,'raw',path.join(contents,'Info.plist')],{encoding:'utf8'}).trim();
  assert.equal(plist('CFBundleIdentifier'),config.identifier);
  assert.equal(plist('CFBundleShortVersionString'),version);
  assert.equal(plist('CFBundleName'),config.productName);
  const exe = plist('CFBundleExecutable');
  assert.equal(exe,config.mainBinaryName || 'janitor-lens');
  const executable = path.join(contents,'MacOS',exe);
  assert.equal(execFileSync('/usr/bin/lipo',['-archs',executable],{encoding:'utf8'}).trim(),arch);
  for (const [source,name] of Object.entries(require('../src-tauri/tauri.conf.json').bundle.resources)) {
    const resource = fs.readFileSync(path.join(contents,'Resources',name));
    assert.ok(resource.equals(fs.readFileSync(path.resolve(__dirname,'../src-tauri',source))),
      'Missing or outdated license resource: '+name);
  }
  execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',bundle],{stdio:'inherit'});
  return executable;
}
module.exports = {targets, parseTarget, zipName, verifyBundle};
