// Audit the published desktop targets with Cargo's feature resolver.
// Use cargo tree for runtime edges; cargo metadata also lists build and test crates.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(file, 'utf8').replaceAll('\r\n','\n');
const clean = text => text.replace(/[ \t]+$/gm,'').trim();
const manifest = 'src-tauri/Cargo.toml';
const targets = ['aarch64-apple-darwin','x86_64-apple-darwin','x86_64-pc-windows-msvc','x86_64-unknown-linux-gnu'];

function cargo(operation, ...args) {
  return execFileSync(process.execPath, [
    'scripts/run.cjs','cargo',operation,'--manifest-path',manifest,'--locked','--offline',...args,
  ], {cwd:root, encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','inherit']});
}

function runtime() {
  const crates = new Map();
  for (const target of targets) {
    for (const edition of ['Lens','Lens Dev']) {
      const features = ['--features',edition === 'Lens' ? 'public-build,tauri/custom-protocol' : 'tauri/custom-protocol'];
      const tree = cargo('tree','--target',target,...features,'--edges','normal,no-proc-macro','--prefix','none');
      const data = JSON.parse(cargo('metadata','--format-version','1','--filter-platform',target,...features));
      const packages = new Map(data.packages.map(pkg => [pkg.name+' v'+pkg.version,pkg]));
      const [app,...rows] = tree.trim().split(/\r?\n/);
      assert.match(app,/^janitor-lens v/);
      for (const row of new Set(rows)) {
        const id = row.replace(/ \(\*\)$/,'');
        const pkg = packages.get(id);
        assert.ok(pkg && pkg.license && pkg.source==='registry+https://github.com/rust-lang/crates.io-index',
          'Review the license and source of '+id);
        if (!crates.has(id)) crates.set(id,{...pkg,dir:path.dirname(pkg.manifest_path),editions:new Set(),targets:new Set()});
        crates.get(id).editions.add(edition);
        crates.get(id).targets.add(target);
      }
    }
  }
  return new Map([...crates.keys()].sort().map(id=>[id,crates.get(id)]));
}

// Some archives omit their workspace license. These exact revisions were reviewed
// against https://github.com/madsmtm/objc2/blob/<revision>/LICENSE.md.
const objcRevisions = new Set([
  'd7d2fa23ceaa5e6096c923b081040e5d81b3b9df','7b1abfd750a2cacaea71d6a56ecfb83cb7de560b',
  '8d214f5477365ffcbcbb7de058c86ed9a518efb7','b4167b582b2f75f9a1be75495c41b765344fd03c',
  '8852b424193ca41602281b3d7540d7c8ed51e49a',
]);
const mit = clean(read(path.join(root,'docs/third-party/MIT.txt')));
const notice = file => clean(read(path.join(root,'docs/third-party',file)));
const additional = {
  'regex-syntax':['src/unicode_tables/LICENSE-UNICODE'],
  ring:['src/polyfill/once_cell/LICENSE-APACHE','src/polyfill/once_cell/LICENSE-MIT','third_party/fiat/LICENSE'],
  'tracing-core':['src/spin/LICENSE'],
};

function licenseTexts(pkg,crates) {
  const files = fs.readdirSync(pkg.dir,{withFileTypes:true}).filter(file =>
    file.isFile() && /^(?:licen[cs]e|copying|notice|copyright|unlicen[cs]e)(?:[-_.]|$)/i.test(file.name)
  ).map(file=>file.name).concat(additional[pkg.name] || []).sort();
  if (files.length) return files.map(name => [name,clean(read(path.join(pkg.dir,name)))]);
  const revision = JSON.parse(read(path.join(pkg.dir,'.cargo_vcs_info.json'))).git.sha1;
  const licenseUrl = pkg.repository+'/blob/'+revision+'/LICENSE';
  if (pkg.repository==='https://github.com/OpenByteDev/dlopen2' &&
      revision==='cc80e4a0a90d499b677fdf7743699b4b3a43a989' && pkg.license==='MIT') {
    return [[licenseUrl,notice('dlopen2-MIT.txt')]];
  }
  if (pkg.repository==='https://github.com/DoumanAsh/clipboard-win' &&
      revision==='f5c82a7986ab40b61fc11969cdc10a243e73c175' && pkg.license==='BSL-1.0') {
    return [[licenseUrl,notice('clipboard-win-BSL.txt')]];
  }
  if (pkg.repository==='https://github.com/wravery/webview2-rs' &&
      revision==='edc2caf886175ccaebe86078c9cfe1ae2a187328' && pkg.license==='MIT') {
    return [[licenseUrl,notice('webview2-rs-MIT.txt')]];
  }
  if (pkg.repository==='https://github.com/madsmtm/objc2' && objcRevisions.has(revision) && pkg.license.includes('MIT')) {
    return [[pkg.repository+'/blob/'+revision+'/LICENSE.md (MIT)',mit]];
  }
  if (pkg.name==='alloc-stdlib' && revision==='0a81fd6928ea3b33c8cd484aa4575d50ffb98012') {
    // The published sibling package contains the same Dropbox BSD-3-Clause text.
    const source = path.join(crates.get('alloc-no-stdlib v3.0.0').dir,'LICENSE');
    return [[pkg.repository+'/blob/'+revision+'/LICENSE',clean(read(source))]];
  }
  throw Error('No license file found. Review '+pkg.name+' '+pkg.version);
}

// webview2-com-sys links the Microsoft SDK loader into the MSVC executable.
// The Rust bindings' MIT license does not cover this separate native library.
function webviewLoader(pkg) {
  const lib = fs.readFileSync(path.join(pkg.dir,'x64/WebView2LoaderStatic.lib'));
  const hash = createHash('sha256').update(lib).digest('hex');
  assert.equal(hash,'89c6b872783b8f6c3cedbff618adb42082d455c615453ae10cfc753f1e8f25d8',
    'Review WebView2LoaderStatic.lib against the Microsoft.Web.WebView2 NuGet package');
  return ['LICENSE.txt','NOTICE.txt'].map(file => [
    'Microsoft.Web.WebView2 1.0.3800.47 · '+file,notice('Microsoft.Web.WebView2-1.0.3800.47-'+file),
  ]);
}

function checkNpm(lock) {
  const packages = Object.entries(lock.packages).filter(([name,pkg])=>name && !pkg.dev);
  assert.deepEqual(packages.map(([name])=>name),[], 'Audit new runtime npm dependencies before release');
}

function render(crates) {
  const texts = new Map();
  const index = [];
  function register(source,text) {
    assert.ok(text.length>0,'Empty notice for '+source);
    if (!texts.has(text)) texts.set(text,{number:texts.size+1,files:[]});
    const record = texts.get(text);
    record.files.push(source);
    return record.number;
  }

  register('Rust standard library — https://github.com/rust-lang/rust/tree/stable/library',mit);
  for (const [id,pkg] of crates) {
    const refs = new Set(licenseTexts(pkg,crates).map(([file,text])=>register(id+' · '+file,text)));
    const source = 'https://crates.io/api/v1/crates/'+pkg.name+'/'+pkg.version+'/download';
    const editions = pkg.editions.size===2 ? 'both' : [...pkg.editions].join(', ');
    const subset = pkg.targets && pkg.targets.size < targets.length ? ' · '+[...pkg.targets].join(', ') : '';
    const item = [id+' ('+editions+') · '+pkg.license+' · ['+[...refs].join(', ')+']'+subset,'  '+source];
    if (pkg.name==='webview2-com-sys') {
      const loaderRefs = webviewLoader(pkg).map(([file,text])=>register(file,text));
      item.push('  Includes Microsoft WebView2LoaderStatic.lib (MSVC x64) · ['+loaderRefs.join(', ')+']',
        '  https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3800.47');
    }
    if (pkg.license.includes('MPL-2.0')) item.push('  MPL-2.0 source code is available unmodified at the download URL above.');
    if (pkg.name==='libsqlite3-sys') {
      const header = read(path.join(pkg.dir,'sqlite3/sqlite3.c')).slice(0,8192);
      const version = header.match(/#define SQLITE_VERSION\s+"([^"]+)"/)?.[1] || header.match(/\*\* version ([\d.]+)\./)?.[1];
      assert.ok(version && header.includes('author disclaims copyright'), 'Review bundled SQLite source');
      item.push('  Includes SQLite '+version+' (public domain) — https://sqlite.org/copyright.html');
    }
    index.push(item.join('\n'));
  }

  const sections = [...texts].map(([text,entry])=>
    '--- ['+entry.number+'] ---\n'+entry.files.join('\n')+'\n\n'+text);
  return [
    'Lens and Lens Dev · Third-party notices for macOS (Apple Silicon and Intel), Windows (x64) and Linux (x64)',
    'Generated by scripts/notices.cjs from Cargo.lock and the corresponding crate archives.',
    'The components below retain their respective license terms. The index lists runtime\n'+
    'dependencies, source archives and references to the license texts below. Entries\n'+
    'without a platform suffix apply to all four targets. Identical\n'+
    'texts appear once. Build tools, test-only packages and system libraries are excluded.\n'+
    'The npm dependencies are development tools. Rust standard library MIT terms appear in [1].',
    'RUNTIME COMPONENTS ('+crates.size+')', ...index, 'LICENSES AND NOTICES', ...sections,
  ].join('\n\n')+'\n';
}

if (require.main===module) {
  const args = process.argv.slice(2);
  if (args.length && (args.length!==1 || args[0]!=='--check')) throw Error('Usage: node scripts/notices.cjs [--check]');
  checkNpm(JSON.parse(read(path.join(root,'package-lock.json'))));
  const output = path.join(root,'THIRD_PARTY_NOTICES.txt');
  const notices = render(runtime());
  if (args.length) {
    if (read(output)!==notices) throw Error('Third-party notices changed. Run node scripts/notices.cjs and review the diff.');
  } else {
    fs.writeFileSync(output,notices);
  }
  console.log('Third-party notices '+(args.length?'verified':'generated')+' for Lens and Lens Dev on macOS, Windows and Linux.');
}

module.exports = {checkNpm,licenseTexts,render,webviewLoader};
