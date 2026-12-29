// Runs locally on the maintainer's Mac. Only sign trusted, reviewed builds.
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {prepareUpdates} = require('./release-assets.cjs');
const {targets, verifyBundle, zipName} = require('./macos-targets.cjs');
const config = require('../src-tauri/tauri.public.conf.json');
const {version} = require('../package.json');

const dist = path.resolve(__dirname,'../dist');
const sign = prepareUpdates(config,version);
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'lens-sign-'));
try {
  const bundles = targets.map(({arch})=>{
    const dir = path.join(temp,arch);
    const archive = path.join(dist,zipName(config.productName,version,arch));
    execFileSync('/usr/bin/ditto',['-x','-k',archive,dir]);
    const bundle = path.join(dir,'Lens.app');
    verifyBundle(bundle,config,version,arch);
    return {bundle,arch};
  });
  const commit = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',cwd:path.join(__dirname,'..')}).trim();
  sign(bundles,dist,commit);
} finally {
  fs.rmSync(temp,{recursive:true,force:true});
}
