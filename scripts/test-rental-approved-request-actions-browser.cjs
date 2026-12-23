const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const esbuild = require("esbuild");
const postcss = require("postcss");

const root = path.resolve(__dirname, "..");
const membershipTest = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", membershipTest.slice(0, membershipTest.indexOf("const { ConvexHttpClient }")) + "\nreturn connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-approved-request-actions-"));
  const entry = `import React,{useState} from 'react';
    import{createRoot}from'react-dom/client';
    import{RentalOrderTools}from'./src/components/admin/RentalOrderTools';
    import{accountControls,findRentalControlTarget}from'./src/components/admin/accountControlSearch';
    window.additionReviewTarget=()=>findRentalControlTarget(document.querySelector('main'),accountControls.find(control=>control.id==='addition-review').selector);
    import { RentalRequestHistory } from "@/components/rentals/RentalRequestHistory";
    function Fixture(){const[,refresh]=useState(0);window.setRequests=rows=>{window.fixtureRequests=rows;refresh(value=>value+1)};window.setBooking=booking=>{window.fixtureBooking=booking;refresh(value=>value+1)};return <main>{window.location.search==='?kit-history' ? <><RentalRequestHistory token="fixture-admin" bookingId="fixture-booking" admin onPrepareItemChange={()=>window.fixtureUnexpectedPreparation=true}/><RentalRequestHistory token="fixture-renter" bookingId="fixture-booking" onReselectItems={()=>window.fixtureUnexpectedPreparation=true}/></> : <RentalOrderTools token="fixture-admin" bookingId="fixture-booking" showSavedCardTools={false} compactControls/>}</main>}
    createRoot(document.getElementById('root')).render(<Fixture/>);`;

  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" },
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    plugins: [{ name: "synthetic-admin-controls", setup(build) {
      build.onResolve({ filter: /^@\/components\/rentals\/RentalRequestHistory$/ }, () => ({ path: path.join(root, "src/components/rentals/RentalRequestHistory.tsx") }));
      build.onResolve({ filter: /^@\/lib\/rentalPresentation$/ }, () => ({ path: path.join(root, "src/lib/rentalPresentation.ts") }));
      build.onResolve({ filter: /^convex\/react$|^@cvx\/_generated\/api$|^@\/lib\/(cancellationPolicy|pricing)$|^@\/components\/(SmartImage|rentals\/(RentalConversation\.module\.css|SavedCardCharges))$|\.module\.css$/ }, args => ({ path: args.path, namespace: "fixture" }));
      build.onResolve({ filter: /^\.\/(ReturnRentalForm|ReturnInspectionHistory|RentalManagerDelivery|SavedCardCharges|OperatorCancellationStatus|RentalDeliveryQuotePanel|RentalReviewRequest|RentalCasePanel|RentalSwapRecovery|RentalSwapStockReview|RentalSwapProposal|InventoryConflictRefund)$/ }, args => ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => {
        if (args.path.endsWith("_generated/api")) return { loader: "js", resolveDir: root, contents: `export const api=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});` };
        if (args.path === "convex/react") return { loader: "js", resolveDir: root, contents: `const blockers=()=>{const rows=(window.fixtureRequests||[]).filter(row=>row.status==='pending'||row.status==='approved'&&!((row.kind==='items'||row.kind==='extension')&&!row.execution)&&row.execution?.status!=='applied');return{ready:true,any:rows.length>0,dates:rows.some(row=>row.kind==='dates'),cancel:rows.some(row=>row.kind==='cancel'),handover:rows.some(row=>row.kind==='handover'),other:rows.some(row=>row.kind==='items'||row.kind==='extension')}};export const useConvex=()=>({query:async()=>null});export const useQuery=(ref,args)=>(typeof ref==='object'&&Object.getOwnPropertySymbols(ref).some(key=>ref[key]==='noHandoverAssessment:inspect'))?window.fixtureNoHandover:ref==='rentalOperations.details'?window.fixtureBooking:ref==='bookings.depositSettlementStatus'?window.fixtureDepositSettlement??null:ref==='accountCredits.grantStatus'?{revision:0,latest:null,receipt:null,availablePence:0}:ref==='cancellationRecovery.ownerStatus'?(()=>{window.fixtureCancellationQuery=args;if(window.fixtureFailCancellationRead&&!args?.readAttempt)throw Error('Cancellation read failed');return window.fixtureSavedCancellation??null;})():ref==='rentalAdditionState.list'?(window.fixtureAdditions||[]):ref==='rentalRequests.blockingActions'?blockers():null;export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,(()=>{try{return useQuery(query,args)}catch(error){return error}})()]));const queueDateChange=(args,changeRequestId)=>{const change={operationId:'fixture-date-stock-'+window.fixtureActionCalls.length,status:'pending',phase:'prepare',targetStart:args.start,targetEnd:args.end??args.start+86400000,...(changeRequestId?{changeRequestId}:{})};if(changeRequestId)window.setRequests(window.fixtureRequests.map(row=>row._id===changeRequestId?{...row,status:'approved',execution:{operation:'reschedule',status:'processing'}}:row));window.setBooking({...window.fixtureBooking,dateStockTransfer:change});return change;};export const useMutation=ref=>async args=>{if(ref==='rentalRequests.review'){window.fixtureActionCalls.push({ref,args});return{ok:true,status:args.decision};}if(ref==='accountCredits.grantAdmin'){window.fixtureActionCalls.push({ref,args});if(window.fixtureStaleCredit){window.fixtureStaleCredit=false;throw Object.assign(Error('Changed'),{data:{code:'ITEM_CREDIT_REVIEW_CHANGED'}})}return{creditId:"fixture-item-credit",amount:args.amount,revision:1};}if(ref==='rentalOperations.reschedule'||ref==='rentalOperations.resumeDateStockTransfer'){window.fixtureActionCalls.push({ref,args});if(ref==='rentalOperations.resumeDateStockTransfer')return{queued:true};if(window.fixtureStallApprovedDate&&args.changeRequestId)return await new Promise(resolve=>{window.finishApprovedDate=resolve});return queueDateChange(args,args.changeRequestId);}return{};};export const useAction=ref=>async args=>{if(typeof ref==='object'&&Object.getOwnPropertySymbols(ref).some(key=>ref[key]==='noHandoverClosure:closeAsAdmin')){window.fixtureClosureCalls.push(args);if(!window.fixtureNoHandover.closure.staged){window.fixtureNoHandover.closure={ready:false,staged:{decisionId:args.decisionId,reason:args.reason}};window.setBooking({...window.fixtureBooking});return{closed:false};}window.setBooking({...window.fixtureBooking,status:'no_handover_closed'});return{closed:true};}window.fixtureActionCalls.push({ref,args});if(ref==='checkout.cancelByAdmin'&&window.fixtureApprovedCancellationStatus)throw Object.assign(Error('Cancellation requires attention'),{data:{code:window.fixtureApprovedCancellationStatus}});if(ref==='rentalAdditions.recoverPayment')return{status:window.fixtureRecoveryStatus};if(ref==='rentalAdditions.withdrawByOwner'){if(window.fixtureWithdrawOutcome==='network')throw Error('Failed to fetch');return{outcome:window.fixtureWithdrawOutcome}}if(window.fixtureStallStructuredApproval)return await new Promise(resolve=>{window.finishStructuredApproval=resolve});const request=(window.fixtureRequests||[]).find(row=>row._id===args.id);window.setRequests((window.fixtureRequests||[]).map(row=>row._id===args.id?{...row,status:'approved'}:row));if(window.failNextAction){window.failNextAction=false;throw new Error('fixture apply failure')}if(request?.kind==='dates'&&window.fixtureManagerPending){queueDateChange({start:request.requestedStart,end:request.requestedEnd},request._id);return{status:'processing'};}if(request?.kind==='cancel')window.fixtureBooking.status='cancelled';window.setRequests((window.fixtureRequests||[]).map(row=>row._id===args.id?{...row,status:'approved',execution:{status:'applied',detail:'Fixture applied'}}:row));return{status:'applied',detail:'Fixture applied'}};export const usePaginatedQuery=(ref)=>({results:ref==='rentalRequests.list'?window.fixtureRequests:[],status:'Exhausted',loadMore:()=>{}});` };
        if (args.path.endsWith("cancellationPolicy")) return { loader: "js", resolveDir: root, contents: `export const cancellationTimingBasis=()=>null;export const isNoRefundWithin48HoursCancellationVersion=()=>false;` };
        if (args.path.endsWith("pricing")) return { loader: "js", resolveDir: root, contents: `export const formatGbp=value=>'£'+Number(value||0).toFixed(2);` };
        if (args.path.endsWith("SmartImage")) return { loader: "jsx", resolveDir: root, contents: `export const SmartImage=()=>null;` };
        if (args.path.endsWith("ReturnRentalForm")) return { loader: "jsx", resolveDir: root, contents: `export const ReturnRentalForm=()=>null;export const canFinishCleanReturnStatement=()=>false;` };
        if (args.path.includes("RentalConversation.module.css") || args.path.endsWith(".module.css")) return { loader: "js", resolveDir: root, contents: `export default new Proxy({},{get:(_,key)=>String(key)});` };
        return { loader: "jsx", resolveDir: root, contents: `export const ${args.path.split("/").at(-1)}=()=>null;` };
      });
    }}],
  });

  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const booking = {
    _id: "fixture-booking", status: "confirmed", guestEmail: "renter@example.invalid", stripePaymentIntentId: "pi_fixture",
    fulfilment: "pickup", total: 100, depositAmount: 0, rentalRefunds: [], controlsSnapshot: "fixture-snapshot",
    lineItems: [{ listingId: "fixture-listing", title: "Camera kit", qty: 1, start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), pickupTime: "10:00", returnTime: "18:00", lineTotal: 100 }],
  };
  const html = `<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="background:#111;color:white"><div id="root"></div><script>window.fixtureBooking=${JSON.stringify(booking)};window.fixtureRequests=[];window.fixtureActionCalls=[];window.failNextAction=false</script><script src="/bundle.js"></script>`;
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css.css); }
    response.setHeader("content-type", "text/html"); response.end(html);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  let client;
  try {
    browser = await launchHeadlessChrome({ directory });
    const port = browser.port;
    assert(port, "temporary Chrome did not start");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable");
    const kitHistoryOnly = process.env.DBC_KIT_REQUEST_HISTORY_ONLY === "1";
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/${kitHistoryOnly ? "?kit-history" : ""}` });
    const ready = kitHistoryOnly ? "!!window.setRequests" : '!!document.querySelector("[data-testid=rental-action-reschedule]")';
    for (let attempt = 0; attempt < 100 && !await client.evaluate(ready); attempt++) await wait(50);
    const waitFor = async expression => { for (let attempt = 0; attempt < 100; attempt++) { if (await client.evaluate(expression)) return; await wait(25); } assert.fail(`Timed out waiting for ${expression}`); };
    if (process.env.DBC_ADMIN_NO_HANDOVER_DATES_ONLY === "1") {
      await client.evaluate(`window.fixtureOriginalLines=window.fixtureBooking.lineItems;window.fixtureNoHandover={paymentRecorded:true,deadline:'passed',rentalEnd:'passed',lateOverride:false,handoverHistory:'none_recorded',changeOrSettlementOpen:false,caseHistory:'none_recorded',diditStatus:'rejection_recorded',closure:{ready:true,staged:null}};window.setBooking({...window.fixtureBooking,status:'pending_verification',verificationWindowClosed:true})`);
      await waitFor('!!document.querySelector("[data-testid=verification-closed-notice] details")');
      await client.evaluate(`document.querySelector('[data-testid=verification-closed-notice] details').open=true`);
      const value = `document.querySelector('section[aria-label="Booked equipment and handover"] dl dd')?.textContent`;
      await waitFor(`!!(${value})`);
      assert.doesNotMatch(await client.evaluate(value), /Dates need review|Invalid Date/);
      for (const lines of ['[]', '[{...window.fixtureOriginalLines[0],start:NaN}]', '[{...window.fixtureOriginalLines[0],start:window.fixtureOriginalLines[0].end+1}]']) {
        await client.evaluate(`window.setBooking({...window.fixtureBooking,lineItems:${lines}})`);
        await waitFor(`${value} === 'Dates need review'`);
        assert.equal(await client.evaluate(value), 'Dates need review');
      }
      console.log('PASS no-handover summary handles valid, missing, invalid and reversed dates');
      return;
    }
    if (process.env.DBC_ADMIN_MISSING_RENTAL_DATES_ONLY === "1") {
      await client.evaluate('window.fixtureOriginalLines=window.fixtureBooking.lineItems;window.fixtureActionCalls=[];window.setBooking({...window.fixtureBooking,lineItems:[]})');
      await waitFor('!!document.querySelector("[data-testid=rental-action-reschedule]")');
      await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").closest("details").open=true;document.querySelector("[data-testid=rental-action-reschedule]").click()');
      await waitFor('document.body.innerText.includes("Rental dates are unavailable")');
      assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0);
      await client.evaluate('window.setBooking({...window.fixtureBooking,lineItems:window.fixtureOriginalLines})');
      await waitFor('window.fixtureBooking.lineItems.length > 0');
      await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").click()');
      await waitFor('!!document.querySelector("[data-testid=rental-change-submit]")');
      await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").click();window.setBooking({...window.fixtureBooking,lineItems:window.fixtureOriginalLines.map(line=>({...line,start:Date.parse("2030-07-01T23:30:00Z"),end:Date.parse("2030-07-02T18:00:00Z")}))})');
      await waitFor('window.fixtureBooking.lineItems[0].start===Date.parse("2030-07-01T23:30:00Z")');
      await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").click()');
      await waitFor('!!document.querySelector("[data-testid=rental-reschedule-start]")');
      assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-reschedule-start]").value'), '2030-07-02', 'Prefill uses the London rental date during British Summer Time');
      console.log('PASS missing rental dates recover without a write and normal rescheduling still opens');
      return;
    }
    if (process.env.DBC_ADMIN_CANCEL_CONTROL_LAYOUT_ONLY === "1") {
      for (const [width, height] of [[320,420],[390,460],[768,500],[1280,720]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<600});
        for (const name of ["cancel", "refund"]) {
          const opener=`document.querySelector('[data-testid="rental-action-${name}"]')`;
          await waitFor(`!!(${opener})&&!((${opener}).disabled)`);
          await client.evaluate(`(()=>{
            const button=${opener},group=button.closest('details');
            if(group) group.open=true;
            button.focus();button.click();
          })()`);
          const submit=`document.querySelector('[data-testid="rental-change-submit"]')`;
          await waitFor(`!!(${submit})`);
          const geometry=await client.evaluate(`(()=>{
            const submit=${submit},form=submit.form,close=[...form.querySelectorAll('button')].find(button=>button.textContent.trim()==='Close');
            const selection=form.querySelector('[data-testid="admin-cancellation-choice"]');
            if(selection){
              Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(selection,'no_refund');
              selection.dispatchEvent(new Event('change',{bubbles:true}));
            }
            close.scrollIntoView({block:'start',behavior:'instant'});
            const closeBox=close.getBoundingClientRect(),submitBox=submit.getBoundingClientRect();
            const fieldBox=selection?.getBoundingClientRect();
            const canvas=document.createElement('canvas').getContext('2d');
            if(selection) canvas.font=getComputedStyle(selection).font;
            const visibleOptionFits=!selection || canvas.measureText(selection.selectedOptions[0].text).width <= fieldBox.width-40;
            return {closeHeight:closeBox.height,submitHeight:submitBox.height,visibleOptionFits,layoutFits:form.scrollWidth<=form.clientWidth};
          })()`);
          fs.writeFileSync(`/tmp/dbc-admin-${name}-control-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          assert(geometry.closeHeight>=44&&geometry.submitHeight>=44&&geometry.layoutFits&&geometry.visibleOptionFits,`${name} controls fit at ${width}×${height}: ${JSON.stringify(geometry)}`);
          await client.evaluate(`[...(${submit}).form.querySelectorAll('button')].find(button=>button.textContent.trim()==='Close').click()`);
          await waitFor(`!(${submit})&&document.activeElement===(${opener})`);
        }
      }
      assert.equal(await client.evaluate('window.fixtureActionCalls.length'),0,"Opening and closing the controls never writes a settlement");
      console.log("PASS short admin cancellation and refund controls fit, retain 44px actions and restore focus.");
      return;
    }
    if (process.env.DBC_ADMIN_CHECKOUT_STATUS_ONLY === "1") {
      const checkoutStatus = 'document.querySelector("[data-testid=rental-checkout-payment-status]")';
      for (const width of [320, 390, 768, 1440]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        for (const [amount, recorded, label] of [[12500, true, "£125.00 recorded"], [0, true, "Covered by account credit"], [0, false, "Payment evidence unavailable"]]) {
          await client.evaluate(`window.setBooking({...window.fixtureBooking,checkoutPaymentRecorded:${recorded},checkoutPaymentAmountPence:${amount}})`);
          await waitFor(`${checkoutStatus}?.querySelector("dd")?.textContent === ${JSON.stringify(label)}`);
          await client.evaluate(`${checkoutStatus}.focus()`);
          assert(await client.evaluate(`document.activeElement===${checkoutStatus} && ${checkoutStatus}.scrollWidth<=${checkoutStatus}.clientWidth+1`));
        }
      }
      assert.equal(await client.evaluate('window.fixtureActionCalls.length'),0);
      console.log("PASS checkout payment status at four widths: recorded card, credit-only, unknown, focus and no writes.");
      return;
    }
    if (kitHistoryOnly) {
      const request = { _id: "kit-request", requestId: "fixture-approved-kit-request", kind: "items", status: "approved", detail: "Replace the original camera", itemSelectionStale: true, requestedItems: { lineIndexes: [0] } };
      const cards = `[...document.querySelectorAll('[data-request-history-id="kit-request"]')]`;
      await client.evaluate(`window.setRequests([${JSON.stringify(request)}])`);
      await waitFor(`${cards}.length===2`);
      assert.match(await client.evaluate(`${cards}[0].textContent`), /ask the renter to select the items again/i);
      assert.match(await client.evaluate(`${cards}[1].textContent`), /Select the current items/);
      await client.evaluate(`window.setRequests([${JSON.stringify({ ...request, itemSelectionStale: false, equipmentChangeCompleted: true })}])`);
      await waitFor(`${cards}.every(card=>card.querySelector('[data-status="completed"]')?.textContent==='Completed')`);
      for (const copy of await client.evaluate(`${cards}.map(card=>card.textContent)`)) {
        assert.doesNotMatch(copy, /select the .*items again|Select the current items|Prepare kit change quote/);
      }
      assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0);
      console.log("PASS both rental histories show the completed linked kit change without stale selection or another quote action");
      return;
    }
    if (process.env.DBC_ADMIN_CANCELLATION_STATUS_ONLY === "1") {
      const status = `document.querySelector('[aria-label="Cancellation settlement"]')`;
      const approvalUrl = "https://dashboard.stripe.com/settings/approvals/requests/apreq_fixture";
      const returned = {
        ...booking, status: "cancelled",
        cancellationDecision: { kind: "full_refund", createdAt: Date.now(), adminSettlementId: "settlement-fixture" },
      };
      await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: true });
      await client.evaluate(`window.fixtureFailCancellationRead=true;window.fixtureSavedCancellation=${JSON.stringify({
        status: "attention", refunds: [{ amount: 25, status: "awaiting_approval", approvalUrl }],
        adminSettlement: { id: "settlement-fixture", state: "attention", rentalRefundPence: 2500, securityRefundPence: 0, creditPence: 0 },
      })};window.setBooking(${JSON.stringify(returned)})`);
      await wait(100);
      assert.match(await client.evaluate("document.body.innerText"), /Couldn’t load the cancellation settlement/i, "The read failure stays inside the saved settlement.");
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Booking financial summary"]')`),true,"The rental’s remaining finance controls stay rendered.");
      assert.equal(await client.evaluate(`!!(${status})?.querySelector('[data-testid="admin-cancellation-retry"]')`),false,"An unavailable saved record cannot be executed.");
      await client.evaluate(`(${status}).querySelector('button').click()`);
      await waitFor(`!!(${status})?.querySelector('a')`);
      assert.equal(await client.evaluate(`(${status}).querySelector('a').href`),approvalUrl,"Retry restores the existing Stripe approval.");
      assert.deepEqual(await client.evaluate("window.fixtureCancellationQuery"),{token:"fixture-admin",bookingId:"fixture-booking",readAttempt:1});
      assert.equal(await client.evaluate("window.fixtureActionCalls.length"),0,"Retrying status never executes the settlement.");
      assert.equal(await client.evaluate(`(${status}).querySelector('[data-testid="admin-cancellation-retry"]').disabled`),true,"The saved settlement still requires explicit confirmation.");
      console.log("PASS admin cancellation settlement status recovery keeps payment controls available and does not issue money.");
      return;
    }
    if (process.env.DBC_ADMIN_REFUND_FENCE_ONLY === "1") {
      const returnAction = 'document.querySelector("[data-testid=rental-action-return]")';
      const refundAction = 'document.querySelector("[data-testid=rental-action-refund]")';
      const fixture = { ...booking, status: "active" };
      for (const refund of [
        { status: "failed" },
        { status: "succeeded", refundStatusConflict: true },
        { status: "succeeded", refundAmbiguity: { detectedAt: 1 } },
      ]) {
        await client.evaluate(`window.setBooking(${JSON.stringify({ ...fixture, rentalRefunds: [{ _id: "refund-fixture", amountPence: 500, updatedAt: 1, ...refund }] })})`);
        await waitFor(`!!${returnAction}`);
        assert.equal(await client.evaluate(`${returnAction}.disabled`), true, "Return matches the authoritative refund fence");
        assert.equal(await client.evaluate(`${refundAction}.disabled`), true, "New refunds match the authoritative refund fence");
        assert.match(await client.evaluate('document.querySelector("[data-testid=admin-rental-refund-fence]").textContent'), /review the existing refund/i);
      }
      await client.evaluate(`window.setBooking(${JSON.stringify({ ...fixture, rentalRefunds: [{ _id: "refund-fixture", amountPence: 500, updatedAt: 1, status: "succeeded" }] })})`);
      await waitFor(`!${returnAction}.disabled && !${refundAction}.disabled`);
      assert.equal(await client.evaluate('!!document.querySelector("[data-testid=admin-rental-refund-fence]")'), false);
      assert.equal(await client.evaluate("window.fixtureActionCalls.length"), 0);
      console.log("PASS admin return and refund actions reflect the authoritative refund fence");
      return;
    }
    if (process.env.DBC_ADMIN_MULTI_REFUND_APPROVAL_ONLY === "1") {
      const approvalUrl = id => `https://dashboard.stripe.com/settings/approvals/requests/apreq_${id}`;
      const awaiting = id => ({ status: "awaiting_approval", approvalUrl: approvalUrl(id) });
      const refunds = [
        { _id: "first", requestId: "first", status: "pending", amountPence: 2000, updatedAt: 2, refundReceipts: [
          { status: "awaiting_approval", approvalUrl: "https://example.invalid/refund" },
          awaiting("fixtureOriginal"), awaiting("fixtureOriginal"), awaiting("fixtureExtension"),
          { ...awaiting("alreadyApproved"), status: "succeeded" },
        ] },
        { _id: "older", requestId: "older", status: "pending", amountPence: 1000, updatedAt: 1, refundReceipts: [awaiting("fixtureOlder")] },
        { _id: "latest", requestId: "latest", status: "pending", amountPence: 500, updatedAt: 3, refundReceipts: [awaiting("fixtureLatest")] },
      ];
      await client.evaluate(`window.setBooking({...window.fixtureBooking,rentalRefunds:${JSON.stringify(refunds)}})`);
      await waitFor('!!document.querySelector("[data-testid=admin-latest-rental-refund-status]")');
      await client.evaluate('document.querySelector("[data-testid=admin-other-rental-refund-status] > summary").click()');
      assert.deepEqual(await client.evaluate('Array.from(document.querySelectorAll("a[href*=apreq_]"), link => link.href).sort()'), [
        approvalUrl("fixtureExtension"), approvalUrl("fixtureLatest"), approvalUrl("fixtureOlder"), approvalUrl("fixtureOriginal"),
      ]);
      const completed = { ...refunds[2], status: "succeeded", updatedAt: 4 };
      await client.evaluate(`window.setBooking({...window.fixtureBooking,rentalRefunds:${JSON.stringify([...refunds.slice(0, 2), completed])}})`);
      await waitFor('!document.querySelector("a[href$=apreq_fixtureLatest]")');
      assert.equal(await client.evaluate('!!document.querySelector("a[href$=apreq_fixtureExtension]")'), true);
      assert.equal(await client.evaluate("window.fixtureActionCalls.length"), 0);
      console.log("Admin refund history exposes each distinct pending Stripe approval");
      return;
    }
    if (process.env.DBC_ADMIN_CAPTURED_REFUND_ONLY === "1") {
      const expectedUrl = "https://dashboard.stripe.com/approvals/apreq_fixtureCapturedHold";
      const receipt = { refundId: null, amount: 25.37, status: "awaiting_approval", approvalUrl: expectedUrl };
      const regular = { decided: true, amount: 0, state: "succeeded", receipts: [], snapshot: "saved-return" };
      const status = { ...regular, capturedHold: { amount: 25.37, state: "awaiting_approval", receipts: [receipt] } };
      const returned = { ...booking, status: "returned", returnDecision: { capturedHoldRefunds: [{ paymentIntentId: "pi_fixture_hold", amountPence: 2537 }] } };
      await client.evaluate(`window.fixtureDepositSettlement=${JSON.stringify(status)};window.setBooking(${JSON.stringify(returned)})`);
      const panel = 'document.querySelector("[data-testid=captured-refund-status]")';
      await waitFor(`!!${panel}?.querySelector("a")`);
      for (const width of [320, 390, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        assert.match(await client.evaluate(`${panel}.textContent`), /Captured card refund.*£25.37.*Waiting for Stripe approval/);
        assert.equal(await client.evaluate(`${panel}.textContent.split("£25.37").length - 1`), 1, "The single receipt does not repeat the summary");
        assert.equal(await client.evaluate(`${panel}.querySelector("a").href`), expectedUrl);
        assert.equal(await client.evaluate(`${panel}.scrollWidth <= ${panel}.clientWidth`), true, `Refund panel fits at ${width}px`);
        await client.evaluate(`${panel}.scrollIntoView({block:"center"})`);
        fs.writeFileSync(`/tmp/dbc-captured-refund-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data, "base64"));
      }
      assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=captured-refund-status]").length'), 1);
      const settled = { ...status, capturedHold: { amount: 25.37, state: "succeeded", receipts: [{ ...receipt, status: "succeeded", approvalUrl: null }] } };
      await client.evaluate(`window.fixtureDepositSettlement=${JSON.stringify(settled)};window.setBooking(${JSON.stringify(returned)})`);
      await waitFor(`!${panel}.querySelector("a") && ${panel}.textContent.includes("Refund confirmed by Stripe")`);
      assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0, "Opening a returned booking does not execute another payment");
      console.log("PASS returned booking exposes the exact captured-hold Stripe approval and live outcome.");
      return;
    }
    if (process.env.DBC_ADMIN_RETURN_EMAIL_ONLY === "1") {
      const fixture = { ...booking, status: "returned", returnDecision: { actualReturnedAt: Date.now() } };
      const panel = 'document.querySelector("[data-testid=return-statement-delivery]")';
      for (const [status, ambiguous, expected] of [
        [undefined, false, "Preparing return statement"],
        ["pending", false, "Email queued"],
        ["sending", false, "Sending email"],
        ["sent", false, "Email sent"],
        ["failed", false, "Email failed · retry queued"],
        ["failed", true, "Email status unclear"],
        ["delivery_unknown", true, "Email status unknown"],
        ["suppressed", false, "Email not sent · no equipment collected"],
      ]) {
        const returned = { ...fixture, returnStatement: status === undefined ? undefined : { number: "DBC-R-fixture" }, returnStatementEmailStatus: status, returnStatementEmailAmbiguous: ambiguous };
        await client.evaluate(`window.setBooking(${JSON.stringify(returned)})`);
        await waitFor(`${panel}?.textContent.includes(${JSON.stringify(expected)})`);
        assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=return-statement-delivery]").length'), 1);
      }
      assert.equal(await client.evaluate("window.fixtureActionCalls.length"), 0, "Opening return email status does not send an email");
      for (const width of [320, 390, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        assert.equal(await client.evaluate(`${panel}.scrollWidth <= ${panel}.clientWidth`), true, `Return email status fits at ${width}px`);
        await client.evaluate(`${panel}.scrollIntoView({block:"center"})`);
        fs.writeFileSync(`/tmp/dbc-return-email-status-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      }
      await client.evaluate(`window.setBooking(${JSON.stringify(booking)})`);
      await waitFor(`!${panel}`);
      console.log("PASS returned rental displays current email delivery status without side effects.");
      return;
    }
    if (process.env.DBC_ADMIN_CANCEL_DRAFT_ONLY === "1") {
      const submit = 'document.querySelector("[data-testid=rental-change-submit]")';
      for (const change of [{ status: "pending_payment" }, { total: 130 }]) {
        await client.evaluate(`window.setBooking(${JSON.stringify(booking)})`);
        await waitFor('!!document.querySelector("[data-testid=rental-action-cancel]")');
        await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]").click()');
        await waitFor(`!!${submit}`);
        await client.evaluate(`(()=>{const reason=document.querySelector('[aria-label="Cancellation note"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(reason,"Customer and team agreed to cancel.");reason.dispatchEvent(new Event("input",{bubbles:true}));})()`);
        await client.evaluate(`window.setBooking(${JSON.stringify({ ...booking, ...change, controlsSnapshot: "changed-cancel" })})`);
        await waitFor(`${submit}.disabled`);
        assert.match(await client.evaluate(`${submit}.form.textContent`),/rental changed.*review cancellation again/i);
        await client.evaluate(`${submit}.form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}))`);
        assert.equal(await client.evaluate('window.fixtureActionCalls.length'),0,"A stale cancellation form cannot select a different outcome");
        await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]").click()');
        await waitFor(`!${submit}`);
      }
      console.log("PASS stale direct admin cancellation drafts cannot submit.");
      return;
    }
    if (process.env.DBC_ADMIN_CANCEL_RECOVERY_ONLY === "1") {
      const saved = { id: "fixture-saved-cancel", state: "accepted", choice: "split", reason: "Approved by the team.", rentalRefundPence: 110, securityRefundPence: 50, creditPence: 29 };
      for (const [status, state] of [["confirmed", "accepted"], ["cancelled", "refund_pending"]]) {
        const row = { ...saved, id: `${saved.id}-${status}`, state };
        await client.evaluate(`window.fixtureActionCalls=[];window.fixtureSavedCancellation=${JSON.stringify({ status: "processing", refunds: [], adminSettlement: row })};window.setBooking({...window.fixtureBooking,status:${JSON.stringify(status)},cancellationDecision:{adminSettlementId:${JSON.stringify(row.id)}}})`);
        const button = 'document.querySelector("[data-testid=admin-cancellation-retry]")';
        await waitFor(`!!(${button})`);
        assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-cancel]")'), false, "Saved settlement cannot be replaced from the new cancellation form");
        assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0, "Opening recovery initiates no settlement");
        assert.equal(await client.evaluate(`(${button}).disabled`), true, "Review is specific to the displayed saved settlement");
        await client.evaluate(`document.querySelector('[aria-label="Cancellation settlement"] input[type=checkbox]').click()`);
        await client.evaluate(`(${button}).click()`);
        await waitFor('window.fixtureActionCalls.length===1');
        assert.deepEqual(await client.evaluate('window.fixtureActionCalls[0]'), {
          ref: "checkout.retryAdminCancellation",
          args: { token: "fixture-admin", bookingId: "fixture-booking", confirmed: true, expectedSettlementId: row.id },
        });
      }
      console.log("PASS admin cancellation recovery uses the exact saved settlement.");
      return;
    }
    if (process.env.DBC_ADMIN_CANCEL_PENCE_ONLY === "1") {
      await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]").click()');
      await waitFor('!!document.querySelector("[data-testid=admin-cancellation-choice]")');
      await client.evaluate(`(() => {
        const field = document.querySelector("[data-testid=admin-cancellation-choice]");
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(field, "split");
        field.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await waitFor('!!document.querySelector("[data-testid=admin-cancellation-credit-amount]")');
      await client.evaluate(`(() => {
        const change = (selector, prototype, value) => {
          const field = document.querySelector(selector);
          Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, value);
          field.dispatchEvent(new Event("input", { bubbles: true }));
          field.dispatchEvent(new Event("change", { bubbles: true }));
        };
        change("[data-testid=admin-cancellation-refund-amount]", HTMLInputElement.prototype, "1.10");
        change("[data-testid=admin-cancellation-credit-amount]", HTMLInputElement.prototype, "0.29");
        change("[data-testid=rental-operation-reason]", HTMLTextAreaElement.prototype, "Agreed with the renter.");
        document.querySelector("[data-testid=rental-change-submit]").click();
      })()`);
      const observed = '(() => window.fixtureActionCalls.find(call => call.ref === "checkout.cancelByAdmin") || document.querySelector("[role=alert]")?.textContent || null)()';
      await waitFor(`!!(${observed})`);
      const outcome = await client.evaluate(observed);
      assert.equal(outcome.args?.expectedSnapshot, booking.controlsSnapshot, "Cancellation carries the reviewed booking snapshot");
      assert.equal(outcome.args?.adminSettlement?.rentalRefundPence, 110, JSON.stringify(outcome));
      assert.equal(outcome.args?.adminSettlement?.accountCreditPence, 29);
      console.log("PASS admin cancellation sends exact decimal refund and credit amounts.");
      return;
    }
    if (process.env.DBC_ADMIN_REFUND_SOURCE_ONLY === "1") {
      const first = { ...booking.lineItems[0], lineInstanceId: "camera-1" };
      const second = { ...first, listingId: "fixture-lens", lineInstanceId: "lens-1", title: "Lens", lineTotal: 40 };
      const original = { ...booking, lineItems: [first, second], checkoutLineFunding: [
        { listingId: first.listingId, qty: 1, card: 60 },
        { listingId: second.listingId, qty: 1, card: 40 },
      ] };
      const chooser = 'document.querySelector("[data-testid=refund-item-choice]")';
      const submit = 'document.querySelector("[data-testid=rental-change-submit]")';
      for (const lines of [[first], [first, { ...second, lineInstanceId: "lens-replacement" }]]) {
        await client.evaluate(`window.fixtureActionCalls=[];window.setBooking(${JSON.stringify(original)})`);
        await waitFor('!!document.querySelector("[data-testid=rental-action-refund]")');
        await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").click()');
        await waitFor(`!!${chooser}`);
        await client.evaluate(`(()=>{const choice=${chooser};Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(choice,"1");choice.dispatchEvent(new Event("change",{bubbles:true}));const reason=document.querySelector('[data-testid=rental-operation-reason]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(reason,"Refund the agreed lens rental.");reason.dispatchEvent(new Event("input",{bubbles:true}));})()`);
        await waitFor('document.querySelector("[data-testid=refund-selected-item]")?.textContent.includes("Lens")');
        await client.evaluate(`window.setBooking(${JSON.stringify({ ...original, lineItems: lines, controlsSnapshot: "changed-rental" })})`);
        await waitFor(`!!${chooser} && ${submit}.disabled`);
        assert.match(await client.evaluate(`${chooser}.selectedOptions[0].textContent`),/select the refund scope again/i);
        await client.evaluate(`${submit}.form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}))`);
        assert.equal(await client.evaluate('document.querySelector("[data-testid=admin-rental-refund-review]")'),null);
        assert.equal(await client.evaluate('window.fixtureActionCalls.length'),0);
        await client.evaluate(`(()=>{const choice=${chooser};Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(choice,"0");choice.dispatchEvent(new Event("change",{bubbles:true}));})()`);
        await waitFor('document.querySelector("[data-testid=refund-selected-item]")?.textContent.includes("Camera kit")');
        assert.equal(await client.evaluate(`${submit}.disabled`),false,"An explicit selection can review the new source");
        await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").click()');
        await waitFor(`!${chooser}`);
      }
      console.log("PASS selected admin refund source is fenced after item removal or replacement.");
      return;
    }
    async function itemCreditControls(visualBooking) {
    for(const device of [{name:'desktop',width:1440,height:1000,mobile:false},{name:'mobile',width:375,height:900,mobile:true}]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{...device,deviceScaleFactor:1});
      await client.evaluate('window.fixtureActionCalls=[];window.setRequests([]);window.setBooking('+JSON.stringify(visualBooking)+')');
      await waitFor('!!document.querySelector("[data-testid=rental-action-refund]")');
      if(await client.evaluate('!!document.querySelector("[data-testid=rental-change-submit]")'))await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").click()');
      await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").click()');
      await waitFor('!!document.querySelector("[data-testid=refund-item-choice]")');
      await client.evaluate('(()=>{const input=document.querySelector("[data-testid=refund-item-choice]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(input,"0");input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));})()');
      await waitFor('!!document.querySelector("[data-testid=refund-item-settlement]")');
      const creditReason = "The production team approved this adjustment. ".repeat(9).slice(0, 400).trim();
      assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-operation-reason]").maxLength'), 400);
      await client.evaluate(`(()=>{const set=(selector,value)=>{const input=document.querySelector(selector);Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));};set("[data-testid=refund-item-settlement]","credit");const reason=document.querySelector("[data-testid=rental-operation-reason]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(reason,${JSON.stringify(creditReason)});reason.dispatchEvent(new Event("input",{bubbles:true}));reason.dispatchEvent(new Event("change",{bubbles:true}));})()`);
      await waitFor('document.querySelector("[data-testid=refund-item-settlement]")?.value === "credit" && document.querySelector("[data-testid=refund-item-credit-amount]")?.value === "100.00"');
      await waitFor('document.querySelector("[data-testid=rental-change-submit]")?.textContent.trim()==="Review adjustment"');
      await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").click()');
      await waitFor('!!document.querySelector("[data-testid=admin-rental-refund-review]")');
      const creditReview=await client.evaluate('(()=>({text:document.querySelector("[data-testid=admin-rental-refund-review]").textContent,action:document.querySelector("[data-testid=confirm-rental-refund]").textContent.trim()}))()');
      assert.match(creditReview.text,/£100\.00/);
      assert.match(creditReview.text,/Account credit note/);
      assert.match(creditReview.text,/Account credit is added immediately/);
      assert.equal(creditReview.action,"Issue account credit","The single admin confirmation is the final credit action");
      await client.evaluate('document.querySelector("[data-testid=confirm-rental-refund]").click()');
      await waitFor('window.fixtureActionCalls.some(call=>call.ref==="accountCredits.grantAdmin")');
      await waitFor('[...document.querySelectorAll("[role=status]")].some(node=>node.textContent.includes("account credit issued"))');
      const creditCall=await client.evaluate('window.fixtureActionCalls.find(call=>call.ref==="accountCredits.grantAdmin")');
      assert.ok(creditCall,"The confirmation immediately invokes the admin credit grant mutation");
      assert.equal(creditCall.args.amount,100);
      assert.equal(creditCall.args.reason, creditReason, "The mutation receives the reviewed reason without an appended listing title");
      assert.equal(creditCall.args.accountId,"account-fixture");
      assert.equal(creditCall.args.expectedSnapshot,await client.evaluate("window.fixtureBooking.controlsSnapshot"),"The credit mutation carries the reviewed booking snapshot");

      assert.equal(await client.evaluate('window.fixtureActionCalls.some(call=>call.ref==="checkout.refundRental"||call.ref==="checkout.registerRentalRefund")'),false,"Pure account credit needs no Stripe or two-person refund approval");
      await client.evaluate('window.fixtureActionCalls=[];document.querySelector("[data-testid=rental-action-refund]").click()');
      await waitFor('!!document.querySelector("[data-testid=refund-item-choice]")');
      await client.evaluate('(()=>{const set=(selector,value)=>{const input=document.querySelector(selector);Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));};set("[data-testid=refund-item-choice]","0");set("[data-testid=refund-item-settlement]","split");})()');
      await waitFor('!!document.querySelector("[data-testid=refund-item-credit-amount]")');
      await client.evaluate('(()=>{const set=(input,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));};const form=document.querySelector("[data-testid=refund-item-settlement]").closest("form");set(form.querySelector("input[type=number]"),"35");set(document.querySelector("[data-testid=refund-item-credit-amount]"),"30");})()');
      await wait(150);
      await client.evaluate('document.querySelector("[data-testid=refund-item-settlement]").closest("form").scrollIntoView({block:"start",behavior:"instant"})');
      const state=await client.evaluate('(()=>{const form=document.querySelector("[data-testid=refund-item-settlement]").closest("form"),help=document.querySelector("[data-testid=refund-item-credit-help]"),selected=document.querySelector("[data-testid=refund-selected-item]"),submit=document.querySelector("[data-testid=rental-change-submit]"),financial=document.querySelector("[data-testid=refund-item-balance]"),inputs=[...form.querySelectorAll("input[type=number]")];return {width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth||form.scrollWidth>form.clientWidth||help.scrollWidth>help.clientWidth||selected.scrollWidth>selected.clientWidth,choice:document.querySelector("[data-testid=refund-item-settlement]").selectedOptions[0].text,help:help.textContent,selected:selected.textContent,financial:financial.textContent,submit:submit.textContent.trim(),amounts:inputs.map(x=>({value:x.value,max:x.max}))};})()');
      assert.equal(state.overflow,false,device.name+' item settlement form and wrapped copy fit without horizontal clipping');
      assert.equal(state.choice,'Split card refund + credit');
      assert.match(state.selected,/Selected: 1× Camera kit with deliberately long equipment title for narrow layout review/);
      assert.doesNotMatch(state.selected,/card cap/,"the split controls do not repeat the available item balance");
      assert.match(state.financial,/Available for 1× .*£100\.00/);
      assert.match(state.help,/Card refund \+ credit share the available item balance/);
      assert.doesNotMatch(state.help,/£100\.00/,"the visible amount appears once in item mode");
      assert.match(state.help,/Account credit is immediate, not cash; Stripe may require approval for card refunds/);
      assert.equal(state.submit,'Review adjustment');
      assert.deepEqual(state.amounts.map(x=>x.value),['35','30']);
      assert.deepEqual(state.amounts.map(x=>x.max),['70','65']);
      fs.writeFileSync('/tmp/dbc-rental-item-credit-'+device.name+'.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      console.log('VISUAL '+device.name+': '+JSON.stringify(state));
      await client.evaluate('(()=>{const input=document.querySelector("[data-testid=rental-operation-reason]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(input,"Approve the split item adjustment.");input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));})()');
      await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").click()');
      await waitFor('!!document.querySelector("[data-testid=admin-rental-refund-review]")');
      assert.equal(await client.evaluate('document.querySelector("[data-testid=confirm-rental-refund]").textContent.trim()'),"Issue credit and request refund","A split adjustment presents one final admin confirmation before immediate credit and the separate Stripe request");
      await client.evaluate('window.fixtureStaleCredit=true;document.querySelector("[data-testid=confirm-rental-refund]").click()');
      await waitFor('!!document.querySelector("[data-testid=refund-item-choice]")');
      assert.equal(await client.evaluate('document.querySelector("[data-testid=refund-item-choice]").value'),'','Staff must reselect a current line after the server detects stale terms');
      assert.match(await client.evaluate('document.body.textContent'),/The rental changed. Select the current item/);
      assert.equal(await client.evaluate(`localStorage.getItem('dbc-item-credit-attempt:'+${JSON.stringify(String(booking._id))})`),null,"A definitive stale-review rejection releases its own saved attempt");
      assert.equal(await client.evaluate('window.fixtureActionCalls.some(call=>call.ref==="checkout.refundRental"||call.ref==="checkout.registerRentalRefund")'),false,"The failed split credit cannot start its card refund");

      await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").click()');
    }
    }
    if (process.env.DBC_ITEM_CREDIT_REVIEW_ONLY === "1") {
      const fixture = {...booking,accountId:"account-fixture",lineItems:[{...booking.lineItems[0],title:"Camera kit with deliberately long equipment title for narrow layout review"}],checkoutLineFunding:[{listingId:booking.lineItems[0].listingId,start:booking.lineItems[0].start,end:booking.lineItems[0].end,qty:1,card:100}],rentalItemCreditHistoryReady:true,itemCreditEligible:[true]};
      await itemCreditControls(fixture);
      console.log("PASS item credit review submits exact rental snapshot and safely resets after a stale split review.");
      return;
    }

    for (const [issue, title] of [
      ["inventory_unavailable", "Equipment needs review"],
      ["manager_capacity_conflict", "Manager could not reserve stock"],
    ]) {
      const withIssue = { ...booking, verificationConfirmationIssue: issue };
      const hasAlert = `[...document.querySelectorAll('[role=alert]')].some(alert=>alert.textContent.includes(${JSON.stringify(title)}))`;
      await client.evaluate(`window.setBooking(${JSON.stringify({ ...withIssue, status: "pending_verification" })})`);
      await waitFor(hasAlert);
      for (const status of ["confirmed", "cancelled", "returned"]) {
        await client.evaluate(`window.setBooking(${JSON.stringify({ ...withIssue, status })})`);
        await waitFor(`!(${hasAlert})`);
      }
    }
    const paidStockUncertain = { ...booking, status: "pending_verification", checkoutPaidAt: Date.now(), checkoutLocalStockStatus: "unknown" };
    const hasUncertainStockAlert = `[...document.querySelectorAll('[role=alert]')].some(alert=>alert.textContent.includes('Stock allocation needs review'))`;
    await client.evaluate(`window.setBooking(${JSON.stringify(paidStockUncertain)})`);
    await waitFor(hasUncertainStockAlert);
    await client.evaluate(`window.setBooking(${JSON.stringify({ ...paidStockUncertain, verificationConfirmationIssue: "manager_capacity_conflict" })})`);
    await waitFor(`!(${hasUncertainStockAlert}) && [...document.querySelectorAll('[role=alert]')].some(alert=>alert.textContent.includes('Manager could not reserve stock'))`);
    await client.evaluate(`window.setBooking(${JSON.stringify({ ...paidStockUncertain, checkoutLocalStockStatus: "allocated_local" })})`);
    await waitFor(`!(${hasUncertainStockAlert}) && ![...document.querySelectorAll('[role=alert]')].some(alert=>alert.textContent.includes('Manager could not reserve stock'))`);
    await client.evaluate(`window.setBooking(${JSON.stringify(booking)})`);
    await waitFor('!!document.querySelector("[data-testid=rental-financial-summary]")');

    assert.doesNotMatch(await client.evaluate('document.querySelector("[data-testid=rental-financial-summary]").textContent'), /Refundable deposit|Original deposit amount/, 'No cash-deposit row appears when the booking has no deposit');
    await client.evaluate('window.setBooking({...window.fixtureBooking,depositAmount:50})');
    await waitFor('document.querySelector("[data-testid=rental-financial-summary]").textContent.includes("Original deposit amount")');
    assert.doesNotMatch(await client.evaluate('document.querySelector("[data-testid=rental-financial-summary]").textContent'), /Refundable deposit/, 'The original amount must not be presented as a currently refundable balance');
    await client.evaluate('window.setBooking({...window.fixtureBooking,depositAmount:0})');

    await client.evaluate(`window.confirm=()=>true;window.failNextAction=true;window.setBooking({...window.fixtureBooking,rentalRefunds:[{_id:'refund-fixture',requestId:'refund-request-fixture',status:'pending',amountPence:1500,reason:'Previously approved refund'}]})`);
    await waitFor(`[...document.querySelectorAll('button')].some(button=>button.textContent.includes('Check or retry this refund'))`);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Check or retry this refund')).click()`);
    await waitFor('!!document.querySelector("[role=alert]")');
    assert.match(await client.evaluate('document.querySelector("[role=alert]").textContent'),/Could not confirm the refund outcome.*Check this rental and Stripe before retrying/i);
    assert.equal(await client.evaluate('window.fixtureActionCalls[0].args.requestId'),'refund-request-fixture','Retry uses the original refund request');
    await client.evaluate(`window.fixtureActionCalls=[];window.setBooking({...window.fixtureBooking,rentalRefunds:[]})`);
    await client.evaluate(`window.fixtureAdditions=[{_id:'addition-fixture',qty:1,title:'Lens',lineTotal:20,securityCharge:0,status:'prepared',recoveryNeedsReview:true}];window.setBooking({...window.fixtureBooking,activeAdditionId:'addition-fixture'})`);
    await waitFor('!!document.querySelector("[data-testid=rental-addition-recovery] button")');
    assert.equal(await client.evaluate(`(()=>{const target=window.additionReviewTarget(); target?.focus(); return !!target && target===document.activeElement && target.textContent.includes('Lens') && window.fixtureActionCalls.length===0;})()`),true,'The active addition opens for review without activating a payment action');
    for(const [status,copy] of [['processing','Payment is not confirmed yet. Check the proposal and payment status.'],['paid','Item added. Check its payment details in the rental.'],['closed','Proposal closed. Check account credit.'],['needs_review','Payment or proposal needs review. Check the rental and Stripe.']]) {
      await client.evaluate(`window.fixtureRecoveryStatus=${JSON.stringify(status)};document.querySelector('[data-testid="rental-addition-recovery"] button').click()`);
      await waitFor(`document.body.innerText.includes(${JSON.stringify(copy)})`);
    }
    assert.equal(await client.evaluate(`window.fixtureActionCalls.filter(call=>call.ref==='rentalAdditions.recoverPayment').every(call=>call.args.id==='addition-fixture'&&call.args.token==='fixture-admin')`),true);
    await client.evaluate(`window.confirm=()=>true;window.fixtureAdditions=[{_id:'addition-fixture',qty:1,title:'Lens',lineTotal:20,securityCharge:0,status:'prepared'}];window.setBooking({...window.fixtureBooking})`);
    for(const [outcome,copy] of [['closed','Item proposal closed. Check the booking status, payment history and account credit.'],['refunded','Stripe confirmed the refund'],['pending','refund is processing'],['needs_review','refund needs attention'],['unknown','Could not confirm the cancellation outcome'],['network','The cancellation outcome is unknown']]) {
      await client.evaluate(`window.fixtureWithdrawOutcome=${JSON.stringify(outcome)};[...document.querySelectorAll('[data-testid="rental-addition-recovery"] button')].find(button=>button.textContent.includes('Cancel item proposal')).click()`);
      await waitFor(`document.body.innerText.includes(${JSON.stringify(copy)})`);
    }
    await client.evaluate('window.fixtureAdditions=[];window.fixtureActionCalls=[];window.setBooking({...window.fixtureBooking,activeAdditionId:undefined})');

    await client.evaluate('window.fixtureOriginalLines=window.fixtureBooking.lineItems;window.setBooking({...window.fixtureBooking,lineItems:[]})');
    await waitFor('!!document.querySelector("[data-testid=rental-action-reschedule]")');
    await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").closest("details").open=true;document.querySelector("[data-testid=rental-action-reschedule]").click()');
    await waitFor('document.body.innerText.includes("Rental dates are unavailable")');
    assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0, 'Missing rental lines do not submit a date change');
    await client.evaluate('window.setBooking({...window.fixtureBooking,lineItems:window.fixtureOriginalLines,activeAdditionId:undefined})');
    await waitFor('!document.body.innerText.includes("Rental dates are unavailable") || window.fixtureBooking.lineItems.length > 0');

    await waitFor('!!document.querySelector("[data-testid=rental-action-reschedule]") && !!document.querySelector("[data-testid=rental-action-cancel]")');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-add-item]").textContent.trim()'), 'Add an item to this rental');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").textContent.trim()'), 'Change dates without extra charge');
    await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").closest("details").open=true;document.querySelector("[data-testid=rental-action-reschedule]").click()');
    assert.match(await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").closest("form").textContent'), /Extra days are free.*Refund rental payment only separately.*check stock before saving/i);
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").getAttribute("aria-expanded")'), 'true');
    await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").click()');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-change-submit]")'), false, 'Clicking the expanded date control closes the form without making a change');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").getAttribute("aria-expanded")'), 'false');
    await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").click()');
    await client.evaluate('[...document.querySelectorAll("form button")].find(button=>button.textContent.trim()==="Close").click()');
    assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0, 'Opening or closing date controls does not change the rental');
    await client.evaluate('document.querySelector("[data-testid=rental-action-add-item]").click()');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").textContent.trim()'), 'Add item or send payment request', 'The item action describes both immediate additions and payment requests');
    assert.match(await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").closest("form").textContent'), /item may be added immediately.*payment request in chat/i, 'The form does not promise an extra price-review step');
    assert.doesNotMatch(await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").closest("form").textContent'), /not automatic for item additions/i, 'The form no longer warns that verification is manual now that the server checks pickup coverage');
    await client.evaluate('document.querySelector("[data-testid=rental-action-add-item]").click()');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-add-item]").getAttribute("aria-expanded")'), 'false');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-change-submit]")'), false, 'Clicking the item action again closes it');
    await client.evaluate('document.querySelector("[data-testid=rental-action-add-item]").click()');
    await client.evaluate('[...document.querySelectorAll("form button")].find(button=>button.textContent.trim()==="Close").click()');
    assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0, 'Opening or closing item controls does not change the rental');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]").textContent.trim()'), 'Review cancellation');
    await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]").click()');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").textContent.trim()'), 'Start cancellation');
    await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]").click()');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-change-submit]")'), false, 'Clicking the expanded cancellation control closes review without cancelling');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]").getAttribute("aria-expanded")'), 'false');
    await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]").click()');
    await client.evaluate('[...document.querySelectorAll("form button")].find(button=>button.textContent.trim()==="Close").click()');
    assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0, 'Reviewing cancellation does not cancel the rental');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").textContent.trim()'), 'Refund rental payment only', 'The refund-only control is distinct from cancelling the rental');
    await client.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").textContent.trim()'), 'Refund rental payment only', 'The refund-only action remains clear on mobile');
    assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth'), false, 'Cancellation and refund actions fit the mobile viewport');
    await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").click()');
    assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth'), false, 'Date controls stay within a narrow viewport');
    await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").closest("form").scrollIntoView({block:"start"})');
    await wait(400);
    fs.writeFileSync('/tmp/dbc-rental-date-toggle-mobile.png', Buffer.from((await client.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").click()');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-change-submit]")'), false, 'The date control also collapses on mobile');
    await client.cmd('Emulation.clearDeviceMetricsOverride');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").textContent.trim()'), 'Refund rental payment only');
    await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").click()');
    assert.match(await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").closest("form").textContent'), /without cancelling the booking.*What are you refunding\?.*Rental payment \(all items\)/i, 'The refund-only form identifies its target and states that the booking stays open');
    await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").click()');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").getAttribute("aria-expanded")'), 'false');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-change-submit]")'), false, 'Clicking the refund action again closes it without a refund');
    await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").click()');
    await client.evaluate('[...document.querySelectorAll("form button")].find(button=>button.textContent.trim()==="Close").click()');
    assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0, 'Opening and closing refund setup does not issue a refund');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-return-time]")'), true, "a confirmed rental exposes its direct handover control when there are no open renter requests");
    for (const kind of ['pickup-time', 'return-time']) {
      await client.evaluate(`document.querySelector('[data-testid="rental-action-${kind}"]').click()`);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-action-${kind}"]').getAttribute('aria-expanded')`), 'true');
      await client.evaluate(`document.querySelector('[data-testid="rental-action-${kind}"]').click()`);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-action-${kind}"]').getAttribute('aria-expanded')`), 'false');
      assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-change-submit]")'), false);
    }
    assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0, 'Toggling time controls does not change the rental');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=approved-date-apply]")'), false);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=approved-cancel-apply]")'), false);
    await client.evaluate(`window.setBooking(${JSON.stringify({ ...booking, status: "active" })})`);
    await waitFor('!!document.querySelector("[data-testid=rental-action-return]")');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-return]").textContent.trim()'), 'Review equipment return');
    await client.evaluate('document.querySelector("[data-testid=rental-action-return]").click()');
    assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0, 'Opening return review does not mark the rental returned');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-add-item]").disabled'), true, 'An open return form prevents starting another rental edit');
    await client.evaluate('document.querySelector("[data-testid=rental-action-return]").click()');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-add-item]").disabled'), false, 'Closing the return form restores the other actions');
    await client.evaluate(`window.setBooking(${JSON.stringify(booking)})`);
    await waitFor('!!document.querySelector("[data-testid=rental-action-cancel]")');

    await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]").click()');
    await waitFor('!!document.querySelector("[data-testid=admin-cancellation-settlement]")');
    const confirmedCancellationHelp = await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").closest("form").textContent');
    assert.match(confirmedCancellationHelp, /choose a card refund, account credit or split below/i, 'confirmed-rental cancellation explains the settlement choice shown in this form');
    assert.match(confirmedCancellationHelp, /leaving an amount blank uses all eligible remaining value/i, 'the confirmed-rental cancellation explains its amount fields');
    await client.evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="Close").click()');

    const declinedDiditBooking = { ...booking, status: "pending_verification", verificationProvider: "didit", idVerifyStatus: "rejected", paidConfirmedAt: Date.UTC(2029, 11, 31) };
    await client.evaluate(`window.setBooking(${JSON.stringify({ ...declinedDiditBooking, verificationProvider: "other" })})`);
    await waitFor('!document.querySelector("[data-testid=rental-action-cancel]")');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=didit-declined-rental-notice]")'), false, "a different provider's rejected verification does not unlock the special cancellation action");
    await client.evaluate(`window.setBooking(${JSON.stringify(declinedDiditBooking)})`);
    await waitFor('!!document.querySelector("[data-testid=rental-action-cancel]") && !!document.querySelector("[data-testid=didit-declined-rental-notice]")');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]").textContent.trim()'), "Review cancellation and settlement", "The button explains that resolving a declined verification starts with cancellation, not a standalone refund");
    assert.equal(await client.evaluate('document.querySelector("[data-testid=didit-declined-rental-notice]").textContent.includes("No 130% bonus")'), true, "the declined Didit rental follows accepted cancellation terms without promotional credit");
    await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]").click()');
    await waitFor('!![...document.querySelectorAll("h4")].find(node=>node.textContent==="Cancel this rental")');
    const declinedCancellationHelp = await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").closest("form").textContent');
    assert.match(declinedCancellationHelp, /declined-verification rental follows the renter’s accepted terms.*no separate refund or account-credit choice on this route/i, "declined Didit cancellation explains that settlement follows accepted terms without a separate choice control");
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=admin-cancellation-settlement]")'), false, "declined Didit cancellation does not expose the confirmed-rental settlement controls");
    assert.equal(await client.evaluate("window.fixtureActionCalls.length"), 0, "opening the protected cancellation form performs no settlement by itself");
    await client.evaluate(`(()=>{const field=document.querySelector('[data-testid="rental-operation-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Use the accepted terms for this rental.');field.dispatchEvent(new Event('input',{bubbles:true}));window.fixtureOriginalError=window.Error;window.Error=class extends window.fixtureOriginalError{constructor(message){super(message==='fixture apply failure'?'Failed to fetch':message)}};window.failNextAction=true;document.querySelector('[data-testid="rental-change-submit"]').click()})()`);
    await waitFor(`[...document.querySelectorAll('[role="alert"]')].some(node=>node.textContent.includes('The cancellation may have started'))`);
    assert.equal(await client.evaluate('window.fixtureActionCalls.at(-1).ref'), 'checkout.cancelByAdmin', 'The cancellation form calls the intended admin action');
    assert.match(await client.evaluate(`[...document.querySelectorAll('[role="alert"]')].find(node=>node.textContent.includes('The cancellation may have started')).textContent`), /cancellation may have started.*check the rental and cancellation status/i, 'A lost response is not presented as a definite failure');
    await client.evaluate('window.Error=window.fixtureOriginalError');
    await client.evaluate('document.querySelector("button[type=button]") && [...document.querySelectorAll("button")].find(node=>node.textContent.trim()==="Close")?.click()');
    await client.evaluate('window.fixtureActionCalls=[]');
    await client.evaluate(`window.setBooking(${JSON.stringify(booking)})`);
    await waitFor('document.querySelector("[data-testid=rental-action-reschedule]") && document.querySelector("[data-testid=rental-action-cancel]").textContent.trim()==="Review cancellation"');

    const approve = async (kind, id) => {
      await client.evaluate(`document.querySelector('[data-testid="approve-request-${kind}-${id}"]').click()`);
      await waitFor('!!document.querySelector("[aria-label=\\"Reply to request\\"]")');
      assert.match(await client.evaluate(`document.querySelector('[aria-label="Reply to request"]').closest('label').textContent`), /sent to the renter in chat; at least 5 characters/i, 'Decision form discloses that its note is shared');
      if (kind === "cancel") {
        assert.match(await client.evaluate(`document.querySelector('[data-testid="approve-request-submit-cancel"]').closest('form').textContent`), /starts cancellation and settlement/i, "Cancellation approval explains the settlement instead of describing a date change");
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="approve-request-submit-cancel"]').textContent`), "Approve & process cancellation");
      }
      await client.evaluate(`(()=>{const field=document.querySelector('[aria-label="Reply to request"]');const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;set.call(field,'Approved after checking availability and the saved renter request.');field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await client.evaluate(`document.querySelector('[data-testid="approve-request-submit-${kind}"]').click()`);
    };
    const oldDate = [{ _id: "old-date", kind: "dates", status: "pending", detail: "Please move my rental", createdAt: Date.UTC(2029, 0, 1) }];
    await client.evaluate(`window.setRequests(${JSON.stringify(oldDate)})`);
    await waitFor('!!document.querySelector("[data-testid=approve-request-dates-old-date]")');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="approve-request-dates-old-date"]').disabled`), true, "Incomplete legacy date requests cannot be approved as executable changes");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="approve-request-dates-old-date"]').closest('article').textContent`), /date request is incomplete.*send it again/i);
    const pendingDate = [{ _id: "pending-date", kind: "dates", status: "pending", detail: "Move all items to the requested date", requestedStart: Date.UTC(2030, 0, 3), requestedEnd: Date.UTC(2030, 0, 4), requestedSnapshot: "fixture-snapshot", createdAt: Date.UTC(2029, 0, 1) }];
    await client.evaluate(`window.setRequests(${JSON.stringify(pendingDate)})`);
    await waitFor('!!document.querySelector("[data-testid=approve-request-dates-pending-date]")');
    const dateSubmit = 'document.querySelector("[data-testid=approve-request-submit-dates]")';
    await client.evaluate('document.querySelector("[data-testid=decline-request-pending-date]").click()');
    await waitFor(`!!(${dateSubmit})`);
    await client.evaluate(`window.setRequests(${JSON.stringify([{ ...pendingDate[0], status: "approved" }])})`);
    await waitFor(`${dateSubmit}.disabled`);
    assert.equal(await client.evaluate(`${dateSubmit}.textContent`), "Decline request", "An open decline never becomes an approval closure");
    await client.evaluate(`${dateSubmit}.form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))`);
    assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0, "A stale decline cannot submit");
    await client.evaluate(`${dateSubmit}.form.querySelector('button[type=button]').click()`);
    await client.evaluate(`window.setRequests(${JSON.stringify(pendingDate)})`);
    await waitFor('!!document.querySelector("[data-testid=approve-request-dates-pending-date]")');
    await client.evaluate('document.querySelector("[data-testid=approve-request-dates-pending-date]").click()');
    await waitFor(`!!(${dateSubmit})`);
    await client.evaluate(`window.setRequests(${JSON.stringify([{ ...pendingDate[0], approvalBlocked: true }])})`);
    await waitFor(`${dateSubmit}.disabled`);
    assert.match(await client.evaluate(`${dateSubmit}.form.textContent`), /finish the active rental operation/i);
    await client.evaluate(`${dateSubmit}.form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))`);
    assert.equal(await client.evaluate('window.fixtureActionCalls.length'), 0, "An active operation prevents submission from a form already open");
    await client.evaluate(`window.setRequests(${JSON.stringify(pendingDate)})`);
    await waitFor(`!${dateSubmit}.disabled`);
    await client.evaluate(`${dateSubmit}.form.querySelector('button[type=button]').click()`);
    await waitFor('!!document.querySelector("[data-testid=approve-request-dates-pending-date]")');
    await approve("dates", "pending-date");
    await waitFor('window.fixtureActionCalls.length===1 && !!document.querySelector("[data-testid=rental-action-reschedule]")');
    assert.equal(await client.evaluate('window.fixtureActionCalls[0].ref'), "rentalRequests.approveAndApply", "one admin approval invokes the guarded combined backend action");
    assert.equal(await client.evaluate('window.fixtureActionCalls[0].args.id'), "pending-date");
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=approved-date-apply]")'), false, "successful approval has no second apply click");

    const lateStructuredRequest = { ...pendingDate[0], _id: "late-structured-date" };
    await client.evaluate(`window.fixtureStallStructuredApproval=true;window.setRequests(${JSON.stringify([lateStructuredRequest])});window.originalStructuredTimer=window.setTimeout;window.setTimeout=(callback,delay,...args)=>window.originalStructuredTimer(callback,delay===45000?150:delay,...args)`);
    await approve("dates", lateStructuredRequest._id);
    await waitFor(`${dateSubmit}?.textContent==='Check decision again'`);
    await client.evaluate("window.finishStructuredApproval({status:'applied'});window.fixtureStallStructuredApproval=false;window.setTimeout=window.originalStructuredTimer");
    await waitFor(`!${dateSubmit} && document.body.innerText.includes('Approved. The rental dates have been updated.')`);
    assert.equal(await client.evaluate('window.fixtureActionCalls.filter(call=>call.args.id==="late-structured-date").length'),1,'A matching late approval resolves without another action');
    await client.evaluate('window.fixtureActionCalls=window.fixtureActionCalls.filter(call=>call.args.id!=="late-structured-date")');

    const closedStructuredRequest = { ...pendingDate[0], _id: "closed-structured-date" };
    await client.evaluate(`window.fixtureStallStructuredApproval=true;window.setRequests(${JSON.stringify([closedStructuredRequest])});window.setTimeout=(callback,delay,...args)=>window.originalStructuredTimer(callback,delay===45000?150:delay,...args)`);
    await approve("dates", closedStructuredRequest._id);
    await waitFor(`${dateSubmit}?.textContent==='Check decision again'`);
    await client.evaluate(`${dateSubmit}.form.querySelector('button[type=button]').click()`);
    await client.evaluate('document.querySelector("[data-testid=approve-request-dates-closed-structured-date]").click()');
    await client.evaluate("window.finishStructuredApproval({status:'applied'});window.fixtureStallStructuredApproval=false;window.setTimeout=window.originalStructuredTimer");
    await wait(60);
    assert.equal(await client.evaluate(`${dateSubmit}?.textContent`),'Approve & apply dates','An earlier receipt cannot dismiss a reopened decision form');
    await client.evaluate(`${dateSubmit}.form.querySelector('button[type=button]').click();window.fixtureActionCalls=window.fixtureActionCalls.filter(call=>call.args.id!=="closed-structured-date")`);

    await client.evaluate(`window.failNextAction=true;window.setRequests(${JSON.stringify(pendingDate.map(row=>({...row,_id:"retry-date"})))})`);
    await waitFor('!!document.querySelector("[data-testid=approve-request-dates-retry-date]")');
    await approve("dates", "retry-date");
    await waitFor('window.fixtureActionCalls.length===2 && !!document.querySelector("[data-testid=approved-date-apply]")');
    assert.equal(await client.evaluate('!!document.querySelector("[role=alert]")'), true, "an interrupted apply surfaces a recovery action and error");
    assert.match(await client.evaluate('document.querySelector("[role=alert]").textContent'),/may already be recorded.*check the rental status.*retry the same decision/i,'An error after approval does not claim the decision was unsaved');
    const pendingCancel = [{ _id: "pending-cancel", kind: "cancel", status: "pending", detail: "Cancel this rental under my accepted terms", cancellationKindAtRequest: "no_refund", cancellationTermsVersion: "2026-11-v22", createdAt: Date.UTC(2029, 0, 2) }];
    await client.evaluate(`window.setRequests(${JSON.stringify(pendingCancel)})`);
    await waitFor('!!document.querySelector("[data-testid=approve-request-cancel-pending-cancel]")');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-cancel]")'), false, "a pending renter cancellation blocks the overlapping generic cancel path");
    await approve("cancel", "pending-cancel");
    await waitFor('window.fixtureActionCalls.length===3 && !document.querySelector("[data-testid=rental-action-cancel]")');
    assert.equal(await client.evaluate('window.fixtureActionCalls[2].ref'), "rentalRequests.approveAndApply", "cancellation approval also uses the same guarded apply endpoint");
    assert.equal(await client.evaluate('window.fixtureActionCalls[2].args.id'), "pending-cancel");
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=approved-cancel-apply]")'), false, "a completed cancellation has no extra admin apply click");
    await client.evaluate('window.fixtureBooking.status="confirmed";window.setRequests([])');

    const approvedDate = [{ _id: "date-request", kind: "dates", status: "approved", detail: "Move the rental dates", decisionNote: "Approved", requestedStart: Date.UTC(2030, 0, 3), requestedEnd: Date.UTC(2030, 0, 4), createdAt: Date.UTC(2029, 0, 1) }];
    const copyCases = [approvedDate[0], ...["items", "delivery", "refund"].map((kind, index) => ({ _id: `approved-${kind}`, kind, status: "approved", detail: `Approved ${kind}`, createdAt: Date.UTC(2029, 0, index + 2) }))];
    await client.evaluate(`window.setRequests(${JSON.stringify(copyCases)})`);
    await waitFor('[...document.querySelectorAll("[data-status]")].some(node=>node.textContent.includes("Request approved"))');
    assert.deepEqual(await client.evaluate(`[...document.querySelector('[aria-label="Review customer requests"]').querySelectorAll('[data-status]')].map(node=>node.textContent.trim())`), ["Approved · not applied", "Request approved", "Request approved", "Review approved · refund not confirmed"], "approval badges describe the request without claiming the later quote or refund state");
    await client.evaluate(`window.setRequests(${JSON.stringify(approvedDate)})`);
    await waitFor('!!document.querySelector("[data-testid=approved-date-apply]")');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-reschedule]")'), false, "approved dates have one execution control");
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]")?.disabled'), true, "direct cancellation stays visible but disabled until the approved date request is applied");
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-return-time]")'), false, "handover edits cannot overlap an unresolved date request");

    const approvedCancellation = [{ _id: "cancel-request", kind: "cancel", status: "approved", detail: "Cancel the rental", decisionNote: "Approved", createdAt: Date.UTC(2029, 0, 2) }];
    await client.evaluate(`window.setRequests(${JSON.stringify(approvedCancellation)})`);
    await waitFor('!!document.querySelector("[data-testid=approved-cancel-apply]")');
    await waitFor('!document.querySelector("[data-testid=rental-action-cancel]")');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-cancel]")'), false, "approved cancellation has one execution control");
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-reschedule]")'), false, "direct date changes cannot overlap an unresolved cancellation request");

    await client.evaluate(`window.setRequests(${JSON.stringify([{ ...approvedDate[0], execution: { status: "applied" } }])})`);
    await waitFor('!!document.querySelector("[data-testid=rental-action-reschedule]")');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=approved-date-apply]")'), false, "completed request does not keep the generic action hidden");
    const pendingHandover = [{ _id: "pending-handover", requestId: "handover-fixture-request-001", kind: "handover", status: "pending", detail: "Move the return to 19:00", requestedHandover: { lineIndexes: [0], kind: "return", time: "19:00" }, requestedSnapshot: "fixture-snapshot", createdAt: Date.UTC(2029, 0, 3) }];
    await client.evaluate(`window.setRequests(${JSON.stringify(pendingHandover)})`);
    await waitFor('!!document.querySelector("[data-testid=approve-request-handover-pending-handover]") && !document.querySelector("[data-testid=rental-action-return-time]") && !document.querySelector("[data-testid=rental-action-pickup-time]")');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-return-time]")'), false, "pending renter handover hides direct admin time changes");
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-pickup-time]")'), false, "pending renter handover also hides the direct pickup-time change");
    const approvedHandover = [{ ...pendingHandover[0], status: "approved" }];
    await client.evaluate(`window.setRequests(${JSON.stringify(approvedHandover)})`);
    await waitFor('!!document.querySelector("[data-testid=approved-handover-apply]")');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-return-time]")'), false, "approved but unapplied renter handover keeps direct return-time change hidden");
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-pickup-time]")'), false, "approved but unapplied renter handover keeps direct pickup-time change hidden");
    const processingHandover = [{ ...pendingHandover[0], status: "approved", execution: { operation: "handover", status: "processing" } }];
    await client.evaluate(`window.setRequests(${JSON.stringify(processingHandover)})`);
    await waitFor('[...document.querySelectorAll("[data-status]")].some(node=>node.textContent.includes("Time change processing"))');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Review customer requests"] [data-status]').textContent.trim()`), "Time change processing", "time changes do not claim financial settlement is processing");
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-return-time]")'), false, "processing renter handover keeps direct return-time change hidden");
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-action-pickup-time]")'), false, "processing renter handover keeps direct pickup-time change hidden");
    await client.evaluate(`window.setRequests(${JSON.stringify(pendingHandover)})`);
    await waitFor('!!document.querySelector("[data-testid=approve-request-handover-pending-handover]")');
    await approve("handover", "pending-handover");
    await waitFor('window.fixtureActionCalls.length===4 && !!document.querySelector("[data-testid=rental-action-return-time]") && !!document.querySelector("[data-testid=rental-action-pickup-time]")');
    assert.equal(await client.evaluate('window.fixtureActionCalls[3].args.id'), "pending-handover", "the approved renter time request remains the only time-change path");
    assert.equal(await client.evaluate("document.documentElement.scrollWidth <= innerWidth"), true, "control groups fit the synthetic viewport");

    const originalDates = '1 Jan – 2 Jan';
    const proposedStart = Date.UTC(2030, 0, 8);
    for (const width of [320, 1440]) {
      await client.cmd('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      await client.evaluate(`window.fixtureActionCalls=[];window.setRequests([]);window.setBooking(${JSON.stringify(booking)})`);
      await waitFor('!!document.querySelector("[data-testid=rental-action-reschedule]")');
      await client.evaluate(`(()=>{const shortcut=document.querySelector('[data-testid="rental-action-reschedule"]');shortcut.closest('details').open=true;shortcut.click();})()`);
      await waitFor('!!document.querySelector("[data-testid=rental-reschedule-start]")');
      await client.evaluate(`(()=>{const start=document.querySelector('[data-testid="rental-reschedule-start"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(start,'2030-01-08');start.dispatchEvent(new Event('input',{bubbles:true}));start.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await client.evaluate(`(()=>{const reason=document.querySelector('[data-testid="rental-reschedule-start"]').closest('form').querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Dates agreed with the renter.');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      const directForm = await client.evaluate(`(()=>{const submit=document.querySelector('[data-testid="rental-change-submit"]');return {disabled:submit.disabled,valid:submit.form.checkValidity(),date:submit.form.querySelector('input[type=date]').value,reason:submit.form.querySelector('textarea').value};})()`);
      assert.deepEqual(directForm,{disabled:false,valid:true,date:'2030-01-08',reason:'Dates agreed with the renter.'},'Direct form has the exact date, reason, and required fields');
      await client.evaluate(`document.querySelector('[data-testid="rental-change-submit"]').click()`);
      await waitFor('!!document.querySelector("[data-testid=rental-date-stock-status]")');
      const state = await client.evaluate(`(()=>{const status=document.querySelector('[data-testid="rental-date-stock-status"]'),dates=document.querySelector('[aria-label="Booked equipment and handover"] dd'),pickup=document.querySelector('[data-testid="rental-action-pickup"]'),refund=document.querySelector('[data-testid="rental-action-refund"]');return {offer:status.innerText,original:dates.textContent,submittable:!!document.querySelector('[data-testid="rental-change-submit"]'),pickup:pickup.disabled,refund:refund.disabled,overflow:document.documentElement.scrollWidth>innerWidth||status.scrollWidth>status.clientWidth};})()`);
      assert.match(state.offer,/Confirming stock for new dates.*8.*9 Jan 2030.*Waiting for Rental Manager/s);
      assert.deepEqual({original:state.original,submittable:state.submittable,pickup:state.pickup,refund:state.refund,overflow:state.overflow},{original:originalDates,submittable:false,pickup:true,refund:true,overflow:false},'The authoritative pending row preserves old dates, blocks conflicting controls and fits');
      assert.equal(await client.evaluate(`window.fixtureActionCalls[0].ref`),'rentalOperations.reschedule');
      assert.equal(await client.evaluate(`window.fixtureActionCalls[0].args.start`),proposedStart);
      assert.equal(await client.evaluate(`window.fixtureActionCalls[0].args.expectedSnapshot`),'fixture-snapshot');
      assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Rental dates updated|renter’s update is queued/,'Enqueue acknowledgement is not an applied update');
      await client.evaluate(`document.querySelector('[data-testid="rental-date-stock-status"]').scrollIntoView({block:'start',behavior:'instant'})`);
      fs.writeFileSync(`/tmp/dbc-rental-date-stock-pending-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`window.setBooking({...window.fixtureBooking,dateStockTransfer:{...window.fixtureBooking.dateStockTransfer,resumable:true}})`);
      await waitFor(`!!document.querySelector('[data-testid="rental-date-stock-check"]')`);
      await client.evaluate(`document.querySelector('[data-testid="rental-date-stock-check"]').click()`);
      await waitFor('window.fixtureActionCalls.length===2');
      assert.deepEqual(await client.evaluate('window.fixtureActionCalls[1]'),{ref:'rentalOperations.resumeDateStockTransfer',args:{token:'fixture-admin',bookingId:'fixture-booking',operationId:'fixture-date-stock-1'}},'The recovery button resumes only the saved operation, never starts a second reschedule');
      assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Rental dates updated/);
      await client.evaluate(`window.setBooking({...window.fixtureBooking,dateStockTransfer:{...window.fixtureBooking.dateStockTransfer,status:'needs_review',receiptState:'committed',resumable:false}})`);
      await waitFor(`document.querySelector('[data-testid="rental-date-stock-status"]').innerText.includes('Rental Manager accepted the new dates')`);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-date-stock-check"]')`),false,'A terminal review does not offer a retry the server rejects');
      await client.evaluate(`window.setBooking({...window.fixtureBooking,lineItems:window.fixtureBooking.lineItems.map(line=>({...line,start:${proposedStart},end:${proposedStart+86400000}})),dateStockTransfer:{...window.fixtureBooking.dateStockTransfer,status:'applied',phase:'commit'}})`);
      await waitFor('!!document.querySelector("[data-testid=rental-date-stock-applied]")');
      assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-date-stock-status]")'),false);
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Booked equipment and handover"] dd').textContent`),'8 Jan – 9 Jan');
    }

    await client.evaluate(`window.fixtureActionCalls=[];window.fixtureManagerPending=true;window.setBooking(${JSON.stringify(booking)});window.setRequests(${JSON.stringify(pendingDate)})`);
    await approve('dates','pending-date');
    await waitFor('!!document.querySelector("[data-testid=rental-date-stock-status]")');
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Review customer requests"]').textContent`),/Date change processing/);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="approved-date-apply"],[data-testid="close-approved-request-pending-date"]')`),false,'Processing structured approvals expose no second apply or close button');
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Approved and applied|Rental dates updated/);

    const lateApplied = { ...approvedDate[0], _id: "late-applied-date", requestedSnapshot: "fixture-snapshot" };
    const approvedDateSubmit = 'document.querySelector(\'form[aria-label="Apply approved date request"] button\')';
    await client.evaluate(`window.fixtureActionCalls=[];window.setBooking(${JSON.stringify(booking)});window.setRequests(${JSON.stringify([lateApplied])})`);
    await waitFor('!!document.querySelector("[data-testid=approved-date-apply]")');
    await client.evaluate('document.querySelector("[data-testid=approved-date-apply]").click()');
    await waitFor(`${approvedDateSubmit}?.disabled===false`);
    await client.evaluate(`window.fixtureStallApprovedDate=true;window.originalApprovalTimer=window.setTimeout;window.setTimeout=(callback,delay,...args)=>window.originalApprovalTimer(callback,delay===45000?150:delay,...args);${approvedDateSubmit}.click()`);
    await waitFor(`${approvedDateSubmit}?.textContent==='Check update again'`);
    await client.evaluate("window.finishApprovedDate({status:'applied'});window.fixtureStallApprovedDate=false;window.setTimeout=window.originalApprovalTimer");
    await waitFor(`!${approvedDateSubmit} && document.body.innerText.includes('Rental dates updated.')`);
    assert.equal(await client.evaluate('window.fixtureActionCalls.length'),1,'A matching applied receipt resolves the reviewed request without another write');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?pending-date-receipt` });
    await waitFor('location.search === "?pending-date-receipt" && !!window.setBooking');

    const legacy = { ...approvedDate[0], requestedSnapshot: 'fixture-snapshot', decisionNote: 'Approved after stock review.' };
    await client.evaluate(`window.fixtureActionCalls=[];window.setBooking(${JSON.stringify(booking)});window.setRequests(${JSON.stringify([legacy])})`);
    await waitFor('!!document.querySelector("[data-testid=approved-date-apply]")');
    await client.evaluate(`document.querySelector('[data-testid="approved-date-apply"]').click()`);
    await waitFor(`document.querySelector('form[aria-label="Apply approved date request"] button')?.disabled===false`);
    await client.evaluate(`window.fixtureStallApprovedDate=true;window.originalApprovalTimer=window.setTimeout;window.setTimeout=(callback,delay,...args)=>window.originalApprovalTimer(callback,delay===45000?150:delay,...args)`);
    await client.evaluate(`document.querySelector('form[aria-label="Apply approved date request"] button').click()`);
    await waitFor(`document.querySelector('form[aria-label="Apply approved date request"] button')?.textContent==='Check update again'`);
    assert.equal(await client.evaluate(`document.querySelector('form[aria-label="Apply approved date request"] textarea').readOnly`),true);
    await client.evaluate(`window.finishApprovedDate({status:'pending'});window.fixtureStallApprovedDate=false;window.setTimeout=window.originalApprovalTimer`);
    await wait(60);
    assert.equal(await client.evaluate(`document.querySelector('form[aria-label="Apply approved date request"] button')?.textContent`),'Check update again','A late pending receipt cannot confirm that dates were updated');
    await client.evaluate(`document.querySelector('form[aria-label="Apply approved date request"] button').click()`);
    await waitFor('!!document.querySelector("[data-testid=rental-date-stock-status]")');
    assert.deepEqual(...await client.evaluate('window.fixtureActionCalls'),'The retry reuses the exact saved operation');
    assert.equal(await client.evaluate('window.fixtureActionCalls[0].args.changeRequestId'),legacy._id);
    assert.equal(await client.evaluate('window.fixtureActionCalls[0].args.start'),legacy.requestedStart);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Rental dates updated/,'Old approved requests also wait for date-stock confirmation');
    await client.evaluate(`window.setBooking({...window.fixtureBooking,dateStockTransfer:{...window.fixtureBooking.dateStockTransfer,status:'aborted',phase:'abort'}});window.setRequests(${JSON.stringify([legacy])});`);
    await waitFor('!!document.querySelector("[data-testid=rental-date-stock-aborted]")');
    assert.match(await client.evaluate('document.querySelector("[data-testid=rental-date-stock-aborted]").textContent'),/proposed dates were not applied/);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Booked equipment and handover"] dd').textContent`),originalDates);
    console.log('PASS Manager date-stock UI: direct updates, structured and previously approved requests, exact scoped resume, pending/review/applied/aborted and mobile/desktop.');
    await client.evaluate(`window.fixtureActionCalls=[];window.fixtureApprovedCancellationStatus="CANCELLATION_PENDING";window.setBooking({...${JSON.stringify(booking)},cancellationKind:'no_refund'});window.setRequests(${JSON.stringify(approvedCancellation)});`);
    await waitFor('!!document.querySelector("[data-testid=approved-cancel-apply]")');
    await client.evaluate(`document.querySelector('[data-testid="approved-cancel-apply"]').click()`);
    const approvedCancelForm = `document.querySelector('form[aria-label="Apply approved cancellation request"]')`;
    await waitFor(`!!(${approvedCancelForm})?.querySelector('input[type="checkbox"]')`);
    const cancellationCopy = await client.evaluate(`(${approvedCancelForm}).textContent`);
    assert.match(cancellationCopy,/no rental refund or account credit/i);
    assert.doesNotMatch(cancellationCopy,/remaining rental value becomes account credit/i);
    await client.evaluate(`(${approvedCancelForm}).querySelector('input[type="checkbox"]').click()`);
    await client.evaluate(`(${approvedCancelForm}).querySelector('button').click()`);
    await waitFor(`document.querySelector('[aria-label="Review customer requests"]').textContent.includes('Cancellation is processing')`);
    assert.equal(await client.evaluate('window.fixtureActionCalls.length'),1);
    assert.equal(await client.evaluate('window.fixtureBooking.status'),'confirmed','A processing receipt does not mark the rental as cancelled');
    await client.evaluate(`window.fixtureApprovedCancellationStatus="CANCELLATION_REVIEW";document.querySelector('[data-testid="approved-cancel-apply"]').click()`);
    await waitFor(`!!(${approvedCancelForm})?.querySelector('input[type="checkbox"]')`);
    await client.evaluate(`(${approvedCancelForm}).querySelector('input[type="checkbox"]').click()`);
    await client.evaluate(`(${approvedCancelForm}).querySelector('button').click()`);
    await waitFor(`document.querySelector('[aria-label="Review customer requests"]').textContent.includes('Cancellation settlement needs review')`);
    assert.equal(await client.evaluate('window.fixtureBooking.status'),'confirmed');
    await client.evaluate('window.fixtureApprovedCancellationStatus=null');
    // The following unrelated settlement examples represent a fresh rental session.
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?settlement-layout` });
    await waitFor('location.search === "?settlement-layout" && !!window.setBooking');
    const visualBooking={...booking,accountId:'account-fixture',lineItems:[{...booking.lineItems[0],title:'Camera kit with deliberately long equipment title for narrow layout review'}],checkoutLineFunding:[{listingId:'fixture-listing',qty:1,card:100}],itemCreditEligible:[true],rentalItemCreditHistoryReady:true,rentalItemCredits:[],rentalAccountCreditPence:0};
    for(const device of [{name:'320',width:320,height:900,mobile:true},{name:'390',width:390,height:900,mobile:true},{name:'768',width:768,height:900,mobile:false},{name:'1280',width:1280,height:900,mobile:false},{name:'1440',width:1440,height:1000,mobile:false}]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{...device,deviceScaleFactor:1});
      await client.evaluate('window.fixtureActionCalls=[];window.setRequests([]);window.setBooking('+JSON.stringify(visualBooking)+')');
      await waitFor('document.querySelector("[data-testid=rental-action-cancel]")?.disabled===false');
      await client.evaluate(`(() => {
        const cancellation = document.querySelector("[data-testid=rental-action-cancel]");
        if (cancellation.getAttribute("aria-expanded") !== "true") cancellation.click();
      })()`);
      await waitFor('!!document.querySelector("[data-testid=admin-cancellation-settlement]")');
      await client.evaluate('(()=>{const choice=document.querySelector("[data-testid=admin-cancellation-choice]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(choice,"refund");choice.dispatchEvent(new Event("input",{bubbles:true}));choice.dispatchEvent(new Event("change",{bubbles:true}));})()');
      const defaultPath=await client.evaluate('(()=>{const refund=document.querySelector("[data-testid=admin-cancellation-refund-amount]"),choice=document.querySelector("[data-testid=admin-cancellation-choice]"),form=document.querySelector("[data-testid=admin-cancellation-settlement]").closest("form");return{required:refund.required,placeholder:refund.placeholder,choice:choice.value,copy:form.innerText};})()');
      assert.equal(defaultPath.required,false,`single card-refund path remains optional for a full eligible-value refund: ${JSON.stringify(defaultPath)}`);
      assert.equal(defaultPath.placeholder,'Blank = all eligible rental value');
      assert.match(defaultPath.copy,/leaving an amount blank uses all eligible remaining value/i);
      await client.evaluate('(()=>{const choice=document.querySelector("[data-testid=admin-cancellation-choice]"),set=value=>{Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(choice,value);choice.dispatchEvent(new Event("input",{bubbles:true}));choice.dispatchEvent(new Event("change",{bubbles:true}));};set("no_refund");})()');
      const noRefundPath=await client.evaluate('(()=>({inputs:document.querySelectorAll("[data-testid=admin-cancellation-settlement] input[type=number]").length,copy:document.querySelector("[data-testid=admin-cancellation-settlement]").innerText}))()');
      assert.equal(noRefundPath.inputs,0,'no-refund choice retains its amount-free path');
      assert.match(noRefundPath.copy,/No rental refund or new credit will be issued/);
      await client.evaluate('(()=>{const choice=document.querySelector("[data-testid=admin-cancellation-choice]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(choice,"split");choice.dispatchEvent(new Event("input",{bubbles:true}));choice.dispatchEvent(new Event("change",{bubbles:true}));})()');
      await waitFor('!!document.querySelector("[data-testid=admin-cancellation-split-help]")');
      const state=await client.evaluate('(()=>{const form=document.querySelector("[data-testid=admin-cancellation-settlement]").closest("form"),refund=document.querySelector("[data-testid=admin-cancellation-refund-amount]"),credit=document.querySelector("[data-testid=admin-cancellation-credit-amount]"),help=document.querySelector("[data-testid=admin-cancellation-split-help]");return{width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth||form.scrollWidth>form.clientWidth,refundRequired:refund.required,creditRequired:credit.required,refundPlaceholder:refund.placeholder,creditPlaceholder:credit.placeholder,help:help.textContent,formCopy:form.innerText,validWithoutAmounts:form.checkValidity()};})()');
      assert.equal(state.overflow,false,`split cancellation layout fits ${device.width}px`);
      assert.equal(state.refundRequired,true,'split card refund amount is required');
      assert.equal(state.creditRequired,true,'split account credit amount is required');
      assert.equal(state.refundPlaceholder,'Required for split');
      assert.equal(state.creditPlaceholder,'Required for split');
      assert.match(state.help,/Enter both amounts.*combined total must fit the eligible balance/);
      assert.match(state.formCopy,/Enter both the card refund and account credit below; together they cannot exceed the eligible rental balance/);
      assert.doesNotMatch(state.formCopy,/leaving an amount blank uses all eligible remaining value/i,'split mode does not show the single-refund blank-field instruction');
      assert.equal(state.validWithoutAmounts,false,'the form cannot submit an incomplete split settlement');
      await client.evaluate('(()=>{const set=(input,value)=>{const setter=Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set;setter.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));};set(document.querySelector("[data-testid=admin-cancellation-refund-amount]"),"40");set(document.querySelector("[data-testid=admin-cancellation-credit-amount]"),"60");set(document.querySelector("[data-testid=rental-operation-reason]"),"Agreed partial refund and credit split.");})()');
      const valid=await client.evaluate('document.querySelector("[data-testid=admin-cancellation-settlement]").closest("form").checkValidity()');
      assert.equal(valid,true,'a complete, well-formed split remains submittable');
      assert.equal(await client.evaluate('window.fixtureActionCalls.length'),0,'opening and completing the preview performs no refund or credit write');
      await client.evaluate('document.querySelector("[data-testid=admin-cancellation-settlement]").scrollIntoView({block:"center",behavior:"instant"})');
      fs.writeFileSync(`/tmp/dbc-admin-cancel-split-${device.width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate('document.querySelector("[data-testid=rental-action-cancel]").closest("section")?.querySelector("button[aria-label=Close]")?.click()||[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="Close")?.click()');
    }
    await itemCreditControls(visualBooking);
    for (const width of [320, 390, 768, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await client.evaluate(`window.fixtureClosureCalls=[];window.fixtureNoHandover={paymentRecorded:true,deadline:'passed',rentalEnd:'passed',lateOverride:false,handoverHistory:'none_recorded',changeOrSettlementOpen:false,caseHistory:'none_recorded',diditStatus:'rejection_recorded',closure:{ready:true,staged:null}};window.setBooking({...window.fixtureBooking,status:'pending_verification',verificationWindowClosed:true})`);
      await waitFor('!!document.querySelector("[data-testid=verification-closed-notice]")');
      await client.evaluate(`document.querySelector('[data-testid=verification-closed-notice] details').open=true;document.querySelector('[data-testid=no-handover-close]').scrollIntoView({block:'center',behavior:'instant'})`);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid=no-handover-close] button').disabled`), true);
      const panel = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid=no-handover-close]');return {clipped:card.scrollWidth>card.clientWidth || document.documentElement.scrollWidth>innerWidth,buttonHeight:card.querySelector('button').getBoundingClientRect().height};})()`);
      assert.equal(panel.clipped, false, 'Closure controls fit at '+width);
      assert(panel.buttonHeight >= 44);
      fs.writeFileSync('/tmp/dbc-no-handover-admin-'+width+'.png', Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`(()=>{const input=document.querySelector('[data-testid=no-handover-close] textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Confirmed the equipment was never collected.');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await waitFor(`!document.querySelector('[data-testid=no-handover-close] button').disabled`);
      await client.evaluate(`document.querySelector('[data-testid=no-handover-close] button').click()`);
      await waitFor(`document.querySelector('[data-testid=no-handover-close] button').innerText==='Retry closure'`);
      await client.evaluate(`document.querySelector('[data-testid=no-handover-close] button').click()`);
      await waitFor(`!document.querySelector('[data-testid=no-handover-close]')`);
      const calls = await client.evaluate('window.fixtureClosureCalls');
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[0], calls[1]);
      assert.deepEqual(Object.keys(calls[0]).sort(), ['bookingId', 'decisionId', 'reason', 'token']);
    }
    console.log('PASS admin no-handover confirmation and retry at 320, 390, 768 and 1280 CSS pixels.');
    console.log("PASS rejected Didit rentals expose only the protected cancellation path; renter-request blockers keep overlapping admin edits hidden, and approved changes expose recovery. Synthetic admin rental only.");
  } finally {
    if (client) client.close();
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    await wait(200);
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
