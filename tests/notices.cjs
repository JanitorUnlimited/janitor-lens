const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {checkNpm,licenseTexts,render} = require('../scripts/notices.cjs');

test('the macOS runtime notices include the MPL source, Unicode data and embedded SQLite',()=>{
  const notices = fs.readFileSync(path.resolve(__dirname,'../THIRD_PARTY_NOTICES.txt'),'utf8');
  assert.match(notices,/option-ext v([0-9.]+) \(both\) · MPL-2.0 [^\n]+\n  https:\/\/crates.io\/api\/v1\/crates\/option-ext\/\1\/download\n  MPL-2.0 source/);
  assert.match(notices,/Mozilla Public License Version 2\.0/);
  assert.match(notices,/UNICODE LICENSE V3/);
  assert.match(notices,/Includes SQLite [\d.]+ \(public domain\)/);
  assert.match(notices,/tauri-plugin-updater v[\d.]+ \(Lens\)/);
  assert.doesNotMatch(notices,/\/Users\/|\/private\/tmp\/|node_modules\//);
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
