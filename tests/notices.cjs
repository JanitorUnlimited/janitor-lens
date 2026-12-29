const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {checkNpm,licenseTexts,render,webviewLoader} = require('../scripts/notices.cjs');

const notices = fs.readFileSync(path.resolve(__dirname,'../THIRD_PARTY_NOTICES.txt'),'utf8').replaceAll('\r\n','\n');

test('desktop notices include the MPL source, Unicode data and embedded SQLite',()=>{
  assert.match(notices,/option-ext v([0-9.]+) \(both\) · MPL-2.0 [^\n]+\n  https:\/\/crates.io\/api\/v1\/crates\/option-ext\/\1\/download\n  MPL-2.0 source/);
  assert.match(notices,/Mozilla Public License Version 2\.0/);
  assert.match(notices,/UNICODE LICENSE V3/);
  assert.match(notices,/Includes SQLite [\d.]+ \(public domain\)/);
  assert.match(notices,/tauri-plugin-updater v[\d.]+ \(Lens\)/);
  assert.doesNotMatch(notices,/\/Users\/|\/private\/tmp\/|\/home\/runner\/|node_modules\/|[a-z]:\\Users\\/i);
});

test('Linux includes both editions’ GTK, WebKit, display backends and pinned dlopen2 notices',()=>{
  for (const name of ['gtk','webkit2gtk','javascriptcore-rs','gdkwayland-sys','gdkx11','dlopen2']) {
    assert.match(notices,new RegExp('^'+name+' v[\\d.]+ \\(both\\) · MIT .+ · x86_64-unknown-linux-gnu$','m'));
  }
  assert.match(notices,/OpenByteDev\/dlopen2\/blob\/cc80e4a0a90d499b677fdf7743699b4b3a43a989\/LICENSE/);
  assert.match(notices,/Copyright \(C\) 2022 OpenByte/);
});

test('each platform is identified and the WebView2 binding and loader have separate notices',()=>{
  assert.match(notices,/objc2-web-kit v[\d.]+ \(both\).+ · aarch64-apple-darwin, x86_64-apple-darwin\n/);
  assert.match(notices,/clipboard-win v[\d.]+ \(both\) · BSL-1\.0 .+ · x86_64-pc-windows-msvc\n/);
  assert.match(notices,/webview2-com-sys v[\d.]+ \(both\) · MIT .+ · x86_64-pc-windows-msvc\n/);
  assert.match(notices,/Copyright \(c\) 2021 Bill Avery/);
  assert.match(notices,/Includes Microsoft WebView2LoaderStatic\.lib \(MSVC x64\) · \[\d+, \d+\]/);
  for (const doc of ['NOTICE','LICENSE']) {
    assert.match(notices,new RegExp('Microsoft\\.Web\\.WebView2 [0-9.]+ · '+doc+'\\.txt'));
  }
});

test('upgrading the static Microsoft loader requires checking the SDK notices again',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-loader-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.mkdirSync(path.join(dir,'x64'));
  fs.writeFileSync(path.join(dir,'x64/WebView2LoaderStatic.lib'),'different SDK');
  assert.throws(()=>webviewLoader({dir}),/Review WebView2LoaderStatic/);
});

test('a production npm dependency requires a new attribution review',()=>{
  checkNpm(require('../package-lock.json'));
  assert.throws(()=>checkNpm({packages:{'node_modules/new-package':{}}}),/Audit new runtime/);
});

test('duplicates share a notice, distinct attributions survive, missing text is rejected',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lens-licenses-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const pkg={name:'example',version:'1.0.0',dir,editions:new Set(['Lens Dev']),license:'MIT'};
  fs.writeFileSync(path.join(dir,'.cargo_vcs_info.json'),JSON.stringify({git:{sha1:'test'}}));
  assert.throws(()=>licenseTexts(pkg),/No license file/);
  fs.writeFileSync(path.join(dir,'LICENSE'),'Original copyright\r\n');
  fs.writeFileSync(path.join(dir,'NOTICE'),'Additional notice');
  const result=render(new Map([['example v1.0.0',pkg],['other v1.0.0',{...pkg,name:'other'}]]));
  assert.match(result,/example v1.0.0 \(Lens Dev\) · MIT · \[2, 3\]/);
  assert.match(result,/other v1.0.0 · NOTICE/);
  assert.equal(result.match(/Original copyright/g).length,1);
  assert.equal(result.match(/Additional notice/g).length,1);
  assert.ok(!result.includes(dir));
});
