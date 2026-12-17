const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const fixture = path.join(__dirname, 'test-checkout-visual-browser.cjs');
let source = fs.readFileSync(fixture, 'utf8');
function replace(before, after) {
  if (!source.includes(before)) throw Error(`Checkout fixture changed: ${before}`);
  source = source.replace(before, after);
}
replace('validPairs:[{pickupTime:\'10:00\',returnTime:\'12:00\'}]}:ref===\'availability.forTimeSlots\'', 'validPairs:location.search.includes("quote-retired")?[{pickupTime:"10:00",returnTime:"12:00"}]:[],unavailableLineIndices:location.search.includes("quote-retired")?[]:[0]}:ref===\'availability.forTimeSlots\'');
replace("window.__action=ref=>async args=>{if(ref==='checkout.priceQuote'&&location.search.includes('quote-gate-paused')", "window.__action=ref=>async args=>{if(ref==='checkout.priceQuote'&&location.search.includes('quote-retired')){const index=args.items.findIndex(item=>item.listingId==='listing-camera');if(index>=0)throw {data:{code:'CHECKOUT_LISTING_UNAVAILABLE',message:'One item can no longer be rented. Choose an available alternative.',lineIndices:[index]}}}if(ref==='checkout.priceQuote'&&location.search.includes('quote-gate-paused')");
const replacementStub = source.match(/^ "@\/components\/cart\/ReplacementSets":.*,$/m)?.[0];
if (!replacementStub) throw Error('Checkout replacement fixture stub is missing');
replace(replacementStub, ' "@/components/cart/ReplacementSets":`export {ReplacementSets} from "@actual/replacement"`,');
replace("build.onResolve({filter:/^@actual\\/checkout-status$/}", "build.onResolve({filter:/^@actual\\/replacement$/},()=>({path:path.join(root,'src/components/cart/ReplacementSets.tsx')}));\n  build.onResolve({filter:/^@actual\\/checkout-status$/}");
replace('query:async()=>null', 'query:async(ref,args)=>window.__query(ref,args)');
replace("clear(){lines=[];notify()},async updateDatesAsync", "clear(){lines=[];notify()},async switchSetAsync(expected,keys,replacements){if(JSON.stringify(lines)!==expected)throw Error('Basket changed');lines=[...lines.filter(line=>!keys.includes(line.key)),...replacements.map((line,index)=>({...line,key:'replacement-'+index}))];notify()},async updateDatesAsync");
replace("if(ref!=='rentalRequests.checkoutOverlap')return fixtureQuery(ref,args);", "if(ref==='cartReplacements.sets')return new URLSearchParams(location.search).get('state')==='missing'?null:new URLSearchParams(location.search).get('state')==='refresh'?{status:'refresh_required'}:{status:'ready',keys:[args.sourceKey],requested:1,originalTotal:200,options:[{id:'alternative',total:210,items:[{listingId:'alternative',slug:'alternative',title:'Replacement camera',heroImage:null,days:2,perDay:105,total:210,deposit:0}]}],singles:[]};if(ref!=='rentalRequests.checkoutOverlap')return fixtureQuery(ref,args);");
const ready = "  await until(`!!document.querySelector('[data-testid=\"checkout-pay-button\"]')`,'Checkout page renders');";
replace(ready, ready + `
  await browser.evaluate(\`(() => {
    for (const [id, value] of Object.entries({
      'co-email':'renter@example.invalid', 'co-name':'Test Renter',
      'co-billing-address':'123 Fixture Street, London', 'co-billing-postcode':'SW1A 1AA',
    })) {
      const field=document.getElementById(id);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,value);
      field.dispatchEvent(new Event('input',{bubbles:true}));
    }
  })()\`);
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled\`), true, 'A new renter cannot continue until the required profile photo is uploaded');
  await browser.evaluate(\`(() => {
    const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();
    files.items.add(new File(['fixture-photo'],'profile.png',{type:'image/png'}));
    input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));
  })()\`);
  await until(\`document.body.innerText.includes('Photo ready')\`, 'Valid profile photo is accepted');
  assert.equal(await browser.evaluate(\`document.getElementById('co-phone').required && document.querySelector('[data-testid="checkout-step-continue-01"]').disabled\`),true,'A valid profile photo does not bypass the required phone number');
  const enterPhone=phone=>browser.evaluate(\`(()=>{const field=document.getElementById('co-phone');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,\${JSON.stringify(phone)});field.dispatchEvent(new Event('input',{bubbles:true}));})()\`);
  await enterPhone('123456');
  await until(\`document.getElementById('co-phone').getAttribute('aria-invalid')==='true' && !!document.getElementById('co-phone-error')\`,'The invalid number gets a visible explanation');
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled\`),true,'An invalid number cannot open fulfilment');
  await enterPhone('07123456789');
  await until(\`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled\`,'Valid details enable Fulfilment');
  await browser.evaluate(\`document.querySelector('[data-testid="checkout-step-continue-01"]').click()\`);
  await until(\`!!document.querySelector('section[aria-label="Schedule alternatives"] [data-testid=replacement-apply]')\`,'Real replacement component renders');
  assert.equal(await browser.evaluate(\`document.querySelector('[data-checkout-item-times="fixture-camera"] a')?.getAttribute('href')\`),'#checkout-schedule-alternatives','The affected item links directly to available checkout alternatives');
  assert.equal(await browser.evaluate(\`document.querySelector('[data-checkout-item-times="fixture-lens"] [role="status"]')\`),null,'A different item is not incorrectly marked unavailable');
  assert.equal(await browser.evaluate(\`document.querySelector('section[aria-label="Schedule alternatives"] [data-testid=replacement-apply]').textContent\`),'Replace this item');
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-pay-button"]').disabled\`),true,'Payment remains disabled without times');
  await browser.evaluate(\`document.querySelector('[data-testid="checkout-shared-times"]').click()\`);
  await until(\`!document.querySelector('[data-testid="checkout-shared-times"]').checked\`,'Individual scheduling can be selected');
  assert.match(await browser.evaluate(\`document.querySelector('#checkout-schedule-alternatives').textContent\`),/Some items need a change/,'A genuinely unavailable line keeps actionable alternatives without a misleading shared-time warning');
  await browser.evaluate(\`document.querySelector('[data-testid="checkout-shared-times"]').click()\`);
  await until(\`document.querySelector('[data-testid="checkout-shared-times"]').checked\`,'Shared scheduling can be restored');
  await browser.evaluate(\`document.querySelector('section[aria-label="Schedule alternatives"] [data-testid=replacement-apply]').click()\`);
  await until(\`window.__cartLines.some(item=>item.listingId==='alternative')\`,'The replacement changes the real checkout basket');
  assert.equal(await browser.evaluate(\`window.__cartLines.some(item=>item.listingId==='listing-lens')\`),true,'Other basket lines survive');
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-pay-button"]').disabled\`),true,'A replacement does not bypass stock and time validation');
  for(const [state,expected] of [['missing','couldn’t find this item'],['refresh','Stock needs a fresh check for replacement sets']]) {
    await browser.cmd('Page.navigate',{url:\`http://127.0.0.1:\${server.address().port}/checkout?state=\${state}\`});
    await until(\`document.querySelector('section[aria-label="Schedule alternatives"]')?.textContent.includes(\${JSON.stringify(expected)})\`,state+' stock state renders');
    assert.equal(await browser.evaluate(\`!!document.querySelector('section[aria-label="Schedule alternatives"] [data-testid=replacement-apply]')\`),false,'Unconfirmed alternatives cannot be selected');
    assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-pay-button"]').disabled\`),true,'Unknown or refreshing stock never enables payment');
  }
  await browser.cmd('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/checkout?quote-retired=1'});
  const replacementButton = '[...document.querySelectorAll("button")].find(button=>button.textContent==="See replacement options")';
  await until('!!'+replacementButton,'An unavailable quote can open replacements before scheduling');
  await browser.evaluate(replacementButton+'.click()');
  await until('!!document.querySelector("#checkout-alternatives-0 [data-testid=replacement-apply]")','The typed quote opens a verified alternative under the affected item');
  assert.equal(await browser.evaluate('document.querySelector("#checkout-alternatives-1")'),null,'Unchanged items have no replacement panel');
  assert.equal(await browser.evaluate('document.querySelector("[data-testid=checkout-pay-button]").disabled'),true,'Stale listings disable payment');
  await browser.evaluate('document.querySelector("#checkout-alternatives-0 [data-testid=replacement-apply]").click()');
  await until('window.__cartLines.some(item=>item.listingId==="alternative") && !document.querySelector("#checkout-alternatives-0")','Replacing the stale listing clears only its error');
  assert.equal(await browser.evaluate('window.__cartLines.some(item=>item.listingId==="listing-lens")'),true,'The kept item remains in the basket');
  console.log('PASS actual checkout and replacement components: pre-time switch preserves the remaining basket and payment stays blocked');
  return;
`);
const testModule = new Module(fixture, module);
testModule.filename = fixture;
testModule.paths = Module._nodeModulePaths(path.dirname(fixture));
testModule._compile(source, fixture);
