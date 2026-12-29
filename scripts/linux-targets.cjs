const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');

const target = 'x86_64-unknown-linux-gnu';
const targets = [
  {ext:'AppImage', updater:'linux-x86_64-appimage'},
  {ext:'deb', updater:'linux-x86_64-deb'},
];
function name(product,version,ext) {
  return product.replaceAll(' ','-')+'-'+version+'-Linux-x86_64.'+ext;
}
function packageInfo(bytes,version,commit,ext) {
  const format=targets.find(t=>t.ext===ext);
  assert.ok(format,'Unsupported Linux package');
  assert.match(commit,/^[0-9a-f]{40}$/);
  if (ext==='AppImage') {
    assert.ok(bytes.length>64 && bytes.readUInt32LE(0)===0x464c457f && bytes[4]===2 &&
      bytes[5]===1 && bytes.readUInt16LE(18)===62 && bytes.toString('latin1',8,11)==='AI\x02',
      'Expected an x86-64 type 2 AppImage');
  } else {
    assert.ok(bytes.toString('latin1',0,21)==='!<arch>\ndebian-binary' &&
      bytes.includes('control.tar.') && bytes.includes('data.tar.'),'Expected a Debian archive');
  }
  return {version,commit,target,format:ext,sha256:createHash('sha256').update(bytes).digest('hex')};
}
module.exports={target,targets,name,packageInfo};
