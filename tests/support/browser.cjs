// Use a fresh browser with synthetic pages. Never attach to an installed app.
const engine = process.env.LENS_TEST_BROWSER || (process.platform==='win32' ? 'chromium' : 'webkit');
if (!['webkit','chromium'].includes(engine)) throw new Error('Use webkit or chromium for LENS_TEST_BROWSER');
module.exports = require('playwright')[engine];
