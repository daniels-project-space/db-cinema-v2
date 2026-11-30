const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const fixture = path.join(__dirname, 'test-checkout-visual-browser.cjs');
let source = fs.readFileSync(fixture, 'utf8');
function replace(before, after) {
  if (!source.includes(before)) throw Error(`Checkout fixture changed: ${before}`);
  source = source.replace(before, after);
}
replace("validPairs:[{pickupTime:'10:00',returnTime:'12:00'}]}:ref==='availability.forTimeSlots'", "validPairs:[],unavailableLineIndices:[]}:ref==='availability.forTimeSlots'");
const ready = "  await until(`!!document.querySelector('[data-testid=\"checkout-pay-button\"]')`,'Checkout page renders');";
replace(ready, ready + `
  await until(\`!!document.querySelector('#checkout-schedule-alternatives')\`,'Shared scheduling explains no common pair');
  await browser.evaluate(\`document.querySelector('[data-testid="checkout-shared-times"]').click()\`);
  await until(\`!document.querySelector('[data-testid="checkout-shared-times"]').checked\`,'Individual scheduling is selected');
  assert.equal(await browser.evaluate(\`!!document.querySelector('#checkout-schedule-alternatives')\`),false,'A missing shared pair does not demand replacements in individual mode');
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-pay-button"]').disabled\`),true,'Changing modes does not bypass checkout validation');
  await browser.evaluate(\`document.querySelector('[data-testid="checkout-shared-times"]').click()\`);
  await until(\`!!document.querySelector('#checkout-schedule-alternatives')\`,'Shared guidance returns when shared scheduling is selected again');
  console.log('PASS checkout individual schedule guidance: shared-only warning follows the selected mode and payment remains gated');
  return;
`);
const testModule = new Module(fixture, module);
testModule.filename = fixture;
testModule.paths = Module._nodeModulePaths(path.dirname(fixture));
testModule._compile(source, fixture);
