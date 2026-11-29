const assert=require('node:assert/strict');
const {load,db,put}=require('./lib/rentalTestHarness.cjs');
const {acceptedProposal}=load('convex/activeExchangeMirrorEvidence.ts');
const account=put('accounts',{}),oldId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',newId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const booking=put('bookings',{accountId:account._id,status:'active',rmv2Revision:2,lineItems:[{lineInstanceId:oldId}]});
const proposal=put('active_exchange_proposals',{bookingId:booking._id,accountId:account._id,status:'accepted',acceptedAt:123,quoteSnapshot:'quote',quote:{deltaPence:100},interestAcknowledgement:{quoteSnapshot:'quote',acknowledgedAt:123,deltaPence:100},lineIndex:0,replacementLineInstanceId:newId});booking.activeExchangeProposalId=proposal._id;
const oldItem={itemId:'camera',start:100,returnAt:300,quantity:1},newItem={itemId:'lens',start:200,returnAt:300,quantity:1};
const mapping=put('active_exchange_stock_mappings',{proposalId:proposal._id,bookingId:booking._id,bookingRevision:2,managerRequestId:`exchange_${proposal._id}`,exchangeAt:200,quoteSnapshot:'quote',lineWindows:[{lineIndex:0,oldLineInstanceId:oldId,replacementLineInstanceId:newId,oldItems:[oldItem],newItems:[{...oldItem,returnAt:200},newItem]}]});
const ctx={db},secret='fixture-secret-012345678901234567890';
(async()=>{
 await assert.rejects(acceptedProposal.handler(ctx,{capability:secret,proposalId:proposal._id}),/unavailable/);
 process.env.ACTIVE_EXCHANGE_MIRROR_READ_ENABLED='enabled';process.env.ACTIVE_EXCHANGE_MIRROR_READ_SECRET=secret;
 await assert.rejects(acceptedProposal.handler(ctx,{capability:'wrong',proposalId:proposal._id}),/unavailable/);
 const result=await acceptedProposal.handler(ctx,{capability:secret,proposalId:proposal._id});assert.equal(result.quoteFingerprint,'quote');assert.deepEqual(result.lines[0].replacement,[{itemId:'lens',start:200,end:3600300,quantity:1}]);
 mapping.bookingRevision=3;await assert.rejects(acceptedProposal.handler(ctx,{capability:secret,proposalId:proposal._id}),/review/);mapping.bookingRevision=2;
 proposal.interestAcknowledgement.deltaPence=101;await assert.rejects(acceptedProposal.handler(ctx,{capability:secret,proposalId:proposal._id}),/review/);proposal.interestAcknowledgement.deltaPence=100;
 account.blockedAt=1;await assert.rejects(acceptedProposal.handler(ctx,{capability:secret,proposalId:proposal._id}),/review/);
 console.log('PASS restricted active exchange mirror evidence');
})().catch(error=>{console.error(error);process.exitCode=1});
