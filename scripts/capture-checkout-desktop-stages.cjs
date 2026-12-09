const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

// Reuse the component fixture in memory without changing the existing test.
const fixture = path.join(__dirname, 'test-checkout-visual-browser.cjs');
let source = fs.readFileSync(fixture, 'utf8');
function insertBefore(marker, addition) {
  const index = source.indexOf(marker);
  if (index < 0 || source.indexOf(marker, index + marker.length) !== -1) {
    throw new Error(`Checkout fixture capture point changed: ${marker}`);
  }
  source = source.slice(0, index) + addition + '\n' + source.slice(index);
}

insertBefore('  const breakdown = await browser.evaluate(', `
  const desktopCaptureDirectory = '/tmp/dbc-checkout-desktop-stages';
  fs.mkdirSync(desktopCaptureDirectory, { recursive: true });
  async function captureDesktopStage(number, name) {
    const previous = await browser.evaluate('({width:innerWidth,height:innerHeight})');
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await browser.evaluate("document.querySelector('[data-testid=checkout-progress]').scrollIntoView({block:'start',behavior:'instant'})");
    await wait(250);
    const identity = await browser.evaluate(\`(()=>({path:location.pathname,title:document.body.innerText.slice(0,500),step:document.querySelector('[data-testid="checkout-step-heading-\${number}"]')?.closest('section').hidden === false,bodyFont:getComputedStyle(document.body).fontFamily,headingFont:getComputedStyle(document.querySelector('[data-testid="checkout-step-heading-\${number}"]')).fontFamily}))()\`);
    assert.equal(identity.path, '/', 'Synthetic fixture route, not the actual checkout route');
    assert.match(identity.title, /checkout/i, 'Fixture renders checkout');
    assert.equal(identity.step, true, 'Expected checkout stage is open');
    assert.ok(identity.bodyFont && identity.headingFont, 'Fixture reports computed font roles');
    const screenshot = await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(desktopCaptureDirectory, name + '-1440x900.png'),Buffer.from(screenshot.data,'base64'));
    console.log('SYNTHETIC CHECKOUT CAPTURE', name, JSON.stringify(identity));
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:previous.width,height:previous.height,deviceScaleFactor:1,mobile:previous.width<600});
  }
  await captureDesktopStage('01','details');
`);
insertBefore("  await until(`document.activeElement?.getAttribute('data-testid')==='checkout-step-heading-02'`", "  await captureDesktopStage('02','fulfilment');");
insertBefore("  assert.equal(await browser.evaluate(`document.querySelector('[data-testid=\"checkout-progress\"] [aria-current=\"step\"]')?.textContent.includes('Agreements')`)", "  await captureDesktopStage('03','agreements');");

const testModule = new Module(fixture, module);
testModule.filename = fixture;
testModule.paths = Module._nodeModulePaths(path.dirname(fixture));
testModule._compile(source, fixture);
