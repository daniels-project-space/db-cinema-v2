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
  const replacementTitles = \`[...document.querySelectorAll('#checkout-schedule-alternatives [data-testid="fixture-replacement-title"]')].map(node => node.textContent)\`;
  assert.deepEqual(await browser.evaluate(replacementTitles), ['Sony FX3 cinema camera','Sony 24–70mm cinema lens'], 'A pure shared scheduling conflict can offer alternatives across the basket');
  await browser.evaluate(\`(() => {
    const query = window.__query;
    window.__query = (ref,args) => {
      const result = query(ref,args);
      return ref === 'availability.forCheckoutTimeSlots' ? {...result, unavailableLineIndices:[1]} : result;
    };
    document.querySelector('[data-testid="checkout-shared-times"]').click();
  })()\`);
  await until(\`document.querySelector('#checkout-schedule-alternatives h3')?.textContent === 'Some items need a change'\`,'A catalogued line with no possible pair still gets help in individual mode');
  assert.deepEqual(await browser.evaluate(replacementTitles), ['Sony 24–70mm cinema lens'], 'Only the affected line gets a replacement panel');
  const affectedLink = \`[...document.querySelectorAll('a')].find(link => link.textContent === 'View checked alternatives')?.getAttribute('href')\`;
  assert.equal(await browser.evaluate(affectedLink), '#checkout-schedule-alternatives');
  await browser.cmd('Page.navigate', {url:\`http://127.0.0.1:\${server.address().port}/checkout?account=existing&owned-photo\`});
  const detailsNext = \`document.querySelector('[data-testid="checkout-step-continue-01"]')\`;
  await until(\`\${detailsNext}?.disabled === false\`,'The signed-in fixture can open fulfilment');
  await browser.evaluate(\`(() => {
    const query = window.__query;
    window.__query = (ref,args) => {
      const result = query(ref,args);
      return ref === 'availability.forCheckoutTimeSlots' ? {...result, unavailableLineIndices:[1]} : result;
    };
    \${detailsNext}.click();
  })()\`);
  await until(\`document.querySelector('[data-testid="checkout-step-heading-02"]')?.closest('section').hidden === false\`,'Fulfilment is open');
  await browser.evaluate(\`document.querySelector('[data-testid="checkout-shared-times"]').click()\`);
  for (const width of [320, 390, 1440]) {
    await browser.cmd('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:width<600});
    const section = \`document.querySelector('#checkout-schedule-alternatives')\`;
    await until(\`(\${section})?.getBoundingClientRect().width > 0\`,'The scoped recovery is visible at ' + width);
    assert(await browser.evaluate(\`(() => {const rect=(\${section}).getBoundingClientRect();return rect.left>=0 && rect.right<=innerWidth})()\`));
    if(width === 390) {
      await browser.evaluate(\`(\${section}).scrollIntoView({block:'center',behavior:'instant'})\`);
      fs.writeFileSync('/tmp/dbc-checkout-affected-schedule-390.png', Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
  }
  await browser.evaluate(\`document.querySelector('[data-testid="checkout-shared-times"]').click()\`);
  await until(\`document.querySelector('[data-testid="checkout-shared-times"]').checked\`,'Shared scheduling is selected again');
  assert.deepEqual(await browser.evaluate(replacementTitles), ['Sony 24–70mm cinema lens'], 'A concrete stock problem stays scoped in shared mode too');
  console.log('PASS checkout schedule guidance: mode changes preserve payment gates and only affected items get recovery panels when a shortage is identified');
  return;
`);
const testModule = new Module(fixture, module);
testModule.filename = fixture;
testModule.paths = Module._nodeModulePaths(path.dirname(fixture));
testModule._compile(source, fixture);
