// Public macOS releases only. This script produces local files and never publishes.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = fs.realpathSync(path.resolve(__dirname, '..'));
const architectures = new Map([['arm64', 'darwin-aarch64'], ['x86_64', 'darwin-x86_64']]);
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

function prepareUpdates(args, edition, config, version, env = process.env) {
  // Do not pass any updater signing credentials to cargo, build scripts or codesign.
  const keyPath = env.TAURI_SIGNING_PRIVATE_KEY_PATH;
  const password = env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD || '';
  delete env.TAURI_SIGNING_PRIVATE_KEY;
  delete env.TAURI_SIGNING_PRIVATE_KEY_PATH;
  delete env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
  if (!args.length) return null;
  assert.deepEqual(args, ['--updates'], 'Only --updates is supported');
  assert.equal(edition, 'public', 'Only public Lens can create update packages');
  const baseUrl = releaseTarget(config, version);
  const publicKey = config.plugins.updater.pubkey;
  checkKey(keyPath, publicKey);
  const notes = env.LENS_RELEASE_NOTES?.trim() || 'Lens ' + version;
  assert.ok(notes.length <= 4000, 'Release notes must fit in 4000 characters');

  return function packageUpdate({bundle, arch, dist}) {
    const target = architectures.get(arch);
    assert.ok(target, 'Build one supported architecture at a time');
    assert.equal(path.basename(bundle), 'Lens.app');
    const name = 'Lens-' + version + '-macOS-' + arch + '.app.tar.gz';
    const staging = fs.mkdtempSync(path.join(dist, '.update-'));
    const archive = path.join(staging, name);
    try {
      execFileSync('/usr/bin/tar', ['--no-xattrs', '--no-mac-metadata', '--no-acls', '--no-fflags',
        '-czf', archive, '-C', path.dirname(bundle), 'Lens.app'], {env:{...env, COPYFILE_DISABLE:'1'}});
      execFileSync(process.execPath, ['scripts/run.cjs', 'tauri', 'signer', 'sign', '--app-version', version, archive], {
        cwd: root, stdio: ['ignore','ignore','inherit'],
        env: {...env, TAURI_SIGNING_PRIVATE_KEY_PATH:keyPath, TAURI_SIGNING_PRIVATE_KEY_PASSWORD:password},
      });
      const signature = fs.readFileSync(archive + '.sig','utf8').trim();
      checkSignature(signature, publicKey, version);
      const manifest = {
        version, notes, pub_date:new Date().toISOString(),
        platforms:{[target]:{signature, url:baseUrl + name}},
      };
      fs.writeFileSync(path.join(staging, 'latest.json'), JSON.stringify(manifest,null,2) + '\n');
      for (const file of [name, name + '.sig', 'latest.json']) {
        fs.renameSync(path.join(staging,file), path.join(dist,file));
      }
      console.log('Created signed ' + target + ' update and dist/latest.json');
    } finally {
      fs.rmSync(staging,{recursive:true,force:true});
    }
  };
}

module.exports = {prepareUpdates};
