// Public desktop releases only. This script produces local files and never publishes.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = fs.realpathSync(path.resolve(__dirname, '..'));
const {targets} = require('./macos-targets.cjs');
const linux = require('./linux-targets.cjs');
const windows = require('./windows-target.cjs');
const versions = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function releaseTarget(config, version) {
  const updater = config.plugins?.updater;
  const endpoint = updater?.endpoints?.[0];
  assert.equal(config.productName, 'Lens');
  assert.equal(config.identifier, 'app.janitorlens.client');
  assert.ok(updater?.requireSignedVersion, 'Updates must bind the version to the signature');
  assert.match(endpoint, /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/latest\/download\/latest\.json$/);
  assert.match(version, versions);
  return endpoint.replace('/latest/download/latest.json', '/download/v' + version + '/');
}

function checkKey(keyPath, publicKey) {
  assert.ok(keyPath && path.isAbsolute(keyPath), 'Set TAURI_SIGNING_PRIVATE_KEY_PATH to an absolute path outside the project');
  for (const file of [keyPath, keyPath + '.pub']) {
    const resolved = fs.realpathSync(file);
    assert.ok(!resolved.startsWith(root + path.sep), 'Keep the signing key outside the project');
    assert.ok(fs.statSync(resolved).isFile(), 'Expected a regular signing key file');
  }
  assert.equal(fs.statSync(keyPath).mode & 0o077, 0, 'Restrict the signing key to its owner (chmod 600)');
  assert.ok(publicKey && fs.readFileSync(keyPath + '.pub', 'utf8').trim() === publicKey.trim(),
    'Signing public key does not match the one embedded in Lens');
}

// Confirm the signer actually used the requested key ID and version. The client
// verifies both signatures with Tauri before allowing the archive to be installed.
function checkSignature(signature, publicKey, version) {
  const decode = value => Buffer.from(value, 'base64').toString('utf8').split('\n');
  const [,pub] = decode(publicKey);
  const [,sig,comment] = decode(signature);
  const key = Buffer.from(pub, 'base64');
  const signed = Buffer.from(sig, 'base64');
  assert.ok(key.length === 42 && signed.length === 74 &&
    signed.subarray(2,10).equals(key.subarray(2,10)), 'Signature belongs to a different key');
  assert.ok(comment?.split('\t').includes('version:' + version), 'Missing signed app version');
}

function takeSigningCredentials(env) {
  // Do not pass any updater signing credentials to cargo, build scripts or codesign.
  const keyPath = env.TAURI_SIGNING_PRIVATE_KEY_PATH;
  const password = env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD || '';
  delete env.TAURI_SIGNING_PRIVATE_KEY;
  delete env.TAURI_SIGNING_PRIVATE_KEY_PATH;
  delete env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
  return {keyPath,password};
}

// Sign a complete set in one run. Never mix stale Intel and ARM records
// from a previous manifest or replace latest.json after a partial failure.
function prepareUpdates(config, version, env = process.env) {
  const {keyPath,password} = takeSigningCredentials(env);
  const baseUrl = releaseTarget(config, version);
  const publicKey = config.plugins.updater.pubkey;
  checkKey(keyPath, publicKey);
  const notes = env.LENS_RELEASE_NOTES?.trim() || 'Lens ' + version;
  assert.ok(notes.length <= 4000, 'Release notes must fit in 4000 characters');

  return function packageUpdates(bundles,dist,commit,{macOnly=false}={}) {
    assert.equal(typeof macOnly,'boolean','Expected a boolean macOnly option');
    assert.equal(bundles.length,targets.length,'Expected both Mac architectures');
    const staging = fs.mkdtempSync(path.join(dist, '.update-'));
    try {
      const platforms = {};
      function sign(name,updater) {
        const archive = path.join(staging,name);
        execFileSync(process.execPath, ['scripts/run.cjs', 'tauri', 'signer', 'sign', '--app-version', version, archive], {
          cwd: root, stdio: ['ignore','ignore','inherit'],
          env: {...env, TAURI_SIGNING_PRIVATE_KEY_PATH:keyPath, TAURI_SIGNING_PRIVATE_KEY_PASSWORD:password},
        });
        const signature = fs.readFileSync(archive + '.sig','utf8').trim();
        checkSignature(signature, publicKey, version);
        platforms[updater] = {signature,url:baseUrl+name};
      }
      // Copy the verified bytes into staging before signing. Never sign a
      // stale installer from another commit, version or target.
      const downloads = macOnly ? [] : [{
        name: windows.setupName(config.productName,version),updater:windows.updater,inspect:windows.installerInfo
      },...linux.targets.map(({ext,updater})=>({
        name:linux.name(config.productName,version,ext),updater,
        inspect:(bytes,version,commit)=>linux.packageInfo(bytes,version,commit,ext)
      }))];
      for (const {name,inspect} of downloads) {
        const file=path.join(dist,name);
        const bytes=fs.readFileSync(file);
        const receipt=JSON.parse(fs.readFileSync(file+'.json','utf8'));
        assert.deepEqual(receipt,inspect(bytes,version,commit),name+' does not match the release');
        fs.writeFileSync(path.join(staging,name),bytes,{mode:name.endsWith('.AppImage') ? 0o755 : 0o644});
      }
      for (const {arch,updater} of targets) {
        const bundle = bundles.find(item=>item.arch === arch)?.bundle;
        assert.ok(bundle && path.basename(bundle)==='Lens.app','Missing Lens bundle for '+arch);
        const name = 'Lens-' + version + '-macOS-' + arch + '.app.tar.gz';
        const archive = path.join(staging,name);
        execFileSync('/usr/bin/tar', ['--no-xattrs', '--no-mac-metadata', '--no-acls', '--no-fflags',
          '-czf', archive, '-C', path.dirname(bundle), 'Lens.app'], {env:{...env, COPYFILE_DISABLE:'1'}});
        sign(name,updater);
      }
      for (const {name,updater} of downloads) sign(name,updater);
      const manifest = {version, notes, pub_date:new Date().toISOString(), platforms};
      for (const file of fs.readdirSync(staging)) {
        fs.renameSync(path.join(staging,file),path.join(dist,file));
      }
      fs.writeFileSync(path.join(staging,'latest.json'), JSON.stringify(manifest,null,2)+'\n');
      fs.renameSync(path.join(staging,'latest.json'),path.join(dist,'latest.json'));
      console.log('Signed '+Object.keys(platforms).join(', ')+' and wrote dist/latest.json');
    } finally {
      fs.rmSync(staging,{recursive:true,force:true});
    }
  };
}

module.exports = {prepareUpdates,takeSigningCredentials};
