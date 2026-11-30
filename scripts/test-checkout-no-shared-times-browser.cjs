const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const fixture = path.join(__dirname, 'test-checkout-visual-browser.cjs');
let source = fs.readFileSync(fixture, 'utf8');
const pairs = "validPairs:[{pickupTime:'10:00',returnTime:'12:00'}]}:ref==='availability.forTimeSlots'";
if (!source.includes(pairs)) throw Error('Checkout stock fixture changed.');
source = source.replace(pairs, "validPairs:[]}:ref==='availability.forTimeSlots'");
const ready = "  await until(`!!document.querySelector('[data-testid=\"checkout-pay-button\"]')`,'Checkout page renders');";
if (!source.includes(ready)) throw Error('Checkout render fixture changed.');
source = source.replace(ready, ready + `
  await until(\`!!document.querySelector('section[aria-label="Schedule alternatives"]')\`,'Alternatives render even though times cannot be selected');
  assert.equal(await browser.evaluate(\`document.querySelectorAll('section[aria-label="Schedule alternatives"] [data-testid="replacement-group"]').length\`),2,'Each distinct kit item can be checked for alternatives');
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-pay-button"]').disabled\`),true,'Unresolved stock and missing times cannot proceed to payment');
  console.log('PASS checkout exposes alternatives when no shared schedule fits');
  return;
`);
const testModule = new Module(fixture, module);
testModule.filename = fixture;
testModule.paths = Module._nodeModulePaths(path.dirname(fixture));
testModule._compile(source, fixture);
