const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {prepareUpdates,takeSigningCredentials} = require('../scripts/release-assets.cjs');

const version = '1.2.3-rc.5';
const fakeConfig = pubkey => ({
  productName:'Lens', identifier:'app.janitorlens.client',
  plugins:{updater:{
    requireSignedVersion:true, pubkey,
    endpoints:['https://github.com/example/project/releases/latest/download/latest.json'],
  }},
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-test-assets-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const key = path.join(dir,'key');
  const env = {PATH:process.env.PATH, HOME:dir, TAURI_SIGNING_PRIVATE_KEY_PATH:key};
  return {dir, key, env};
}

test('a build cannot leak updater credentials and resolves only supported targets',()=>{
  const {parseTarget,zipName}=require('../scripts/macos-targets.cjs');
  const env={TAURI_SIGNING_PRIVATE_KEY:'fixture', TAURI_SIGNING_PRIVATE_KEY_PATH:'missing',
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD:'secret'};
  takeSigningCredentials(env);
  assert.deepEqual(env,{});
  assert.equal(parseTarget([],'arm64').updater,'darwin-aarch64');
  assert.equal(parseTarget(['--target','x86_64-apple-darwin'],'arm64').arch,'x86_64');
  assert.equal(parseTarget([],'x64').updater,'darwin-x86_64');
  assert.throws(()=>parseTarget(['--target','unknown']));
  assert.equal(zipName('Lens',version,'arm64'),'Lens-'+version+'-macOS-arm64.zip');
});

test('release preflight rejects Dev, unsafe paths, loose permissions and mismatched keys',t=>{
  const {env,key,dir} = fixture(t);
  const config = fakeConfig('public');
  const prepare = (overrides={}) => prepareUpdates(config,version,{...env,...overrides});
  assert.throws(()=>prepareUpdates({...config,productName:'Lens Dev'},version,{...env}));
  assert.throws(()=>prepare({TAURI_SIGNING_PRIVATE_KEY_PATH:__filename}),/outside the project/);
  assert.throws(()=>prepareUpdates(config,'1.2.3/../broken',{...env}));
  fs.writeFileSync(key,'fictional');
  fs.chmodSync(key,0o644);
  fs.writeFileSync(key+'.pub','other');
  assert.throws(()=>prepare(),/owner/);
  fs.chmodSync(key,0o600);
  assert.throws(()=>prepare(),/does not match/);
  fs.writeFileSync(key+'.pub','public');
  assert.throws(()=>prepare()([{arch:'x86_64'}],dir),/both Mac architectures/);
  config.plugins.updater.requireSignedVersion=false;
  assert.throws(()=>prepare(),/bind the version/);
});

test('signed tarball contains only Lens.app and latest.json targets the correct architecture',
  {skip:process.platform !== 'darwin'}, t=>{
    const {dir,key,env} = fixture(t);
    const bundle = path.join(dir,'Lens.app');
    const dist = path.join(dir,'dist');
    fs.mkdirSync(dist);
    fs.mkdirSync(path.join(bundle,'Contents','MacOS'), {recursive:true});
    fs.writeFileSync(path.join(bundle,'Contents','MacOS','lens'),'synthetic executable',{mode:0o755});
    const makeKey = keyPath => execFileSync(process.execPath,
      [path.resolve(__dirname,'../scripts/run.cjs'),'tauri','signer','generate','--ci','--write-keys',keyPath],
      {env:{PATH:process.env.PATH,HOME:dir},stdio:'ignore'});
    makeKey(key);
    fs.chmodSync(key,0o600);
    const config = fakeConfig(fs.readFileSync(key+'.pub','utf8').trim());
    const create = () => prepareUpdates(config,version,{...env,LENS_RELEASE_NOTES:'Test notes'});
    const bundles = ['arm64','x86_64'].map(arch=>({arch,bundle}));
    create()(bundles,dist);
    for (const [arch,target] of [['arm64','darwin-aarch64'],['x86_64','darwin-x86_64']]) {
      const manifest = JSON.parse(fs.readFileSync(path.join(dist,'latest.json')));
      assert.equal(manifest.version,version);
      assert.equal(manifest.notes,'Test notes');
      assert.deepEqual(Object.keys(manifest.platforms),['darwin-aarch64','darwin-x86_64']);
      const name = 'Lens-' + version + '-macOS-' + arch + '.app.tar.gz';
      const file = path.join(dist,name);
      const published = manifest.platforms[target];
      assert.equal(published.url,'https://github.com/example/project/releases/download/v'+version+'/'+name);
      assert.equal(published.signature,fs.readFileSync(file+'.sig','utf8').trim());
      assert.ok(Buffer.from(published.signature,'base64').toString().includes('version:'+version));
      const entries=execFileSync('/usr/bin/tar',['-tzf',file],{encoding:'utf8'}).trim().split('\n');
      assert.deepEqual(entries,['Lens.app/','Lens.app/Contents/','Lens.app/Contents/MacOS/','Lens.app/Contents/MacOS/lens']);
    }
    const stale = fs.readFileSync(path.join(dist,'latest.json'),'utf8');
    assert.throws(()=>create()([bundles[0],bundles[0]],dist),/Missing Lens bundle/);
    assert.equal(fs.readFileSync(path.join(dist,'latest.json'),'utf8'),stale);
    makeKey(key+'2');
    fs.renameSync(key+'2',key);
    fs.chmodSync(key,0o600);
    assert.throws(()=>create()(bundles,dist),/different key/);
    assert.equal(fs.readFileSync(path.join(dist,'latest.json'),'utf8'),stale);
    assert.ok(!fs.readdirSync(dist).some(file=>file.startsWith('.update-')));
  });
