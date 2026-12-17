const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process'),esbuild=require('esbuild');
(async()=>{
 const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-return-pdf-'));
 fs.symlinkSync(path.join(root,'node_modules'),path.join(dir,'node_modules'),'dir');
 await esbuild.build({entryPoints:[path.join(root,'src/app/api/invoice/[id]/route.ts')],bundle:true,format:'esm',platform:'node',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},outfile:path.join(dir,'route.mjs')});
 const {POST}=await import('file://'+path.join(dir,'route.mjs'));
 process.env.NEXT_PUBLIC_CONVEX_URL='https://readonly-fixture.invalid';
 const start=Date.UTC(2026,9,7),statement={number:'DBC-R-BOOKING-1',issuedAt:start,actualReturnedAt:start+43200000,returnTimeEstimate:{source:'scheduled_return',scheduledAt:start+43200000},supplierName:'DB Cinema Rentals',customerName:'Fixture account',customerEmail:'client@example.invalid',lineItems:[{title:'Sony FX3',start,end:start,qty:1,lineTotal:100}],subtotal:100,discount:0,deliveryFee:0,creditApplied:0,checkoutPaid:140.5,securityPaid:40.5,securityRefunded:40.5,holdStatus:'captured',damageTotal:25,damageFromHold:25,damageNote:'Recorded casing damage and repair evidence.',inspection:[{key:'camera:0',title:'Sony FX3',condition:'issue',details:'Casing damage documented in photographs.',openCase:true}],lateAssessed:0,lateWaived:0,lateBreakdown:[]};
 const invoice={email:statement.customerEmail,lineItems:statement.lineItems,subtotal:100,discount:0,deliveryFee:0,creditApplied:0,total:140.5,depositAmount:40.5};let queries=0;
 global.fetch=async(_url,options)=>{queries++;const body=JSON.parse(options.body);assert.equal(body.path,'bookings:invoiceData');return {json:async()=>({status:'success',value:body.args.key==='private-fixture-key'?invoice:null})}};
 const request=(body,key='private-fixture-key')=>{const req=new Request('http://localhost/api/invoice/booking-1?phase=return-preview',{method:'POST',headers:{'content-type':'application/json',...(key?{'x-invoice-key':key}:{})},body:JSON.stringify(body)});req.nextUrl=new URL(req.url);return req};
 const params={params:Promise.resolve({id:'booking-1'})};
 assert.equal((await POST(request({statement,draft:true},null),params)).status,403);assert.equal(queries,0);
 assert.equal((await POST(request({statement,draft:true},'wrong'),params)).status,403);
 assert.equal((await POST(request({statement:{...statement,subtotal:900},draft:true}),params)).status,409);
 assert.equal((await POST(request({statement:{...statement,securityRefunded:900},draft:true}),params)).status,400);
 const response=await POST(request({statement,draft:true}),params);assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'application/pdf');assert.equal(response.headers.get('cache-control'),'private, no-store');assert(response.headers.get('content-disposition').includes('draft-return'));
 const pdf=Buffer.from(await response.arrayBuffer());assert.equal(pdf.subarray(0,5).toString(),'%PDF-');const file=path.join(dir,'draft.pdf');fs.writeFileSync(file,pdf);
 const text=execFileSync('pdftotext',[file,'-'],{encoding:'utf8'});assert(text.includes('DRAFT RETURN STATEMENT'));assert(text.includes('Scheduled return time estimate'));assert(text.includes('Expected security refund at return'));assert(text.includes('40.50'));assert(text.includes('Damage case selected'));assert(text.includes('previewing does not execute refunds'));
 invoice.returnStatement=statement;const final=await POST(request({statement,draft:false}),params);assert.equal(final.status,200);const issued=path.join(dir,'issued.pdf');fs.writeFileSync(issued,Buffer.from(await final.arrayBuffer()));const finalText=execFileSync('pdftotext',[issued,'-'],{encoding:'utf8'});assert(!finalText.includes('DRAFT RETURN STATEMENT'));assert(finalText.includes('Damage case opened'));assert.equal((await POST(request({statement:{...statement,damageTotal:999},draft:false}),params)).status,409);

 const legacy={...statement,supplierName:'PRIVATE OLD SUPPLIER',supplierAddress:'PRIVATE OLD ADDRESS'};
 invoice.returnStatement={...legacy,supplierName:'DB Cinema Rentals',supplierAddress:undefined};
 const historical=await POST(request({statement:legacy,draft:false}),params);assert.equal(historical.status,200,'A historical immutable statement still prints after supplier-detail redaction');
 const historicalPdf=path.join(dir,'historical.pdf');fs.writeFileSync(historicalPdf,Buffer.from(await historical.arrayBuffer()));
 const historicalText=execFileSync('pdftotext',[historicalPdf,'-'],{encoding:'utf8'});assert(!historicalText.includes('PRIVATE OLD'));assert(historicalText.includes('25.00'),'Redaction cannot change settlement figures');
 assert.equal(legacy.supplierAddress,'PRIVATE OLD ADDRESS','Historical input is not mutated');
 const artifacts=process.env.DBC_RETURN_PDF_ARTIFACT_DIR?path.resolve(process.env.DBC_RETURN_PDF_ARTIFACT_DIR):path.join(dir,'review');
 fs.mkdirSync(artifacts,{recursive:true});fs.copyFileSync(file,path.join(artifacts,'draft.pdf'));fs.copyFileSync(issued,path.join(artifacts,'issued-fixture.pdf'));
 const mixed = {
   ...statement, securityPolicyVersion: '2026-11-immediate-claim-v3', savedCardLimit: 100,
   holdAmount: 50, holdStatus: 'refund_pending', holdRefundState: 'pending', holdRefundAmount: 35,
   damageAssessed: 65, damageFromHold: 15, damageTotal: 25,
   securityRefunded: 30.5, securityRefundedConfirmed: 30.5, depositRefundState: 'succeeded',
 };
 for (const [refundState, holdStatus, title] of [
   ['pending', 'refund_pending', 'Expected net card payment'],
   ['succeeded', 'partially_refunded', 'Net card paid after return'],
 ]) {
   const settlement = { ...mixed, holdRefundState: refundState, holdStatus };
   invoice.returnStatement = settlement;
   const mixedResponse = await POST(request({ statement: settlement, draft: false }), params);
   assert.equal(mixedResponse.status, 200);
   const mixedFile = path.join(artifacts, `mixed-${refundState}.pdf`);
   fs.writeFileSync(mixedFile, Buffer.from(await mixedResponse.arrayBuffer()));
   const extracted = execFileSync('pdftotext', ['-layout', mixedFile, '-'], { encoding: 'utf8' });
   assert.match(extracted, /Original card hold captured\s+£50\.00/);
   assert.match(extracted, /Captured hold kept for damage\/loss\s+£15\.00/);
   assert.match(extracted, /Cash security kept for damage\/loss\s+£10\.00/);
   assert.match(extracted, /Security refund confirmed by Stripe\s+-£30\.50/);
   assert.match(extracted, /Refund processed by Stripe to the original payment method/);
   assert.match(extracted, new RegExp(`${title}\\s+£125\\.00`));
   assert.match(extracted, refundState === 'pending'
     ? /Captured-hold refund processing\s+£35\.00/
     : /Captured-hold refund complete\s+-£35\.00/);
   assert.doesNotMatch(extracted, /no (?:additional )?(?:security payment or )?card hold was created/i);
 }
 const bothPending = { ...mixed, depositRefundState: 'pending', securityRefundedConfirmed: 0 };
 invoice.returnStatement = bothPending;
 const bothPendingResponse = await POST(request({ statement: bothPending, draft: false }), params);
 assert.equal(bothPendingResponse.status, 200);
 const bothPendingFile = path.join(artifacts, 'mixed-both-refunds-pending.pdf');
 fs.writeFileSync(bothPendingFile, Buffer.from(await bothPendingResponse.arrayBuffer()));
 const bothPendingText = execFileSync('pdftotext', ['-layout', bothPendingFile, '-'], { encoding: 'utf8' });
 assert.match(bothPendingText, /Captured-hold refund processing\s+£35\.00/);
 assert.match(bothPendingText, /Refund processing\s+£30\.50/);
 assert.match(bothPendingText, /Expected net card payment\s+£125\.00/);
 assert.doesNotMatch(bothPendingText, /Refund processed by Stripe/);
 assert.doesNotMatch(bothPendingText, /Security refund confirmed by Stripe/);
 const earlierMixed = { ...mixed, damageTotal: 10, holdStatus: 'partially_refunded', holdRefundState: 'succeeded' };
 invoice.returnStatement = earlierMixed;
 const earlierResponse = await POST(request({ statement: earlierMixed, draft: false }), params);
 assert.equal(earlierResponse.status, 200);
 const earlierFile = path.join(artifacts, 'mixed-earlier-statement.pdf');
 fs.writeFileSync(earlierFile, Buffer.from(await earlierResponse.arrayBuffer()));
 const earlierText = execFileSync('pdftotext', ['-layout', earlierFile, '-'], { encoding: 'utf8' });
 assert.match(earlierText, /Cash security kept for damage\/loss\s+£10\.00/);
 assert.match(earlierText, /Captured hold kept for damage\/loss\s+£15\.00/);
 assert.match(earlierText, /Net card paid after return\s+£125\.00/);
 const noHold = {
   ...statement, securityPolicyVersion: '2026-11-immediate-claim-v3', savedCardLimit: 100,
   holdAmount: 0, holdStatus: 'not_applicable', damageFromHold: 0, damageTotal: 0,
   securityPaid: 0, securityRefunded: 0, checkoutPaid: 100,
 };
 invoice.returnStatement = noHold;
 const noHoldResponse = await POST(request({ statement: noHold, draft: false }), params);
 assert.equal(noHoldResponse.status, 200);
 const noHoldFile = path.join(artifacts, 'saved-card-no-hold.pdf');
 fs.writeFileSync(noHoldFile, Buffer.from(await noHoldResponse.arrayBuffer()));
 const noHoldText = execFileSync('pdftotext', ['-layout', noHoldFile, '-'], { encoding: 'utf8' });
 assert.match(noHoldText, /No security payment or card hold was created/);
 assert.doesNotMatch(noHoldText, /Temporary card authorisation|Captured.hold refund|Cash security kept/);
 const released = { ...noHold, holdStatus: 'released' };
 invoice.returnStatement = released;
 const releasedResponse = await POST(request({ statement: released, draft: false }), params);
 assert.equal(releasedResponse.status, 200);
 const releasedFile = path.join(artifacts, 'prior-authorisation-released.pdf');
 fs.writeFileSync(releasedFile, Buffer.from(await releasedResponse.arrayBuffer()));
 const releasedText = execFileSync('pdftotext', ['-layout', releasedFile, '-'], { encoding: 'utf8' });
 assert.match(releasedText, /earlier card authorisation was released/i);
 assert.doesNotMatch(releasedText, /no security payment or card hold was created|Captured.hold refund/i);
 execFileSync('pdftoppm',['-png','-scale-to','1500','-singlefile',file,path.join(artifacts,'draft')]);
 console.log('PASS actual PDF route/renderer: private secret-scoped booking lookup, altered particulars/amounts rejected, draft watermarks and truthful planned amounts, exact issued statement validation and real PDF text extraction. Isolated booking-query fixtures only.');
})().catch(e=>{console.error(e);process.exitCode=1});
