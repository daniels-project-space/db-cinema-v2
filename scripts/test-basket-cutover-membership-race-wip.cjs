// Intentionally failing WIP regression. This is not a release qualification.
// It executes the existing fake-provider membership fixture with a flag flip
// after its saved-attempt lookup. No provider or production data is used.
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const filename=path.join(__dirname,'test-checkout-membership-session-retry.cjs');
let source=fs.readFileSync(filename,'utf8');
const lookup='      if (ref === "bookings.checkoutAttempt") {';
const partial='  if (scenario === "partial-bind") {';
if(source.split(lookup).length!==2||source.split(partial).length!==2)throw Error('Fixture shape changed; refusing to run probe.');
source=source.replace(lookup,lookup+'\n        if (scenario === "params-cutover-flip") process.env.GUEST_BASKET_CHECKOUT_ENABLED = "true";');
source=source.replace(partial,`  if (scenario === "params-cutover-flip") {
    await assert.rejects(checkout.start.handler(ctx,args),/basket checkout is unavailable/i);
    assert.equal(createCount,0,"a flag change after lookup cannot create a provider session");
    assert.equal(bookingBindCount,0,"a flag change cannot bind a new session");
    return;
  }
`+partial);
process.env.DBC_CHECKOUT_MEMBERSHIP_RETRY_CASE='params-cutover-flip';
delete process.env.GUEST_BASKET_CHECKOUT_ENABLED;
const testModule=new Module(filename,module);
testModule.filename=filename;
testModule.paths=Module._nodeModulePaths(path.dirname(filename));
testModule._compile(source,filename);
