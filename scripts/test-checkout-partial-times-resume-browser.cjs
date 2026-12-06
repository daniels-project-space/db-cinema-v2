const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const fixture = path.join(__dirname, 'test-checkout-visual-browser.cjs');
let source = fs.readFileSync(fixture, 'utf8');
const basket = ':[{...item},{...lens}];window.__cartLines=lines;';
if (!source.includes(basket)) throw Error('Checkout basket fixture changed.');
source = source.replace(basket, ":[{...item,pickupTime:'09:00'},{...lens}];window.__cartLines=lines;");
const ready = "  await until(`!!document.querySelector('[data-testid=\"checkout-pay-button\"]')`,'Checkout page renders');";
if (!source.includes(ready)) throw Error('Checkout render fixture changed.');
source = source.replace(ready, ready + `
  await until(\`!!document.querySelector('[data-testid="checkout-shared-times"]')\`,'Time mode renders');
  await wait(200);
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-shared-times"]').checked\`),true,'A saved partial schedule keeps the shared default for its missing times');
  assert.deepEqual(await browser.evaluate(\`window.__cartLines.map(line=>[line.pickupTime||null,line.returnTime||null])\`),[['09:00',null],[null,null]],'Resuming never overwrites an existing partial selection');
  console.log('PASS checkout preserves partial per-item schedules when resuming');
  return;
`);
const testModule = new Module(fixture, module);
testModule.filename = fixture;
testModule.paths = Module._nodeModulePaths(path.dirname(fixture));
testModule._compile(source, fixture);
