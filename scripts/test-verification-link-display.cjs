const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const esbuild = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

(async () => {
  const bundle = await esbuild.build({
    entryPoints: ['src/components/rentals/VerificationProgress.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
    plugins: [{ name: 'synthetic-ui-dependencies', setup(build) {
      build.onResolve({ filter: /^(next\/link|next\/navigation|convex\/react|@cvx\/|@\/components\/|\.\/DroneLicence|\.\/VerificationReuseClaim|\.\/useVerificationRefresh|\.\/VerificationProgress\.module\.css)/ }, args => ({ path: args.path, namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'js', resolveDir: process.cwd(), contents: args.path === 'next/link' ? 'const React=require("react");module.exports=({href,children,...props})=>React.createElement("a",{href,...props},children);' : args.path.endsWith('.css') ? 'module.exports={};' : `
const {makeFunctionReference,getFunctionName}=require("convex/server");
const read=query=>getFunctionName(query)==="bookings:verificationProgress"?globalThis.__verificationBooking:null;
module.exports={
 api:{
  bookings:{verificationProgress:makeFunctionReference("bookings:verificationProgress")},
  laterHandoverAuthority:{renterAvailability:makeFunctionReference("laterHandoverAuthority:renterAvailability")}
 },
 useRouter:()=>({}),useQuery:read,
 useQueries:requests=>Object.fromEntries(Object.entries(requests).map(([key,{query}])=>[key,read(query)])),
 useAction:()=>()=>{},useAccount:()=>({token:"fixture-token",loading:false}),
 IdVerify:()=>null,SmartImage:()=>null,IconCheck:()=>null,IconLock:()=>null,ManagementShell:()=>null,
 DroneLicenceUpload:()=>null,VerificationReuseClaim:()=>null,useVerificationRefresh:()=>null
};` }));
    } }],
  });
  const compiled = new Module(path.join(process.cwd(), 'scripts', '.verification-link-fixture.cjs'), module);
  compiled.filename = path.join(process.cwd(), 'scripts', '.verification-link-fixture.cjs');
  compiled.paths = module.paths;
  compiled._compile(bundle.outputFiles[0].text, compiled.filename);
  const { VerificationLink, VerificationProgress } = compiled.exports;
  const fixture = { _id: 'synthetic-booking', status: 'confirmed' };
  for (const [state, label] of [['required', 'Open verification and uploads'], ['processing', 'View verification progress'], ['manual_review', 'Verification needs review · view progress'], ['requires_input', 'Continue verification · view progress'], ['rejected', 'Verification needs attention · view progress']]) {
    const html = renderToStaticMarkup(React.createElement(VerificationLink, { booking: {...fixture, idVerifyStatus: state}, compact: true }));
    assert(html.includes(label), state);
    assert(html.includes('href="/account/verification/synthetic-booking"'), 'Link stays on the exact rental');
  }
  globalThis.__verificationBooking = {...fixture, idVerifyStatus:'required', depositHoldAmount:100, depositHoldStatus:'pending', verificationAvailable:false};
  const unavailable = renderToStaticMarkup(React.createElement(VerificationProgress, {bookingId:fixture._id}));
  assert(unavailable.includes('Verification is unavailable right now. Message the team for help.'));
  assert(!unavailable.includes('Complete your rental payment'), 'A paid rental must not be asked to pay again');
  assert(unavailable.includes('href="/account?rental=synthetic-booking#chat"'), 'Help points to the exact rental conversation');
  globalThis.__verificationBooking = {...fixture, status:'pending_payment', idVerifyStatus:'required', verificationAvailable:false};
  const unpaid = renderToStaticMarkup(React.createElement(VerificationProgress, {bookingId:fixture._id}));
  assert(unpaid.includes('Complete your rental payment before verification can begin.'));
  globalThis.__verificationBooking = {...fixture, status:'cancelled', idVerifyStatus:'required', verificationAvailable:false};
  const cancelled = renderToStaticMarkup(React.createElement(VerificationProgress, {bookingId:fixture._id}));
  assert(cancelled.includes('This rental no longer accepts document uploads.'));
  assert(!cancelled.includes('Verification is unavailable right now. Message the team for help.'));
  for (const [status,pending,label] of [
    ['pending_verification',true,'Rental is closing without pickup'],
    ['no_handover_closed',false,'Rental closed without pickup'],
  ]) {
    globalThis.__verificationBooking = {...fixture,status,noHandoverClosurePending:pending,verificationWindowClosed:true,
      idVerifyStatus:'rejected',verificationAvailable:false,checkoutPaidAt:Date.now()-1000};
    const closed = renderToStaticMarkup(React.createElement(VerificationProgress, {bookingId:fixture._id}));
    assert(closed.includes(label));
    assert(closed.includes('future rentals'));
    assert(!closed.includes('Awaiting payment'));
    assert(!closed.includes('paid rental remains pending'));
    assert(!closed.includes('id="verification-upload"'));
    const historyLink = renderToStaticMarkup(React.createElement(VerificationLink, {booking: globalThis.__verificationBooking,compact:true}));
    assert(historyLink.includes(pending ? 'Closing without pickup' : 'Closed without pickup'));
  }

  const idVerifyBundle = await esbuild.build({
    entryPoints: ['src/components/IdVerify.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
    plugins: [{ name: 'synthetic-id-verify-dependencies', setup(build) {
      build.onResolve({ filter: /^(next\/link|convex\/react|@cvx\/_generated\/api|@\/components\/account\/AccountProvider|@\/components\/icons|\.\/IdVerify\.module\.css|@\/lib\/diditEmbed|@\/lib\/diditRenterError)$/ }, args => ({ path: args.path, namespace: 'id-verify-fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'id-verify-fixture' }, args => {
        const path = args.path;
        let contents = 'module.exports={};';
        if (path === 'next/link') contents = 'const React=require("react");module.exports=({href,children,...props})=>React.createElement("a",{href,...props},children);';
        else if (path === 'convex/react') contents = 'module.exports={useAction:()=>async()=>({})};';
        else if (path === '@cvx/_generated/api') contents = 'module.exports={api:{didit:{bookingSession:{},shadowBookingSession:{},laterHandoverSession:{},retryRejected:{}}}};';
        else if (path === '@/components/account/AccountProvider') contents = 'module.exports={useAccount:()=>({token:"fixture-token"})};';
        else if (path === '@/components/icons') contents = 'const React=require("react");module.exports={IconCheck:()=>React.createElement("span",null,"✓")};';
        else if (path === '@/lib/diditEmbed') contents = 'module.exports={getDiditEmbeddedUrl:value=>value,getDiditLayoutHeight:()=>null,getDiditStandaloneUrl:value=>value};';
        else if (path === '@/lib/diditRenterError') contents = 'module.exports={diditRenterOpenFailure:()=>"Could not open verification",DIDIT_RECOVERY_PENDING_MESSAGE:"Please check again."};';
        return { loader: 'js', resolveDir: process.cwd(), contents };
      });
    } }],
  });
  const idVerifyModule = new Module(path.join(process.cwd(), 'scripts', '.idverify-ui-fixture.cjs'), module);
  idVerifyModule.filename = path.join(process.cwd(), 'scripts', '.idverify-ui-fixture.cjs');
  idVerifyModule.paths = module.paths;
  idVerifyModule._compile(idVerifyBundle.outputFiles[0].text, idVerifyModule.filename);
  const { IdVerify } = idVerifyModule.exports;
  const chatHref = 'href="/account?rental=synthetic-booking#chat"';
  const manualReview = renderToStaticMarkup(React.createElement(IdVerify, {bookingId:fixture._id,status:'manual_review'}));
  assert(manualReview.includes('Need help with this review?'));
  assert(manualReview.includes(chatHref), 'manual review always links directly to the same rental chat');
  assert(manualReview.includes('Open this rental’s chat'));
  const nonRetryable = renderToStaticMarkup(React.createElement(IdVerify, {bookingId:fixture._id,status:'rejected',note:'Didit cannot offer another attempt for this decision. Message our team in your rental conversation for help.'}));
  assert(nonRetryable.includes(chatHref), 'a rejected verification with no retry links to the same rental chat');
  assert(nonRetryable.includes('Open this rental’s chat'));
  console.log('PASS verification links and Didit recovery states: exact rental destination, actionable manual-review and non-retryable chat links; synthetic rendering only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
