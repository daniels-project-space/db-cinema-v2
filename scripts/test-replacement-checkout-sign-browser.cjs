const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const fixture = path.join(__dirname, 'test-checkout-ready-consent-browser.cjs');
let source = fs.readFileSync(fixture, 'utf8');
function replace(before, after) {
  if (!source.includes(before)) throw Error(`Checkout fixture changed: ${before}`);
  source = source.replace(before, after);
}
replace("'process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_REVIEW':'\"true\"'", "'process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_REVIEW':'\"true\"','process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT':'\"true\"'");
replace('export const ComponentReplacementReview=({onClose})=><button data-testid="fixture-close-replacement" onClick={()=>{onClose();window.markAvailable()}}>Close replacement</button>;', `export const ComponentReplacementReview=({onAccepted})=><button data-testid="fixture-accept-replacement" onClick={()=>onAccepted({quoteId:'accepted-quote',guestCapability:'ab'.repeat(32),expiresAt:Date.now()+(window.quoteTtl??60000),review:{replacement:{item:'Camera',original:'A',replacement:'B',adjustmentPence:500},items:[],amounts:{totalDuePence:10500,securityPaymentPence:0},security:{policy:'2026-11-setup-intent-v1',equipmentValuePence:500000,savedCardLimitPence:30000,holdPence:0},funding:{quotedDeliveryPence:0},cancellationProtectionEnabled:true,documents:['terms','rental-agreement','cancellation','rental-terms','insurance','deposit-agreement','privacy','credit-funding','referrals'].map(kind=>({kind,version:'2026-11-v20',title:kind}))}})}>Accept quote</button>;`);
const anchor = "    await client.evaluate(`document.querySelector('[data-testid=\"rental-agreement-checkbox\"]').click()`);await fill('co-sig','Fixture Renter');";
replace(anchor, `    await fill('co-billing-postcode','SW1A 1AA');
    await client.evaluate(\`window.markUnavailable()\`);await until(\`!!document.querySelector('[data-testid="fixture-replacement"]')\`);
    await client.evaluate(\`document.querySelector('[data-testid="fixture-replacement"]').click()\`);await until(\`!!document.querySelector('[data-testid="fixture-accept-replacement"]')\`);
    assert.equal(await client.evaluate(\`document.querySelector('[data-testid="checkout-pay-button"]').disabled\`),true,'Unaccepted change cannot pay');
    await client.evaluate(\`document.querySelector('a[href="#checkout-kit-change-quote"]').click()\`);
    assert.equal(await client.evaluate(\`document.activeElement?.id\`),'checkout-kit-change-quote','The agreement links directly to the keyboard-focusable quote');
    await client.evaluate(\`document.querySelector('[data-testid="fixture-accept-replacement"]').click()\`);await until(\`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false\`);
    assert.match(await client.evaluate(\`document.querySelector('[data-testid="replacement-summary-accepted"]').textContent\`),/£105/);
    assert.deepEqual(await client.evaluate(\`(() => {
      const summary = document.querySelector('[data-testid="replacement-summary-accepted"]');
      const protection = summary.querySelector('[data-testid="checkout-free-cancellation"]');
      return {
        first: summary.firstElementChild === protection,
        href: protection?.querySelector('a').getAttribute('href'),
        value: protection?.querySelector('strong').textContent,
        strayHold: summary.textContent.includes('card hold'),
      };
    })()\`), {first:true, href:'/legal/cancellation?version=2026-11-v20', value:'Free', strayHold:false},
      'The accepted quote shows its free cancellation benefit above its own total without a phantom card hold');
    await client.evaluate(\`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()\`);await fill('co-sig','Fixture Renter');
    await until(\`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false\`);
    await client.evaluate(\`document.querySelector('[data-testid="checkout-pay-button"]').click()\`);await until(\`!!window.checkoutAttempt\`);
    const attempt=await client.evaluate(\`window.checkoutAttempt\`);
    assert.equal(attempt.replacementQuote.quoteId,'accepted-quote');assert.equal(attempt.replacementQuote.guestCapability,'ab'.repeat(32));
    assert.equal(attempt.expectedTotalDue,105);assert.equal(attempt.expectedSavedCardLimit,300);assert.equal(attempt.agreement.name,'Fixture Renter');
    assert.equal(attempt.expectedQuoteProof,undefined,'Original quote cannot authorize replacement');
    assert.equal(attempt.agreement.documents.length,9);
    assert(attempt.agreement.documents.every(document=>document.version==='2026-11-v20'),'Payment carries the exact accepted document versions');
    assert.match(await client.evaluate(\`document.querySelector('[data-agreement-group="rental"]').href\`),/2026-11-v20/,'Visible bundle uses the accepted version');
    await until(\`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false\`);
    await client.evaluate(\`window.checkoutAttempt=null;window.savedNow=Date.now;Date.now=()=>window.savedNow()+120000;document.querySelector('[data-testid="checkout-pay-button"]').click()\`);
    await until(\`document.body.textContent.includes('kit-change quote has expired')\`);
    assert.equal(await client.evaluate(\`window.checkoutAttempt\`),null,'Expired quote never calls the payment action');
    await client.evaluate(\`Date.now=window.savedNow\`);
    await fill('co-phone','07111111111');await until(\`document.getElementById('co-sig').value===''\`);
    assert.equal(await client.evaluate(\`document.querySelector('[data-testid="checkout-pay-button"]').disabled\`),true,'Changed contact requires a new offer');
    console.log('PASS experiment-only replacement checkout: explicit acceptance and signature, quoted payment fields, changed input fails closed (synthetic action, not Stripe).');
    return;`);
const testModule = new Module(fixture, module);
testModule.filename = fixture;
testModule.paths = Module._nodeModulePaths(path.dirname(fixture));
testModule._compile(source, fixture);
