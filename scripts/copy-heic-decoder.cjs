const fs = require('node:fs');
const path = require('node:path');

const source = path.dirname(require.resolve('heic-to'));
const target = path.join(__dirname, '../public/vendor/heic-to/1.6.7');
fs.mkdirSync(target, { recursive: true });
fs.copyFileSync(path.join(source, 'csp/heic-to.min.js'), path.join(target, 'decoder.mjs'));
fs.copyFileSync(path.join(source, '../LICENSE'), path.join(target, 'LICENSE.txt'));
