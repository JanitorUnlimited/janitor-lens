const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {prepareUpdates,takeSigningCredentials} = require('../scripts/release-assets.cjs');

const linux = require('../scripts/linux-targets.cjs');
const windows = require('../scripts/windows-target.cjs');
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

test('release preflight rejects Dev, unsafe paths, loose permissions and mismatched keys',{skip:process.platform==='win32'},t=>{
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

function fixtureNSIS() {
  const bytes = Buffer.alloc(512);
  bytes.write('MZ');
  bytes.writeUInt32LE(128,60);
  bytes.write('PE',128);
  bytes.writeUInt16LE(0x14c,132);
  bytes.write('NullsoftInst',256);
  return bytes;
}

test('Windows release requires an NSIS installer with the reviewed architecture and commit',()=>{
  assert.equal(windows.setupName('Lens',version),'Lens-'+version+'-Windows-x86_64-setup.exe');
  const exe = fixtureNSIS();
  assert.throws(()=>windows.installerInfo(exe,version,'main'));
  const commit = 'a'.repeat(40);
  assert.equal(windows.installerInfo(exe,version,commit).target,'x86_64-pc-windows-msvc');
  const other = Buffer.from(exe);
  other.writeUInt16LE(0xaa64,132);
  assert.throws(()=>windows.installerInfo(other,version,commit),/architecture/);
  assert.throws(()=>windows.installerInfo(exe.subarray(0,160),version,commit),/NSIS/);
  assert.throws(()=>windows.installerInfo(Buffer.alloc(1),version,commit));
});

function appImage() {
  const bytes=Buffer.alloc(128);
  bytes.set([127,69,76,70,2,1]);
  bytes.set([65,73,2],8);
  bytes.writeUInt16LE(62,18);
  return bytes;
}
const deb=Buffer.from('!<arch>\ndebian-binary control.tar.xz data.tar.xz');

test('Linux receipts bind the format and reject foreign ELF architectures',()=>{
  const commit='3'.repeat(40);
  const image=appImage();
  for (const [ext,bytes] of [['AppImage',image],['deb',deb]]) {
    const record=linux.packageInfo(bytes,version,commit,ext);
    assert.equal(record.format,ext);
    assert.equal(record.target,'x86_64-unknown-linux-gnu');
    assert.throws(()=>linux.packageInfo(bytes,version,commit,ext==='deb'?'AppImage':'deb'));
  }
  image.writeUInt16LE(183,18);
  assert.throws(()=>linux.packageInfo(image,version,commit,'AppImage'));
  assert.throws(()=>linux.packageInfo(deb,version,commit,'rpm'));
});

test('signed desktop releases bind all five formats to the same build',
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
    const commit='a'.repeat(40);
    // Platform-specific releases must never inherit older platform entries.
    // The full release path still requires receipts for every other package.
    fs.writeFileSync(path.join(dist,'latest.json'),'{"platforms":{"windows-x86_64":{}}}');
    assert.throws(()=>create()(bundles,dist,commit),/ENOENT/);
    create()(bundles,dist,commit,{macOnly:true});
    const macOnly = JSON.parse(fs.readFileSync(path.join(dist,'latest.json')));
    assert.deepEqual(Object.keys(macOnly.platforms),['darwin-aarch64','darwin-x86_64']);
    assert.throws(()=>create()([bundles[0]],dist,commit,{macOnly:true}),/both Mac architectures/);
    const setup=windows.setupName('Lens',version);
    const fileName=path.join(dist,setup);
    const exe=fixtureNSIS();
    fs.writeFileSync(fileName,exe);
    fs.writeFileSync(fileName+'.json',JSON.stringify(windows.installerInfo(exe,version,commit)));
    const linuxPackages=[['AppImage',appImage()],['deb',deb]];
    for (const [ext,bytes] of linuxPackages) {
      const file=path.join(dist,linux.name('Lens',version,ext));
      fs.writeFileSync(file,bytes);
      fs.writeFileSync(file+'.json',JSON.stringify(linux.packageInfo(bytes,version,commit,ext)));
    }
    create()(bundles,dist,commit);
    for (const [arch,target] of [['arm64','darwin-aarch64'],['x86_64','darwin-x86_64']]) {
      const manifest = JSON.parse(fs.readFileSync(path.join(dist,'latest.json')));
      assert.equal(manifest.version,version);
      assert.equal(manifest.notes,'Test notes');
      assert.deepEqual(Object.keys(manifest.platforms),['darwin-aarch64','darwin-x86_64','windows-x86_64','linux-x86_64-appimage','linux-x86_64-deb']);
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
    for (const [ext,bytes] of linuxPackages) {
      const file=path.join(dist,linux.name('Lens',version,ext));
      const entry=JSON.parse(stale).platforms['linux-x86_64-'+ext.toLowerCase()];
      assert.equal(entry.url,'https://github.com/example/project/releases/download/v'+version+'/'+path.basename(file));
      assert.equal(entry.signature,fs.readFileSync(file+'.sig','utf8').trim());
      assert.deepEqual(fs.readFileSync(file),bytes);
      if (ext==='AppImage') assert.ok(fs.statSync(file).mode & 0o100);
      fs.appendFileSync(file,'modified');
      assert.throws(()=>create()(bundles,dist,commit),/does not match/);
      assert.equal(fs.readFileSync(path.join(dist,'latest.json'),'utf8'),stale);
      fs.writeFileSync(file,bytes);
    }
    const win=JSON.parse(stale).platforms['windows-x86_64'];
    assert.equal(win.url,'https://github.com/example/project/releases/download/v'+version+'/'+setup);
    assert.equal(win.signature,fs.readFileSync(fileName+'.sig','utf8').trim());
    assert.deepEqual(fs.readFileSync(fileName),exe);
    assert.throws(()=>create()(bundles,dist,'b'.repeat(40)),/does not match/);
    fs.appendFileSync(fileName,'modified');
    assert.throws(()=>create()(bundles,dist,commit),/does not match/);
    fs.writeFileSync(fileName,exe);
    assert.throws(()=>create()([bundles[0],bundles[0]],dist,commit),/Missing Lens bundle/);
    assert.equal(fs.readFileSync(path.join(dist,'latest.json'),'utf8'),stale);
    makeKey(key+'2');
    fs.renameSync(key+'2',key);
    fs.chmodSync(key,0o600);
    assert.throws(()=>create()(bundles,dist,commit),/different key/);
    assert.equal(fs.readFileSync(path.join(dist,'latest.json'),'utf8'),stale);
    assert.ok(!fs.readdirSync(dist).some(file=>file.startsWith('.update-')));
  });
