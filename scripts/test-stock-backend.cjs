const assert=require('node:assert/strict'),{checkStockBackend}=require('./check-stock-backend.cjs');
const backendUrl='https://test-deployment.convex.cloud',frontendUrl=backendUrl;
let calls=0;
const transport=(status,value,catalog={status:'success',value:[{_id:'real-listing'}]},quote={status:'success',value:{availableAccountCredit:0,creditUseSelected:false,combinedTotalDue:50}},settings={status:'success',value:{rentalCheckoutEnabled:true}})=>async(url,request)=>{
 calls++;assert.equal(request.method,'POST');assert(request.signal);
 const body=JSON.parse(request.body);
 if(url.endsWith('/api/query')){if(body.path==='settings:get'){assert.deepEqual(body,{path:'settings:get',args:{},format:'json'});return {status:200,ok:true,json:async()=>settings}}assert.deepEqual(body,{path:'catalog:listListings',args:{},format:'json'});return {status:200,ok:true,json:async()=>catalog}}
 assert.equal(url,backendUrl+'/api/action');
 if(body.path==='checkout:priceQuote'){assert.equal(body.args.useAccountCredit,false);assert.equal(body.args.customerEmail,'');assert.equal(body.args.items[0].listingId,'real-listing');return {status:200,ok:true,json:async()=>quote}}
 assert.equal(body.path,'sync:refreshCartStock');assert.equal(body.format,'json');assert.equal(body.args.items.length,1);assert.equal(body.args.items[0].listingId,'real-listing');assert.equal(body.args.items[0].start,body.args.items[0].end);assert(Number.isSafeInteger(body.args.items[0].start));
 return {status,ok:status===200,json:async()=>value};
};
(async()=>{
 for(const invalid of [undefined,'http://test-deployment.convex.cloud','https://user:secret@test-deployment.convex.cloud','https://test-deployment.convex.cloud/path','https://test-deployment.convex.cloud?token=secret','https://test-deployment.convex.cloud#fragment','https://example.invalid'])assert.equal((await checkStockBackend({backendUrl:invalid,frontendUrl,fetchImpl:()=>{throw Error('Must not fetch invalid binding')}})).code,'INVALID_BACKEND_BINDING');
 assert.equal((await checkStockBackend({backendUrl,frontendUrl:'https://another-deployment.convex.cloud',fetchImpl:()=>{throw Error('Must not fetch mismatched binding')}})).code,'FRONTEND_BACKEND_MISMATCH');
 const stock={status:'success',value:{checkedAt:Date.now(),availability:{'real-listing':{available:0,demanded:1,ok:false}}}};
 assert.equal((await checkStockBackend({backendUrl,frontendUrl,fetchImpl:transport(200,stock)})).ok,true,'Unavailable equipment still proves the actual stock bridge is functional');
 const pausedQuote={status:'error',errorMessage:'[Request ID: masked] Server Error',errorData:{code:'CHECKOUT_PAUSED',message:'Checkout is temporarily paused.'}};
 const pausedSettings={status:'success',value:{rentalCheckoutEnabled:false}};
 const paused=await checkStockBackend({backendUrl,frontendUrl,fetchImpl:transport(200,stock,undefined,pausedQuote,pausedSettings)});assert.deepEqual({ok:paused.ok,code:paused.code},{ok:true,code:'CHECKOUT_PAUSED_AS_CONFIGURED'},'an intentional production pause remains healthy only when stale quotes are rejected');
 const bypass=await checkStockBackend({backendUrl,frontendUrl,fetchImpl:transport(200,stock,undefined,{status:'success',value:{availableAccountCredit:0,creditUseSelected:false,combinedTotalDue:50}},pausedSettings)});assert.equal(bypass.code,'CHECKOUT_PAUSE_NOT_ENFORCED','a successful quote cannot bypass the paused rental gate');
 const previewWithoutSetting=await checkStockBackend({backendUrl,frontendUrl,requireCheckoutSetting:false,fetchImpl:transport(200,stock,undefined,undefined,{status:'error',errorMessage:'not available'})});assert.equal(previewWithoutSetting.ok,true,'a preview with a valid quote may omit production settings');
 const settingsUnavailable=await checkStockBackend({backendUrl,frontendUrl,requireCheckoutSetting:true,fetchImpl:transport(200,stock,undefined,undefined,{status:'error',errorMessage:'not available'})});assert.equal(settingsUnavailable.code,'CHECKOUT_SETTINGS_UNAVAILABLE','main-push probes require a readable production pause setting');
 const absent=await checkStockBackend({backendUrl,frontendUrl,fetchImpl:transport(560,{status:'error',errorMessage:'Could not find public function for sync:refreshCartStock\nsecret'})});assert.equal(absent.code,'STOCK_FUNCTION_NOT_DEPLOYED');assert(!JSON.stringify(absent).includes('secret'));
 for(const [status,value]of [[200,{status:'success',value:{}}],[200,{status:'error',errorMessage:'Server Error'}],[560,{status:'error',errorMessage:'ArgumentValidationError: items must be an array'}],[500,stock],[200,{status:'success',value:{checkedAt:1,availability:{'real-listing':{available:-1,demanded:1,ok:true}}}}]])assert.equal((await checkStockBackend({backendUrl,frontendUrl,fetchImpl:transport(status,value)})).code,'UNEXPECTED_STOCK_BACKEND_RESPONSE');
 assert.equal((await checkStockBackend({backendUrl,frontendUrl,fetchImpl:transport(200,stock,{status:'success',value:[]})})).code,'CATALOG_EMPTY');
 assert.equal((await checkStockBackend({backendUrl,frontendUrl,fetchImpl:transport(200,stock,{status:'error',errorMessage:'secret'})})).code,'CATALOG_UNAVAILABLE');
 assert.equal((await checkStockBackend({backendUrl,frontendUrl,fetchImpl:async()=>{throw Error('secret')}})).code,'BACKEND_UNREACHABLE');
 assert.equal((await checkStockBackend({backendUrl,frontendUrl,fetchImpl:async()=>({json:async()=>{throw Error('Bad response')}})})).code,'BACKEND_UNREACHABLE');
 const action=require('./lib/rentalTestHarness.cjs').load('convex/sync.ts').refreshCartStock;assert.equal(action.args.items.json.type,'array');
 await assert.rejects(action.handler({runAction:async()=>{throw Error('Unexpected source effect')}},{items:[]}),/Invalid basket stock request/);
 assert.equal(calls,34);
 for(const quote of [{status:'error',errorMessage:'ArgumentValidationError useAccountCredit secret'},{status:'success',value:{combinedTotalDue:50}},{status:'success',value:{availableAccountCredit:0,creditUseSelected:true,combinedTotalDue:50}}]){const result=await checkStockBackend({backendUrl,frontendUrl,fetchImpl:transport(200,stock,undefined,quote)});assert.equal(result.code,'CREDIT_QUOTE_NOT_DEPLOYED');assert(!JSON.stringify(result).includes('secret'));}
 console.log('PASS stock runtime check: matching bindings, actual catalogue/stock and explicit credit quote contracts, empty/missing/hidden-error failures, response redaction and unchanged empty basket guard. No payment or external provider writes.');
})().catch(e=>{console.error(e);process.exitCode=1});
