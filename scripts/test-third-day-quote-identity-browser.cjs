const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const fixture = path.join(__dirname, 'test-checkout-third-day-browser.cjs');
let source = fs.readFileSync(fixture, 'utf8');
const quoteLabel = source.indexOf('Real checkout offer checks stock and obtains the 3-day quote');
const start = quoteLabel < 0 ? -1 : source.lastIndexOf('  await until(', quoteLabel);
const end = source.indexOf("  console.log('PASS cart, drawer and checkout duration offers:", start);
if (start < 0 || end < 0) throw Error('Third-day test fixture changed');
const assertions = `
  await until(\`document.querySelector('[data-testid="cart-duration-control"] [data-testid="cart-duration-preview"]')?.innerText.includes('£270.00')\`,'The correct quote is shown');
  await browser.evaluate(\`(()=>{window.__mismatchDurationQuote=true;[...document.querySelectorAll('[data-testid="cart-duration-control"] [data-testid="cart-duration-preview"] button')].find(button=>button.textContent.includes('Apply 3 days')).click()})()\`);
  await until(\`document.querySelector('[data-testid="cart-duration-control"] [role="alert"]')?.textContent.includes('updated rental price could not be checked')\`,'A quote for another listing is rejected');
  assert.equal(await browser.evaluate(\`window.__cartLines[0].days\`),2,'The rental is not changed');
  console.log('PASS third-day duration rejects a quote for another listing');
  return;
`;
source = source.slice(0, start) + assertions.replaceAll('`', '\\`') + source.slice(end);
const testModule = new Module(fixture, module);
testModule.filename = fixture;
testModule.paths = Module._nodeModulePaths(path.dirname(fixture));
testModule._compile(source, fixture);
