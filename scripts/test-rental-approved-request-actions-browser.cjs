const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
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
    function Fixture(){const[,refresh]=useState(0);window.setRequests=rows=>{window.fixtureRequests=rows;refresh(value=>value+1)};window.setBooking=booking=>{window.fixtureBooking=booking;refresh(value=>value+1)};return <main><RentalOrderTools token="fixture-admin" bookingId="fixture-booking" showSavedCardTools={false} compactControls/></main>}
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
      build.onResolve({ filter: /^\.\/(ReturnRentalForm|DepositRefundStatus|ReturnInspectionHistory|RentalManagerDelivery|SavedCardCharges|OperatorCancellationStatus|RentalDeliveryQuotePanel|RentalReviewRequest|RentalCasePanel|RentalSwapRecovery|RentalSwapStockReview|RentalSwapProposal|InventoryConflictRefund)$/ }, args => ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => {
        if (args.path.endsWith("_generated/api")) return { loader: "js", resolveDir: root, contents: `export const api=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});` };
        if (args.path === "convex/react") return { loader: "js", resolveDir: root, contents: `const blockers=()=>{const rows=(window.fixtureRequests||[]).filter(row=>row.status==='pending'||row.status==='approved'&&!((row.kind==='items'||row.kind==='extension')&&!row.execution)&&row.execution?.status!=='applied');return{ready:true,any:rows.length>0,dates:rows.some(row=>row.kind==='dates'),cancel:rows.some(row=>row.kind==='cancel'),handover:rows.some(row=>row.kind==='handover'),other:rows.some(row=>row.kind==='items'||row.kind==='extension')}};export const useQuery=(ref)=>ref==='rentalOperations.details'?window.fixtureBooking:ref==='rentalAdditionState.list'?(window.fixtureAdditions||[]):ref==='rentalRequests.blockingActions'?blockers():null;const queueDateChange=(args,changeRequestId)=>{const change={operationId:'fixture-date-stock-'+window.fixtureActionCalls.length,status:'pending',phase:'prepare',targetStart:args.start,targetEnd:args.end??args.start+86400000,...(changeRequestId?{changeRequestId}:{})};if(changeRequestId)window.setRequests(window.fixtureRequests.map(row=>row._id===changeRequestId?{...row,status:'approved',execution:{operation:'reschedule',status:'processing'}}:row));window.setBooking({...window.fixtureBooking,dateStockTransfer:change});return change;};export const useMutation=ref=>async args=>{if(ref==='rentalOperations.reschedule'||ref==='rentalOperations.resumeDateStockTransfer'){window.fixtureActionCalls.push({ref,args});if(ref==='rentalOperations.resumeDateStockTransfer')return{queued:true};return queueDateChange(args,args.changeRequestId);}return{};};export const useAction=ref=>async args=>{window.fixtureActionCalls.push({ref,args});if(ref==='rentalAdditions.recoverPayment')return{status:window.fixtureRecoveryStatus};if(ref==='rentalAdditions.withdrawByOwner'){if(window.fixtureWithdrawOutcome==='network')throw Error('Failed to fetch');return{outcome:window.fixtureWithdrawOutcome}}const request=(window.fixtureRequests||[]).find(row=>row._id===args.id);window.setRequests((window.fixtureRequests||[]).map(row=>row._id===args.id?{...row,status:'approved'}:row));if(window.failNextAction){window.failNextAction=false;throw new Error('fixture apply failure')}if(request?.kind==='dates'&&window.fixtureManagerPending){queueDateChange({start:request.requestedStart,end:request.requestedEnd},request._id);return{status:'processing'};}if(request?.kind==='cancel')window.fixtureBooking.status='cancelled';window.setRequests((window.fixtureRequests||[]).map(row=>row._id===args.id?{...row,status:'approved',execution:{status:'applied',detail:'Fixture applied'}}:row));return{status:'applied',detail:'Fixture applied'}};export const usePaginatedQuery=(ref)=>({results:ref==='rentalRequests.list'?window.fixtureRequests:[],status:'Exhausted',loadMore:()=>{}});` };
        if (args.path.endsWith("cancellationPolicy")) return { loader: "js", resolveDir: root, contents: `export const cancellationTimingBasis=()=>null;export const isNoRefundWithin48HoursCancellationVersion=()=>false;` };
        if (args.path.endsWith("pricing")) return { loader: "js", resolveDir: root, contents: `export const formatGbp=value=>'£'+Number(value||0).toFixed(2);` };
        if (args.path.endsWith("SmartImage")) return { loader: "jsx", resolveDir: root, contents: `export const SmartImage=()=>null;` };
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
  const profile = path.join(directory, "chrome");
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
  let client;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port, "temporary Chrome did not start");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=rental-action-reschedule]")'); attempt++) await wait(50);
    const waitFor = async expression => { for (let attempt = 0; attempt < 100; attempt++) { if (await client.evaluate(expression)) return; await wait(25); } assert.fail(`Timed out waiting for ${expression}`); };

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
    await client.evaluate(`window.fixtureAdditions=[{_id:'addition-fixture',qty:1,title:'Lens',lineTotal:20,securityCharge:0,status:'prepared',recoveryNeedsReview:true}];window.setBooking({...window.fixtureBooking})`);
    await waitFor('!!document.querySelector("[data-testid=rental-addition-recovery] button")');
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
    await client.evaluate('window.fixtureAdditions=[];window.fixtureActionCalls=[];window.setBooking({...window.fixtureBooking})');

    await waitFor('!!document.querySelector("[data-testid=rental-action-reschedule]") && !!document.querySelector("[data-testid=rental-action-cancel]")');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-add-item]").textContent.trim()'), 'Add an item to this rental');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").textContent.trim()'), 'Change dates without extra charge');
    await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").closest("details").open=true;document.querySelector("[data-testid=rental-action-reschedule]").click()');
    assert.match(await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").closest("form").textContent'), /Extra days are free.*Set up a rental refund separately.*check stock before saving/i);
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
    assert.match(await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").closest("form").textContent'), /Check that verification covers this item’s pickup.*not automatic for item additions/i, 'The admin is warned that addition pickup verification is not automatically checked before payment');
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
    await client.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").click()');
    assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth'), false, 'Date controls stay within a narrow viewport');
    await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").closest("form").scrollIntoView({block:"start"})');
    await wait(400);
    fs.writeFileSync('/tmp/dbc-rental-date-toggle-mobile.png', Buffer.from((await client.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await client.evaluate('document.querySelector("[data-testid=rental-action-reschedule]").click()');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-change-submit]")'), false, 'The date control also collapses on mobile');
    await client.cmd('Emulation.clearDeviceMetricsOverride');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").textContent.trim()'), 'Set up a rental refund');
    await client.evaluate('document.querySelector("[data-testid=rental-action-refund]").click()');
    assert.match(await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").closest("form").textContent'), /What are you refunding\?.*Rental payment \(all items\).*Submitting requests a card refund|Submitting requests a card refund.*What are you refunding\?.*Rental payment \(all items\)/i);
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
    await client.evaluate(`window.setBooking(${JSON.stringify(booking)})`);
    await waitFor('!!document.querySelector("[data-testid=rental-action-cancel]")');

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
    assert.match(await client.evaluate('document.querySelector("[data-testid=rental-change-submit]").closest("form").textContent'), /team-initiated cancellation.*may send the renter a choice or begin settlement/i, "Team cancellation describes its own path rather than promising renter-cancellation terms or a choice field that is not present");
    assert.equal(await client.evaluate("window.fixtureActionCalls.length"), 0, "opening the protected cancellation form performs no settlement by itself");
    await client.evaluate(`window.fixtureOriginalError=window.Error;window.Error=class extends window.fixtureOriginalError{constructor(message){super(message==='fixture apply failure'?'Failed to fetch':message)}};window.failNextAction=true;document.querySelector('[data-testid="rental-change-submit"]').click()`);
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
    await approve("dates", "pending-date");
    await waitFor('window.fixtureActionCalls.length===1 && !!document.querySelector("[data-testid=rental-action-reschedule]")');
    assert.equal(await client.evaluate('window.fixtureActionCalls[0].ref'), "rentalRequests.approveAndApply", "one admin approval invokes the guarded combined backend action");
    assert.equal(await client.evaluate('window.fixtureActionCalls[0].args.id'), "pending-date");
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=approved-date-apply]")'), false, "successful approval has no second apply click");

    await client.evaluate(`window.failNextAction=true;window.setRequests(${JSON.stringify(pendingDate.map(row=>({...row,_id:"retry-date"})))})`);
    await waitFor('!!document.querySelector("[data-testid=approve-request-dates-retry-date]")');
    await approve("dates", "retry-date");
    await waitFor('window.fixtureActionCalls.length===2 && !!document.querySelector("[data-testid=approved-date-apply]")');
    assert.equal(await client.evaluate('!!document.querySelector("[role=alert]")'), true, "an interrupted apply surfaces a recovery action and error");
    assert.match(await client.evaluate('document.querySelector("[role=alert]").textContent'),/decision or change may already have been recorded.*check this request and the rental status/i,'An error after approval does not claim the decision was unsaved');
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
      await client.evaluate(`window.setBooking({...window.fixtureBooking,dateStockTransfer:{...window.fixtureBooking.dateStockTransfer,status:'needs_review'}})`);
      await waitFor(`document.querySelector('[data-testid="rental-date-stock-status"]').innerText.includes('Date change needs attention')`);
      await client.evaluate(`document.querySelector('[data-testid="rental-date-stock-check"]').click()`);
      await waitFor('window.fixtureActionCalls.length===2');
      assert.deepEqual(await client.evaluate('window.fixtureActionCalls[1]'),{ref:'rentalOperations.resumeDateStockTransfer',args:{token:'fixture-admin',bookingId:'fixture-booking',operationId:'fixture-date-stock-1'}},'The recovery button resumes only the saved operation, never starts a second reschedule');
      assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Rental dates updated/);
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

    const legacy = { ...approvedDate[0], requestedSnapshot: 'fixture-snapshot', decisionNote: 'Approved after stock review.' };
    await client.evaluate(`window.fixtureActionCalls=[];window.setBooking(${JSON.stringify(booking)});window.setRequests(${JSON.stringify([legacy])})`);
    await waitFor('!!document.querySelector("[data-testid=approved-date-apply]")');
    await client.evaluate(`document.querySelector('[data-testid="approved-date-apply"]').click()`);
    await waitFor(`document.querySelector('form[aria-label="Apply approved date request"] button')?.disabled===false`);
    await client.evaluate(`document.querySelector('form[aria-label="Apply approved date request"] button').click()`);
    await waitFor('!!document.querySelector("[data-testid=rental-date-stock-status]")');
    assert.equal(await client.evaluate('window.fixtureActionCalls[0].args.changeRequestId'),legacy._id);
    assert.equal(await client.evaluate('window.fixtureActionCalls[0].args.start'),legacy.requestedStart);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Rental dates updated/,'Old approved requests also wait for date-stock confirmation');
    await client.evaluate(`window.setBooking({...window.fixtureBooking,dateStockTransfer:{...window.fixtureBooking.dateStockTransfer,status:'aborted',phase:'abort'}});window.setRequests(${JSON.stringify([legacy])});`);
    await waitFor('!!document.querySelector("[data-testid=rental-date-stock-aborted]")');
    assert.match(await client.evaluate('document.querySelector("[data-testid=rental-date-stock-aborted]").textContent'),/proposed dates were not applied/);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Booked equipment and handover"] dd').textContent`),originalDates);
    console.log('PASS Manager date-stock UI: direct updates, structured and previously approved requests, exact scoped resume, pending/review/applied/aborted and mobile/desktop.');
    console.log("PASS rejected Didit rentals expose only the protected cancellation path; renter-request blockers keep overlapping admin edits hidden, and approved changes expose recovery. Synthetic admin rental only.");
  } finally {
    if (client) client.close();
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    await new Promise(resolve => server.close(resolve));
    await wait(200);
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
