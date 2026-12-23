const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
process.env.RESEND_API_KEY='fixture';process.env.RESEND_FROM='DB Cinema <bookings@dbcinemarentals.com>';
process.env.GMAIL_USER='dbcinemarentals@gmail.com';process.env.GMAIL_APP_PASSWORD='unused-fixture';
const action=h.load('convex/emailMailer.ts').sendBusinessReply;let lookupOk=true,posted,posts=0;
// Model the empty Gmail ledger. A failed ledger lookup must block fallback.
const ctx={runQuery:async()=>true};
global.fetch=async(url,options)=>{if(url==='https://api.resend.com/emails'){posts++;posted=JSON.parse(options.body);return new Response(JSON.stringify({id:'provider-id'}),{status:200})}assert.equal(url,'https://api.resend.com/emails/provider-id');return new Response(JSON.stringify(lookupOk?{message_id:'<actual@example.invalid>'}:{}),{status:lookupOk?200:503})};
(async()=>{const args={deliveryKey:'fixture-key',to:'renter@example.invalid',subject:'Re: rental',html:'Hello',replyTo:['replies@example.invalid','owner@example.invalid'],inReplyTo:'<incoming@example.invalid>',references:['<incoming@example.invalid>']};
 const result=await action.handler(ctx,args);assert.deepEqual(posted.reply_to,args.replyTo);assert.equal(posted.from,'DB Cinema Rentals <info@dbcinemarentals.com>','all manually sent business replies use the one public sender');assert.equal(posted.headers['In-Reply-To'],args.inReplyTo);assert.deepEqual(result,{sent:true,ambiguous:false,transport:'resend',resendEmailId:'provider-id',messageId:'<actual@example.invalid>'});
 lookupOk=false;const unavailable=await action.handler(ctx,args);assert.deepEqual(unavailable,{sent:true,ambiguous:false,transport:'resend',resendEmailId:'provider-id'},'A failed read-only provider lookup does not invent a Message-ID or resend');assert.equal(posts,2,'Gmail environment variables never trigger a second transport');
 const fenced=await action.handler({runQuery:async()=>false},args);assert.deepEqual(fenced,{sent:false,ambiguous:true});
 const unavailableLedger=await action.handler({runQuery:async()=>{throw Error('offline')}},args);assert.deepEqual(unavailableLedger,{sent:false,ambiguous:true});assert.equal(posts,2,'Uncertain Gmail attempts never fall back to Resend');
 delete process.env.RESEND_FROM;const missing=await action.handler(ctx,args);assert.equal(missing.sent,false);assert.equal(missing.ambiguous,false);assert.equal(missing.failure.code,'resend_not_configured');assert.equal(posts,2,'An unconfigured verified sender fails closed with a safe reason');
 console.log('PASS verified Resend reply routing, truthful provider Message-ID and no duplicate fallback. Synthetic transport only.');})().catch(e=>{console.error(e);process.exitCode=1});
