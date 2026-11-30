const assert=require('node:assert/strict');
const {load,setMock}=require('./lib/rentalTestHarness.cjs');
const sent=[];let claimed=true,marked=0,fetches=0;
setMock('./lib/rentalContextEmail',{sendPinnedBusinessMail:async()=>({sent:false}),sendRentalContextEmail:async(_ctx,bookingId,key,payload)=>{sent.push({bookingId,key,payload});return {sent:true};}});
const invoice=load('convex/invoice.ts');
const originalFetch=global.fetch;
global.fetch=async()=>{fetches++;return new Response(Buffer.from('%PDF-1.4\nfixture\n%%EOF'),{status:200,headers:{'content-type':'application/pdf'}});};
const receipt={bookingId:'booking',recipientEmail:'renter@example.invalid',documentNumber:'DBC-AX-SI-proposal',originalInvoiceNumber:'DBC-OLD',oldTitle:'Camera',newTitle:'Lens',cardChargePence:1200,claimAt:123};
const ctx={runMutation:async(ref)=>{if(ref.endsWith('.claimAdjustmentEmail')){if(!claimed)return null;claimed=false;return receipt;}if(ref.endsWith('.markAdjustmentEmailSent')){marked++;return true;}throw Error('unexpected mutation '+ref);}};
(async()=>{
 delete process.env.ACTIVE_EXCHANGE_INVOICE_EMAIL_ENABLED;process.env.INVOICE_SECRET='fixture-secret';
 assert.deepEqual(await invoice.activeExchangeAdjustmentEmail.handler(ctx,{receiptId:'receipt'}),{sent:false});assert.equal(fetches,0);
 process.env.ACTIVE_EXCHANGE_INVOICE_EMAIL_ENABLED='enabled';
 assert.deepEqual(await invoice.activeExchangeAdjustmentEmail.handler(ctx,{receiptId:'receipt'}),{sent:true});
 assert.equal(fetches,1);assert.equal(marked,1);assert.equal(sent[0].payload.to,receipt.recipientEmail);assert.match(sent[0].payload.subject,/DBC-AX-SI-proposal/);assert.equal(sent[0].payload.attachments[0].filename,'DBC-AX-SI-proposal.pdf');
 assert.deepEqual(await invoice.activeExchangeAdjustmentEmail.handler(ctx,{receiptId:'receipt'}),{sent:false});assert.equal(sent.length,1);
 console.log('PASS gated active exchange invoice email orchestration (mock PDF and mail)');
})().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>{global.fetch=originalFetch});
