// Locate rustup even when the project is launched from a GUI without a shell profile.
const { spawnSync } = require('node:child_process');
const { delimiter, join } = require('node:path');
const { homedir } = require('node:os');

const [tool, ...args] = process.argv.slice(2);
// npm passes its original environment to each command in a script, including
// the Cargo verification step that runs after the separate signer exits.
if (tool === 'cargo') require('./release-assets.cjs').takeSigningCredentials(process.env);
const cargoHome = process.env.CARGO_HOME || join(homedir(), '.cargo');
process.env.PATH += delimiter + join(cargoHome, 'bin');
if (tool === 'tauri') args.unshift(require.resolve('@tauri-apps/cli/tauri.js'));
const result = spawnSync(tool === 'tauri' ? process.execPath : tool, args, { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
