const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { hasBlockingRentalOperation } = load('convex/lib/rentalOperationFence.ts');
assert.equal(hasBlockingRentalOperation({}), false);
for (const key of ['cancellationDecision','returnDecision','activeAdditionId','activeDeliveryQuoteId','activeExtensionId','activePriceAdjustmentId','activeItemSwapId','activeExchangeProposalId']) {
  assert.equal(hasBlockingRentalOperation({[key]:'operation'}),true,key);
}
assert.equal(hasBlockingRentalOperation({returnDecision:'returned'},{allowReturned:true}),false);
assert.equal(hasBlockingRentalOperation({returnDecision:'returned',activeExtensionId:'pending'},{allowReturned:true}),true);
assert.equal(hasBlockingRentalOperation({activeItemSwapId:'own'},{ownSwapId:'own'}),false);
assert.equal(hasBlockingRentalOperation({activeItemSwapId:'other'},{ownSwapId:'own'}),true);
for (const [field,option] of [['activeDeliveryQuoteId','ownDeliveryId'],['activeExtensionId','ownExtensionId'],['activeExchangeProposalId','ownActiveExchangeId']]) {
  assert.equal(hasBlockingRentalOperation({[field]:'own'},{[option]:'own'}),false);
  assert.equal(hasBlockingRentalOperation({[field]:'other'},{[option]:'own'}),true);
  assert.equal(hasBlockingRentalOperation({[field]:'own',activeItemSwapId:'other'},{[option]:'own'}),true);
}
assert.equal(hasBlockingRentalOperation({activeExchangeProposalId:'other',activeItemSwapId:'own'},{ownSwapId:'own'}),true);
const { assertActiveItemSwapReady, assertSwapStockReconciled } = load('convex/lib/swapStockFence.ts');
(async () => {
  const booking = {_id:'booking', activeExchangeProposalId:'exchange'};
  const ctx = {db:{get:async () => booking,query:() => {throw Error('unexpected query');}}};
  await assert.rejects(assertActiveItemSwapReady(ctx,booking,true),/active equipment exchange/i);
  await assert.rejects(assertSwapStockReconciled(ctx,booking._id,undefined,true),/active equipment exchange/i);
})().catch(error => {console.error(error);process.exitCode=1;});
console.log('PASS rental operation fence: all existing flags, own-swap replay and returned-rental exception');
