const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const postcss = require("postcss");
const root = path.resolve(__dirname, "..");
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const actualBasket = process.env.DBC_WIDGET_ACTUAL_BASKET_ONLY === "1";
  const consentIntegration = process.env.DBC_WIDGET_CONSENT_ONLY === "1";
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-gaffer-mobile-widget-"));
  const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import {BotBubble} from './src/components/BotBubble';import styles from './src/components/HomeGearSearch.module.css';window.fixtureLiveRecommendations={ready:true,groups:{'0':{ready:true,preferred:{listingId:'sony-fx3',slug:'sony-fx3',title:'Sony FX3 camera',available:true,automaticEligible:true,requestCompatible:true},options:[]}},basket:[]};function SearchFixture(){return <><div className='fixture-spacer' aria-hidden='true'/><section className={styles.root}><div className='flex flex-wrap items-center justify-between gap-4'><div><p className='hud-label text-accent-300'>Your next shoot starts here</p><h2 className='mt-2 font-display text-2xl font-semibold text-white'>Find it. Pick your time. Make it yours.</h2></div><div className={styles.searchField}><form className={styles.inputShell} role='search'><svg className='h-5 w-5 shrink-0 text-accent-300' viewBox='0 0 24 24' aria-hidden='true'><circle cx='10' cy='10' r='6'/><path d='m15 15 5 5'/></svg><input className='min-w-0 flex-1 bg-transparent text-sm text-white' placeholder='Search gear or categories'/><a aria-label='Have AI assemble your kit' className='group/ai inline-flex items-center gap-1.5 rounded-full border border-accent-300/30 bg-accent-500/15 px-2.5 py-2 text-[10px] text-accent-200'><svg className='h-3.5 w-3.5 shrink-0' viewBox='0 0 20 20' aria-hidden='true'><path d='m10 1.8 1.45 5.1 5.1 1.45-5.1 1.45L10 14.9l-1.45-5.1-5.1-1.45 5.1-1.45L10 1.8Z'/></svg><span>AI kit</span></a></form></div></div></section></>}createRoot(document.getElementById('root')).render(<><SearchFixture/><BotBubble/></>);`;
  await esbuild.build({
    stdin: { contents: entry.replace("<section className={styles.root}>", "<section id='home-gear-search' className={styles.root}>").replace(
      "<><SearchFixture/><BotBubble/></>",
      actualBasket ? "<CartProvider><SearchFixture/><BotBubble/><BasketProbe/></CartProvider>" : "<><SearchFixture/><BotBubble/></>",
    ).replace('<BotBubble/>', consentIntegration ? '<BotBubble/><CookieConsent/>' : '<BotBubble/>') + (consentIntegration ? `import {CookieConsent} from './src/components/CookieConsent';` : '') + (actualBasket ? `import{CartProvider,useCart}from'./src/components/cart/CartProvider';function BasketProbe(){const cart=useCart();window.fixtureActualBasket=cart.items;window.fixtureActualBasketReady=cart.hydrated;return null;}` : ""), resolveDir: root, loader: "tsx" },
    outfile: path.join(directory, "fixture.js"),
    bundle: true,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    loader: { ".css": "local-css" },
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    plugins: [{ name: "isolated-gaffer-widget", setup(build) {
      if (actualBasket) {
        build.onResolve({ filter: /^@\/components\/cart\/CartProvider$/ }, () => ({ path: path.join(root, "src/components/cart/CartProvider.tsx") }));
        build.onResolve({ filter: /^\.\/CheckoutStatus$/ }, () => ({ path: "checkout-status", namespace: "fixture" }));
        build.onResolve({ filter: /^@\/lib\/(cartListingRefresh|cartListingRepair|dates|firstPartyAnalytics|analytics|checkoutResume|cartMutationQueue|authoritativeCartMutations|hydrateVersionedBasket|versionedBasketSession|guestBasketLegacyFence)$/ }, args => ({ path: path.join(root, "src/lib", `${args.path.split("/").at(-1)}.ts`) }));
      }
      build.onResolve({ filter: /^@\/components\/chat\/ChatKit$/ }, () => ({ path: path.join(root, "src/components/chat/ChatKit.tsx") }));
      build.onResolve({ filter: /^@\/components\/SmartImage$/ }, () => ({ path: path.join(root, "src/components/SmartImage.tsx") }));
      build.onResolve({ filter: /^@\/components\/rentals\/ChatAperture$/ }, () => ({ path: path.join(root, "src/components/rentals/ChatAperture.tsx") }));
      build.onResolve({ filter: /^@\/components\/rentals\/GafferExtensionOfferCard$/ }, () => ({ path: path.join(root, "src/components/rentals/GafferExtensionOfferCard.tsx") }));
      if (process.env.DBC_GAFFER_MALFORMED_DELIVERY_ONLY === "1") build.onResolve({ filter: /^@\/components\/rentals\/GafferDeliveryQuoteCard$/ }, () => ({ path: path.join(root, "src/components/rentals/GafferDeliveryQuoteCard.tsx") }));
      build.onResolve({ filter: /^@\/lib\/rentalExtensionSelection$/ }, () => ({ path: path.join(root, "src/lib/rentalExtensionSelection.ts") }));
      build.onResolve({ filter: /^@\/components\/rentals\/HumanHandoffOffer$/ }, () => ({ path: path.join(root, "src/components/rentals/HumanHandoffOffer.tsx") }));
      build.onResolve({ filter: /^@\/components\/rentals\/RentalChatReminderCard$/ }, () => ({ path: path.join(root, "src/components/rentals/RentalChatReminderCard.tsx") }));
      build.onResolve({ filter: /^@\/components\/account\/AuthenticatedBookingDownload$/ }, () => ({ path: path.join(root, "src/components/account/AuthenticatedBookingDownload.tsx") }));
      build.onResolve({ filter: /^@\/lib\/fetchRentalDocument$/ }, () => ({ path: path.join(root, "src/lib/fetchRentalDocument.ts") }));
      build.onResolve({ filter: /^@\/lib\/chatLinks$/ }, () => ({ path: path.join(root, "src/lib/chatLinks.ts") }));
      build.onResolve({ filter: /^@\/lib\/useConservativeServerClock$/ }, () => ({ path: path.join(root, "src/lib/useConservativeServerClock.ts") }));
      build.onResolve({ filter: /^@\/lib\/useChatVisualViewport$/ }, () => ({ path: path.join(root, "src/lib/useChatVisualViewport.ts") }));
      build.onResolve({ filter: /^@\/lib\/withActionDeadline$/ }, () => ({ path: path.join(root, "src/lib/withActionDeadline.ts") }));
      build.onResolve({ filter: /^@\/lib\/(pricing|rentalPresentation|offerClock|useOptionalConvexQuery|useChatReadTimeout|renterFacingError)$/ }, args => ({ path: path.join(root, "src/lib", `${args.path.split("/").at(-1)}.ts`) }));
      build.onResolve({ filter: /^@\/lib\/chatNotificationOffer$/ }, () => ({ path: path.join(root, "src/lib/chatNotificationOffer.ts") }));
      build.onResolve({ filter: /^@\/lib\/renterNotificationStatus$/ }, () => ({ path: path.join(root, "src/lib/renterNotificationStatus.ts") }));
      build.onResolve({ filter: /^@\/lib\/gafferWidgetDraft$/ }, () => ({ path: path.join(root, "src/lib/gafferWidgetDraft.ts") }));
      build.onResolve({ filter: /^@\/lib\/gafferPendingMessage$/ }, () => ({ path: path.join(root, "src/lib/gafferPendingMessage.ts") }));
      build.onResolve({ filter: /^@\/lib\/liveRecommendations$/ }, () => ({ path: path.join(root, "src/lib/liveRecommendations.ts") }));
      build.onResolve({ filter: /^next\/link$|^next\/navigation$|^convex\/react$|^@cvx\/_generated\/api$|^@\/(components|lib)\// }, args => ({ path: args.path, namespace: "fixture" }));
      build.onResolve({ filter: /HomeGearSearch\.module\.css$/ }, () => ({ path: "home-search-css", namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => {
        const common = "import React from 'react';";
        let contents = "";
        switch (args.path) {
          case "home-search-css": contents = `export default {root:'root',searchField:'searchField',inputShell:'inputShell'}`; break;
          case "checkout-status": contents = `export const useCheckoutStatus=()=>({enabled:true,loading:false,cancellationProtection:false})`; break;
          case "next/link": contents = `${common}export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`; break;
          case "@/lib/analytics": contents = `export const applyConsent=()=>{},isAdminPath=()=>false,readConsent=()=>null`; break;
          case "@/lib/firstPartyAnalytics": contents = `export const onAnalyticsConsentChange=()=>()=>{},trackFirstPartyEvent=()=>{}`; break;
          case "@/lib/convexHttpSite": contents = `export const convexHttpSiteUrl=()=>location.origin`; break;
          case "next/navigation": contents = `export const usePathname=()=>location.pathname==='/checkout'?'/checkout':'/gear'`; break;
          case "convex/react": contents = `import React from 'react';export function useQuery(ref,args){const [,refresh]=React.useState(0);React.useEffect(()=>{const cb=()=>refresh(x=>x+1);window.addEventListener('fixture-thread',cb);return()=>window.removeEventListener('fixture-thread',cb)},[]);if(ref==='chat.myTeamSupportStatus')return args==='skip'?undefined:{teamHandling:window.fixtureTeamHandling?.[args?.bookingId??'support']===true};return ref==='gafferSelection.read'?{revision:0,lines:[]}:window.fixtureLoading?undefined:window.fixtureAccount?(window.fixtureThreads?.[args?.bookingId??'support']??[]):null}function fixtureChatRead(ref,args){const key=args?.bookingId??'support';if(window.fixtureThreadReadMode){window.fixtureReadArgs={...window.fixtureReadArgs,[ref]:args};if(ref==='chat.myThread'&&window.fixtureThreadReadMode==='error'&&!args?.readAttempt)return Error('Failed to fetch');if(ref==='chat.myThread'&&window.fixtureThreadReadMode==='stall'&&!args?.readAttempt||window.fixtureHoldReadRetry&&args?.readAttempt)return undefined}if(ref==='chat.myTeamSupportStatus')return {teamHandling:window.fixtureTeamHandling?.[key]===true,hasCancellationStatus:window.fixtureHasCancellationStatus?.[key]===true};return window.fixtureLoading?undefined:window.fixtureAccount?(window.fixtureThreads?.[key]??[]):null}export function useQueries(queries){const [,refresh]=React.useState(0);React.useEffect(()=>{const cb=()=>refresh(x=>x+1);window.addEventListener('fixture-thread',cb);return()=>window.removeEventListener('fixture-thread',cb)},[]);return Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,query==='chat.myThread'||query==='chat.myTeamSupportStatus'?fixtureChatRead(query,args):query==='reviewInvitations.eligibility'?window.fixtureReviews?.[args.bookingId]:query==='rentalRequests.context'?(window.fixtureRentalActionFailure&&!args.refreshKey?Error('Fixture request check failure'):window.fixtureRentalActions?.[args.bookingId]):query==='rentalExtensions.state'?window.fixtureExtensionState?.[args.bookingId]:query==='rentalAdditionState.customerState'?window.fixtureAddition?.[args.bookingId]:query==='rentalDeliveryState.customerQuote'?window.fixtureDeliveryQuotes?.[args.bookingId]?.[args.id]??null:query==='cancellationRecovery.renterStatus'?(window.fixtureCancellationReadArgs=args,window.fixtureCancellationError&&(!args.readAttempt||args.readAttempt===window.fixtureRejectCancellationReadAttempt)?Error('Private cancellation query failure'):window.fixtureCancellation?.[args.bookingId]??null):query==='rentalSwapState.activeExchangeForRenter'?window.fixtureExchanges?.[args.bookingId]?.[args.id]??null:query==='activeExchangeConsent.offer'?window.fixtureExchangeSettlement?.[args.bookingId]?.[args.id]??null:query==='rentalPriceState.list'?window.fixturePriceRows?.[args.bookingId]:query==='rentalSwapState.customerProposal'?window.fixtureSwaps?.[args.bookingId]?.[args.id]??null:query==='rentalCreditOffers.get'?window.fixtureCredits?.[args.offerId]??null:undefined]))}export function usePaginatedQuery(){return {results:[],status:'Exhausted',loadMore:()=>{}}}export function useAction(ref){return async args=>{if(ref==='rentalDelivery.accept'){window.fixtureDeliveryPaymentAccepted=args;return {processing:true}}if(ref==='rentalPricePayments.accept'){window.fixtureAcceptedPrice=args;window.fixturePriceRows.rentalA[0].status='applied';window.dispatchEvent(new Event('fixture-thread'));return {applied:true}}if(ref==='rentalSwapPayments.accept'){window.fixtureAcceptedSwap=args;return {status:'refund_pending'}}return null}}export function useMutation(ref){return async args=>{window.fixtureMutation={ref,args};if(window.fixtureWait)await window.fixtureWait;if(ref==='chat.resumeGaffer'){const key=args.bookingId??'support';if(window.fixtureResumeReject)throw Error('Failed to fetch');if(window.fixtureHoldResume)await new Promise(resolve=>window.releaseFixtureResume=resolve);window.fixtureTeamHandling={...(window.fixtureTeamHandling??{}),[key]:false};window.dispatchEvent(new Event('fixture-thread'));return {ok:true}}if(ref==='chat.requestHuman')return {ok:true};if(ref==='rentalSwapState.acceptActiveExchangeEstimate'){window.fixtureExchangeAccepted=args;window.fixtureExchanges[args.bookingId][args.id].status='accepted';window.dispatchEvent(new Event('fixture-thread'));return {ok:true}}if(ref==='rentalAdditionState.acceptAdditionQuote'){window.fixtureAdditionAccepted=args;return {ok:true}}if(ref==='reviews.submitNative'){window.fixtureReviews[args.bookingId]={reviewed:true,reviewStatus:'pending',eligible:false,canCheck:false};window.dispatchEvent(new Event('fixture-thread'));return {ok:true,status:'pending'}}if(ref==='rentalRequests.requestAdditionReview'){const id='enquiry-'+args.requestId;const old=window.fixtureThreads[args.bookingId]?.some(message=>message._id===id);if(!old){window.fixtureThreads[args.bookingId]=[...(window.fixtureThreads[args.bookingId]??[]),{_id:id,sender:'renter',text:'Can I add this equipment to my rental?',meta:{kind:'equipment_addition_enquiry',gear:[{title:'Sony FX3',qty:1,start:args.lines[0].start,end:args.lines[0].end,imageSources:['/fixture-fx3.jpg']}],gearCount:1}}];window.dispatchEvent(new Event('fixture-thread'))}return {messageId:id}}if(ref==='chat.send'||ref==='chat.recordGafferUserMessage'){if(window.fixtureRejectSend)throw Error('Failed to fetch');const key=args.bookingId??'support';if(window.fixtureEarlyThread)return {messageId:'early-question',handledByHuman:false};window.fixtureThreads[key]=[...(window.fixtureThreads[key]??[]),{_id:'question-'+key,sender:'renter',text:args.text,clientRequestId:args.requestId},{_id:'answer-'+key,sender:'bot',text:'Here is the extension estimate.',gafferAnsweredRenterId:'question-'+key,meta:window.fixtureSendExtensionOffer?{extensionOffer:window.fixtureSendExtensionOffer}:undefined}];window.dispatchEvent(new Event('fixture-thread'));if(window.fixtureLoseStoredSend)throw Error('Failed to fetch');return {messageId:'question-'+key,handledByHuman:false}}return null}}`; break;
          case "@cvx/_generated/api": contents = `const refs=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});export const api=refs`; break;
          case "@/components/useLiveRecommendations": contents = `import React from 'react';export function useLiveRecommendations(args){const[retry,setRetry]=React.useState(0);if(args)window.fixtureLiveArgs=structuredClone(args);if(!window.fixtureRecommendationRetry)return window.fixtureLiveRecommendations??null;return retry?window.fixtureRecoveredRecommendations:{stockStatus:'refresh_required',groups:{},retry:()=>{window.fixtureRetriedStock=structuredClone(args);setRetry(retry+1)}}}`; break;
          case "@/lib/clientRequestId": contents = `export const createClientRequestId=()=> 'fixture-request-'+(window.fixtureRequestSequence=(window.fixtureRequestSequence??0)+1)`; break;
          case "@/lib/site": contents = `export const CONTACT_EMAIL='info@dbcinemarentals.com'`; break;
          case "@/components/EmailLink": contents = `${common}export function EmailLink({label,className,ariaLabel,subject}){return <a href={'mailto:info@dbcinemarentals.com'+(subject?'?subject='+encodeURIComponent(subject):'')} aria-label={ariaLabel} className={className}>{label}</a>}`; break;
          case "@/components/icons": contents = `${common}const Icon=()=>null;const IconSend=props=><svg {...props} viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.5'><path d='M4.5 11.5L20 4l-4.5 16-4-7zM11.5 13L20 4'/></svg>;const IconX=()=> <span aria-hidden='true'>×</span>;export const IconSliders=Icon,IconTrash=Icon,IconCheck=Icon,IconArrowRight=Icon,IconPin=Icon,IconTruck=Icon;export const IconStar=props=><svg viewBox="0 0 24 24" {...props}><path d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z" fill="currentColor"/></svg>;export {IconX,IconSend}`; break;
          case "@/components/account/AccountProvider": contents = `import React from 'react';export function useAccount(){const [,refresh]=React.useState(0);React.useEffect(()=>{const cb=()=>refresh(x=>x+1);window.addEventListener('fixture-account',cb);return()=>window.removeEventListener('fixture-account',cb)},[]);return window.fixtureAccount??({token:null,me:null})}`; break;
          case "@/components/cart/CartProvider": contents = `export const useCart=()=>({items:window.fixtureBasket??[],add(item){window.fixtureAddedItem=item},async addAsync(item,isCurrent){if(window.fixtureHoldBasketAdd)await new Promise(resolve=>window.releaseFixtureBasketAdd=resolve);if(isCurrent&&!isCurrent()){window.fixtureBasketScopeRejected=true;throw Error('The active chat changed');}window.fixtureAddedItem=item;window.fixtureBasket=[...(window.fixtureBasket??[]),item];return true},remove(){},async switchItemAsync(){}})`; break;
          case "@/components/chat/BotAvatar": contents = `${common}export function BotAvatar(){return <span aria-hidden='true'>G</span>}export function BotAvatarBadge(){return <span aria-hidden='true'>G</span>}`; break;
          case "@/components/GlowSlider": contents = `${common}export const GlowSlider=()=>null`; break;
          case "@/components/GafferCall": contents = `${common}export const GafferCall=()=>null`; break;
          case "@/components/gaffer/GafferSession": contents = `export const useGafferSession=()=>({state:location.search.includes('fixture-call')?'live':'idle',speaking:false,secs:0,dockOpen:false,setDockOpen(value){window.fixtureDockOpen=value}})`; break;
          case "@/components/rentals/HumanHandoffOffer": contents = `${common}export const HumanHandoffOffer=()=>null`; break;
          case "@/components/rentals/GafferDeliveryQuoteCard": contents = `${common}export const GafferDeliveryQuoteCard=({quote})=><section data-testid="widget-delivery-estimate" data-postcode={quote.postcode}><a href={'/checkout?deliveryPostcode='+quote.postcode.replaceAll(' ','')}>Continue at £{quote.oneWayTotal}</a></section>`; break;
          case "@/components/chat/useChatPresence": contents = `export function useChatPresence(){}`; break;
          case "@/components/chat/ChatCards": contents = `export function ChatCardShortcuts(){return null}export function DetailsUploadCard(){return null}export function SignupChatCard(){return null}`; break;
          case "@/components/account/GuestChatHandoff": contents = `export const GUEST_CHAT_HANDOFF_KEY='dbc_guest_chat_handoff_v1';export function persistGuestHandoff(){}export function GuestChatAutoConvert(){return null}export function GuestChatHandoff(){return null}`; break;
          case "@/components/chat/PwaPushCard": contents = `export function PwaPushCard(){return null}`; break;
          default: throw Error(`Unexpected fixture import ${args.path}`);
        }
        if (args.path === "convex/react") contents += ";export const useConvex=()=>({query:async()=>[]})";
        return { loader: "tsx", resolveDir: root, contents };
      });
    } }],
  });

  const css = (await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") })).css + "\n" + fs.readFileSync(path.join(root, "src/components/HomeGearSearch.module.css"), "utf8");
  const server = http.createServer((request, response) => {
    if (request.url === "/fixture.js") { response.setHeader("content-type", "application/javascript"); return response.end(fs.readFileSync(path.join(directory, "fixture.js"))); }
    if (request.url === "/fixture.css") { response.setHeader("content-type", "text/css"); return response.end(css + "\n" + fs.readFileSync(path.join(directory, "fixture.css"), "utf8")); }
    if (request.url === "/fixture-fx3.jpg") { response.setHeader("content-type", "image/jpeg"); return response.end(fs.readFileSync(path.join(root, "scripts/fixtures/listing-photos/sony-fx3-16-35mm-kit.jpg"))); }
    if (request.url === "/fixture-fx6.jpg") { response.setHeader("content-type", "image/jpeg"); return response.end(fs.readFileSync(path.join(root, "scripts/fixtures/listing-photos/sony-fx6-alternative.jpg"))); }
    response.setHeader("content-type", "text/html"); response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#111;color:white}.fixture-spacer{height:calc(56px + 72svh)}</style><div id="root"></div>'+(new URL(request.url,'http://127.0.0.1').pathname==='/auth'?'<script>window.fixtureAccount={token:"fixture-token",me:{_id:"fixture-account"}};window.fixtureThreads={support:[{_id:"support-1",sender:"bot",text:"Support conversation"}],rentalA:[{_id:"rental-1",sender:"bot",text:"Rental conversation"}]}</script>':'')+'<script src="/fixture.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let client, browser;
  try {
    if (!process.env.DBC_CDP_URL) {
      const profile = path.join(directory, "chrome");
      browser = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
      const portFile = path.join(profile, "DevToolsActivePort");
      for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await wait(100);
      if (!fs.existsSync(portFile)) throw Error("Temporary Chrome did not start");
      process.env.DBC_CDP_URL = `http://127.0.0.1:${global.__dbcLaunch0.port}`;
    }
    client = await connect("about:blank");
    await client.cmd("Page.enable");
    const origin = `http://127.0.0.1:${server.address().port}`;
    if (consentIntegration) {
      for (const width of [320,390]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:1});
        await client.cmd('Page.navigate',{url:origin});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="cookie-consent-container"]')&&!!document.querySelector('.launcher')`);i++)await wait(30);
        assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="cookie-consent-container"]')).display!=='none'`),true,'Fresh visitor sees the consent prompt');
        await client.evaluate(`document.querySelector('.launcher').click()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Message Gaffer"]')&&getComputedStyle(document.querySelector('[data-testid="cookie-consent-container"]')).display==='none'`);i++)await wait(30);
        assert(await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),r=input.getBoundingClientRect();return getComputedStyle(document.querySelector('[data-testid="cookie-consent-container"]')).display==='none'&&document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===input})()`),`Consent never obstructs the chat composer at ${width}px`);
        fs.writeFileSync(`/tmp/dbc-local-chat-consent-open-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[aria-label="Close chat"]').click()`);
        for(let i=0;i<100&&!await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="cookie-consent-container"]')).display!=='none'`);i++)await wait(30);
        assert(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="cookie-consent-container"]')).display!=='none'`),'Consent returns after the chat closes');
      }
      console.log('PASS real Gaffer widget and cookie prompt open/close integration at 320px and 390px.');return;
    }
    if (process.env.DBC_GAFFER_MALFORMED_DELIVERY_ONLY === "1") {
      for (const width of [320, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, mobile: width < 600, deviceScaleFactor: 1 });
        await client.cmd("Page.navigate", { url: origin });
        for (let i=0;i<100&&!await client.evaluate(`!!document.querySelector('.launcher')`);i++) await wait(30);
        await client.evaluate(`localStorage.removeItem('dbc_bot');window.fixtureBasket=[{listingId:'camera',start:'2035-11-20',end:'2035-11-21'}];window.fetch=async()=>({ok:true,json:async()=>({reply:'Here is your delivery estimate.',cards:[],deliveryQuote:{postcode:'SW1A 1AA',oneWayTotal:18,roundTripTotal:36,timedPricing:true,basketFingerprint:'broken',groups:[{start:'2035-11-20',end:'2035-11-21',oneWay:18,roundTrip:36}],items:[null]}})});window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'))`);
        for (let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Message Gaffer"]')`);i++) await wait(30);
        await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Can you deliver?');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[aria-label="Send message"]').click()})()`);
        for (let i=0;i<400&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-delivery-quote-card"]')`);i++) await wait(30);
        const result=await client.evaluate(`(()=>{const panel=document.querySelector('.chat-panel'),card=panel?.querySelector('[data-testid="gaffer-delivery-quote-card"]');return {text:panel?.innerText??'',card:card?.innerText??'',actions:card?.querySelectorAll('a,button').length??0,composer:!!panel?.querySelector('[aria-label="Message Gaffer"]'),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
        assert(result.composer&&!result.overflow, `Chat remains usable at ${width}px: ${JSON.stringify(result)}`);
        assert.match(result.text,/Can you deliver\?/);
        assert.match(result.card,/couldn.t load this delivery quote/i);
        assert.equal(result.actions,0,'Damaged quote has no payment or checkout action');
        assert.doesNotMatch(result.text,/Something went wrong|CHAT UNAVAILABLE/);
        if(width===320) fs.writeFileSync('/tmp/dbc-gaffer-malformed-delivery-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS malformed delivery quote preserves the Gaffer widget without an actionable price.'); return;
    }
    if (process.env.DBC_WIDGET_LAUNCHER_COLLISION_ONLY === "1") {
      for (const width of [320, 390, 768, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, mobile: width < 600, deviceScaleFactor: 1 });
        await client.cmd("Page.navigate", { url: `${origin}/?collision=${width}` });
        for (let i=0;i<100&&!await client.evaluate(`location.search==='?collision=${width}'&&!!document.querySelector('.launcher')`);i++) await wait(30);
        await client.evaluate(`(()=>{const main=document.createElement('main');main.id='main-content';const button=document.createElement('button');button.textContent='View details';button.dataset.collisionTarget='true';Object.assign(button.style,{position:'fixed',bottom:'12px',right:'12px',width:'180px',height:'48px'});main.append(button);document.body.append(main);window.dispatchEvent(new Event('resize'));})()`);
        const separated = `(()=>{const a=document.querySelector('.launcher').getBoundingClientRect(),b=document.querySelector('[data-collision-target]').getBoundingClientRect();return a.right<=b.left||a.left>=b.right||a.bottom<=b.top||a.top>=b.bottom})()`;
        for(let i=0;i<100&&!await client.evaluate(separated);i++) await wait(30);
        assert(await client.evaluate(separated), `The chat launcher must not cover an action at ${width}px`);
      }
      console.log("PASS Gaffer launcher avoids other page actions at phone, tablet and desktop widths.");
      return;
    }
    if (process.env.DBC_WIDGET_SUGGESTIONS_ONLY === "1") {
      for (const width of [320, 390, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, mobile: width < 600, deviceScaleFactor: 1 });
        await client.cmd("Page.navigate", { url: origin });
        for (let i = 0; i < 100 && !await client.evaluate(`!!document.querySelector('.launcher')`); i++) await wait(30);
        await client.evaluate(`localStorage.removeItem('dbc_bot');window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'))`);
        const group = '[role="group"][aria-label="Suggested replies"]';
        for (let i = 0; i < 100 && !await client.evaluate(`!!document.querySelector('${group}')`); i++) await wait(30);
        await wait(700);
        const geometry = await client.evaluate(`(()=>{const group=document.querySelector('${group}'),panel=document.querySelector('.chat-panel'),r=group.getBoundingClientRect(),p=panel.getBoundingClientRect();return {width:group.clientWidth,scrollWidth:group.scrollWidth,left:r.left,right:r.right,panelLeft:p.left,panelRight:p.right,buttons:[...group.querySelectorAll('button')].map(b=>{const r=b.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,height:r.height}})}})()`);
        assert(geometry.scrollWidth <= geometry.width + 1, JSON.stringify(geometry));
        assert(geometry.buttons.length >= 3 && geometry.buttons.every(b => b.left >= geometry.panelLeft && b.right <= geometry.panelRight && b.height >= (width < 600 ? 43 : 35)), JSON.stringify(geometry));
        if (width < 600) {
          assert(new Set(geometry.buttons.map(b => Math.round(b.top))).size > 1, "Phone suggestions wrap instead of clipping");
          assert(await client.evaluate(`document.querySelector('.chat-panel').getBoundingClientRect().height <= 521`), "New mobile conversations fit their content");
        }
        fs.writeFileSync(`/tmp/dbc-gaffer-suggestions-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data, "base64"));
        await client.evaluate(`document.querySelector('${group} button').click()`);
      }
      console.log("PASS Gaffer suggestions wrap and remain fully visible at 320, 390 and 1280px.");
      return;
    }
    if (process.env.DBC_WIDGET_CANCEL_DATES_ONLY === "1") {
      for (const width of [320, 390, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, mobile: width < 600, deviceScaleFactor: 1 });
        await client.cmd("Page.navigate", { url: `${origin}/auth` });
        for (let i = 0; i < 80 && !await client.evaluate(`!!window.fixtureThreads && !!document.querySelector('.launcher')`); i++) await wait(30);
        await client.evaluate(`window.fixtureThreads.rentalA=[{_id:'cancel-1',sender:'renter',text:'Please cancel',meta:{type:'rental_change_request',kind:'cancel',cancellationChoice:'credit'}}];
          window.fixtureRentalActions={rentalA:{start:Date.parse('2026-11-02T00:00:00Z'),end:Date.parse('2026-11-03T00:00:00Z')}};
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));`);
        const card = '[data-request-kind="cancel"]';
        for (let i = 0; i < 100 && !await client.evaluate(`!!document.querySelector('${card}')?.innerText.includes('2 Nov')`); i++) await wait(30);
        assert.match(await client.evaluate(`document.querySelector('${card}')?.innerText`), /Rental dates[\s\S]*2 Nov – 3 Nov/);
        assert(await client.evaluate(`(()=>{const card=document.querySelector('${card}');return card.scrollWidth<=card.clientWidth+1})()`));
        fs.writeFileSync(`/tmp/dbc-widget-cancel-dates-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`window.fixtureRentalActions={};window.dispatchEvent(new Event('fixture-thread'))`);
        for (let i = 0; i < 80 && await client.evaluate(`!!document.querySelector('${card}')?.innerText.includes('Rental dates')`); i++) await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('${card}')?.innerText.includes('Rental dates')`), false, "Missing ownership context must not retain old dates");
      }
      console.log("PASS cancellation dates in authenticated widget at 320, 390 and 1280; missing context clears dates.");
      return;
    }
    if (process.env.DBC_WIDGET_DELIVERY_CORRECTION_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:origin});
        const field='[aria-label="Message Gaffer"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`localStorage.removeItem('dbc_bot');window.fixtureDeliveryRequests=[];
          const fetchOriginal=window.fetch;
          window.fetch=(url,options)=>{
            if(url!=='/api/bot')return fetchOriginal(url,options);
            const text=JSON.parse(options.body).messages.at(-1).content;
            window.fixtureDeliveryRequests.push(text);
            const corrected=text.includes('EC1A');
            const postcode=corrected?'EC1A 1BB':'SW1A 1AA';
            return Promise.resolve({ok:true,json:async()=>({reply:'Delivery price preview for '+postcode,deliveryQuote:{postcode,oneWayTotal:corrected?28:18}})});
          };
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'));`);
        async function send(text, postcode) {
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('${field}')`);i++)await wait(30);
          await client.evaluate(`(()=>{const input=document.querySelector('${field}');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(text)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
          await client.evaluate(`document.querySelector('[aria-label="Send message"]').click()`);
          const target=`[data-testid="widget-delivery-estimate"][data-postcode="${postcode}"]`;
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('${target}')`);i++)await wait(30);
          assert(await client.evaluate(`!!document.querySelector('${target}')`));
        }
        await send('Delivery to SW1A 1AA','SW1A 1AA');
        await send('Actually use EC1A 1BB','EC1A 1BB');
        assert.deepEqual(await client.evaluate(`[...document.querySelectorAll('[data-testid="widget-delivery-estimate"]')].map(card=>card.dataset.postcode)`),
          ['EC1A 1BB'], 'Only the latest delivery estimate can still start checkout');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="widget-delivery-estimate"] a').getAttribute('href')`),'/checkout?deliveryPostcode=EC1A1BB');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="widget-delivery-estimate"]').innerText`),'Continue at £28');
        assert.equal(await client.evaluate(`window.fixtureDeliveryRequests.length`),2);
        assert.match(await client.evaluate(`document.querySelector('.chat-panel').innerText`),/SW1A 1AA/,'The prior conversation stays visible');
        await client.evaluate(`localStorage.removeItem('dbc_bot')`);
      }
      console.log('PASS guest delivery postcode correction replaces earlier checkout actions at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_READ_RECOVERY_ONLY === "1") {
      const {identifier}=await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`const schedule=window.setTimeout;window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?300:delay,...args)`});
      for (const [width,mode] of [[320,'error'],[1280,'stall']]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureThreadReadMode='${mode}';window.fixtureHoldReadRetry=true;window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        const retry=`[aria-label="Chat with Gaffer"] button`;
        for(let i=0;i<80&&!await client.evaluate(`[...document.querySelectorAll('${retry}')].some(button=>button.innerText==='Retry chat')`);i++)await wait(30);
        assert(await client.evaluate(`[...document.querySelectorAll('${retry}')].some(button=>button.innerText==='Retry chat')`));
        assert.equal(await client.evaluate(`document.querySelector('.chat-panel').innerText.includes('Rental conversation')`),false);
        assert.equal(await client.evaluate(`[...document.querySelectorAll('.chat-panel a')].find(link=>link.innerText==='Open full chat')?.getAttribute('href')`),'/account?rental=rentalA#chat');
        const field='[aria-label="Message Gaffer"]';
        await client.evaluate(`document.querySelector('${field}').focus();document.querySelector('${field}').select()`);
        await client.cmd('Input.insertText',{text:'Keep my draft'});
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-read-recovery-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`const target=[...document.querySelectorAll('${retry}')].find(button=>button.innerText==='Retry chat');target.focus();target.click()`);
        assert.equal(await client.evaluate(`document.activeElement?.textContent`),'Checking…');
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-disabled')`),'true');
        await client.evaluate(`window.fixtureHoldReadRetry=false;window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('.chat-panel').innerText.includes('Rental conversation')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('${field}').value`),'Keep my draft');
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message Gaffer');
        assert.deepEqual(await client.evaluate('window.fixtureReadArgs["chat.myThread"]'),{token:'fixture-token',bookingId:'rentalA',readAttempt:1});
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
      }
      await client.cmd("Page.removeScriptToEvaluateOnNewDocument",{identifier});
      console.log('PASS floating chat recovers from rejected and silent reads without losing drafts at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_DIALOG_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        const launcher='[aria-label="Contact us — chat with Gaffer"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${launcher}')`);i++)await wait(30);
        const key=async (name,code,modifiers=0)=>{
          await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:name,code:name,windowsVirtualKeyCode:code,modifiers,...(name==="Enter"?{text:"\r"}:{})});
          await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:name,code:name,windowsVirtualKeyCode:code,modifiers});
        };
        await client.evaluate(`document.querySelector('${launcher}').focus()`);
        await key('Enter',13);
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.getAttribute('aria-label')==='Close chat'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Close chat');
        await key('Tab',9,8);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message Gaffer');
        await key('Tab',9);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Close chat');
        await client.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true,cancelable:true}))`);
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat with Gaffer"]')`),true);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-dialog-focus-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await key('Escape',27);
        for(let i=0;i<80&&await client.evaluate(`!!document.querySelector('.chat-panel')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement===document.querySelector('${launcher}')`),true);
        await client.evaluate(`{const button=document.createElement('button');button.id='outer-chat';button.textContent='Open rental chat';document.body.append(button);button.focus();window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA',returnFocus:button}}))}`);
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.getAttribute('aria-label')==='Close chat'`);i++)await wait(30);
        await key('Escape',27);
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.id==='outer-chat'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.id`),'outer-chat');
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
      }
      console.log('PASS floating chat traps Tab in both directions, closes with Escape, and returns to the actual launcher at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_SAVED_REPLY_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureSavedReply='Saved reply '+('with rental information '.repeat(30))+'Finished before reopening.';window.fixtureThreads.rentalA=[{_id:'saved-answer',sender:'bot',text:window.fixtureSavedReply}];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        const saved='[data-message-id="saved-answer"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${saved}')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('${saved}').innerText`),/Finished before reopening/);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="gaffer-typing-caret"]')`),false);
        await client.evaluate(`document.querySelector('.chat-panel [aria-label="Close chat"]').click()`);
        for(let i=0;i<80&&await client.evaluate(`!!document.querySelector('.chat-panel')`);i++)await wait(30);
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${saved}')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('${saved}').innerText`),/Finished before reopening/);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="gaffer-typing-caret"]')`),false);
        const field='[aria-label="Message Gaffer"]';
        await client.evaluate(`document.querySelector('${field}').focus()`);
        await client.cmd('Input.insertText',{text:'Can I extend?'});
        await client.evaluate(`document.querySelector('[aria-label="Send message"]').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="answer-rentalA"] [data-testid="gaffer-typing-caret"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="answer-rentalA"] [data-testid="gaffer-typing-caret"]')`),true,'Only a fresh response to the pending question animates');
        for(let i=0;i<80&&await client.evaluate(`!!document.querySelector('[data-testid="gaffer-typing-caret"]')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="answer-rentalA"]').innerText`),/Here is the extension estimate/);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="gaffer-typing-caret"]')`),false);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-saved-reply-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS saved replies open immediately; new replies animate once at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_TIME_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Emulation.setTimezoneOverride",{timezoneId:'America/New_York'});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`{
          const at=Date.UTC(2030,5,10,22,58);
          const msg=(id,sender,at,text)=>({_id:id,sender,text,at});
          window.fixtureThreads.rentalA=[
            msg('staff-first','owner',at,'The camera is ready.'),
            msg('staff-later','owner',at+4*60000,'Your return time is saved.'),
            msg('renter-next','renter',at+9*60000,'Thanks, see you then.'),
            msg('bad-date','owner',1e50,'Older undated note.')
          ];
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="renter-next"] time')`);i++)await wait(30);
        const snapshot=await client.evaluate(`(()=>{const row=id=>document.querySelector('[data-message-id="'+id+'"]'),date=id=>row(id)?.querySelector('time');return {days:[...document.querySelectorAll('[data-testid="widget-chat-day"]')].map(e=>e.innerText),times:['staff-first','staff-later','renter-next'].map(id=>[date(id)?.innerText,date(id)?.dateTime,date(id)?.getAttribute('aria-label')]),nextHeading:!!row('staff-later')?.querySelector('[data-testid="gaffer-bubble-sender"]'),invalidTime:!!date('bad-date')}})()`);
        assert.deepEqual(snapshot.days,['10 June 2030','11 June 2030']);
        assert.deepEqual(snapshot.times,[
          ['23:58','2030-06-10T22:58:00.000Z','23:58 London time'],
          ['00:02','2030-06-10T23:02:00.000Z','00:02 London time'],
          ['00:07','2030-06-10T23:07:00.000Z','00:07 London time']
        ]);
        assert.equal(snapshot.nextHeading,true,'A new London day starts a new message group');
        assert.equal(snapshot.invalidTime,false);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-message-time-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS floating chat day and time follow London across midnight at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_GROUPS_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`{
          const now=Date.now();
          const msg=(id,sender,offset,text)=>({_id:id,sender,text,at:now+offset});
          window.fixtureThreads.rentalA=[
            msg('staff-first','owner',0,'We found the camera kit.'),
            msg('staff-next','owner',1000,'The lens comes in its own case.'),
            msg('staff-later','owner',600000,'The team is checking your request.'),
            msg('gaffer-first','bot',601000,'The return time is 5 pm.'),
            msg('gaffer-next','bot',602000,'Message us if that changes.')
          ];
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="gaffer-next"]')`);i++)await wait(30);
        const snapshot=await client.evaluate(`(()=>{const row=id=>document.querySelector('[data-message-id="'+id+'"]');return ['staff-first','staff-next','staff-later','gaffer-first','gaffer-next'].map(id=>({heading:row(id)?.querySelector('[data-testid="gaffer-bubble-sender"]')?.innerText,hidden:row(id)?.querySelector('.msg-left .sr-only')?.textContent,text:row(id)?.innerText,fit:row(id)?.scrollWidth===row(id)?.clientWidth}))})()`);
        assert.match(snapshot[0].heading,/DB Cinema team/);
        assert.equal(snapshot[1].heading,undefined);
        assert.equal(snapshot[1].hidden,'DB Cinema team');
        assert.match(snapshot[1].text,/The lens comes in its own case/);
        assert.match(snapshot[2].heading,/DB Cinema team/);
        assert.match(snapshot[3].heading,/Gaffer/);
        assert.equal(snapshot[4].heading,undefined);
        assert.equal(snapshot[4].hidden,'Gaffer');
        assert(snapshot.every(row=>row.fit),JSON.stringify(snapshot));
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-message-id="gaffer-next"]')?.innerText.includes('Message us if that changes.')`);i++)await wait(30);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-message-groups-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS floating chat groups consecutive staff and Gaffer text without losing sender attribution at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_HISTORY_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureThreads.rentalA=Array.from({length:100},(_,i)=>({_id:'message-'+i,sender:'owner',text:'Rental message '+i}));window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        const earlier='[data-testid="widget-earlier-messages"]';
        const scroller=`document.querySelector('${earlier}').closest('.overflow-y-auto')`;
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="message-99"]')&&!!document.querySelector('${earlier}')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('${earlier}').getAttribute('href')`),'/account?rental=rentalA#chat');
        assert(await client.evaluate(`(()=>{const el=${scroller};return el.scrollHeight-el.scrollTop-el.clientHeight<5})()`),'Opening the rental reaches the latest messages');
        await client.evaluate(`${scroller}.scrollTop=0`);await wait(160);
        const initialTop=await client.evaluate(`${scroller}.scrollTop`);
        await client.evaluate(`window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'new-reply',sender:'owner',text:'Here is the latest reply.'}];window.dispatchEvent(new Event('fixture-thread'))`);
        const latest=`[aria-label="Chat with Gaffer"] button`;
        for(let i=0;i<80&&!await client.evaluate(`[...document.querySelectorAll('${latest}')].some(button=>button.innerText.includes('See latest reply'))`);i++)await wait(30);
        assert.equal(await client.evaluate(`${scroller}.scrollTop`),initialTop);
        assert(await client.evaluate(`[...document.querySelectorAll('${latest}')].some(button=>button.innerText.includes('See latest reply'))`));
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-history-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`[...document.querySelectorAll('${latest}')].find(button=>button.innerText.includes('See latest reply')).click()`);
        for(let i=0;i<80&&!await client.evaluate(`(()=>{const el=${scroller};return el.scrollHeight-el.scrollTop-el.clientHeight<5})()`);i++)await wait(30);
        assert(await client.evaluate(`(()=>{const el=${scroller};return el.scrollHeight-el.scrollTop-el.clientHeight<5})()`));
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message Gaffer');
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
        await wait(170);
        // Delivery, image and verification cards can grow after the thread data has settled.
        await client.evaluate(`window.growLatest=()=>{const row=document.querySelector('[data-message-id="new-reply"]'),late=document.createElement('div');late.style.height='260px';late.textContent='Late-loading rental details';row.append(late)};window.growLatest()`);
        for(let i=0;i<80&&!await client.evaluate(`(()=>{const el=${scroller};return el.scrollHeight-el.scrollTop-el.clientHeight<5})()`);i++)await wait(30);
        assert(await client.evaluate(`(()=>{const el=${scroller};return el.scrollHeight-el.scrollTop-el.clientHeight<5})()`),'Late layout keeps the latest reply visible when pinned');
        await client.evaluate(`${scroller}.scrollTop=0`);await wait(100);
        await client.evaluate('window.growLatest()');await wait(150);
        assert.equal(await client.evaluate(`${scroller}.scrollTop`),0,'Late layout does not move a reader in earlier history');
      }
      console.log('PASS floating chat opens the latest rental messages, preserves older reading position, and provides an exact route to full history at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_VISUAL_VIEWPORT_ONLY === "1") {
      for (const [width,visibleHeight,offsetTop,dock] of [[320,385,0,false],[390,400,70,true],[768,460,0,false]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        const field='[aria-label="Message Gaffer"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${field}')`);i++)await wait(30);
        await client.evaluate(`{
          if(${dock})document.body.dataset.mobileBookingDock='true';
          const viewport=window.visualViewport;
          window.fixtureKeyboardViewport=(height,top,scale=1)=>{
            Object.defineProperties(viewport,{height:{configurable:true,value:height},offsetTop:{configurable:true,value:top},scale:{configurable:true,value:scale}});
            viewport.dispatchEvent(new Event('resize'));
          };
          const field=document.querySelector('${field}');
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(field,"");
          field.dispatchEvent(new Event('input',{bubbles:true}));
          field.focus({preventScroll:true});
        }`);
        await client.cmd("Input.insertText",{text:"Check two Sony FX3 kits for Friday."});
        await client.evaluate(`window.fixtureKeyboardViewport(${visibleHeight},${offsetTop})`);
        await wait(180);
        const fit=await client.evaluate(`(()=>{
          const panel=document.querySelector('.chat-panel'),field=document.querySelector('${field}'),send=panel.querySelector('[aria-label="Send message"]'),button=panel.querySelector('[aria-label="Close chat"]');
          const view={top:visualViewport.offsetTop,bottom:visualViewport.offsetTop+visualViewport.height};
          const inView=element=>{const box=element.getBoundingClientRect();return box.top>=view.top&&box.bottom<=view.bottom+1};
          const log=panel.querySelector('[data-message-id]')?.closest('.overflow-y-auto');
          return {panel:inView(panel),field:inView(field),send:inView(send),close:inView(button),log:log?.clientHeight??0,draft:field.value,width:document.documentElement.scrollWidth};
        })()`);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-keyboard-viewport-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(fit.panel&&fit.field&&fit.send&&fit.close&&fit.log>60&&fit.draft==="Check two Sony FX3 kits for Friday."&&fit.width===width,`Keyboard viewport keeps widget controls, draft and chat inside the visible area at ${width}px: ${JSON.stringify(fit)}`);
        await client.evaluate(`window.fixtureKeyboardViewport(${visibleHeight},${offsetTop},2)`);
        await wait(50);
        assert.equal(await client.evaluate(`document.querySelector('.chat-panel').hasAttribute('data-chat-keyboard')`),false,"Pinch zoom uses normal widget geometry");
        await client.evaluate(`window.fixtureKeyboardViewport(innerHeight,0)`);
        await wait(50);
        assert.equal(await client.evaluate(`document.querySelector('.chat-panel').hasAttribute('data-chat-keyboard')`),false,"Restored viewport clears keyboard-specific geometry");
      }
      console.log("PASS Gaffer widget preserves a usable conversation and composer through mobile keyboard viewport changes.");
      return;
    }
    if (process.env.DBC_WIDGET_COMPOSER_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Emulation.setTouchEmulationEnabled",{enabled:width<600,maxTouchPoints:width<600?2:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        const field='[aria-label="Message Gaffer"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${field}')`);i++)await wait(30);
        await client.evaluate(`document.querySelector('${field}').focus()`);
        await client.cmd("Input.insertText",{text:'Can I extend the FX3?'});
        const keyboard=async (modifiers=0)=>{
          await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13,modifiers});
          await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,modifiers});
        };
        await client.evaluate(`document.querySelector('${field}').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}))`);
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null,'IME confirmation cannot send');
        await keyboard(width<600?0:8);
        await client.cmd("Input.insertText",{text:'I can return it on Friday.'});
        assert.equal(await client.evaluate(`document.querySelector('${field}').value`),'Can I extend the FX3?\nI can return it on Friday.');
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
        for(let i=0;i<60&&!await client.evaluate(`(document.querySelector('[aria-label="Send message"]')?.getBoundingClientRect().height??0)>=43.99`);i++) await wait(30);
        const sizes=await client.evaluate(`(()=>{const input=document.querySelector('${field}'),send=document.querySelector('[aria-label="Send message"]');return {editor:input.getBoundingClientRect().height,send:send.getBoundingClientRect().height,scroll:document.querySelector('.chat-panel').scrollWidth,client:document.querySelector('.chat-panel').clientWidth}})()`);
        assert(sizes.editor>=43.99&&sizes.send>=43.99&&sizes.scroll===sizes.client,JSON.stringify(sizes));
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-composer-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        if(width<600) await client.evaluate(`document.querySelector('[aria-label="Send message"]').click()`);
        else await keyboard();
        for(let i=0;i<80&&!await client.evaluate('!!window.fixtureMutation');i++)await wait(30);
        assert.equal(await client.evaluate('window.fixtureMutation?.args.text'),'Can I extend the FX3?\nI can return it on Friday.');
        assert.equal(await client.evaluate('window.fixtureMutation?.args.bookingId'),'rentalA');
      }
      console.log('PASS floating chat multiline keyboard and touch send, IME safety and scoped draft at 320px and 1280px.');
      return;
    }
    if (actualBasket) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width:390, height:844, mobile:true, deviceScaleFactor:1 });
      await client.cmd("Page.navigate", { url:origin });
      for (let i=0;i<80&&!await client.evaluate("window.fixtureActualBasketReady");i++) await wait(30);
      assert.equal(await client.evaluate("window.fixtureActualBasketReady"), true, "The real guest basket provider hydrates");
      await client.evaluate(`(()=>{
        const camera={listingId:'sony-fx3',slug:'sony-fx3',title:'Sony FX3 camera',imageSources:['/fixture-fx3.jpg','/fixture-fx3-gallery.jpg'],start:'2030-01-03',end:'2030-01-04',pickupTime:'10:00',returnTime:'17:00',days:2,total:146,perDay:73,deposit:20};
        window.fixtureLiveRecommendations={groups:{'0':{ready:true,preferred:{...camera,bookable:true,automaticEligible:true,requestCompatible:true,available:true},options:[]}},basket:[]};
        const original=window.fetch;
        window.fetch=(url,options)=>url==='/api/bot'?Promise.resolve({ok:true,json:async()=>({reply:'Here is your camera quote.',cards:[{kind:'add',item:camera}]})}):original(url,options);
        window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'));
      })()`);
      const field='[aria-label="Message Gaffer"]';
      for (let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${field}')`);i++) await wait(30);
      await client.evaluate(`(()=>{const input=document.querySelector('${field}');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Is the FX3 free 3–4 January 2030?');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await client.evaluate(`document.querySelector('[aria-label="Send message"]').click()`);
      const add='[data-testid="gaffer-recommendation-primary-action"]';
      for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${add}')&&!document.querySelector('${add}').disabled`);i++) await wait(30);
      const request=await client.evaluate("window.fixtureLiveArgs.groups[0]");
      assert.deepEqual([request.listingId,request.start,request.end,request.pickupTime,request.returnTime],["sony-fx3",Date.parse("2030-01-03"),Date.parse("2030-01-04"),"10:00","17:00"]);
      await client.evaluate(`(()=>{const button=document.querySelector('${add}');button.click();button.click();})()`);
      for(let i=0;i<80&&!await client.evaluate("window.fixtureActualBasket?.length===1&&!!localStorage.getItem('dbc_cart_v1')");i++) await wait(30);
      function assertLine(lines) {
        assert.equal(lines.length, 1, "The guest basket contains exactly one selected camera");
        const [item] = lines;
        assert.deepEqual([item.listingId,item.start,item.end,item.total],["sony-fx3","2030-01-03","2030-01-04",146]);
        assert.equal(item.pickupTime,undefined,"New basket lines ask for pickup time in checkout");
        assert.equal(item.returnTime,undefined,"New basket lines ask for return time in checkout");
        assert.deepEqual(item.imageSources,["/fixture-fx3.jpg","/fixture-fx3-gallery.jpg"]);
      }
      assertLine(await client.evaluate("window.fixtureActualBasket"));
      await client.cmd('Page.reload');
      for(let i=0;i<80&&!await client.evaluate("window.fixtureActualBasketReady&&window.fixtureActualBasket?.length===1");i++) await wait(30);
      assertLine(await client.evaluate("window.fixtureActualBasket"));
      console.log("PASS guest Gaffer recommendation and actual CartProvider retain one exact dated line after a reload.");
      return;
    }
    if (process.env.DBC_WIDGET_EXACT_PERIOD_ONLY === "1") {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width:390, height:844, mobile:true, deviceScaleFactor:1 });
      await client.cmd("Page.navigate", { url:origin });
      for (let i=0;i<80&&!await client.evaluate("!!document.querySelector('.launcher')");i++) await wait(30);
      await client.evaluate(`(()=>{
        const camera={listingId:'sony-fx3',slug:'sony-fx3',title:'Sony FX3 camera',imageSources:['/fixture-fx3.jpg'],start:'2030-01-03',end:'2030-01-04',pickupTime:'10:00',returnTime:'17:00',days:2,total:146};
        const lens={...camera,listingId:'lens-fixture',title:'Matched lens'};
        window.fixtureLiveRecommendations={groups:{'0':{ready:true,preferred:{...camera,bookable:true,automaticEligible:true,requestCompatible:true,available:true},options:[]}},basket:[]};
        window.fetch=async()=>({ok:true,json:async()=>({reply:'Here is your camera quote.',cards:[{kind:'add',item:camera}]})});
        window.fixtureNewBasketLine={...lens,start:'2030-02-01',end:'2030-02-02'};
        window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'));
      })()`);
      const field='[aria-label="Message Gaffer"]';
      for (let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${field}')`);i++) await wait(30);
      await client.evaluate(`(()=>{const input=document.querySelector('${field}');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Is the FX3 free 3–4 January 2030?');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await client.evaluate(`document.querySelector('[aria-label="Send message"]').click()`);
      for (let i=0;i<80&&!await client.evaluate("!!window.fixtureLiveArgs");i++) await wait(30);
      await client.evaluate(`window.fixtureBasket=[window.fixtureNewBasketLine];window.dispatchEvent(new Event('fixture-thread'))`);
      for (let i=0;i<80&&!await client.evaluate("window.fixtureLiveArgs?.basket?.length===1");i++) await wait(30);
      const query=await client.evaluate("window.fixtureLiveArgs");
      assert.equal(query.basket[0].start,Date.parse("2030-02-01"));
      assert.equal(query.groups[0].start,Date.parse("2030-01-03"),"An unrelated basket date cannot silently move the selected quote");
      assert.equal(query.groups[0].end,Date.parse("2030-01-04"));
      await client.evaluate(`document.querySelector('[data-testid="gaffer-recommendation-primary-action"]').click()`);
      assert.equal(await client.evaluate("window.fixtureAddedItem.start"),"2030-01-03");
      console.log("PASS storefront exact recommendation stays on the quoted date when another basket item arrives.");
      return;
    }
    if (process.env.DBC_WIDGET_STOCK_RETRY_ONLY === "1") {
      for (const width of [320, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, mobile: width < 600, deviceScaleFactor: 1 });
        await client.cmd("Storage.clearDataForOrigin", { origin, storageTypes: "local_storage" });
        await client.cmd("Page.navigate", { url: origin });
        for (let i=0;i<80&&!await client.evaluate("!!document.querySelector('.launcher')");i++) await wait(30);
        await client.evaluate(`(()=>{
          const item={listingId:'sony-fx3',slug:'sony-fx3',title:'Sony FX3 camera',imageSources:['/fixture-fx3.jpg','/fixture-fx3-gallery.jpg'],start:'2030-01-03',end:'2030-01-04',pickupTime:'10:00',returnTime:'17:00',days:2,total:999};
          window.fixtureRecommendationRetry=true;window.fixtureProviderCalls=0;
          window.fixtureRecoveredRecommendations={groups:{'0':{ready:true,preferred:{...item,total:146,bookable:true,automaticEligible:true,requestCompatible:true,available:true},options:[]}},basket:[]};
          window.fetch=async()=>{window.fixtureProviderCalls++;return {ok:true,json:async()=>({reply:'Here is your camera quote.',cards:[{kind:'add',item}]})}};
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'));
        })()`);
        const field='[aria-label="Message Gaffer"]';
        for (let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${field}')`);i++) await wait(30);
        await client.evaluate(`(()=>{const input=document.querySelector('${field}');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Is the FX3 free for my dates?');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await client.evaluate(`document.querySelector('[aria-label="Send message"]').click()`);
        const card='[data-testid="gaffer-recommendation-card"]';
        for (let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${card}')`);i++) await wait(30);
        assert.doesNotMatch(await client.evaluate(`document.querySelector('${card}').innerText`),/£999/,"An unconfirmed quote cannot present its stale total");
        const retry='[data-testid="gaffer-retry-stock"]';
        await client.evaluate(`document.querySelector('${retry}').click()`);
        for (let i=0;i<80&&!await client.evaluate(`document.querySelector('${card}')?.innerText.includes('£146.00')`);i++) await wait(30);
        const result=await client.evaluate(`({args:window.fixtureRetriedStock,providerCalls:window.fixtureProviderCalls,text:document.querySelector('${card}').innerText,enabled:!document.querySelector('[data-testid="gaffer-recommendation-primary-action"]').disabled})`);
        assert.deepEqual(result.args.groups.map(({listingId,start,end,pickupTime,returnTime})=>({listingId,start,end,pickupTime,returnTime})),[{listingId:'sony-fx3',start:Date.parse('2030-01-03'),end:Date.parse('2030-01-04'),pickupTime:'10:00',returnTime:'17:00'}]);
        assert.equal(result.providerCalls,1);
        assert.match(result.text,/£146\.00/);
        assert.equal(result.enabled,true);
        await wait(500);
        fs.writeFileSync(`/tmp/dbc-gaffer-stock-retry-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`window.fixtureHoldBasketAdd=${width === 320};document.querySelector('[data-testid="gaffer-recommendation-primary-action"]').click()`);
        if (width === 320) {
          await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'other-rental'}}))`);
          await client.evaluate("window.releaseFixtureBasketAdd()");
          for(let i=0;i<80&&!await client.evaluate("!!window.fixtureBasketScopeRejected||!!window.fixtureAddedItem");i++) await wait(30);
          assert.equal(await client.evaluate("window.fixtureBasketScopeRejected"),true,"A queued add stops if the renter changes conversations before the basket write");
          assert.equal(await client.evaluate("window.fixtureAddedItem"),undefined);
          continue;
        }
        const line = await client.evaluate("window.fixtureAddedItem");
        assert.deepEqual(line.imageSources, ["/fixture-fx3.jpg", "/fixture-fx3-gallery.jpg"], "The basket keeps the same ordered listing gallery as the quote");
        assert.equal(line.heroImage, "/fixture-fx3.jpg");
        assert.deepEqual([line.listingId, line.start, line.end, line.pickupTime, line.returnTime, line.total], ["sony-fx3", "2030-01-03", "2030-01-04", "10:00", "17:00", 146]);
      }
      console.log("PASS storefront stock retry keeps the original listing, dates and clocks without sending a second question.");
      return;
    }
    if (process.env.DBC_WIDGET_RETIRED_RECOMMENDATION_ONLY === "1" || process.env.DBC_WIDGET_MINIMUM_REFRESH_ONLY === "1") {
      const minimum = process.env.DBC_WIDGET_MINIMUM_REFRESH_ONLY === "1";
      for (const width of [320, 768, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, mobile: width < 600, deviceScaleFactor: 1 });
        await client.cmd("Storage.clearDataForOrigin", { origin, storageTypes: "local_storage" });
        await client.cmd("Page.navigate", { url: origin });
        for (let i = 0; i < 80 && !await client.evaluate("!!document.querySelector('.launcher')"); i++) await wait(30);
        await client.evaluate(`(()=>{
          const item={listingId:'sony-fx3',slug:'sony-fx3',title:'Sony FX3 camera',imageSources:['/fixture-fx3.jpg'],start:'2030-01-01',end:'2030-01-02',days:2,total:999,pricing:{daily:333}};
          const alternative={...item,_id:'sony-fx6',listingId:'sony-fx6',slug:'sony-fx6',title:'Sony FX6 camera',imageSources:['/fixture-fx6.jpg'],total:146,automaticEligible:true,requestCompatible:true,bookable:true,available:true};
          window.fixtureLiveRecommendations={groups:{'0':{ready:true,preferred:{...item,bookable:${minimum},automaticEligible:${minimum},minimumRentalDays:${minimum?3:1},requestCompatible:true,available:false},options:[alternative]}},basket:[]};
          window.fetch=async()=>({ok:true,json:async()=>({reply:'Here is the gear I found.',cards:[{kind:'add',item}]})});
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'));
        })()`);
        const field = '[aria-label="Message Gaffer"]';
        for (let i = 0; i < 80 && !await client.evaluate(`!!document.querySelector('${field}')`); i++) await wait(30);
        await client.evaluate(`(()=>{const input=document.querySelector('${field}');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Which camera works for this shoot?');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await client.evaluate(`document.querySelector('[aria-label="Send message"]').click()`);
        for (let i = 0; i < 80 && !await client.evaluate(`document.querySelectorAll('[data-testid="gaffer-recommendation-card"]').length===2`); i++) await wait(30);
        for (let i = 0; i < 80 && !await client.evaluate(`(() => {const images=[...document.querySelectorAll('[data-testid="gaffer-recommendation-card"] img')];images.forEach(img=>img.loading='eager');return images.length===2&&images.every(img=>img.naturalWidth>0)})()`); i++) await wait(30);
        const details = await client.evaluate(`[...document.querySelectorAll('[data-testid="gaffer-recommendation-card"]')].map(card=>({text:card.innerText,actions:card.querySelectorAll('[data-testid="gaffer-recommendation-primary-action"]:not(:disabled)').length,links:card.querySelectorAll('a[href^="/gear/"]').length,photo:card.querySelector('img')?.naturalWidth,fit:card.scrollWidth<=card.clientWidth+1}))`);
        assert.equal(details.length, 2);
        assert.match(details[0].text, minimum ? /3-day minimum/ : /Listing unavailable/);
        assert.doesNotMatch(details[0].text, minimum ? /£999|equipment total|Add request/ : /£999|£333|Add request/);
        assert.equal(details[0].actions, 0);
        assert.equal(details[0].links, minimum ? 3 : 0);
        if (minimum) assert.match(details[0].text, /Choose rental dates/);
        assert.match(details[1].text, /£146\.00/);
        assert.equal(details[1].actions, 1);
        assert.equal(details[1].links, 2);
        assert(details.every(card => card.photo > 0 && card.fit), JSON.stringify(details));
        fs.writeFileSync(`/tmp/dbc-gaffer-${minimum?"minimum-refresh":"retired-recommendation"}-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      }
      console.log(`PASS ${minimum ? "minimum rental change" : "retired recommendation"} hides invalid totals and request actions while a checked alternative keeps its own photo and price.`);
      return;
    }
    if (process.env.DBC_WIDGET_GUEST_HTTP_RETRY_ONLY === "1") {
      const field = '[aria-label="Message Gaffer"]';
      const send = '[aria-label="Send message"]';
      const failure = '[data-testid="gaffer-send-error"]';
      const question = "Which camera should I hire for a concert?";
      for (const width of [320, 768, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, mobile: width < 600, deviceScaleFactor: 1 });
        await client.cmd("Storage.clearDataForOrigin", { origin, storageTypes: "local_storage" });
        await client.cmd("Page.navigate", { url: origin });
        for (let i = 0; i < 80 && !await client.evaluate("!!document.querySelector('.launcher')"); i++) await wait(30);
        await client.evaluate(`window.fixtureGuestRequests=[];
          window.fetch=async (_url, init)=>{
            window.fixtureGuestRequests.push(JSON.parse(init.body).messages);
            const attempt=window.fixtureGuestRequests.length;
            return {ok:attempt===3,status:attempt===1?429:attempt===2?503:200,json:async()=>({
              reply:attempt===1?'Synthetic rate limit':attempt===2?'Synthetic provider fallback':'The Sony FX3 suits that shoot.',
              suggestions:attempt<3?['Try again']:[],cards:[]})};
          };
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'));`);
        for (let i = 0; i < 80 && !await client.evaluate(`!!document.querySelector(${JSON.stringify(field)})`); i++) await wait(30);
        await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(field)});
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(question)});
          input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        for (const [copy, contact] of [[/sending messages too quickly/i, false], [/couldn’t load a reply/i, true]]) {
          await client.evaluate(`document.querySelector(${JSON.stringify(send)})?.click()`);
          for (let i = 0; i < 80 && !await client.evaluate(`!!document.querySelector(${JSON.stringify(failure)})`); i++) await wait(30);
          const error = await client.evaluate(`(()=>{const alert=document.querySelector(${JSON.stringify(failure)});return {text:alert?.innerText,draft:document.querySelector(${JSON.stringify(field)})?.value,href:alert?.querySelector('a')?.getAttribute('href'),panel:document.querySelector('.chat-panel').innerText}})()`);
          assert.equal(error.draft, question, "Guest provider errors leave the original question editable");
          assert.match(error.text, copy);
          assert.doesNotMatch(error.panel, /Synthetic|Try again/);
          assert.equal(error.href, contact ? "/contact" : undefined);
          if (contact) {
            await wait(400);
            const bounds = await client.evaluate(`document.querySelector(${JSON.stringify(failure)}).querySelector('a').getBoundingClientRect().toJSON()`);
            assert(bounds.height >= 43.99 && bounds.left >= 0 && bounds.right <= width, JSON.stringify(bounds));
            fs.writeFileSync(`/tmp/dbc-gaffer-guest-recovery-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
          }
        }
        await client.evaluate(`document.querySelector(${JSON.stringify(send)})?.click()`);
        for (let i = 0; i < 80 && !await client.evaluate("document.querySelector('.chat-panel').textContent.includes('The Sony FX3 suits that shoot.')"); i++) await wait(30);
        assert.deepEqual(await client.evaluate("window.fixtureGuestRequests"), Array.from({ length: 3 }, () => [{ role: "user", content: question }]));
        assert.equal(await client.evaluate(`document.querySelector('.chat-panel').textContent.split(${JSON.stringify(question)}).length-1`), 1);
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(failure)})`), false);
      }
      console.log("PASS guest Gaffer server-error recovery retains the exact question, contact route and clean transcript at 320px, 768px and 1280px.");
      return;
    }
    if (process.env.DBC_WIDGET_SEND_TIMEOUT_ONLY === "1") {
      const field='[aria-label="Message Gaffer"]', send='.chat-panel button[aria-label="Send message"]';
      const setDraft=text=>client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(field)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(text)});input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`const schedule=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>schedule(fn,ms===45000?100:ms,...args);window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(field)})`);i++)await wait(30);
        await setDraft('My request before the stalled send');
        await client.evaluate(`window.fixtureWait=new Promise(resolve=>window.releaseStalledSend=resolve);document.querySelector(${JSON.stringify(send)}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector(${JSON.stringify(field)})?.value==='My request before the stalled send'`);i++)await wait(30);
        const original=await client.evaluate('window.fixtureMutation.args');
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(field)})?.value`),original.text);
        assert.match(await client.evaluate(`document.querySelector('.chat-panel').textContent`),/couldn’t confirm your question was saved/i);
        await client.evaluate(`window.fixtureWait=null;window.fixtureEarlyThread=true;document.querySelector(${JSON.stringify(send)}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-delayed-reply"]')`);i++)await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureMutation.args'),original,'A timed-out send keeps the same idempotency key');
        assert.match(await client.evaluate(`document.querySelector('[data-testid="gaffer-delayed-reply"]')?.innerText??''`),/Your message is saved/);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(field)})?.value`),'','A saved question stays out of the composer');
        await setDraft('A distinct follow-up draft');
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(send)})?.disabled`),false);
        await client.evaluate(`window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'early-question',sender:'renter',text:'My request before the stalled send',clientRequestId:${JSON.stringify(original.requestId)}},{_id:'late-answer',sender:'bot',text:'The late answer arrived.',gafferAnsweredRenterId:'early-question'}];window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&await client.evaluate(`!!document.querySelector('[data-testid="gaffer-delayed-reply"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`Boolean(document.querySelector('[data-testid="gaffer-delayed-reply"]'))`),false,'The matching late answer clears the waiting notice');
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(field)})?.value`),'A distinct follow-up draft','Late recovery does not erase the next draft');
      }
      await client.cmd("Page.navigate",{url:origin});
      for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('.launcher')`);i++)await wait(30);
      await client.evaluate(`const schedule=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>schedule(fn,ms===45000?100:ms,...args);window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'));window.fetch=()=>new Promise(resolve=>window.releaseGuestReply=resolve)`);
      for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(field)})`);i++)await wait(30);
      await setDraft('Guest question that should remain editable');
      await client.evaluate(`document.querySelector(${JSON.stringify(send)}).click()`);
      for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-send-error"]')`);i++)await wait(30);
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(field)})?.value`),'Guest question that should remain editable');
      await client.evaluate(`window.releaseGuestReply({ok:true,json:async()=>({reply:'Stale response',cards:[]})});window.fetch=async()=>({ok:true,json:async()=>({reply:'Fresh response',cards:[]})});document.querySelector(${JSON.stringify(send)}).click()`);
      for(let i=0;i<80&&!await client.evaluate(`document.querySelector('.chat-panel').textContent.includes('Fresh response')`);i++)await wait(30);
      const finalCopy=await client.evaluate(`document.querySelector('.chat-panel').textContent`);
      assert.doesNotMatch(finalCopy,/Stale response/);
      assert.equal(finalCopy.split('Guest question that should remain editable').length-1,1,'Retry displays the guest question once');
      console.log('PASS stalled widget send preserves the exact retry, a delayed answer unlocks messaging, and late answers clear status without erasing a draft.');
      return;
    }
    if (process.env.DBC_WIDGET_ATTACHMENT_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`{
          const fetchPhoto=window.fetch;
          window.fixtureAttachmentRequests=[];window.fixtureDownloadNames=[];
          HTMLAnchorElement.prototype.click=function(){window.fixtureDownloadNames.push(this.download)};
          window.fetch=async (url,options)=>{
            const target=new URL(url,location.href);
            if(target.pathname!=='/chat-attachment')return fetchPhoto(url,options);
            window.fixtureAttachmentRequests.push({path:target.pathname,query:Object.fromEntries(target.searchParams),method:options.method,authorization:options.headers.Authorization});
            if(target.searchParams.has('download'))return new Response(new Blob(['rental notes'],{type:'text/plain'}));
            if(target.searchParams.get('preview')==='foreign_image')return new Response(null,{status:404});
            return fetchPhoto('/fixture-fx3.jpg');
          };
          const attachment=(id,sender,attachmentId,name,contentType)=>({_id:id,sender,text:'Attachment: '+name,meta:{kind:'attachment',attachmentId,name,contentType}});
          window.fixtureThreads.rentalA=[
            attachment('foreign-row','owner','foreign_image','foreign.jpg','image/jpeg'),
            attachment('generated-row','bot','generated_image','fabricated.jpg','image/jpeg'),
            attachment('file-row','renter','own_text','rental-notes.txt','text/plain'),
            attachment('current-row','owner','owned_image','packing-photo.jpg','image/jpeg')
          ];
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        const photo='[data-testid="chat-attachment-owned_image"]';
        const documentCard='[data-testid="chat-attachment-own_text"]';
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('${photo} img')?.naturalWidth>0`);i++)await wait(30);
        const snapshot=await client.evaluate(`(()=>{const photo=document.querySelector('${photo}'),file=document.querySelector('${documentCard}'),foreign=document.querySelector('[data-testid="chat-attachment-foreign_image"]');return {photo:photo?.innerText,width:photo?.querySelector('img')?.getBoundingClientRect().width,file:file?.innerText,denied:foreign?.innerText,deniedButtons:foreign?.querySelectorAll('button').length,fabricated:!!document.querySelector('[data-testid="chat-attachment-generated_image"]'),requests:window.fixtureAttachmentRequests,download:window.fixtureDownloadNames}})()`);
        assert.match(snapshot.photo,/packing-photo.jpg[\s\S]*Download image/);
        assert(snapshot.width>0&&snapshot.width<width);
        assert.match(snapshot.file,/rental-notes.txt[\s\S]*Download file/);
        assert.match(snapshot.denied,/no longer available/);
        assert.equal(snapshot.deniedButtons,0);
        assert.equal(snapshot.fabricated,false);
        assert.deepEqual(snapshot.download,[]);
        assert.equal(snapshot.requests.length,2);
        assert(snapshot.requests.every(request=>request.path==='/chat-attachment'&&request.query.bookingId==='rentalA'&&!request.query.admin&&request.method==='POST'&&request.authorization==='Bearer fixture-token'),JSON.stringify(snapshot.requests));
        await client.evaluate(`document.querySelector('${photo}').scrollIntoView({block:'end'})`);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-attachment-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('${documentCard} button').click()`);
        for(let i=0;i<80&&!await client.evaluate('window.fixtureDownloadNames.length>0');i++)await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureDownloadNames'),['rental-notes.txt']);
      }
      console.log('PASS floating chat opens authorized booking images and downloads explicit renter files at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_CHECKOUT_KIT_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`{
          const now=Date.now();
          const items=[{title:'Sony FX3',imageSources:['/fixture-fx3.jpg']},{title:'Sony FX6',imageSources:['/fixture-fx6.jpg']}];
          const create=(id,path,expiresAt,sender='owner')=>({_id:id,sender,text:'Here is your kit.',checkoutCartServerNow:now,meta:{kind:'checkout_cart',path,expiresAt,items,total:125}});
          window.fixtureThreads.rentalA=[
            create('expired-kit','/cart/quote/'+'e'.repeat(43),now-1000),
            create('untrusted-kit','/cart/quote/'+'u'.repeat(43),now+30000,'renter'),
            create('foreign-path','/admin',now+30000,'bot'),
            create('duplicate-kit','/cart/quote/'+'a'.repeat(43),now+30000,'bot'),
            create('current-kit','/cart/quote/'+'a'.repeat(43),now+30000)
          ];
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        const button='[data-testid="customer-checkout-cart-link"]';
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('${button}')?.getBoundingClientRect().height??0)>=43.99&&document.querySelector('[data-message-id="current-kit"] img')?.naturalWidth>0`);i++)await wait(30);
        const snapshot=await client.evaluate(`(()=>{const action=document.querySelector('${button}'),row=action?.closest('[data-message-id]'),expired=document.querySelector('[data-message-id="expired-kit"]');return {id:row?.dataset.messageId,text:row?.innerText,href:action?.getAttribute('href'),count:document.querySelectorAll('${button}').length,duplicates:document.querySelectorAll('[data-message-id="duplicate-kit"]').length,expired:expired?.innerText,photos:[...row?.querySelectorAll('img')??[]].map(img=>img.naturalWidth),restricted:!!document.querySelector('[data-message-id="foreign-path"] a,[data-message-id="untrusted-kit"] a')}})()`);
        assert.equal(snapshot.id,'current-kit');
        assert.equal(snapshot.count,1);
        assert.equal(snapshot.duplicates,0);
        assert.equal(snapshot.href,'/cart/quote/'+'a'.repeat(43));
        assert.match(snapshot.text,/Sony FX3[\s\S]*Sony FX6[\s\S]*£125\.00/);
        assert.match(snapshot.expired,/Kit link expired/);
        assert.equal(snapshot.restricted,false);
        assert(snapshot.photos.length===2&&snapshot.photos.every(width=>width>0),JSON.stringify(snapshot));
        await client.evaluate(`document.querySelector('${button}').scrollIntoView({block:'end'})`);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-checkout-kit-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[data-message-id="expired-kit"] button').click()`);
        assert.equal(await client.evaluate(`document.activeElement?.tagName`),'TEXTAREA');
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
      }
      console.log('PASS floating chat shared kit renders listing photos and one signed-format link with a focusable expired-link recovery at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_DELIVERY_OUTCOME_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`{
          const update=(id,kind,deliveryOutcome)=>({_id:id,sender:'system',text:'Receipt history',meta:{kind,deliveryOutcome}});
          window.fixtureThreads.rentalA=[update('old-delivery','delivery_paid',undefined),update('declined-delivery','delivery_quote_declined',{status:'declined'}),update('prior-delivery','delivery_paid',{status:'historical_receipt',receiptId:'fixture-prior-receipt',legs:'round_trip',amountPence:3000,creditAppliedPence:0,cardPaidPence:3000}),update('current-delivery','delivery_paid',{status:'confirmed',receiptId:'fixture-current-receipt',legs:'one_way',amountPence:2500,creditAppliedPence:1000,cardPaidPence:1500}),update('invalid-delivery','delivery_paid',{status:'historical_receipt',legs:'unknown',amountPence:2500,creditAppliedPence:1000,cardPaidPence:1500}),update('unbalanced-delivery','delivery_paid',{status:'confirmed',receiptId:'fixture-invalid-receipt',legs:'collection_only',amountPence:2500,creditAppliedPence:1000,cardPaidPence:2000}),update('credit-delivery','delivery_paid',{status:'confirmed',legs:'collection_only',amountPence:2500,creditAppliedPence:2500,cardPaidPence:0})];
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelectorAll('[data-testid="rental-delivery-outcome"]').length===5`);i++)await wait(30);
        const snapshot=await client.evaluate(`(()=>{const row=id=>document.querySelector('[data-message-id="'+id+'"]'),paid=row('current-delivery'),prior=row('prior-delivery');return {paid:paid?.innerText,prior:prior?.innerText,declined:row('declined-delivery')?.innerText,past:row('old-delivery')?.innerText,buttons:paid?.querySelectorAll('button,a').length+prior?.querySelectorAll('button,a').length,fit:paid?.scrollWidth===paid?.clientWidth&&prior.scrollWidth===prior.clientWidth}})()`);
        assert.match(snapshot.paid,/One-way delivery confirmed[\s\S]*Trafalgar Square[\s\S]*£25\.00/);
        assert.match(snapshot.paid,/Account credit used £10\.00[\s\S]*Paid by card £15\.00/);
        assert.match(snapshot.prior,/Delivery and collection receipt[\s\S]*Earlier payment[\s\S]*Paid by card £30\.00/);
        assert.doesNotMatch(snapshot.prior,/confirmed|Trafalgar Square/);
        assert.match(snapshot.declined,/Delivery quote declined[\s\S]*made no changes/);
        assert.match(snapshot.past,/Past delivery update/);
        const outcomeText = id => client.evaluate(`document.querySelector('[data-message-id="${id}"]').innerText`);
        assert.match(await outcomeText('invalid-delivery'),/Past delivery update/);
        assert.doesNotMatch(await outcomeText('unbalanced-delivery'),/Paid by card|Account credit used/);
        assert.match(await outcomeText('credit-delivery'),/Return collection confirmed[\s\S]*Delivery total[\s\S]*Account credit used £25\.00/);
        assert.doesNotMatch(await outcomeText('credit-delivery'),/Paid by card/);
        assert.equal(snapshot.buttons,2);
        assert.match(snapshot.paid,/Download receipt/);
        assert.match(snapshot.prior,/Download receipt/);
        assert.doesNotMatch(await outcomeText('unbalanced-delivery'),/Download receipt/);
        assert(snapshot.fit,JSON.stringify(snapshot));
        await client.evaluate(`document.querySelector('[data-message-id="current-delivery"]').scrollIntoView({block:'end'})`);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-delivery-outcome-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
      }
      console.log('PASS floating chat shares current delivery outcome without reopening payment at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_DELIVERY_PAYMENT_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for (let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++) await wait(30);
        await client.evaluate(`{
          const now=Date.now();
          const delivery={id:'quote-1',bookingId:'rentalA',status:'checkout_open',hasPaymentSession:true,serverNow:now,expiresAt:now+60000,checkoutExpiresAt:now+60000,deliveryLegs:'one_way',deliveryAddress:'10 Example Road SW1A 1AA',amountPence:2500,discountPence:0,termsText:'Courier delivery only.',items:[]};
          window.fixtureDeliveryQuotes={rentalA:{'quote-1':delivery},rentalB:{'quote-2':{...delivery,id:'quote-2',bookingId:'rentalB'}}};
          window.fixtureThreads.rentalA=[
            {_id:'old-quote',sender:'system',text:'Quote ready',meta:{kind:'delivery_quote',quoteId:'quote-1'}},
            {_id:'expired-payment',sender:'system',text:'Delivery payment link is no longer active.',meta:{kind:'paylink',deliveryPaymentCard:true,deliveryQuoteId:'closed-quote'}},
            {_id:'first-payment',sender:'system',text:'Open the delivery quote.',meta:{kind:'paylink',deliveryPaymentActionQuoteId:'quote-1'}},
            {_id:'wrong-rental-payment',sender:'system',text:'Open the delivery quote.',meta:{kind:'paylink',deliveryPaymentActionQuoteId:'quote-2'}},
            {_id:'active-payment',sender:'system',text:'Open the delivery quote.',meta:{kind:'paylink',deliveryPaymentActionQuoteId:'quote-1'}}
          ];
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        const button='[data-testid="delivery-quote-payment-link"]';
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('${button}')?.getBoundingClientRect().height??0)>=43.99`);i++) await wait(30);
        const snapshot=await client.evaluate(`(()=>{const action=document.querySelector('${button}'),row=action?.closest('[data-message-id]');return {id:row?.dataset.messageId,text:action?.innerText,count:document.querySelectorAll('${button}').length,duplicates:document.querySelectorAll('[data-message-id="old-quote"],[data-message-id="first-payment"]').length,expired:document.querySelector('[data-message-id="expired-payment"]')?.innerText,denied:document.querySelector('[data-message-id="wrong-rental-payment"]')?.innerText,stageHeight:row?.querySelector('[data-testid="delivery-quote-stage"]')?.getBoundingClientRect().height,stripe:!!document.querySelector('.chat-panel a[href*="stripe"]')}})()`);
        assert.equal(snapshot.id,'active-payment');
        assert.equal(snapshot.count,1);
        assert.equal(snapshot.duplicates,0);
        assert.equal(snapshot.stripe,false);
        assert(snapshot.stageHeight>0&&snapshot.stageHeight<40,JSON.stringify(snapshot));
        assert.match(snapshot.text,/Continue to secure payment · £25\.00/);
        assert.match(snapshot.expired,/no longer active/);
        assert.match(snapshot.denied,/unavailable/);
        assert.equal(await client.evaluate('window.fixtureDeliveryPaymentAccepted??null'),null);
        await client.evaluate(`document.querySelector('${button}').scrollIntoView({block:'end'})`);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-delivery-payment-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('${button}').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureDeliveryPaymentAccepted`);i++) await wait(30);
        assert.equal(await client.evaluate('window.fixtureDeliveryPaymentAccepted.id'),'quote-1');
        assert.equal(await client.evaluate('window.fixtureDeliveryPaymentAccepted.token'),'fixture-token');
      }
      console.log('PASS floating chat resumes the exact active delivery quote with one payment control at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_DELIVERY_LINK_ONLY === "1") {
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureThreads.rentalA=[
          {_id:'team-quote',sender:'owner',text:'Here is a note about delivery.',meta:{kind:'delivery_quote',quoteId:'wrong'}},
          {_id:'delivery-a',sender:'system',text:'One-way delivery quote: £25.00. Review and accept before payment.',meta:{kind:'delivery_quote',quoteId:'quote-1'}}
        ];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        const selector='[data-testid="widget-delivery-quote-link"]';
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('${selector}')?.getBoundingClientRect().height??0)>=43.99`);i++)await wait(30);
        const link=await client.evaluate(`(()=>{const link=document.querySelector('${selector}'),box=link.getBoundingClientRect();return {href:link.getAttribute('href'),count:document.querySelectorAll('${selector}').length,label:link.textContent,height:box.height,left:box.left,right:box.right}})()`);
        assert.equal(link.href,'/account?rental=rentalA&deliveryMessage=delivery-a#chat');
        assert.equal(link.count,1);
        assert.match(link.label,/View delivery quote/);
        assert(link.height>=43.99&&link.left>=0&&link.right<=width,JSON.stringify(link));
        assert.equal(await client.evaluate(`window.fixtureMutation??null`),null);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-delivery-link-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS floating rental widget quote link is exact, touch-sized and read-only at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_LATE_EXTENSION_ONLY === "1") {
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`const offer={kind:'late_extension_offer',requestId:'late-request',fingerprint:'a'.repeat(64),amount:27};window.fixtureThreads.rentalA=[
          {_id:'prior-late',sender:'system',text:'Prior late offer',meta:offer},
          {_id:'malformed-late',sender:'system',text:'Malformed message',meta:{...offer,fingerprint:'invalid'}},
          {_id:'late-offer',sender:'system',text:'Your rental is overdue',meta:offer},
          {_id:'owner-late',sender:'owner',text:'Team update',meta:offer}
        ];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        const selector='[data-testid="widget-late-extension-link"]';
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('${selector}')?.getBoundingClientRect().height??0)>=43.99`);i++)await wait(30);
        const link=await client.evaluate(`(()=>{const link=document.querySelector('${selector}');return {href:link?.getAttribute('href'),count:document.querySelectorAll('${selector}').length,source:link?.closest('[data-message-id]')?.dataset.messageId,right:link?.getBoundingClientRect().right}})()`);
        assert.equal(link.href,'/account?rental=rentalA&lateExtensionMessage=late-offer#chat');
        assert(link.count===1&&link.source==='late-offer'&&link.right<=width,JSON.stringify(link));
        assert.equal(await client.evaluate(`window.fixtureMutation??null`),null);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-late-extension-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS floating late extension link opens the exact rental and hides duplicate, malformed and untrusted links at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_EXTENSION_PAYMENT_ONLY === "1") {
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`const quote={kind:'extension_payment',requestId:'approved-extension',items:[{title:'Sony FX3',qty:1}],url:'https://checkout.stripe.com/c/pay/cs_test_old'};window.fixtureThreads.rentalA=[
          {_id:'prior-payment',sender:'system',text:'Prior payment update',meta:quote},
          {_id:'current-payment',sender:'system',text:'Current payment update',meta:quote},
          {_id:'owner-payment',sender:'owner',text:'Team update',meta:quote}
        ];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        const selector='[data-testid="widget-extension-payment-link"]';
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('${selector}')?.getBoundingClientRect().height??0)>=43.99`);i++)await wait(30);
        const link=await client.evaluate(`(()=>{const link=document.querySelector('${selector}');return {href:link?.getAttribute('href'),count:document.querySelectorAll('${selector}').length,source:link?.closest('[data-message-id]')?.dataset.messageId,oldStripe:!!document.querySelector('.chat-panel a[href*="cs_test_old"]'),right:link?.getBoundingClientRect().right}})()`);
        assert.equal(link.href,'/account?rental=rentalA&extensionPaymentMessage=current-payment#chat');
        assert(link.count===1&&link.source==='current-payment'&&!link.oldStripe&&link.right<=width,JSON.stringify(link));
        assert.equal(await client.evaluate(`window.fixtureMutation??null`),null);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-extension-payment-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS floating extension payment status links to the latest exact rental message without historical payment URLs at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_CREDIT_OFFER_ONLY === "1") {
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`const offer={amountPence:2500,status:'offered',eligible:true,enabled:true,expiresAt:Date.now()+60000,serverNow:Date.now(),bookingId:'rentalA'};window.fixtureCredits={'valid-offer':offer,'foreign-offer':{...offer,bookingId:'rentalB'},'expired-offer':{...offer,expiresAt:Date.now()-1}};window.fixtureThreads.rentalA=[
          {_id:'old-credit',sender:'bot',text:'Expired pasted offer',meta:{kind:'full_credit_offer',offerId:'expired-offer'}},
          {_id:'foreign-credit',sender:'bot',text:'Another rental’s offer',meta:{kind:'full_credit_offer',offerId:'foreign-offer'}},
          {_id:'duplicate-credit',sender:'bot',text:'Repeated current offer',meta:{kind:'full_credit_offer',offerId:'valid-offer'}},
          {_id:'current-credit',sender:'bot',text:'Current pasted offer',meta:{kind:'full_credit_offer',offerId:'valid-offer'}}
        ];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        const selector='[data-testid="widget-credit-offer-link"]';
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('${selector}')?.getBoundingClientRect().height??0)>=43.99`);i++)await wait(30);
        const offer=await client.evaluate(`(()=>{const link=document.querySelector('${selector}'),card=link?.closest('[data-testid="rental-credit-offer"]');return {count:document.querySelectorAll('${selector}').length,href:link?.getAttribute('href'),amount:card?.querySelector('[data-testid="rental-credit-offer-amount"]').textContent,actionHeight:link?.getBoundingClientRect().height,foreign:document.querySelector('[data-message-id="foreign-credit"]')?.innerText,expired:document.querySelector('[data-message-id="old-credit"]')?.innerText,echo:card?.innerText.includes('Current pasted offer')}})()`);
        assert.equal(offer.count,1);
        assert.equal(offer.href,'/account?rental=rentalA&creditMessage=current-credit#chat');
        assert.equal(offer.amount,'£25.00');
        assert(offer.actionHeight>=43.99&&!offer.echo,JSON.stringify(offer));
        assert.match(offer.foreign,/no longer available/);
        assert.match(offer.expired,/no longer available/);
        assert.equal(await client.evaluate(`window.fixtureMutation??null`),null);
        await client.evaluate(`document.querySelector('${selector}').scrollIntoView({block:'end'})`);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-credit-offer-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS floating credit offer uses authoritative amount and exact chat link, hides expiry/cross-rental actions and deduplicates at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_ACTIVE_EXCHANGE_ONLY === "1") {
      for (const width of [320, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for (let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++) await wait(30);
        await client.evaluate(`{
          const now=Date.now();
          const estimate={status:'sent',available:true,oldTitle:'Sony FX3',newTitle:'Sony FX6',deltaPence:2500,restoredPence:0,expiresAt:now+60000,stockFreshUntil:now+60000,serverNow:now};
          window.fixtureExchanges={rentalA:{'current-exchange':estimate,'expired-exchange':{...estimate,expiresAt:now-60000}},rentalB:{'foreign-exchange':estimate}};
          window.fixtureExchangeSettlement={rentalA:{'current-exchange':{supported:true,deltaPence:2500,paymentState:'consent_required'}}};
          const message=(id,exchangeId,sender='system')=>({_id:id,sender,text:'Estimate shared',meta:{kind:'active_exchange_estimate',exchangeId}});
          window.fixtureThreads.rentalA=[message('expired','expired-exchange'),message('foreign','foreign-exchange'),message('duplicate','current-exchange'),message('team','current-exchange','owner'),message('current','current-exchange')];
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        const button='[data-message-id="current"] section button';
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('${button}')?.innerText.includes("I'm interested")&&(document.querySelector('${button}')?.getBoundingClientRect().height??0)>=43.99`);i++) await wait(30);
        const snapshot=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="current"] section'),action=card?.querySelector('button');const text=id=>document.querySelector('[data-message-id="'+id+'"]')?.innerText;return {text:card?.innerText,elapsed:text('expired'),foreign:text('foreign'),duplicate:!!text('duplicate'),team:text('team'),height:action?.getBoundingClientRect().height,overflow:card?.scrollWidth>card?.clientWidth}})()`);
        assert.match(snapshot.text,/Sony FX3[\s\S]*Sony FX6[\s\S]*£25\.00[\s\S]*I'm interested/);
        assert.match(snapshot.elapsed,/unavailable or expired/);
        assert.match(snapshot.foreign,/unavailable or expired/);
        assert.match(snapshot.team,/Estimate shared/);
        assert(snapshot.height>=43.99&&!snapshot.overflow&&!snapshot.duplicate,JSON.stringify(snapshot));
        assert.equal(await client.evaluate('window.fixtureExchangeAccepted??null'),null);
        await client.evaluate(`document.querySelector('${button}').scrollIntoView({block:'end'})`);
        await wait(160);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-active-exchange-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('${button}').click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-message-id="current"]')?.innerText.includes('Agree and continue')`);i++) await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureExchangeAccepted'),{token:'fixture-token',bookingId:'rentalA',id:'current-exchange',confirmed:true});
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="current"]').innerText`),/Your response was recorded[\s\S]*Agree and continue/);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="current"] a[href*="stripe"]')`),false);
      }
      console.log('PASS floating equipment exchange checks exact rental scope, suppresses replay and stale actions, and records interest separately from payment consent at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_PRICE_PROPOSAL_ONLY === "1") {
      for (const width of [320, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for (let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++) await wait(30);
        await client.evaluate(`{
          const now=Date.now();
          window.fixturePriceRows={rentalA:[
            {id:'current-price',status:'awaiting_acceptance',currentTotal:100,newTotal:125,delta:25,createdAt:now,expiresAt:now+60000,serverNow:now},
            {id:'expired-price',status:'expired',currentTotal:100,newTotal:120,delta:20,createdAt:now-120000,expiresAt:now-60000,serverNow:now}
          ],rentalB:[{id:'foreign-price',status:'awaiting_acceptance',currentTotal:150,newTotal:200,delta:50,createdAt:now,expiresAt:now+60000,serverNow:now}]};
          const proposal=(id,adjustmentId,sender='system')=>({_id:id,sender,text:'Price proposal posted',meta:{type:'rental_price_proposal',priceAdjustmentId:adjustmentId}});
          window.fixtureThreads.rentalA=[proposal('expired','expired-price'),proposal('foreign','foreign-price'),proposal('duplicate','current-price'),proposal('owner','current-price','owner'),proposal('current','current-price')];
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        const button='[data-message-id="current"] [data-testid="renter-price-proposal"] button';
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('${button}')?.getBoundingClientRect().height??0)>=43.99`);i++) await wait(30);
        const snapshot=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="current"] [data-testid="renter-price-proposal"]'),action=card?.querySelector('button');const text=id=>document.querySelector('[data-message-id="'+id+'"]')?.innerText;return {text:card?.innerText,elapsed:text('expired'),foreign:text('foreign'),duplicate:!!text('duplicate'),owner:text('owner'),count:document.querySelectorAll('[data-testid="renter-price-proposal"] button').length,height:action?.getBoundingClientRect().height,overflow:card?.scrollWidth>card?.clientWidth}})()`);
        assert.match(snapshot.text,/£100\.00 → £125\.00[\s\S]*\+£25\.00[\s\S]*Accept & continue to payment/);
        assert.match(snapshot.elapsed,/no longer available/);
        assert.match(snapshot.foreign,/no longer available/);
        assert.match(snapshot.owner,/Price proposal posted/);
        assert.equal(snapshot.count,1);
        assert(snapshot.height>=43.99&&!snapshot.overflow&&!snapshot.duplicate,JSON.stringify(snapshot));
        assert.equal(await client.evaluate('window.fixtureAcceptedPrice??null'),null);
        await client.evaluate(`document.querySelector('${button}').scrollIntoView({block:'end'})`);
        await wait(160);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-price-proposal-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('${button}').click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-message-id="current"]')?.innerText.includes('Price adjustment applied')`);i++) await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureAcceptedPrice'),{token:'fixture-token',id:'current-price',expectedNewTotal:125,expectedDelta:25});
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="current"]').innerText`),/Price adjustment applied/);
        assert.equal(await client.evaluate(`!!document.querySelector('${button}')`),false);
        const refundRow = '[data-message-id="price-refund"]';
        await client.evaluate(`{
          const now=Date.now();
          window.fixturePriceRows.rentalA.push({id:'refund-price',status:'refund_review',refundAwaitingApproval:true,currentTotal:100,newTotal:110,delta:10,createdAt:now,expiresAt:now,serverNow:now});
          window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'price-refund',sender:'system',text:'Price proposal posted',meta:{type:'rental_price_proposal',priceAdjustmentId:'refund-price'}}];
          window.dispatchEvent(new Event('fixture-thread'));
        }`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('${refundRow}')?.innerText.includes('needs to approve')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('${refundRow}').innerText`),/needs to approve this refund/i);
        assert.equal(await client.evaluate(`!!document.querySelector('${refundRow} button')`),false);
        await client.evaluate(`window.fixturePriceRows.rentalA.at(-1).status='refunded';window.fixturePriceRows.rentalA.at(-1).refundAwaitingApproval=false;window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('${refundRow}')?.innerText.includes('was refunded')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('${refundRow}').innerText`),/£10\.00 was refunded to your original payment method/i);
        assert.equal(await client.evaluate(`!!document.querySelector('${refundRow} button')`),false);
      }
      console.log('PASS floating rental price card checks exact booking and proposal, suppresses stale and duplicate actions, and sends the displayed amount only on explicit acceptance at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_SWAP_QUOTE_ONLY === "1") {
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureSwaps={rentalA:{'current-swap':{id:'current-swap',status:'awaiting_acceptance',oldTitle:'Sony FX3',newTitle:'Sony FX6',quantity:1,oldImageSources:['/fixture-fx3.jpg'],newImageSources:['/fixture-fx6.jpg'],deltaPence:-2400,availableAccountCreditPence:0,restoreCreditPence:0,expiresAt:Date.now()+60000,serverNow:Date.now()}}};window.fixtureThreads.rentalA=[
          {_id:'prior-swap',sender:'system',text:'Prior proposal',meta:{kind:'rental_item_swap',swapId:'other-swap'}},
          {_id:'duplicate-swap',sender:'system',text:'Repeated proposal',meta:{type:'rental_item_swap',swapId:'current-swap'}},
          {_id:'unrelated-swap',sender:'owner',text:'Team message',meta:{kind:'rental_item_swap',swapId:'current-swap'}},
          {_id:'current-swap',sender:'system',text:'Equipment replacement ready',meta:{kind:'rental_item_swap',swapId:'current-swap'}}
        ];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        const selector='[data-testid="rental-swap-approval"]';
        for(let i=0;i<80&&!await client.evaluate(`document.querySelectorAll('${selector} img').length===2&&!!document.querySelector('${selector} input[type="checkbox"]')&&(document.querySelector('${selector} [data-testid="swap-decision-actions"] button')?.getBoundingClientRect().height??0)>=43.99`);i++)await wait(30);
        const quote=await client.evaluate(`(()=>{const card=document.querySelector('${selector}'),button=card?.querySelector('[data-testid="swap-decision-actions"] button');return {count:document.querySelectorAll('${selector}').length,source:card?.closest('[data-message-id]')?.dataset.messageId,copy:card?.innerText,old:document.querySelector('[data-message-id="prior-swap"]')?.innerText,photoWidths:[...card?.querySelectorAll('img')??[]].map(img=>img.getBoundingClientRect().width),disabled:button?.disabled,height:button?.getBoundingClientRect().height,overflow:card?.scrollWidth>card?.clientWidth,actionsFit:[...card?.querySelectorAll('[data-testid="swap-decision-actions"] button')??[]].every(action=>action.getBoundingClientRect().right<=card.getBoundingClientRect().right)}})()`);
        assert.equal(quote.count,1);assert.equal(quote.source,'current-swap');
        assert.match(quote.copy,/Sony FX3[\s\S]*Sony FX6[\s\S]*Refund to original card[\s\S]*£24\.00/);
        assert.match(quote.old,/unavailable for this account/i);
        assert(quote.disabled&&quote.height>=43.99&&quote.actionsFit&&quote.photoWidths.every(photo=>photo>=75),JSON.stringify(quote));
        assert.equal(await client.evaluate(`window.fixtureAcceptedSwap??null`),null);
        await client.evaluate(`document.querySelector('${selector} [data-testid="swap-decision-actions"]').scrollIntoView({block:'end'})`);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-swap-quote-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('${selector} input[type="checkbox"]').click();document.querySelector('${selector} [data-testid="swap-decision-actions"] button').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureAcceptedSwap`);i++)await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureAcceptedSwap'),{token:'fixture-token',id:'current-swap',expectedDeltaPence:-2400,confirmed:true,useAccountCredit:false});
        await client.evaluate(`window.fixtureSwaps.rentalA['current-swap']={...window.fixtureSwaps.rentalA['current-swap'],status:'refund_pending',refundAwaitingApproval:true};window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('${selector}')?.innerText.includes('Refund awaiting approval')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('${selector}').innerText`),/team needs to approve your refund/i);
        assert.equal(await client.evaluate(`Boolean(document.querySelector('${selector} [data-testid="swap-decision-actions"]'))`),false);
      }
      console.log('PASS floating rental swap quote has real item photos, exact refund copy, one proposal and explicit consent at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_ADDITION_PAYMENT_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`{
          const now=Date.now();
          window.fixtureAddition={rentalA:{id:'current-addition',status:'awaiting_payment',title:'Sony FX3',imageSources:['/fixture-fx3.jpg'],qty:1,rentalCharge:24,amount:24,expiresAt:now+60000,serverNow:now,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,2),sessionId:'cs_test_current',url:'https://checkout.stripe.com/c/pay/cs_test_current'}};
          window.fixtureThreads.rentalA=[
            {_id:'prior-quote',sender:'system',text:'Quote ready',meta:{kind:'equipment_enquiry_quote',additionId:'current-addition'}},
            {_id:'previous-link',sender:'system',text:'Review equipment update',meta:{kind:'paylink',additionPaymentActionId:'current-addition'}},
            {_id:'closed-link',sender:'system',text:'This item addition payment link is no longer active.',meta:{kind:'paylink',additionPaymentClosed:true}},
            {_id:'foreign-link',sender:'system',text:'Review equipment update',meta:{kind:'paylink',additionPaymentActionId:'other-addition'}},
            {_id:'current-link',sender:'system',text:'Review equipment update',meta:{kind:'paylink',additionPaymentActionId:'current-addition'}}
          ];
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        const button='[data-testid="addition-payment-link"]';
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('${button}')?.getBoundingClientRect().height??0)>=43.99`);i++)await wait(30);
        const snapshot=await client.evaluate(`(()=>{const action=document.querySelector('${button}'),row=action?.closest('[data-message-id]');return {id:row?.dataset.messageId,text:action?.innerText,href:action?.getAttribute('href'),count:document.querySelectorAll('${button}').length,duplicates:document.querySelectorAll('[data-message-id="prior-quote"],[data-message-id="previous-link"]').length,closed:document.querySelector('[data-message-id="closed-link"]')?.innerText,foreign:document.querySelector('[data-message-id="foreign-link"]')?.innerText}})()`);
        assert.equal(snapshot.id,'current-link');
        assert.equal(snapshot.count,1);
        assert.equal(snapshot.duplicates,0);
        assert.equal(snapshot.href,'https://checkout.stripe.com/c/pay/cs_test_current');
        assert.match(snapshot.text,/Review & pay £24\.00/);
        assert.match(snapshot.closed,/no longer active/);
        assert.match(snapshot.foreign,/no longer current/);
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
        await client.evaluate(`document.querySelector('${button}').scrollIntoView({block:'end'})`);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-addition-payment-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`window.fixtureAddition.rentalA={...window.fixtureAddition.rentalA,fundingSwitchPending:true,url:null};window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&await client.evaluate(`!!document.querySelector('${button}')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('${button}')`),false);
        const recovery = `[...document.querySelectorAll('[data-message-id="current-link"] button')].find(button=>button.textContent==='Ask about this payment')`;
        await client.evaluate(`window.fixtureAddition.rentalA={...window.fixtureAddition.rentalA,fundingSwitchPending:false,url:'https://checkout.stripe.com/c/pay/cs_test_current',expiresAt:Date.now()-1,serverNow:Date.now()};window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&!await client.evaluate(`Boolean(${recovery})`);i++)await wait(30);
        await client.evaluate(`${recovery}.click()`);
        const draft = '[aria-label="Message Gaffer"]';
        assert.match(await client.evaluate(`document.querySelector('${draft}').value`),/check the payment status.*quote has expired/i);
        assert.equal(await client.evaluate(`document.activeElement?.matches('${draft}')`),true);
        assert.equal(await client.evaluate(`!!document.querySelector('${button}')`),false);
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
      }
      console.log('PASS floating chat resumes a booking-owned equipment addition payment once, then hides it on account credit transition at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_ADDITION_QUOTE_ONLY === "1") {
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureAddition={rentalA:{id:'current-addition',status:'prepared',title:'Sony FX3',imageSources:['/fixture-fx3.jpg'],qty:1,rentalCharge:24,amount:24,quoteAcceptanceEnabled:true,quoteAcceptanceRequired:true,quoteAcceptanceSnapshot:'fixture-state',quoteAcceptanceDeadline:Date.now()+60000,serverNow:Date.now(),start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,2)}};window.fixtureThreads.rentalA=[
          {_id:'prior-quote',sender:'system',text:'Prior quote',meta:{kind:'equipment_enquiry_quote',additionId:'older-addition'}},
          {_id:'same-quote',sender:'system',text:'Repeated current quote',meta:{kind:'equipment_enquiry_quote',additionId:'current-addition'}},
          {_id:'unrelated-quote',sender:'owner',text:'Team message',meta:{kind:'equipment_enquiry_quote',additionId:'current-addition'}},
          {_id:'current-quote',sender:'system',text:'Equipment quote ready',meta:{kind:'equipment_enquiry_quote',additionId:'current-addition'}}
        ];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        const selector='[data-testid="rental-addition-card"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${selector} img')?.naturalWidth`);i++)await wait(30);
        const quote=await client.evaluate(`(()=>{const card=document.querySelector('${selector}');return {count:document.querySelectorAll('${selector}').length,source:card?.closest('[data-message-id]')?.dataset.messageId,amount:card?.querySelector('[data-testid="addition-total-due"]')?.textContent,old:document.querySelector('[data-message-id="prior-quote"]')?.innerText,readOnly:!card?.querySelector('a[href*="stripe"]'),width:card?.getBoundingClientRect().right}})()`);
        assert.equal(quote.count,1);assert.equal(quote.source,'current-quote');assert.equal(quote.amount,'£24.00');
        assert.match(quote.old,/no longer current/);
        assert(quote.readOnly&&quote.width<=width,JSON.stringify(quote));
        assert.equal(await client.evaluate(`window.fixtureMutation??null`),null);
        await client.evaluate(`document.querySelector('${selector}').scrollIntoView({block:'end'})`);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-addition-quote-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`[...document.querySelectorAll('${selector} button')].find(button=>button.textContent==='Confirm equipment quote').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureAdditionAccepted`);i++)await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureAdditionAccepted'),{token:'fixture-token',bookingId:'rentalA',additionId:'current-addition',expectedSnapshot:'fixture-state',confirmed:true});
        await client.evaluate(`window.fixtureAddition.rentalA={...window.fixtureAddition.rentalA,pickupVerificationRequired:true};window.dispatchEvent(new Event('fixture-thread'))`);
        const verification = '[data-testid="addition-pickup-verification"] button';
        for(let i=0;i<80&&!await client.evaluate(`Boolean(document.querySelector('${verification}'))`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('${verification}').textContent`),'Ask about pickup verification');
        await client.evaluate(`document.querySelector('${verification}').click()`);
        assert.match(await client.evaluate(`document.querySelector('[aria-label="Message Gaffer"]').value`),/check my verification.*confirm the pickup time/i);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"]')`),false);
      }
      console.log('PASS floating rental equipment quote shows the exact actionable offer and captures explicit consent at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_REVIEW_ONLY === "1") {
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureReviews={rentalA:{eligible:true,canCheck:true,reviewed:false}};window.fixtureThreads.rentalA=[
          {_id:'old-review',sender:'system',text:'Old duplicate invitation',meta:{kind:'review_invitation'}},
          {_id:'unrelated-team',sender:'owner',text:'Team message',meta:{kind:'review_invitation'}},
          {_id:'current-review',sender:'system',text:'[Leave your rental review](/account/reviews)',meta:{kind:'review_invitation'}}
        ];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="review-invitation-action"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-review-invitation"]').length`),1);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-review-invitation"]').closest('[data-message-id]').dataset.messageId`),'current-review');
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="old-review"]')`),null);
        await client.evaluate(`document.querySelector('[data-testid="rental-review-invitation"]').scrollIntoView({block:'center',behavior:'instant'})`);
        await wait(240);
        const invitation=await client.evaluate(`(() => {
          const card=document.querySelector('[data-testid="rental-review-invitation"]');
          const title=card.querySelector('h3').getBoundingClientRect();
          const button=card.querySelector('button').getBoundingClientRect();
          const box=card.getBoundingClientRect();
          return {aligned:Math.abs(title.left-button.left)<1,copy:card.innerText,
            fits:box.left>=0&&box.right<=innerWidth&&card.scrollWidth<=card.clientWidth+1,buttonHeight:button.height,
            titleLeft:title.left,buttonLeft:button.left,cardRight:box.right,scroll:card.scrollWidth,client:card.clientWidth};
        })()`);
        assert(invitation.aligned&&invitation.fits&&invitation.buttonHeight>=43.99,`A compact review invitation fits the actual ${width}px floating chat: ${JSON.stringify(invitation)}`);
        assert.match(invitation.copy,/Post-rental[\s\S]*Your rental is complete[\s\S]*Leave a review/i);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-review-invitation-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[data-testid="review-invitation-action"]').focus();document.querySelector('[data-testid="review-invitation-action"]').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-review-form"]')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.activeElement?.textContent`),/How was your rental/);
        await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="rental-review-form"]'),input=form.querySelector('textarea');form.querySelector('[aria-label="5 stars"]').click();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Everything worked well.');input.dispatchEvent(new Event('input',{bubbles:true}));form.scrollIntoView({block:'end'})})()`);
        await wait(240);
        const visual=await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="rental-review-form"]'),stars=[...form.querySelectorAll('[role="group"] button')],edges=form.getBoundingClientRect();return {size:stars.map(star=>star.getBoundingClientRect().width),tops:stars.map(star=>star.getBoundingClientRect().top),edges:[edges.left,edges.right],count:stars.length,scroll:form.scrollWidth,inner:form.clientWidth}})()`);
        assert(visual.count===5&&visual.size.every(size=>size>=43.99)&&Math.max(...visual.tops)-Math.min(...visual.tops)<=1&&visual.edges[0]>=0&&visual.edges[1]<=width&&visual.scroll<=visual.inner+1,JSON.stringify(visual));
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-review-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`[...document.querySelectorAll('[data-testid="rental-review-form"] button')].find(button=>button.textContent==='Send review').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-review-receipt"]')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-review-receipt"]').textContent`),/Review received/);
        assert.deepEqual(await client.evaluate(`window.fixtureMutation`),{ref:'reviews.submitNative',args:{token:'fixture-token',bookingId:'rentalA',rating:5,text:'Everything worked well.',showProfilePhoto:false}});
        await client.evaluate(`window.fixtureThreads.rentalA.push({_id:'duplicate-after-review',sender:'system',text:'Repeated review',meta:{kind:'review_invitation'}});window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-testid="rental-review-receipt"]')?.closest('[data-message-id]')?.dataset.messageId==='duplicate-after-review'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-review-receipt"]').length`),1);
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="review-invitation-action"],[data-testid="rental-review-form"]').length`),0);
      }
      console.log('PASS floating rental widget review uses one current card, exact authenticated submission, and no repeated invitation after review at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_SWAP_CONFIRMATION_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`{
          const update={current:true,refundPending:true,count:2,items:[{oldTitle:'Sony FX3',title:'Sony FX6',qty:1,removed:false,imageSources:['/fixture-fx6.jpg']},{oldTitle:'Sony FX3 kit',title:'Sony FX3 kit',qty:1,removed:true,imageSources:['/fixture-fx3.jpg']}]};
          const message=(id,rentalSwapConfirmation,swapId='current-swap',sender='system')=>({_id:id,sender,text:'Obsolete equipment copy',meta:{kind:'rental_item_swap_confirmed',swapId},rentalSwapConfirmation});
          window.fixtureThreads.rentalA=[message('old-swap',{current:false},'old-swap'),message('duplicate-swap',update),message('untrusted-swap',update,'current-swap','bot'),message('latest-swap',update)];
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        const card='[data-testid="rental-swap-confirmation-card"]';
        for(let i=0;i<80&&!await client.evaluate(`[...document.querySelectorAll('${card} img')].filter(img=>img.naturalWidth>0).length===2`);i++)await wait(30);
        const snapshot=await client.evaluate(`(()=>{const card=document.querySelector('${card}'),row=card?.closest('[data-message-id]'),history=document.querySelector('[data-message-id="old-swap"]');return {id:row?.dataset.messageId,text:row?.innerText,count:document.querySelectorAll('${card}').length,history:history?.innerText,photos:[...card?.querySelectorAll('img')??[]].map(img=>img.naturalWidth),actions:card?.querySelectorAll('button,a').length,fit:card?.scrollWidth===card?.clientWidth}})()`);
        assert.equal(snapshot.id,'latest-swap');
        assert.equal(snapshot.count,1);
        assert.match(snapshot.text,/refund is still processing[\s\S]*Sony FX6[\s\S]*Replaces Sony FX3[\s\S]*Removed from this rental/);
        assert.match(snapshot.history,/Past equipment update/);
        assert.doesNotMatch(snapshot.history,/Obsolete equipment copy/);
        assert.equal(snapshot.actions,0);
        assert(snapshot.fit&&snapshot.photos.length===2&&snapshot.photos.every(width=>width>0),JSON.stringify(snapshot));
        await client.evaluate(`document.querySelector('${card}').scrollIntoView({block:'end'})`);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-swap-confirmation-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
      }
      console.log('PASS floating chat confirms the actual swap and keeps refund processing separate at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_DATE_UPDATE_ONLY === "1") {
      for (const width of [320,768,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`{
          const update={current:true,pending:true,count:1,delivery:true,courierCollection:true,items:[{title:'Sony FX3',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),pickupTime:'11:00',returnTime:null,imageSources:['/fixture-fx3.jpg']}]};
          const message=(id,rentalDateUpdate,sender='system')=>({_id:id,sender,text:'Obsolete date copy',meta:{kind:'rental_dates_updated'},rentalDateUpdate});
          window.fixtureThreads.rentalA=[message('old-dates',{current:false}),message('duplicate-dates',update),message('untrusted-dates',update,'bot'),message('current-dates',update)];
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        const button='[data-testid="rental-date-update-card"] a';
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('${button}')?.offsetHeight??0)>=44&&document.querySelector('[data-testid="rental-date-update-card"] img')?.naturalWidth>0`);i++)await wait(30);
        const snapshot=await client.evaluate(`(()=>{const action=document.querySelector('${button}'),row=action?.closest('[data-message-id]'),history=document.querySelector('[data-message-id="old-dates"]');return {id:row?.dataset.messageId,text:row?.innerText,href:action?.getAttribute('href'),count:document.querySelectorAll('${button}').length,history:history?.innerText,photo:row?.querySelector('img')?.naturalWidth,height:action?.offsetHeight}})()`);
        assert.equal(snapshot.id,'current-dates');
        assert.equal(snapshot.count,1);
        assert.equal(snapshot.href,'/account?rental=rentalA#chat');
        assert.match(snapshot.text,/Booking confirmation is still pending[\s\S]*Sony FX3[\s\S]*2\s*[–-]\s*4 Jan 2030/);
        assert.match(snapshot.text,/Delivery\s+2 Jan · 11:00\s+Courier collection\s+4 Jan · Time to confirm/);
        assert.match(snapshot.history,/Past rental date update/);
        assert.doesNotMatch(snapshot.history,/Obsolete date copy/);
        assert(snapshot.height>=44&&snapshot.photo>0,JSON.stringify(snapshot));
        await client.evaluate(`document.querySelector('${button}').scrollIntoView({block:'end'})`);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-date-update-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`{
          const current=window.fixtureThreads.rentalA.find(message=>message._id==='current-dates');
          delete current.rentalDateUpdate.items[0].returnTime;
          window.dispatchEvent(new Event('fixture-thread'));
        }`);
        await wait(60);
        const partialDetails=await client.evaluate(`document.querySelector('[data-message-id="current-dates"]').innerText`);
        assert.match(partialDetails,/Delivery\s+2 Jan · 11:00/,'A missing collection time does not hide the recorded outbound delivery time');
        assert.match(partialDetails,/Courier collection\s+4 Jan · Time to confirm/,'A missing collection clock remains explicitly unknown');
        assert(await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-date-update-card"]');return card.scrollWidth<=card.clientWidth+1&&card.getBoundingClientRect().right<=innerWidth})()`),'Partial handover details fit the viewport');
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-date-partial-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
      }
      console.log('PASS floating chat presents live rental dates, photos and known handover times at 320px, 768px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_VERIFICATION_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`{
          const update=(id,status,extra)=>({_id:id,sender:'system',text:'Verification updated.',meta:{kind:'verification_update',status},...extra});
          window.fixtureThreads.rentalA=[
            update('old-verification','requires_input',{verificationSuperseded:true,text:'OLD INSTRUCTIONS MUST NOT RENDER'}),
            update('closed-verification','requires_input',{verificationContext:{windowClosed:true,bookingConfirmationPending:true}}),
            update('live-verification','requires_input',{verificationContext:{windowClosed:false,bookingConfirmationPending:true,checks:{identity:'approved',selfie:'approved',address:'requires_input'}}})
          ];
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        const button='[data-testid="verification-resubmit-link"]';
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('${button}')?.getBoundingClientRect().height??0)>=43.99`);i++)await wait(30);
        const snapshot=await client.evaluate(`(()=>{const action=document.querySelector('${button}'),row=action?.closest('[data-message-id]'),history=document.querySelector('[data-message-id="old-verification"]'),closed=document.querySelector('[data-message-id="closed-verification"]');return {id:row?.dataset.messageId,text:row?.innerText,label:action?.innerText,href:action?.getAttribute('href'),count:document.querySelectorAll('${button}').length,history:history?.innerText,closed:closed?.innerText,closedLink:closed?.querySelector('a')?.href,height:action?.getBoundingClientRect().height}})()`);
        assert.equal(snapshot.id,'live-verification');
        assert.equal(snapshot.count,1);
        assert.equal(snapshot.href,'/account/verification/rentalA');
        assert.match(snapshot.label,/Replace proof of address/);
        assert.match(snapshot.history,/Past verification update/);
        assert.doesNotMatch(snapshot.history,/OLD INSTRUCTIONS/);
        assert.match(snapshot.closed,/Window passed/);
        assert.equal(snapshot.closedLink,undefined);
        assert(snapshot.height>=43.99,JSON.stringify(snapshot));
        await client.evaluate(`document.querySelector('${button}').scrollIntoView({block:'end'})`);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-verification-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[data-message-id="closed-verification"] button').click()`);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message Gaffer');
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
      }
      console.log('PASS floating chat presents current Didit recovery, closes expired actions, and excludes historical instructions at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_RETURN_STATEMENT_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`{
          const now=Date.now();
          const receipt=(id,ready,sender='system')=>({_id:id,sender,text:'Your return statement is ready.',returnStatementReady:ready,meta:{kind:'return_statement_ready',issuedAt:now}});
          window.fixtureThreads.rentalA=[receipt('outdated-return',false),receipt('duplicate-return',true),receipt('untrusted-return',true,'bot'),receipt('current-return',true),{_id:'asked-for-statement',sender:'bot',text:'Your return statement is ready in Invoices.'+String.fromCharCode(10,10)+'[Open invoices](/account#invoices)'}];
          window.fixtureInvoiceReads=[];window.fixtureInvoiceDownloads=[];HTMLAnchorElement.prototype.click=function(){window.fixtureInvoiceDownloads.push(this.download)};
          window.fetch=async (url,options)=>{
            window.fixtureInvoiceReads.push({url,authorization:options.headers.Authorization});
            return new Response('%PDF-test',{headers:{'Content-Type':'application/pdf'}});
          };
          window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));
        }`);
        const button='[aria-label="Download return statement"]';
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('${button}')?.getBoundingClientRect().height??0)>=43.99`);i++)await wait(30);
        const snapshot=await client.evaluate(`(()=>{const action=document.querySelector('${button}'),row=action?.closest('[data-message-id]'),expired=document.querySelector('[data-message-id="outdated-return"]');return {id:row?.dataset.messageId,text:row?.innerText,count:document.querySelectorAll('${button}').length,duplicates:document.querySelectorAll('[data-message-id="duplicate-return"]').length,expired:expired?.innerText}})()`);
        assert.equal(snapshot.id,'current-return');
        assert.equal(snapshot.count,1);
        assert.equal(snapshot.duplicates,0);
        assert.match(snapshot.text,/Your return statement is ready/);
        assert.match(snapshot.expired,/Past return statement update/);
        assert.equal(await client.evaluate('window.fixtureInvoiceReads.length'),0);
        const library = '[data-message-id="asked-for-statement"] a';
        const libraryAction = await client.evaluate(`(()=>{const link=document.querySelector('${library}');return {href:link?.getAttribute('href'),text:link?.textContent,label:link?.getAttribute('aria-label'),height:link?.offsetHeight}})()`);
        assert.match(libraryAction.href,/account#invoices$/);
        assert.match(libraryAction.text,/Open invoices/i);
        assert(libraryAction.height>=44,JSON.stringify(libraryAction));
        await client.evaluate(`document.querySelector('${button}').scrollIntoView({block:'end'})`);
        await wait(180);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-return-statement-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('${button}').click()`);
        for(let i=0;i<80&&!await client.evaluate('window.fixtureInvoiceDownloads.length===1');i++)await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureInvoiceDownloads'),['DB-Cinema-return-rentalA.pdf']);
        assert.deepEqual(await client.evaluate('window.fixtureInvoiceReads'),[{url:'/api/invoice/rentalA?phase=return',authorization:'Bearer fixture-token'}]);
        await client.evaluate(`window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'stale-security-deposit',sender:'system',text:'Stripe confirmed a stale £999.00 refund.',meta:{kind:'security_refund_confirmed'}},{_id:'security-hold',sender:'system',text:'Stripe confirmed this hold refund.',meta:{kind:'security_refund_confirmed'},securityRefund:{source:'captured_hold',amountPence:2500}},{_id:'security-deposit',sender:'system',text:'Stripe confirmed this security refund.',meta:{kind:'security_refund_confirmed'},securityRefund:{source:'deposit',amountPence:5000}}];window.dispatchEvent(new Event('fixture-thread'))`);
        const refundAction=`document.querySelector('[data-message-id="security-deposit"] ${button}')`;
        for(let i=0;i<80&&!await client.evaluate(`!!${refundAction}`);i++)await wait(30);
        const refunds=await client.evaluate(`(()=>({card:document.querySelector('[data-message-id="security-deposit"]')?.innerText,stale:document.querySelector('[data-message-id="stale-security-deposit"]')?.innerText,actions:document.querySelectorAll('${button}').length}))()`);
        assert.match(refunds.card,/Security refund confirmed[\s\S]*Refundable deposit[\s\S]*£50\.00[\s\S]*5–10 business days/);
        assert.match(refunds.stale,/Past security refund update/);
        assert.doesNotMatch(refunds.stale,/£999\.00|Stripe confirmed/);
        assert.equal(refunds.actions,1);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="security-hold"]')?.innerText`),/Captured security[\s\S]*£25\.00/);
        await client.evaluate(`${refundAction}.click()`);
        for(let i=0;i<80&&!await client.evaluate('window.fixtureInvoiceDownloads.length===2');i++)await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureInvoiceReads.at(-1)'),{url:'/api/invoice/rentalA?phase=return',authorization:'Bearer fixture-token'});
        await client.evaluate(`window.fixtureThreads.rentalA=[{_id:'stale-gaffer-return',sender:'bot',text:'Earlier reply',meta:{kind:'gaffer_return_statement'}},{_id:'gaffer-return',sender:'bot',text:'Your return statement is ready in Invoices.',meta:{kind:'gaffer_return_statement'},returnStatementReady:true}];window.dispatchEvent(new Event('fixture-thread'))`);
        const replyAction=`document.querySelector('[data-message-id="gaffer-return"] ${button}')`;
        for(let i=0;i<80&&!await client.evaluate(`!!${replyAction}`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelectorAll('${button}').length`),1);
        await client.evaluate(`${replyAction}.click()`);
        for(let i=0;i<80&&!await client.evaluate('window.fixtureInvoiceDownloads.length===3');i++)await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureInvoiceReads.at(-1)'),{url:'/api/invoice/rentalA?phase=return',authorization:'Bearer fixture-token'});
        await client.evaluate(`window.fixtureThreads.rentalA=[{_id:'stale-gaffer-invoice',sender:'bot',text:'Earlier reply',meta:{kind:'gaffer_rental_invoice',bookingId:'rentalB',invoiceAvailable:true}},{_id:'gaffer-invoice',sender:'bot',text:'Open Invoices to view documents for this rental.',meta:{kind:'gaffer_rental_invoice',bookingId:'rentalA',invoiceAvailable:true}}];window.dispatchEvent(new Event('fixture-thread'))`);
        const invoiceAction=`document.querySelector('[data-message-id="gaffer-invoice"] button')`;
        for(let i=0;i<80&&!await client.evaluate(`!!${invoiceAction}`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="stale-gaffer-invoice"] button')===null`),true);
        assert.match(await client.evaluate(`${invoiceAction}?.textContent`),/Download rental invoice/);
        await client.evaluate(`${invoiceAction}.click()`);
        for(let i=0;i<80&&!await client.evaluate('window.fixtureInvoiceDownloads.length===4');i++)await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureInvoiceReads.at(-1)'),{url:'/api/invoice/rentalA',authorization:'Bearer fixture-token'});
      }
      console.log('PASS floating chat opens the exact current return statement after explicit interaction at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_AUTOMATED_PARITY_ONLY === "1") {
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureInvoiceDownloads=[];window.fixtureInvoiceReads=[];HTMLAnchorElement.prototype.click=function(){window.fixtureInvoiceDownloads.push(this.download)};
        const originalFetch=window.fetch;window.fetch=async (url,options)=>{
          if(!String(url).startsWith('/api/invoice/'))return originalFetch(url,options);
          window.fixtureInvoiceReads.push({url,authorization:options.headers.Authorization,cache:options.cache});
          if(window.fixtureInvoiceReads.length===1)return new Response('unavailable',{status:503});
          return new Response('%PDF-test',{headers:{'Content-Type':'application/pdf'}});
        };
        window.fixtureThreads.rentalA=[
          {_id:'old-confirmation',sender:'system',text:'Booking details are being updated.',confirmationSuperseded:true,meta:{kind:'booking_confirmation',stage:'confirmed',bookingId:'rentalA',items:[{title:'Prior item',qty:1,heroImage:'/fixture-fx3.jpg'}]}},
          {_id:'current-confirmation',sender:'system',text:'Rental details are ready in your account.',meta:{kind:'booking_confirmation',stage:'active',bookingId:'rentalA',invoiceAvailable:true,items:[{title:'Sony FX3',qty:1,heroImage:'/fixture-fx3.jpg'}],itemCount:1}},
          {_id:'foreign-confirmation',sender:'system',text:'Other booking.',meta:{kind:'booking_confirmation',stage:'active',bookingId:'rentalB'}},
          {_id:'return-care',sender:'bot',text:'No routine cleaning is needed before return.',meta:{kind:'return_care_guidance'}}
        ];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="current-confirmation"] img')?.naturalWidth`);i++)await wait(30);
        const result=await client.evaluate(`(()=>{const row=id=>document.querySelector('[data-message-id="'+id+'"]'),card=row('current-confirmation').querySelector('[data-message-kind="confirmation"]'),old=row('old-confirmation'),care=row('return-care');return {current:card?.innerText,href:card?.querySelector('a')?.getAttribute('href'),photo:card?.querySelector('img')?.naturalWidth,history:old.querySelector('[data-testid="confirmation-history-card"]')?.innerText,historyActions:old.querySelectorAll('a,button,img').length,historyOpen:old.querySelector('details').open,care:care.innerText,fit:[card,old,care].every(el=>el.getBoundingClientRect().right<=innerWidth&&el.scrollWidth<=el.clientWidth+1)}})()`);
        assert.match(result.current,/Your rental is on hire[\s\S]*Sony FX3/);
        assert.equal(result.href,'/account?rental=rentalA#chat');
        assert.match(result.history,/Past booking update/);
        assert.doesNotMatch(result.history,/Prior item|Booking confirmed/);
        assert(result.photo>0&&result.historyActions===0&&!result.historyOpen&&result.fit,JSON.stringify(result));
        assert.match(result.care,/No routine cleaning needed[\s\S]*supplied case/);
        const invoice='[aria-label="Download rental invoice"]';
        assert.equal(await client.evaluate(`document.querySelectorAll('${invoice}').length`),1);
        assert.equal(await client.evaluate('window.fixtureInvoiceReads.length'),0);
        await client.evaluate(`document.querySelector('${invoice}').click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-message-id="current-confirmation"] [role="alert"]')?.innerText.includes('try again')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="current-confirmation"] [role="alert"]')?.innerText`),/Could not download/);
        assert.deepEqual(await client.evaluate('window.fixtureInvoiceDownloads'),[]);
        await client.evaluate(`document.querySelector('${invoice}').click()`);
        for(let i=0;i<80&&!await client.evaluate("window.fixtureInvoiceDownloads.length===1");i++)await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureInvoiceDownloads'),['DB-Cinema-invoice-rentalA.pdf']);
        assert.deepEqual(await client.evaluate('window.fixtureInvoiceReads'),Array.from({length:2},()=>({url:'/api/invoice/rentalA',authorization:'Bearer fixture-token',cache:'no-store'})));

        await client.evaluate(`document.querySelector('[data-testid="return-care-team-reply"]').click()`);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message Gaffer');
        assert.equal(await client.evaluate(`window.fixtureMutation??null`),null);
        for(const target of ['current-confirmation','return-care']){
          await client.evaluate(`document.querySelector('[data-message-id="${target}"]').scrollIntoView({block:'center'})`);
          await wait(240);
          fs.writeFileSync(`/tmp/dbc-gaffer-widget-${target}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
      }
      console.log('PASS floating rental confirmation, historical confirmation safety and return care cards at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_RENTAL_OUTCOME_ONLY === "1") {
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureThreads.rentalA=[
          {_id:'refund-old',sender:'system',text:'Original processing note',meta:{kind:'rental_refund_status',refundId:'refund-1',status:'processing',amountPence:4800}},
          {_id:'decision-old',sender:'system',text:'Initial review note',meta:{type:'rental_change_decision',requestKind:'handover',outcome:'approved',changeRequestId:'handover-1'}},
          {_id:'foreign-refund',sender:'owner',text:'Normal team message',meta:{kind:'rental_refund_status',refundId:'refund-1',status:'provider_confirmed',amountPence:6000}},
          {_id:'refund-current',sender:'system',text:'Current provider update',meta:{kind:'rental_refund_status',refundId:'refund-1',status:'needs_review',amountPence:4800,settledAmountPence:1800}},
          {_id:'decision-current',sender:'system',text:'Current request decision',meta:{type:'rental_change_decision',requestKind:'handover',decision:'declined',changeRequestId:'handover-1'}},
          {_id:'dates-approved',sender:'system',text:'Checking these dates with the team.',meta:{type:'rental_change_decision',requestKind:'dates',outcome:'approved',changeRequestId:'real-date-request'}},
          {_id:'equipment-approved',sender:'system',text:'We are preparing the quote.',meta:{type:'rental_change_decision',requestKind:'items',outcome:'approved',changeRequestId:'kit-request'}},
          {_id:'delivery-approved',sender:'system',text:'We are checking courier options.',meta:{type:'rental_change_decision',requestKind:'delivery',outcome:'approved',changeRequestId:'delivery-request'}},
          {_id:'cancellation-declined',sender:'system',text:'The team declined this request.',meta:{type:'rental_change_decision',requestKind:'cancel',outcome:'declined',changeRequestId:'cancel-request'}},
          {_id:'dates-closed',sender:'system',text:'The new dates could not be arranged.',meta:{type:'rental_change_decision',requestKind:'dates',outcome:'closed',changeRequestId:'real-date-request'}},
          {_id:'dates-foreign',sender:'owner',text:'A normal note with unsupported metadata.',meta:{type:'rental_change_decision',requestKind:'dates',outcome:'approved',changeRequestId:'real-date-request'}},
          {_id:'extension-confirmed',sender:'system',text:'The complete extension receipt is available.',meta:{kind:'extension_confirmed'},rentalExtensionConfirmation:{items:[{title:'Sony FX3',qty:1,end:Date.UTC(2030,0,4),imageSources:['/fixture-fx3.jpg']}],count:1,returnTime:'18:00',cardPaidPence:2000,creditAppliedPence:1000}},
          {_id:'addition-confirmed',sender:'system',text:'The complete addition receipt is available.',meta:{kind:'equipment_addition_applied'},rentalAdditionConfirmation:{title:'Sony 24–70mm',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),imageSources:['/fixture-fx3.jpg'],cardPaidPence:2000,creditAppliedPence:1000,securityChargePence:500}},
          {_id:'handover-current',sender:'system',text:'Keep the original time for other items.',meta:{kind:'rental_handover_applied',leg:'return',changes:[{title:'Sony FX3',qty:1,date:'2030-01-02',fromTime:'17:00',toTime:'18:00',imageSources:['/fixture-fx3.jpg']}],unchangedListingCount:1}}
        ];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="refund-current"] [data-testid="rental-change-message-card"]')`);i++)await wait(30);
        const updates=await client.evaluate(`(()=>{const row=id=>document.querySelector('[data-message-id="'+id+'"]'),card=id=>row(id).querySelector('[data-testid="rental-change-message-card"]');return {old:card('refund-old').querySelector('summary').textContent,current:card('refund-current').textContent,oldDecision:card('decision-old').querySelector('summary').textContent,decision:card('decision-current').textContent,handover:card('handover-current').textContent,foreign:!!card('foreign-refund'),layout:[...document.querySelectorAll('[data-testid="rental-change-message-card"]')].every(node=>{const box=node.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth&&node.scrollWidth<=node.clientWidth+1})}})()`);
        assert.match(updates.old,/Earlier refund update.*£48\.00/);
        assert.match(updates.current,/Refund needs review.*Confirmed so far.*£18\.00.*Still needs review.*£30\.00/);
        assert.match(updates.oldDecision,/Earlier request decision/);
        assert.match(updates.decision,/Time change request declined/);
        assert.match(updates.handover,/Return time changed.*Sony FX3.*17:00.*18:00.*1 listing keeps its previous return time/);
        assert(updates.layout&&!updates.foreign,JSON.stringify(updates));
        const requestCopy = await client.evaluate(`(() => Object.fromEntries(['dates-approved','dates-closed','equipment-approved','delivery-approved','cancellation-declined','dates-foreign'].map(id => [id, document.querySelector('[data-message-id="'+id+'"] [data-testid="rental-change-message-card"]')?.innerText ?? null])))()`);
        assert.match(requestCopy['dates-approved'], /Earlier request decision/);
        assert.match(requestCopy['dates-closed'], /Date change request closed[\s\S]*Your rental dates are unchanged/);
        assert.match(requestCopy['equipment-approved'], /Equipment change request[\s\S]*prepare a quote[\s\S]*stays the same/);
        assert.match(requestCopy['delivery-approved'], /Delivery request[\s\S]*Keep your original handover plans/);
        assert.match(requestCopy['cancellation-declined'], /Cancellation request declined[\s\S]*did not cancel your rental/);
        assert.equal(requestCopy['dates-foreign'], null);
        const receipt = await client.evaluate(`(() => {const node=document.querySelector('[data-testid="rental-extension-confirmed"]');return { text:node?.innerText, photo:node?.querySelector('img')?.src, links:node?.querySelectorAll('a').length };})()`);
        assert.match(receipt.text, /Extension confirmed[\s\S]*Sony FX3[\s\S]*4 Jan 2030 · 18:00 London time[\s\S]*Paid by card £20\.00[\s\S]*Account credit used £10\.00/);
        assert.match(receipt.photo, /fixture-fx3\.jpg/);
        assert.equal(receipt.links, 0);
        const additionReceipt = await client.evaluate(`(() => {const node=document.querySelector('[data-testid="rental-addition-confirmed"]');return { text:node?.innerText, photo:node?.querySelector('img')?.src, links:node?.querySelectorAll('a').length };})()`);
        assert.match(additionReceipt.text, /Equipment added[\s\S]*Sony 24–70mm[\s\S]*2[–-]4 Jan 2030[\s\S]*Paid by card £20\.00[\s\S]*Account credit used £10\.00[\s\S]*Includes refundable security £5\.00/);
        assert.match(additionReceipt.photo, /fixture-fx3\.jpg/);
        assert.equal(additionReceipt.links, 0);
        for(const [previous,current] of [['refund-old','refund-current'],['decision-old','decision-current'],['dates-approved','dates-closed']]){
          await client.evaluate(`(()=>{const row=document.querySelector('[data-message-id="${previous}"]');row.querySelector('summary').click();row.querySelector('details button').click()})()`);
          assert.equal(await client.evaluate(`document.activeElement?.closest('[data-message-id]')?.dataset.messageId`),current);
        }
        await client.evaluate(`document.querySelector('[data-message-id="refund-current"] section button').click()`);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message Gaffer');
        await client.evaluate(`document.querySelector('[data-message-id="dates-closed"] section button').click()`);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message Gaffer');
        assert.equal(await client.evaluate(`window.fixtureMutation??null`),null);
        for (const [suffix, target] of [['refund','refund-current'],['handover','handover-current']]) {
          await client.evaluate(`document.querySelector('[data-message-id="${target}"]').scrollIntoView({block:'center'})`);
          await wait(240);
          fs.writeFileSync(`/tmp/dbc-gaffer-widget-${suffix}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
      }
      console.log('PASS floating rental widget photo handover, split refund, scoped history links and composer focus at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_EQUIPMENT_ENQUIRY_ONLY === "1") {
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureThreads.rentalA=[{_id:'equipment-offer',sender:'bot',text:'Choose the listing you’d like to add.',meta:{catalogueItems:[{title:'Sony FX3',slug:'sony-fx3',listingId:'fixture-camera',category:'Cameras',imageSources:['/fixture-fx3.jpg'],availability:'unchecked',additionEnquiryDate:Date.UTC(2030,0,2)}]}}];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="equipment-offer"] button')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="equipment-offer"] button').textContent`),'Ask to add 1 unit');
        await client.evaluate(`document.querySelector('[data-message-id="equipment-offer"] button').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="equipment-addition-enquiry"] img')?.naturalWidth`);i++)await wait(30);
        const result=await client.evaluate(`(()=>{const receipt=document.querySelector('[data-testid="equipment-addition-enquiry"]'),img=receipt?.querySelector('img'),bounds=receipt?.getBoundingClientRect(),item=receipt?.querySelector('li strong')?.getBoundingClientRect(),photo=img?.getBoundingClientRect();return {text:receipt?.textContent,count:document.querySelectorAll('[data-testid="equipment-addition-enquiry"]').length,image:img?.naturalWidth,photoWidth:photo?.width,itemLines:item?Math.round(item.height/parseFloat(getComputedStyle(receipt.querySelector('li strong')).lineHeight)):null,imageBesideItem:photo?.right<item?.left,buttons:receipt?.querySelectorAll('button').length,left:bounds?.left,right:bounds?.right,mutation:window.fixtureMutation}})()`);
        assert.equal(result.count,1);
        assert.match(result.text,/Extra gear requested.*1 × Sony FX3.*2 Jan.*team will check/i);
        assert(result.image>0&&result.photoWidth<=74&&result.itemLines===1&&result.imageBesideItem&&result.buttons===0&&result.left>=0&&result.right<=width,JSON.stringify(result));
        assert.equal(result.mutation.ref,'rentalRequests.requestAdditionReview');
        assert.equal(result.mutation.args.bookingId,'rentalA');
        assert.deepEqual(result.mutation.args.lines,[{listingId:'fixture-camera',start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,2)}]);
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="equipment-offer"] button')?.disabled`),true);
        await client.evaluate(`document.querySelector('[data-testid="equipment-addition-enquiry"]').scrollIntoView({block:'end'})`);
        await wait(200);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-equipment-receipt-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'))`);
        for(let i=0;i<80&&await client.evaluate(`!!document.querySelector('[data-testid="equipment-addition-enquiry"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="equipment-addition-enquiry"]')`),false);
      }
      console.log('PASS floating Gaffer opens a rental, submits the exact addition enquiry and shows one scoped listing-photo receipt at 320px and 1280px.');
      return;
    }
    if (process.env.DBC_WIDGET_GEAR_LINK_ONLY === "1") {
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureThreads.rentalA=[{_id:'gear-a',sender:'bot',text:'Here is another option.',meta:{catalogueItems:[{title:'Sony FX3',slug:'sony-fx3',listingId:'fixture-camera',category:'Cameras',heroImage:'/fixture-fx3.jpg',availability:'dates_required'}]}},{_id:'owner-copy',sender:'owner',text:'Team reply',meta:{catalogueItems:[{title:'Private team note',slug:'fake-listing',listingId:'fixture-wrong'}]}}];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('[data-testid="gaffer-catalogue-request-change"]')?.getBoundingClientRect().height??0)>=43.99`);i++)await wait(30);
        const link=await client.evaluate(`(()=>{const action=document.querySelector('[data-testid="gaffer-catalogue-request-change"]');return {href:action?.getAttribute('href'),height:action?.getBoundingClientRect().height,staffAction:!!document.querySelector('[data-message-id="owner-copy"] [data-testid="gaffer-catalogue-request-change"]')}})()`);
        assert.equal(link.href,'/account?rental=rentalA&gearMessage=gear-a&gearListing=fixture-camera#chat');
        assert(link.height>=43.99&&!link.staffAction,JSON.stringify(link));
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
        await client.evaluate(`document.querySelector('[data-testid="gaffer-catalogue-request-change"]').click()`);
        for(let i=0;i<80&&!await client.evaluate(`location.pathname==='/account'`);i++)await wait(30);
        const destination=await client.evaluate(`({path:location.pathname,rental:new URLSearchParams(location.search).get('rental'),message:new URLSearchParams(location.search).get('gearMessage'),listing:new URLSearchParams(location.search).get('gearListing'),hash:location.hash})`);
        assert.deepEqual(destination,{path:'/account',rental:'rentalA',message:'gear-a',listing:'fixture-camera',hash:'#chat'},'Clicking retains the rental, message and selected listing without submitting a request');
      }
      console.log('PASS widget gear suggestions link to the exact saved message without submitting a request.');
      return;
    }
    if (process.env.DBC_WIDGET_TEAM_STATUS_ONLY === "1") {
      const button='[data-testid="widget-resume-gaffer"]';
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:`${origin}/auth`});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureTeamHandling={rentalA:true,support:false};window.fixtureThreads.rentalA=[{_id:'old-offer',sender:'bot',text:'Would you like me to connect you with the team?',meta:{offerHuman:true}}];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector(${JSON.stringify(button)})?.getBoundingClientRect().height??0)>=43.99`);i++)await wait(30);
        const initial=await client.evaluate(`(()=>{const dialog=document.querySelector('.chat-panel'),action=dialog.querySelector(${JSON.stringify(button)});return{team:/team support/i.test(dialog.querySelector('header').innerText),composer:!!dialog.querySelector('[aria-label="Message the team"]'),oldOffer:!!dialog.querySelector('[data-testid="human-handoff-offer"]'),height:action.getBoundingClientRect().height,overflow:dialog.scrollWidth>dialog.clientWidth}})()`);
        assert(initial.team&&initial.composer&&!initial.oldOffer&&initial.height>=43.99&&!initial.overflow,JSON.stringify(initial));
        await client.evaluate(`window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'team-reply',sender:'owner',text:'I can help with that.'}];window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="team-reply"]')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="team-reply"]')?.innerText??''`),/DB Cinema team[\s\S]*I can help with that/);
        assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-message-id="team-reply"]')?.innerText??''`),/Gaffer|Rental assistant/);
        const image=await client.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-team-${width}.png`,Buffer.from(image.data,'base64'));
        await client.evaluate(`window.fixtureResumeReject=true;document.querySelector(${JSON.stringify(button)}).focus();document.querySelector(${JSON.stringify(button)}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector(${JSON.stringify(button)})?.textContent==='Retry return to Gaffer'`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[aria-label="Team support status"] [role="alert"]')?.textContent??''`),/Couldn’t confirm the switch/);
        assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),'widget-resume-gaffer');
        await client.evaluate(`window.fixtureResumeReject=false;window.fixtureHoldResume=true;document.querySelector(${JSON.stringify(button)}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`typeof window.releaseFixtureResume==='function'`);i++)await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureMutation'),{ref:'chat.resumeGaffer',args:{token:'fixture-token',bookingId:'rentalA'}});
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(button)})?.getAttribute('aria-disabled')`),'true');
        await client.evaluate(`window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'resume',sender:'system',text:'Gaffer is available again.'}];window.releaseFixtureResume()`);
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.getAttribute('aria-label')==='Message Gaffer'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message Gaffer');
        assert.equal(await client.evaluate(`Boolean(document.querySelector(${JSON.stringify(button)})||document.querySelector('[data-testid="human-handoff-offer"]'))`),false);
        await client.evaluate(`window.fixtureTeamHandling.rentalA=true;window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(button)})`);i++)await wait(30);
        await client.evaluate(`{const action=document.querySelector(${JSON.stringify(button)});action.focus();action.click()}`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector(${JSON.stringify(button)})?.getAttribute('aria-disabled')==='true'`);i++)await wait(30);
        await client.evaluate(`{document.querySelector('.chat-panel header [aria-label="Close chat"]').focus();window.releaseFixtureResume()}`);
        for(let i=0;i<80&&await client.evaluate(`!!document.querySelector(${JSON.stringify(button)})`);i++)await wait(30);
        await wait(100);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-resume-retained-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Close chat','A delayed return to Gaffer respects focus that moved elsewhere in the widget');
        await client.evaluate(`window.fixtureTeamHandling={support:true,rentalA:false};window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'))`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(button)})`);i++)await wait(30);
        await client.evaluate(`window.fixtureHoldResume=false;document.querySelector(${JSON.stringify(button)}).click()`);
        assert.deepEqual(await client.evaluate('window.fixtureMutation'),{ref:'chat.resumeGaffer',args:{token:'fixture-token'}});
      }
      console.log('PASS floating chat team status and exact renter resume in rental and support scopes.');
      return;
    }
    if (process.env.DBC_GAFFER_SEND_DRAFT_RETRY_ONLY === "1") {
      await client.cmd("Page.navigate", { url: `${origin}/auth` });
      for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('.launcher')`);attempt++) await wait(30);
      const openScope = bookingId => client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:${JSON.stringify(bookingId)}}}))`);
      const input = '[aria-label="Message Gaffer"]';
      await openScope("rentalA");
      for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(input)})`);attempt++) await wait(30);
      await client.evaluate(`const field=document.querySelector(${JSON.stringify(input)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Keep the exact question');field.dispatchEvent(new Event('input',{bubbles:true}));window.fixtureRejectSend=true`);
      await client.evaluate(`document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
      for (let attempt=0;attempt<80&&!await client.evaluate('!!window.fixtureMutation?.args.requestId');attempt++) await wait(30);
      const originalId=await client.evaluate('window.fixtureMutation.args.requestId');
      await wait(150);
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(input)}).value`),"Keep the exact question","A failed send restores the renter's draft");
      await openScope("rentalB");
      await wait(100);
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(input)}).value`),"","An unrelated rental has a separate draft");
      await client.cmd("Page.navigate", { url: `${origin}/auth` });
      for(let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('.launcher')`);attempt++)await wait(30);
      await client.evaluate('window.fixtureRequestSequence=89');
      await openScope("rentalA");
      for(let attempt=0;attempt<80&&!await client.evaluate(`document.querySelector(${JSON.stringify(input)})?.value==='Keep the exact question'`);attempt++)await wait(30);
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(input)}).value`),"Keep the exact question");
      await client.evaluate(`window.fixtureRejectSend=false;document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
      await wait(250);
      assert.deepEqual(await client.evaluate('window.fixtureMutation.args'),{token:"fixture-token",bookingId:"rentalA",text:"Keep the exact question",requestId:originalId},"Retry reuses the rental's message identity across conversation switches");
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(input)}).value`),"");
      await client.evaluate(`const field=document.querySelector(${JSON.stringify(input)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Another saved question');field.dispatchEvent(new Event('input',{bubbles:true}));window.fixtureLoseStoredSend=true`);
      await client.evaluate(`document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
      for(let i=0;i<80&&!await client.evaluate(`document.querySelector('.chat-panel').textContent.includes('Another saved question') && document.querySelector(${JSON.stringify(input)})?.value===''`);i++)await wait(30);
      const recovered=await client.evaluate(`(()=>{const panel=document.querySelector('.chat-panel');return {visible:panel.textContent.includes('Another saved question'),draft:panel.querySelector(${JSON.stringify(input)}).value,stored:sessionStorage.getItem('dbc-gaffer-widget-draft-v1:'+JSON.stringify(['fixture-account','rentalA']))}})()`);
      assert.deepEqual(recovered,{visible:true,draft:"",stored:null},"The exact live receipt clears a saved message after a lost response");
      console.log("PASS Gaffer draft retry retains identity across reload and reconciles a committed message without a duplicate.");
      return;
    }
    if (process.env.DBC_WIDGET_SHORT_CANCELLATION_ONLY === "1") {
      for (const [width,height] of [[320,420],[390,460],[768,460],[1280,720]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:origin+"/auth"});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads&&!!document.querySelector('.launcher')`);i++)await wait(30);
        await client.evaluate(`window.fixtureHasCancellationStatus={rentalA:true};window.fixtureCancellation={rentalA:{status:'processing',settledBooking:{refundPence:123456,refundBreakdown:{rentalRefundPence:103456,securityRefundPence:20000},creditPence:700,creditOffsetPence:1300,refundState:'approval',holdState:'processing'}}};window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        const receipt=`document.querySelector('[data-testid="widget-cancellation-progress"]')`;
        for(let i=0;i<80&&!await client.evaluate(`!!(${receipt})`);i++)await wait(30);
        assert(await client.evaluate(`!!(${receipt})`),"The cancellation receipt loads for the selected rental");
        await wait(250);
        const layout=await client.evaluate(`(()=>{
          const panel=document.querySelector('.chat-panel'),receipt=${receipt},history=panel.querySelector('.overflow-y-auto'),composer=panel.querySelector('textarea'),send=panel.querySelector('[aria-label="Send message"]');
          const bounds=panel.getBoundingClientRect(),scroll=history.getBoundingClientRect(),sendBox=send.getBoundingClientRect();
          return {
            history:scroll.height,
            receiptInHistory:history.contains(receipt),
            sendVisible:sendBox.height>0&&sendBox.top>=bounds.top&&sendBox.bottom<=bounds.bottom&&sendBox.bottom<=innerHeight+1,
            composerVisible:composer.getBoundingClientRect().bottom<=bounds.bottom,
            receipt:receipt.innerText,
          };
        })()`);
        fs.writeFileSync(`/tmp/dbc-widget-short-cancellation-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(layout.history>=96&&layout.receiptInHistory&&layout.sendVisible&&layout.composerVisible,`Cancellation receipt leaves room for conversation and composer at ${width}×${height}: ${JSON.stringify(layout)}`);
        assert.match(layout.receipt,/£1,234\.56 card refund awaiting approval[\s\S]*Refundable security £200\.00[\s\S]*Card hold release is processing/);
        assert.doesNotMatch(layout.receipt,/refunded to/);
        const topReachable=await client.evaluate(`(()=>{
          const receipt=${receipt},history=receipt.closest('.overflow-y-auto');receipt.scrollIntoView({block:'start',behavior:'instant'});
          const title=receipt.querySelector('[role="status"] > span:first-child').getBoundingClientRect(),scroll=history.getBoundingClientRect();
          return title.top>=scroll.top-1&&title.bottom<=scroll.bottom+1;
        })()`);
        assert(topReachable,"The renter can scroll back to the receipt heading and exact amount");
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
      }
      console.log("PASS detailed cancellation receipt, conversation and composer fit four short widget viewports.");
      return;
    }
    if (process.env.DBC_WIDGET_CANCELLATION_STATUS_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        await client.cmd("Page.navigate",{url:origin+"/auth"});
        for(let i=0;i<80&&!await client.evaluate(`!!window.fixtureThreads && !!document.querySelector('.launcher')`);i++)await wait(30);
        const card = `document.querySelector('[data-testid="widget-cancellation-progress"]')`;
        const recovery = `document.querySelector('[data-testid="widget-cancellation-recovery"]')`;
        await client.evaluate(`window.fixtureCancellationError=true;window.fixtureHasCancellationStatus={rentalA:true};window.fixtureCancellation={rentalA:{status:'processing'}};window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalB'}}))`);
        for(let i=0;i<80&&!await client.evaluate(`window.fixtureCancellationReadArgs?.bookingId==='rentalB'`);i++)await wait(30);
        assert.equal(await client.evaluate(`Boolean(${recovery})`),false,'a first status failure for an unrelated rental does not show a cancellation error');
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        for(let i=0;i<80&&!await client.evaluate(`Boolean(${recovery}?.querySelector('button'))`);i++)await wait(30);
        assert.match(await client.evaluate(`${recovery}?.innerText`),/Couldn’t load your cancellation status/,'a cold status failure for a known cancellation offers recovery without a prior successful read');
        await client.evaluate(`${recovery}.querySelector('button').click()`);
        for(let i=0;i<80&&!await client.evaluate(`Boolean(${card})`);i++)await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureCancellationReadArgs'),{token:'fixture-token',bookingId:'rentalA',readAttempt:1});
        assert.match(await client.evaluate(`${card}.innerText`),/processing/);
        assert.doesNotMatch(await client.evaluate(`${card}.innerText`),/£|refunded/);
        await client.evaluate(`window.fixtureCancellationError=true;window.fixtureRejectCancellationReadAttempt=1;window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&!await client.evaluate(`Boolean(${recovery}?.querySelector('button'))`);i++)await wait(30);
        assert.match(await client.evaluate(`${recovery}.innerText`),/Couldn’t load your cancellation status/);
        assert.doesNotMatch(await client.evaluate(`${recovery}.innerText`),/Private|£|refunded/);
        await client.evaluate(`${recovery}.querySelector('button').click()`);
        for(let i=0;i<80&&!await client.evaluate(`Boolean(${card})`);i++)await wait(30);
        assert.deepEqual(await client.evaluate('window.fixtureCancellationReadArgs'),{token:'fixture-token',bookingId:'rentalA',readAttempt:2});
        assert.equal(await client.evaluate(`Boolean(${recovery})`),false);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),"Message Gaffer");
        await client.evaluate(`window.fixtureCancellation.rentalA={status:'attention'};window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&!await client.evaluate(`Boolean(${card}?.querySelector('button'))`);i++)await wait(30);
        await client.evaluate(`${card}.querySelector('button').click()`);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),"Message Gaffer");
        await client.evaluate(`window.fixtureCancellation.rentalA={status:'processing',settledBooking:{refundPence:4500,refundBreakdown:{rentalRefundPence:2500,securityRefundPence:2000},creditPence:700,refundState:'approval',holdState:'processing'}};window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&!await client.evaluate(`${card}?.innerText.includes('awaiting approval')`);i++)await wait(30);
        const partialText=await client.evaluate(`${card}.innerText`);
        assert.match(partialText,/Rental cancelled[\s\S]*£45\.00 card refund awaiting approval[\s\S]*£7\.00 account credit issued[\s\S]*Card hold release is processing/);
        assert.doesNotMatch(partialText,/refunded|Cancellation complete|£99\.99/);
        assert.equal(await client.evaluate(`${card}.scrollWidth<=${card}.clientWidth`),true);
        await client.evaluate(`window.fixtureCancellation.rentalA={status:'succeeded',settlement:{refundPence:4500,refundBreakdown:{rentalRefundPence:2500,securityRefundPence:2000},creditPence:700,creditOffsetPence:1300,unpaid:false}};window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&!await client.evaluate(`${card}?.innerText.includes('Cancellation complete')`);i++)await wait(30);
        const text = await client.evaluate(`${card}.innerText`);
        assert.match(text,/£45\.00 refunded to your original payment method[\s\S]*Rental refund £25\.00[\s\S]*Refundable security £20\.00[\s\S]*£7\.00 account credit issued[\s\S]*£13\.00 applied to a previous membership credit reversal/);
        const layout = await client.evaluate(`(() => {const card=${card};return {glyph:!!card.querySelector('[data-testid="chat-aperture-orbit"]'),rows:card.querySelector('[data-testid="cancellation-receipt-breakdown"]').children.length,fits:card.scrollWidth<=card.clientWidth};})()`);
        assert.deepEqual(layout,{glyph:true,rows:4,fits:true});
        assert.doesNotMatch(text,/£99\.99/);
        assert.equal(await client.evaluate(`Boolean(${card}.querySelector('button'))`),false);
        await client.evaluate(`[...document.querySelectorAll('.chat-panel button')].find(button=>button.textContent.trim()==='Switch to general support').click()`);
        for(let i=0;i<80&&await client.evaluate(`Boolean(${card})`);i++)await wait(30);
        assert.equal(await client.evaluate(`Boolean(${card})`),false);
        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
      }
      console.log("PASS floating cancellation status shows only this rental’s verified settlement and opens the composer for team review.");
      return;
    }
    if (process.env.DBC_WIDGET_VISIBLE_SCOPE_ONLY === "1") {
      for (const width of [320, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, mobile: width === 320, deviceScaleFactor: 1 });
        await client.cmd("Page.navigate", { url: origin + "/auth" });
        for (let attempt = 0; attempt < 100 && !await client.evaluate(`Boolean(document.querySelector('.launcher'))`); attempt++) await wait(50);
        const openRental = prompt => client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:${JSON.stringify({bookingId:"rentalA",prompt})}}))`);
        const input = '[aria-label="Message Gaffer"]';
        const panelHas = text => client.evaluate(`Boolean(document.querySelector('.chat-panel')?.textContent.includes(${JSON.stringify(text)}))`);
        await openRental("My rental draft");
        for (let attempt = 0; attempt < 80 && !await panelHas("Rental conversation"); attempt++) await wait(30);
        assert.equal(await panelHas("Rental conversation"), true);
        assert.equal(await panelHas("Rental chat"), true);
        assert.equal(await panelHas("Support conversation"), false);
        const scopeButton = `[...document.querySelectorAll('.chat-panel button')].find(button=>button.textContent.trim()==='Switch to general support')`;
        await wait(350);
        assert.ok(await client.evaluate(`${scopeButton}.offsetHeight`) >= 44);
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-visible-scope-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));

        await client.evaluate(`${scopeButton}.click()`);
        for (let attempt = 0; attempt < 80 && !await panelHas("Support conversation"); attempt++) await wait(30);
        assert.equal(await panelHas("Support conversation"), true);
        assert.equal(await panelHas("General support"), true);
        assert.equal(await panelHas("Rental conversation"), false);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(input)}).value`), "");
        assert.equal(await client.evaluate(`document.activeElement?.matches(${JSON.stringify(input)})`), true);

        await openRental();
        for (let attempt = 0; attempt < 80 && !await panelHas("Rental conversation"); attempt++) await wait(30);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(input)}).value`), "My rental draft");
        assert.equal(await client.evaluate('window.fixtureMutation??null'), null);
      }
      console.log("PASS Gaffer identifies the rental chat, lets the renter switch to general support, and retains separate drafts at 320 and 1280 px.");
      return;
    }
    if (process.env.DBC_GAFFER_STOCK_RETRY_ONLY === "1") {
      await client.cmd("Page.navigate", { url: `${origin}/auth` });
      for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('.launcher')`);attempt++) await wait(30);
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA',prompt:'My first question'}}));
        window.fixtureThreads.rentalA=[{_id:'unchecked',sender:'bot',text:'Stock not confirmed.',meta:{catalogueItems:[
          {title:'Sony FX3',slug:'sony-fx3',category:'Cameras',daily:48,availability:'unchecked',start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,3),pickupTime:'10:00',returnTime:'17:00'}
        ]}}];window.dispatchEvent(new Event('fixture-thread'));`);
      const control = '[data-testid="gaffer-catalogue-recheck"]';
      for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('${control}')`);attempt++) await wait(30);
      await client.evaluate(`document.querySelector('${control}').click();document.querySelector('${control}').click()`);
      const drafted = await client.evaluate(`({text:document.querySelector('[aria-label="Message Gaffer"]').value,focused:document.activeElement?.getAttribute('aria-label'),sent:window.fixtureMutation??null})`);
      assert.match(drafted.text,/^My first question\s+Could you check availability for Sony FX3 from 2030-01-02 at 10:00 until 2030-01-03 at 17:00 London time\?$/);
      assert.equal(drafted.focused,"Message Gaffer");
      assert.equal(drafted.sent,null);
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalB'}}))`);
      await wait(100);
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Message Gaffer"]').value`),"");
      console.log("PASS Gaffer stock retry adds an editable, deduplicated draft scoped to the current rental.");
      return;
    }
    if (process.env.DBC_GAFFER_DRAFT_SCOPE_ONLY === "1") {
      await client.cmd("Page.navigate", { url: `${origin}/auth` });
      for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('.launcher')`);attempt++) await wait(30);
      const openScope = (bookingId, prompt) => client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:${JSON.stringify({bookingId,prompt})}}))`);
      const input = '[aria-label="Message Gaffer"]';
      await openScope("rentalA", "A suggested message");
      for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(input)})`);attempt++) await wait(30);
      await client.evaluate(`const field=document.querySelector(${JSON.stringify(input)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'My private rental A draft');field.dispatchEvent(new Event('input',{bubbles:true}))`);
      await openScope("rentalB", "B suggested message");
      await wait(100);
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(input)}).value`),"B suggested message","The next rental never inherits another booking’s draft");
      await openScope("rentalA", "New suggestion for A");
      await wait(100);
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(input)}).value`),"My private rental A draft","Returning to the original rental restores its editable draft");
      await client.evaluate(`window.fixtureAccount={token:'another-account',me:{_id:'another'}};window.dispatchEvent(new Event('fixture-account'))`);
      await wait(100);
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(input)}).value`),"","Changing accounts clears private drafts");
      assert.equal(await client.evaluate('window.fixtureMutation??null'),null,"Switches do not send a draft automatically");
      console.log("PASS Gaffer drafts stay with the rental and account that created them.");
      return;
    }
    if (process.env.DBC_WIDGET_REMINDER_HISTORY_ONLY === "1") {
      for (const width of [320, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, mobile: width === 320, deviceScaleFactor: 1 });
        await client.cmd("Page.navigate", { url: origin + "/auth" });
        for (let attempt = 0; attempt < 100 && !await client.evaluate(`Boolean(window.fixtureThreads && document.querySelector('.launcher'))`); attempt++) await wait(50);
        const row = `[data-message-id="rental-pickup-reminder"]`;
        const returnRow = `[data-message-id="rental-return-reminder"]`;
        await client.evaluate(`window.fixtureReminderNow=Date.now();const pickupAt=window.fixtureReminderNow+5000,returnAt=window.fixtureReminderNow+12000;window.fixtureThreads.rentalA=[{_id:'rental-pickup-reminder',sender:'system',at:pickupAt-3600000,reminderServerNow:window.fixtureReminderNow,text:'Scheduled pickup: 10:00 London time. Items: 1× Sony FX3 camera.',meta:{kind:'rental_chat_reminder',reminderKind:'pickup',reminderDueAt:pickupAt-3600000}},{_id:'rental-return-reminder',sender:'system',at:returnAt-3600000,reminderServerNow:window.fixtureReminderNow,text:'Scheduled return: 17:00 London time. Items: 1× Sony FX3 camera.',meta:{kind:'rental_chat_reminder',reminderKind:'return',reminderDueAt:returnAt-3600000}}];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector(${JSON.stringify(row)})`); attempt++) await wait(50);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(row)}).innerText`),/Your pickup is coming up/);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(returnRow)}).innerText`),/Return checklist/);
        await client.evaluate(`window.realReminderNow=Date.now;Date.now=()=>window.realReminderNow()+6000;document.dispatchEvent(new Event('visibilitychange'))`);
        for (let attempt = 0; attempt < 60 && !await client.evaluate(`!!document.querySelector(${JSON.stringify(row)}+' details')`); attempt++) await wait(30);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(row)}).innerText`),/Check your pickup time/);
        assert.doesNotMatch(await client.evaluate(`document.querySelector(${JSON.stringify(row)}).innerText`),/10:00 London time|pickup is coming up/);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(returnRow)}).innerText`),/Return checklist/,'Future returns stay actionable');
        await client.evaluate(`document.querySelector(${JSON.stringify(row)}+' summary').click()`);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(row)}).innerText`),/10:00 London time/);
        await client.evaluate(`Date.now=()=>window.realReminderNow()+13000;document.dispatchEvent(new Event('visibilitychange'))`);
        for (let attempt = 0; attempt < 60 && !await client.evaluate(`!!document.querySelector(${JSON.stringify(returnRow)}+' details')`); attempt++) await wait(30);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(returnRow)}).innerText`),/Check your return time/);
        assert.doesNotMatch(await client.evaluate(`document.querySelector(${JSON.stringify(returnRow)}).innerText`),/17:00 London time|Return checklist/);
        await client.evaluate(`document.querySelector(${JSON.stringify(row)}+' [data-testid="reminder-reply-button"]').click()`);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('placeholder')`),"Ask about gear or dates…");
      }
      console.log("PASS storefront rental reminder updates live, collapses the older plan and focuses the reply composer.");
      return;
    }
    if (process.env.DBC_WIDGET_EXTENSION_LINK_ONLY === "1") {
      for (const width of [320,768,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,mobile:width<600,deviceScaleFactor:1});
        const fixtureSearch = `?extension-link=${width}`;
        await client.cmd("Page.navigate",{url:origin+"/auth"+fixtureSearch});
        for(let i=0;i<160&&!await client.evaluate(`location.search === ${JSON.stringify(fixtureSearch)} && !!window.fixtureThreads && !!document.querySelector('.launcher')`);i++)await wait(30);
        assert.equal(await client.evaluate(`location.search === ${JSON.stringify(fixtureSearch)} && !!window.fixtureThreads && !!document.querySelector('.launcher')`),true,"The new fixture document must be ready before updating the thread");
        await client.evaluate(`window.fixtureRentalActions={rentalA:{status:'confirmed',actionReady:true,canRequestDelivery:true}};window.fixtureExtensionState={rentalA:{actionReady:true,locked:false,requests:[]}};window.fixtureThreads.rentalA=[{_id:'estimate-a',sender:'bot',text:'Here are your extension dates.',meta:{extensionOffer:{bookingId:'rentalA',quoteStatus:'duration_required',items:[{index:0,title:'Camera',qty:1}]} }},{_id:'return-action-a',sender:'bot',text:'You can ask for another return time.',meta:{renterAction:{kind:'handover',handoverKind:'return'}}},{_id:'owner-delivery',sender:'owner',text:'Choose how to receive this rental.',meta:{renterAction:{kind:'delivery'}}},{_id:'user-copy-a',sender:'renter',text:'My message',meta:{renterAction:{kind:'cancel'}}},{_id:'verification-action-a',sender:'bot',text:['Please keep your documents private.','[Open the old verification](/account/verification/rentalA)','[Continue now](https://verify.didit.me/earlier-link)','[Open contact form](/contact)'].join(String.fromCharCode(10)),meta:{renterAction:{kind:'verification'}}},{_id:'verification-only-a',sender:'bot',text:'[Continue verification](https://verify.didit.me/old-only)',meta:{renterAction:{kind:'verification'}}}];window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
        await client.evaluate(`{
          window.fixtureRentalActions.rentalA={...window.fixtureRentalActions.rentalA,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),items:[{title:'Sony FX3',qty:1,imageSources:['/fixture-fx3.jpg']},{title:'Sony lens',qty:2,imageSources:['/fixture-fx6.jpg']}]};
          window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'cancel-summary',sender:'renter',text:'Please cancel this rental.',meta:{type:'rental_change_request',kind:'cancel',cancellationChoice:'credit'}}];
          window.dispatchEvent(new Event('fixture-thread'));
        }`);
        // Navigation can finish before the chat and query subscriptions mount.
        // Re-dispatch the fixture notifications until the actual card appears.
        for(let i=0;i<160&&!await client.evaluate(`!!document.querySelector('[data-message-id="cancel-summary"] [data-testid="cancellation-rental-kit"]')`);i++) {
          await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));window.dispatchEvent(new Event('fixture-thread'))`);
          await wait(30);
        }
        const cancellation=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="cancel-summary"] [data-testid="rental-schedule-request-card"]');if(!card)return null;return {text:card.innerText,rows:card.querySelectorAll('[data-testid="cancellation-rental-kit"] li').length,fits:card.scrollWidth<=card.clientWidth+1&&card.getBoundingClientRect().right<=innerWidth};})()`);
        assert(cancellation && cancellation.rows===2 && cancellation.fits, `Cancellation summary fits at ${width}: ${JSON.stringify(cancellation)}`);
        assert.match(cancellation.text,/Rental dates.*Items in this rental.*Sony FX3.*Sony lens/s);
        await client.evaluate(`document.querySelector('[data-message-id="cancel-summary"]').scrollIntoView({block:'center',behavior:'instant'})`);
        fs.writeFileSync(`/tmp/dbc-widget-cancellation-summary-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`window.fixtureThreads.rentalA=window.fixtureThreads.rentalA.filter(m=>m._id!=='cancel-summary');window.dispatchEvent(new Event('fixture-thread'))`);
        await client.evaluate(`{
          const originalEnd=Date.UTC(2030,0,4);
          window.fixtureThreads.rentalA=[{_id:'stale-estimate',sender:'bot',text:'Here is your extension estimate.',meta:{extensionOffer:{bookingId:'rentalA',quoteStatus:'available',total:999,availableIndexes:[0],availableItems:[{index:0,listingId:'camera',qty:1,title:'Sony FX3',originalEnd,originalReturnTime:'17:00'}]}}},...window.fixtureThreads.rentalA];
          window.fixtureThreads.rentalA.push({_id:'schedule-request',sender:'renter',text:'Could I bring both listings back later?',meta:{type:'rental_change_request',kind:'handover',requestedHandover:{kind:'return',time:'19:00',lineIndexes:[0,1]}}});
          window.fixtureThreads.rentalA.push({_id:'schedule-decision',sender:'system',text:'The team can arrange the return time.',meta:{type:'rental_change_decision',requestKind:'handover',outcome:'approved',changeRequestId:'timing',requestMessageId:'schedule-request'}});
          window.fixtureExtensionState.rentalA={...window.fixtureExtensionState.rentalA,items:[{index:0,listingId:'lens',qty:1,end:originalEnd,returnTime:'17:00'}]};
          window.dispatchEvent(new Event('fixture-thread'));
        }`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="stale-estimate"] [data-testid="gaffer-extension-card"]')`);i++)await wait(30);
        const staleRow='[data-message-id="stale-estimate"]';
        const requestCard=await client.evaluate(`document.querySelector('[data-message-id="schedule-request"] [data-testid="rental-schedule-request-card"]')?.innerText`);
        assert.match(requestCard,/Return time change requested.*2 listings.*19:00 London time/s,"The signed-in widget renders the renter’s exact timing request");
        assert.equal(await client.evaluate(`(() => {
          document.querySelector('[data-message-id="schedule-request"] button').click();
          return document.activeElement?.closest('[data-message-id]')?.dataset.messageId;
        })()`),"schedule-decision","The signed-in widget opens the matching decision in place");
        const staleEstimate=await client.evaluate(`document.querySelector(${JSON.stringify(staleRow)}).innerText`);
        assert.match(staleEstimate,/Estimate out of date/,'An estimate for replaced equipment shows stale status in the storefront');
        assert.doesNotMatch(staleEstimate,/£999\\.00|Availability checked/);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(staleRow)}+' a').getAttribute('href')`),'/account?rental=rentalA&extensionMessage=stale-estimate#chat');
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(staleRow)}+' a').innerText`),/Check new extension/);
        await client.evaluate(`document.querySelector(${JSON.stringify(staleRow)}).scrollIntoView({block:'center',behavior:'instant'})`);
        const staleLayout=await client.evaluate(`(()=>{const card=document.querySelector(${JSON.stringify(staleRow)}+' [data-testid="gaffer-extension-card"]'),action=card.querySelector('a'),bounds=card.getBoundingClientRect();return {fits:card.scrollWidth<=card.clientWidth+1&&bounds.right<=innerWidth,height:action.offsetHeight}})()`);
        assert(staleLayout.fits&&staleLayout.height>=44,JSON.stringify(staleLayout));
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-stale-extension-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`{
          window.fixtureExtensionState.rentalA.items[0].listingId='camera';
          window.fixtureExtensionState.rentalA={...window.fixtureExtensionState.rentalA};
          window.dispatchEvent(new Event('fixture-thread'));
        }`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(staleRow)}+' [data-testid="extension-offer-total"]')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(staleRow)}+' [data-testid="extension-offer-total"]').innerText`),/£999\.00/,'A matching current rental can still see the exact quoted amount');
        const link='[data-message-id="estimate-a"] a[href*="extensionMessage"]';
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector(${JSON.stringify(link)})?.getBoundingClientRect().height??0)>=43.99`);i++)await wait(30);
        const action=await client.evaluate(`(()=>{const link=document.querySelector(${JSON.stringify(link)});return {href:link?.getAttribute('href'),text:link?.textContent,height:link?.getBoundingClientRect().height}})()`);
        assert.equal(action.href,"/account?rental=rentalA&extensionMessage=estimate-a#chat");
        assert.equal(action.text,"Review extension in rental chat");
        assert(action.height>=43.99, JSON.stringify(action));
        for(let i=0;i<80&&!await client.evaluate(`(document.querySelector('[data-message-id="return-action-a"] a')?.getBoundingClientRect().height??0)>=43.99`);i++)await wait(30);
        const request=await client.evaluate(`(()=>{const link=document.querySelector('[data-message-id="return-action-a"] a');return {href:link?.getAttribute('href'),text:link?.textContent,height:link?.getBoundingClientRect().height,userLink:!!document.querySelector('[data-message-id="user-copy-a"] a')}})()`);
        assert.equal(request.href,"/account?rental=rentalA&requestMessage=return-action-a#chat");
        assert.match(request.text,/Change return time/);
        assert(request.height>=43.99&&!request.userLink,JSON.stringify(request));
        const ownerRequest = await client.evaluate(`(()=>{const link=document.querySelector('[data-message-id="owner-delivery"] a');return {href:link?.getAttribute('href'),height:link?.offsetHeight,text:link?.textContent}})()`);
        assert.equal(ownerRequest.href,"/account?rental=rentalA&requestMessage=owner-delivery#chat");
        assert.match(ownerRequest.text,/delivery/i);
        assert(ownerRequest.height>=44,JSON.stringify(ownerRequest));
        const verificationRow='[data-message-id="verification-action-a"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(verificationRow)}+' a[href="/contact"]')`);i++)await wait(30);
        const verification=await client.evaluate(`(()=>{const row=document.querySelector(${JSON.stringify(verificationRow)});return {text:row.innerText,actions:[...row.querySelectorAll('a')].map(link=>link.getAttribute('href'))}})()`);
        assert.deepEqual(verification.actions,["/contact","/account?rental=rentalA&requestMessage=verification-action-a#chat"]);
        assert.match(verification.text,/Please keep your documents private.*Check verification status/s);
        assert.doesNotMatch(verification.text,/old verification|Continue now|earlier-link|unavailable/);
        const verificationOnly=await client.evaluate(`(()=>{const row=document.querySelector('[data-message-id="verification-only-a"]');return {recovery:!!row.querySelector('[data-testid="chat-link-recovery"]'),actions:[...row.querySelectorAll('a')].map(link=>link.getAttribute('href'))}})()`);
        assert.deepEqual(verificationOnly,{recovery:false,actions:["/account?rental=rentalA&requestMessage=verification-only-a#chat"]});
        assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="verification-only-a"] .msg-left')`),false,'A replaced provider-link-only message leaves no empty bubble');
        await client.evaluate(`window.fixtureThreads.rentalA.find(message=>message._id==='verification-only-a').text='[Continue verification](https://verify.didit.me/old-only).';window.dispatchEvent(new Event('fixture-thread'))`);
        await wait(60);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="verification-only-a"] .msg-left')`),false,'Punctuation after an old link does not leave a bubble');
        await client.evaluate(`window.fixtureRentalActionFailure=true;window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="return-action-a"] button')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="return-action-a"]').innerText`),/Couldn’t check this request/);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="return-action-a"] a[href*="requestMessage"]')`),false);
        await client.evaluate(`document.querySelector('[data-message-id="return-action-a"] button').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="return-action-a"] a[href*="requestMessage"]')`);i++)await wait(30);
        assert(await client.evaluate(`!!document.querySelector('[data-message-id="return-action-a"] a[href*="requestMessage"]')`),'Successful capability retry restores the exact request link');
        await client.evaluate(`window.fixtureRentalActions.rentalA={status:'cancelled',actionReady:false};window.fixtureExtensionState.rentalA={actionReady:false,locked:true,requests:[]};window.dispatchEvent(new Event('fixture-thread'))`);
        for(let i=0;i<80&&await client.evaluate(`!!document.querySelector('[data-message-id="return-action-a"] a[href*="requestMessage"]')`);i++)await wait(30);
        const cancelled=await client.evaluate(`(()=>{const active=['estimate-a','return-action-a','owner-delivery'];return active.map(id=>{const row=document.querySelector('[data-message-id="'+id+'"]');return {link:!!row?.querySelector('a[href*="Message="]'),text:row?.innerText}})})()`);
        for(const entry of cancelled){assert.equal(entry.link,false,'A now-unavailable request must not be presented as an actionable link');assert.match(entry.text,/currently unavailable/i);}
        assert(await client.evaluate(`!!document.querySelector('[data-message-id="verification-only-a"] a[href*="requestMessage"]')`),'A verification status link remains independent of rental-change eligibility');
        assert(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth`),'The unavailable request status stays within the viewport');
        fs.writeFileSync(`/tmp/dbc-gaffer-widget-request-status-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));


        assert.equal(await client.evaluate('window.fixtureMutation??null'),null);
      }
      console.log("PASS storefront Gaffer points to the exact rental and saved extension estimate.");
      return;
    }
    if (process.env.DBC_WIDGET_NOTIFICATION_SYNC_ONLY === "1") {
      await client.cmd("Emulation.setDeviceMetricsOverride", {width:320,height:844,mobile:true,deviceScaleFactor:1});
      await client.cmd("Page.navigate", {url:origin + "/auth"});
      for (let attempt=0;attempt<100&&!await client.evaluate(`Boolean(window.fixtureThreads && document.querySelector('.launcher'))`);attempt++) await wait(50);
      await client.evaluate(`window.fixtureThreads.support=[{_id:'account-question',sender:'renter',text:'Can you help?'},{_id:'account-answer',sender:'bot',text:'Of course, what do you need?',notificationPromptAnchor:true}];window.dispatchEvent(new Event('fixture-thread'));window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'))`);
      for (let attempt=0;attempt<120&&!await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`);attempt++) await wait(50);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),true,'First answer opens the notification invitation');
      await client.evaluate(`(()=>{const key='dbc_chat_notification_offer:fixture-account';localStorage.setItem(key,'dismissed');window.dispatchEvent(new StorageEvent('storage',{key,newValue:'dismissed',storageArea:localStorage}));})()`);
      await wait(100);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),false,'Dismissing the invitation in another tab hides it in the current storefront');
      await client.evaluate(`(()=>{const key='dbc_chat_notification_offer:fixture-account';localStorage.removeItem(key);window.dispatchEvent(new StorageEvent('storage',{key,oldValue:'dismissed',storageArea:localStorage}));})()`);
      await wait(100);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),true,'Clearing the same renter’s dismissal in another tab restores the invitation');
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:chat-notification-offer-dismissed',{detail:'another-account'}))`);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),true,'Another account cannot hide the invitation');
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:chat-notification-offer-dismissed',{detail:'fixture-account'}))`);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),false,'The mounted widget immediately respects a dismissal in the account chat');
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:chat-notification-offer-reset',{detail:'fixture-account'}))`);
      await client.evaluate(`window.__notificationDismissed=[];window.addEventListener('dbc:chat-notification-offer-dismissed',event=>window.__notificationDismissed.push(event.detail));document.querySelector('[aria-label="Chat notification setup"] button').click()`);
      assert.deepEqual(await client.evaluate(`window.__notificationDismissed`),['fixture-account'],'Not now publishes only the current renter’s dismissal');
      await client.cmd("Network.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 16_3_1 like Mac OS X) AppleWebKit/605.1.15 Version/16.3 Mobile Safari/604.1" });
      await client.cmd("Page.reload", {ignoreCache:true});
      for (let attempt=0;attempt<100&&!await client.evaluate(`Boolean(window.fixtureThreads && document.querySelector('.launcher'))`);attempt++) await wait(50);
      await client.evaluate(`window.fixtureThreads.support=[{_id:'legacy-question',sender:'renter',text:'Can you help?'},{_id:'legacy-answer',sender:'bot',text:'Of course, what do you need?',notificationPromptAnchor:true}];window.dispatchEvent(new Event('fixture-thread'));window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'))`);
      for (let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="legacy-answer"]')`);attempt++) await wait(50);
      await wait(600);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="legacy-answer"]')`),true);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),false,'The answer still appears on iOS 16.3 without an unusable notification invitation');
      console.log("PASS storefront notification dismissal and restoration across tabs.");
      return;
    }
    for (const device of process.env.DBC_WIDGET_RENTAL_ONLY === "1" ? [] : [{ name: "phone-320x640", width: 320, height: 640, mobile: true }, { name: "phone-320x667", width: 320, height: 667, mobile: true }, { name: "phone-320", width: 320, height: 844, mobile: true }, { name: "phone-390x844", width: 390, height: 844, mobile: true }, { name: "phone-430x932", width: 430, height: 932, mobile: true }, { name: "tablet-768x900", width: 768, height: 900, mobile: false }, { name: "desktop-1440x900", width: 1440, height: 900, mobile: false }]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { ...device, deviceScaleFactor: 1 });
      await client.cmd("Page.navigate", { url: origin });
      await client.cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: device.width === 320 ? "reduce" : "no-preference" }] });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[aria-label="Contact us — chat with Gaffer"]')`); attempt++) await wait(50);
      await wait(300);
      const launcher = await client.evaluate(`(()=>{const e=document.querySelector('[aria-label="Contact us — chat with Gaffer"]'),r=e?.getBoundingClientRect();return{exists:!!e,display:e&&getComputedStyle(e).display,width:r?.width,height:r?.height,right:innerWidth-r?.right,bottom:innerHeight-r?.bottom}})()`);
      assert(launcher.exists && launcher.display !== "none", `Gaffer launcher is available at ${device.width}px: ${JSON.stringify(launcher)}`);
      if (device.mobile) assert(launcher.width >= 44 && launcher.height >= 44 && launcher.right >= 10, `Mobile launcher remains a clear, reachable touch target at ${device.width}px: ${JSON.stringify(launcher)}`);
      const collision = await client.evaluate(`(()=>{const field=document.querySelector('.searchField')?.getBoundingClientRect(),chip=document.querySelector('[aria-label="Have AI assemble your kit"]')?.getBoundingClientRect(),input=document.querySelector('.inputShell input')?.getBoundingClientRect(),launcher=document.querySelector('[aria-label="Contact us — chat with Gaffer"]')?.getBoundingClientRect();const overlaps=(a,b)=>!!a&&!!b&&a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;return{fieldRight:field?.right,chipRight:chip?.right,inputWidth:input?.width,launcherLeft:launcher?.left,fieldOverlap:overlaps(field,launcher),chipOverlap:overlaps(chip,launcher)}})()`);
      assert.equal(collision.fieldOverlap, false, `The home search control clears the floating launcher at ${device.width}px: ${JSON.stringify(collision)}`);
      assert.equal(collision.chipOverlap, false, `“Find your kit” remains fully tappable beside the floating launcher at ${device.width}px: ${JSON.stringify(collision)}`);
      if(device.width<640 && process.env.DBC_GAFFER_WIDGET_ONLY!=='1') assert(collision.inputWidth>=100, `The phone search field keeps enough room for a readable hint at ${device.width}px: ${JSON.stringify(collision)}`);
      fs.writeFileSync(`/tmp/dbc-home-search-launcher-${device.name}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false })).data, "base64"));
      assert(await client.evaluate(`document.querySelector('[aria-label="Contact us — chat with Gaffer"]')?.textContent?.includes('G')`), `Closed Gaffer launcher shows its avatar at ${device.width}px`);
      await client.evaluate(`document.querySelector('[aria-label="Contact us — chat with Gaffer"]').click()`);
      await wait(750);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Contact us — chat with Gaffer"]')`), false, `The floating launcher disappears while Gaffer is open at ${device.width}px`);
      assert(await client.evaluate(`!!document.querySelector('.chat-panel [aria-label="Close chat"]')`), `The open panel keeps one visible close control at ${device.width}px`);
      if (device.mobile) assert(await client.evaluate(`!!document.querySelector('button[aria-label="Close Gaffer chat"]')`), `The phone panel dims the page behind it at ${device.width}px`);
       if (device.mobile) {
         const panel = await client.evaluate(`(()=>{const r=document.querySelector('.chat-panel')?.getBoundingClientRect();return{top:r?.top,bottom:r?.bottom,height:r?.height,viewport:innerHeight}})()`);
         fs.writeFileSync(`/tmp/dbc-gaffer-panel-${device.name}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false })).data, "base64"));
         assert(panel.height <= panel.viewport * 0.90 + 1 && panel.top >= 0 && panel.bottom <= panel.viewport, `The Gaffer panel stays compact and inside the phone viewport at ${device.width}px: ${JSON.stringify(panel)}`);
         const controls = await client.evaluate(`(()=>{const p=document.querySelector('.chat-panel').getBoundingClientRect(), els=[...document.querySelectorAll('.chat-panel button.chip-in, .chat-panel [aria-label="Message Gaffer"], .chat-panel [aria-label="Send message"], .chat-panel [aria-label="Close chat"]')];return els.map(e=>{const r=e.getBoundingClientRect();return {label:e.getAttribute('aria-label')||e.textContent.trim(),left:r.left,right:r.right,top:r.top,bottom:r.bottom,inside:r.left>=p.left-1&&r.right<=p.right+1&&r.top>=p.top-1&&r.bottom<=p.bottom+1}})})()`);
         assert(controls.length>=9 && controls.every(control=>control.inside), `Idle suggestions and composer remain inside the compact panel at ${device.width}px: ${JSON.stringify(controls)}`);
       }
      const greeting = await client.evaluate(`document.querySelector('.chat-panel .msg-left .whitespace-pre-wrap')?.textContent?.trim() ?? ''`);
      assert.match(greeting, /^Hi! I'm Gaffer\./, `The initial Gaffer greeting renders the assistant name as text at ${device.width}px`);
      assert(!greeting.includes("**"), `The initial Gaffer greeting contains no unrendered Markdown at ${device.width}px`);
      const quickReplies = await client.evaluate(`(()=>[...document.querySelectorAll('.chat-panel button')].filter(b=>b.classList.contains('chip-in')).map(b=>{const r=b.getBoundingClientRect();return{text:b.textContent.trim(),width:r.width,height:r.height}}))()`);
      assert(quickReplies.length > 0, `The real Gaffer quick replies render at ${device.width}px`);
      if (device.mobile) console.log(`QUICK REPLIES ${device.width}px ${JSON.stringify(quickReplies)}`);
      if (device.mobile) assert(quickReplies.every(chip => Math.round(chip.height) >= 44), `Gaffer quick replies meet the 44px phone touch target at ${device.width}px: ${JSON.stringify(quickReplies)}`);
      if (device.mobile) {
        const rail = await client.evaluate("(()=>{const e=document.querySelector('.chat-panel [aria-label^=\"Suggested replies\"]'),s=e&&getComputedStyle(e),r=e?.getBoundingClientRect();return{exists:!!e,scrollWidth:e?.scrollWidth,clientWidth:e?.clientWidth,overflowX:s?.overflowX,flexWrap:s?.flexWrap,left:r?.left,right:r?.right}})()");
        assert(rail.exists&&rail.scrollWidth<=rail.clientWidth+1, "Gaffer suggestions fit the phone panel without horizontal clipping at "+device.width+"px: "+JSON.stringify(rail));
        const visualPass=process.env.DBC_VISUAL_PASS||"baseline";
        fs.writeFileSync("/tmp/dbc-gaffer-chips-pass"+visualPass+"-"+device.name+"-start.png",Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        const lastReply=await client.evaluate("(()=>{const rail=document.querySelector('.chat-panel [aria-label^=\"Suggested replies\"]'),items=[...rail.querySelectorAll('button.chip-in')];const r=items.at(-1).getBoundingClientRect(),box=rail.getBoundingClientRect();return{label:items.at(-1).textContent.trim(),left:r.left,right:r.right,railLeft:box.left,railRight:box.right}})()");
        assert(lastReply.left>=rail.left-1&&lastReply.right<=rail.right+1,"The final quick reply remains reachable at "+device.width+"px: "+JSON.stringify(lastReply));
        fs.writeFileSync("/tmp/dbc-gaffer-chips-pass"+visualPass+"-"+device.name+"-end.png",Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      }
      else assert(quickReplies.every(chip => Math.round(chip.height) >= 36), `Gaffer quick replies remain comfortably tappable off-phone at ${device.width}px: ${JSON.stringify(quickReplies)}`);
      const disabledSend = await client.evaluate(`(()=>{const b=document.querySelector('.chat-panel button[aria-label="Send message"]'),s=b&&getComputedStyle(b),icon=b?.querySelector('svg'),path=icon?.querySelector('path');return{exists:!!b,disabled:b?.disabled,title:b?.title,color:s?.color,background:s?.backgroundColor,opacity:s?.opacity,iconStroke:path&&getComputedStyle(path).stroke}})()`);
      assert(disabledSend.exists && disabledSend.disabled, `The send control is correctly disabled before typing at ${device.width}px`);
      assert.equal(disabledSend.title, "Type a message to enable sending", `The disabled send control explains how to enable it at ${device.width}px`);
      assert.equal(disabledSend.opacity, "1", `The disabled send icon is not faded into invisibility at ${device.width}px`);
      assert.equal(disabledSend.iconStroke, disabledSend.color, `The send glyph remains visible in the disabled state at ${device.width}px`);
      assert.equal(disabledSend.background, "rgb(38, 35, 32)", `The disabled state uses a deliberate neutral surface at ${device.width}px`);
      assert.equal(disabledSend.color, "rgb(197, 171, 145)", `The disabled send glyph keeps readable contrast at ${device.width}px`);
      assert.equal(await client.evaluate(`document.querySelector('#gaffer-send-hint')?.textContent?.trim()`), "Type a message to enable sending.", `Screen readers receive the disabled-state explanation at ${device.width}px`);
      const composer = await client.evaluate(`(()=>{const e=document.querySelector('[aria-label="Message Gaffer"]'),s=getComputedStyle(e),c=document.createElement('canvas').getContext('2d');c.font=s.font;return{placeholder:e.placeholder,textWidth:c.measureText(e.placeholder).width,available:e.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)}})()`);
      assert(composer.textWidth <= composer.available, `The short composer hint fits without clipping at ${device.width}px: ${JSON.stringify(composer)}`);
      const panel = await client.evaluate(`(()=>{const e=document.querySelector('.chat-panel'),r=e?.getBoundingClientRect();return{exists:!!e,left:r?.left,right:r?.right,top:r?.top,bottom:r?.bottom,width:r?.width,height:r?.height,viewportWidth:innerWidth,viewportHeight:innerHeight}})()`);
      assert(panel.exists && panel.left >= 0 && panel.right <= panel.viewportWidth && panel.top >= 0 && panel.bottom <= panel.viewportHeight, `Gaffer panel stays inside the viewport at ${device.width}px: ${JSON.stringify(panel)}`);
      if (device.mobile) {
         assert(panel.left >= 10 && panel.width >= device.width - 28, `The phone chat uses the available width without touching screen edges at ${device.width}px: ${JSON.stringify(panel)}`);
      }
      const screenshot = Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64");
      fs.writeFileSync(`/tmp/dbc-gaffer-widget-${device.name}.png`, screenshot);
      if (device.mobile) fs.writeFileSync("/tmp/dbc-gaffer-widget-pass"+(process.env.DBC_VISUAL_PASS||"baseline")+"-"+device.name+".png", screenshot);
      await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(input,'Check camera availability');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      const enabledSend = await client.evaluate(`(()=>{const b=document.querySelector('.chat-panel button[aria-label="Send message"]');return{disabled:b?.disabled,title:b?.title,hint:document.querySelector('#gaffer-send-hint')?.textContent?.trim()}})()`);
      assert.equal(enabledSend.disabled, false, `Typing enables the send action at ${device.width}px`);
      assert.equal(enabledSend.title, "Send message", `The enabled send action has a clear tooltip at ${device.width}px`);
      assert.equal(enabledSend.hint, "Ready to send.", `The enabled send action has an updated screen-reader description at ${device.width}px`);
      await client.evaluate(`document.querySelector('.chat-panel [aria-label="Close chat"]')?.click()`);
      if (device.mobile) {
        await client.evaluate(`document.querySelector('[aria-label="Contact us — chat with Gaffer"]')?.click()`);
        await wait(250);
        await client.evaluate(`(()=>{document.body.dataset.mobileBookingDock='true';const dock=document.createElement('div');dock.id='test-booking-dock';dock.style.cssText='position:fixed;inset:auto 0 0;height:61px;z-index:30;background:#26221e;border-top:1px solid #d8ae7d';document.body.appendChild(dock)})()`);
        await wait(100);
        const dockLayout = await client.evaluate(`(()=>{const panel=document.querySelector('.chat-panel')?.getBoundingClientRect(),dock=document.querySelector('#test-booking-dock')?.getBoundingClientRect();return{panelTop:panel?.top,panelBottom:panel?.bottom,panelHeight:panel?.height,dockTop:dock?.top,gap:dock&&panel?dock.top-panel.bottom:null,viewportHeight:innerHeight}})()`);
        assert(dockLayout.panelTop > 0 && dockLayout.panelBottom <= dockLayout.dockTop && dockLayout.gap <= 24 && dockLayout.gap >= 0, `The real Gaffer popup anchors just above the mobile booking dock at ${device.width}px: ${JSON.stringify(dockLayout)}`);
        assert(dockLayout.panelHeight <= device.height * 0.52 + 1, `The docked Gaffer popup stays compact at ${device.width}px: ${JSON.stringify(dockLayout)}`);
        fs.writeFileSync(`/tmp/dbc-gaffer-product-dock-${device.name}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
        await client.evaluate(`document.querySelector('.chat-panel [aria-label="Close chat"]')?.click()`);
      }
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width:320, height:844, mobile:true, deviceScaleFactor:1 });
    await client.cmd("Page.navigate", { url: origin }); await wait(500);
    await client.evaluate(`document.body.style.paddingBottom='400px';(()=>{const nav=document.createElement('nav');nav.setAttribute('aria-label','Browse gear categories');nav.className='mt-4 grid grid-cols-2 gap-2';nav.innerHTML='<button class="min-h-10">Cameras</button><button class="min-h-10">Lenses</button>';document.querySelector('#home-gear-search form').after(nav);const e=nav.lastElementChild;window.scrollTo(0,e.getBoundingClientRect().top+scrollY-790)})()`);
    await wait(300);
    const categoryCollision = await client.evaluate(`(()=>{const a=document.querySelector('[aria-label="Browse gear categories"] button:last-child').getBoundingClientRect(),b=document.querySelector('[aria-label="Contact us — chat with Gaffer"]').getBoundingClientRect();return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top})()`);
    assert.equal(categoryCollision, false, 'the launcher clears category controls when the form has scrolled away');
    for (const height of [640, 844]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width:320, height, mobile:true, deviceScaleFactor:1 });
      for (const selector of ['#home-gear-search form', '[aria-label="Have AI assemble your kit"]', '[aria-label="Browse gear categories"] button:last-child']) {
        await client.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});window.scrollTo(0,e.getBoundingClientRect().top+scrollY-(innerHeight-55))})()`);
        await wait(150);
        const bounds = await client.evaluate(`(()=>{const a=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(),b=document.querySelector('[aria-label="Contact us — chat with Gaffer"]').getBoundingClientRect();return {top:a.top,bottom:a.bottom,height:innerHeight,intersects:a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top}})()`);
        assert(bounds.top < bounds.height && bounds.bottom > 0, `${selector} is in view at 320×${height}`);
        assert.equal(bounds.intersects, false, `${selector} stays clear of the launcher at 320×${height}: ${JSON.stringify(bounds)}`);
      }
    }
    await client.evaluate(`window.scrollTo(0,document.body.scrollHeight)`); await wait(200);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Contact us — chat with Gaffer"]').style.bottom`), '', 'the launcher returns to its normal position away from search');
    await client.cmd("Emulation.setDeviceMetricsOverride", { width:768, height:844, mobile:false, deviceScaleFactor:1 }); await wait(200);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Contact us — chat with Gaffer"]').style.bottom`), '', 'desktop resizing resets mobile avoidance');
    for (const call of [false, true]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width:320, height:640, mobile:true, deviceScaleFactor:1 });
      await client.cmd("Page.navigate", { url: `${origin}/checkout${call ? '?fixture-call' : ''}` });await wait(300);
      await client.evaluate(`(()=>{const main=document.createElement('main');main.style.cssText='position:fixed;bottom:8px;left:16px;right:16px';main.innerHTML='<input aria-label="Checkout detail" style="box-sizing:border-box;width:100%;height:48px"><button data-testid="checkout-step-continue-01" style="width:100%;height:48px">Continue</button>';document.body.append(main);window.checkoutClicks=0;main.querySelector('button').onclick=()=>window.checkoutClicks++})()`);await wait(200);
      const checkoutBounds = await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="checkout-step-continue-01"]').getBoundingClientRect(), launcher=document.querySelector('[data-on-call="true"], [aria-label="Contact us — chat with Gaffer"]'),b=launcher.getBoundingClientRect();return{overlap:a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top,launcherTop:b.top,display:getComputedStyle(launcher).display}})()`);
      assert.equal(checkoutBounds.overlap,false,`Checkout Continue clears the ${call?'live call':'chat'} launcher: ${JSON.stringify(checkoutBounds)}`);
      assert.equal(await client.evaluate(`(()=>{const a=document.querySelector('[aria-label="Checkout detail"]').getBoundingClientRect(),b=document.querySelector('[data-on-call="true"], [aria-label="Contact us — chat with Gaffer"]').getBoundingClientRect();return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top})()`),false,'Repositioning does not cover the preceding checkout input');
      await client.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
      assert.equal(await client.evaluate('window.checkoutClicks'),1,'Continue remains actionable');
      fs.writeFileSync(`/tmp/dbc-checkout-launcher-${call?'call':'chat'}-320.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      if(call){
        assert(checkoutBounds.display!=='none'&&checkoutBounds.launcherTop>=0,'The active call launcher remains visible');
        await client.evaluate(`document.querySelector('[data-on-call="true"]').click()`);
        assert.equal(await client.evaluate('window.fixtureDockOpen'),true,'Moving the live-call launcher preserves its call control');
      } else {
        assert.equal(checkoutBounds.display,'none','Idle mobile checkout has only the inline help trigger');
        await client.evaluate(`(()=>{const trigger=document.createElement('button');trigger.textContent='Chat with Gaffer';trigger.id='checkout-help-opener';trigger.onclick=()=>window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{returnFocus:trigger}}));document.querySelector('main').append(trigger);trigger.focus();trigger.click()})()`);
        for(let attempt=0;attempt<30&&!await client.evaluate(`!!document.activeElement?.closest('[aria-label="Chat with Gaffer"]')`);attempt++)await wait(30);
        assert(await client.evaluate(`!!document.activeElement?.closest('[aria-label="Chat with Gaffer"]')`),'The inline checkout help contract opens Gaffer and moves focus into the dialog');
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
        for(let attempt=0;attempt<30&&!await client.evaluate(`document.activeElement?.id==='checkout-help-opener'`);attempt++)await wait(30);
        assert(await client.evaluate(`document.activeElement?.id==='checkout-help-opener' && !document.querySelector('[aria-label="Chat with Gaffer"]')`),'Escape closes Gaffer and returns focus to checkout help');
      }
    }
    await client.cmd("Page.navigate", { url: `${origin}/checkout?fixture-call` });await wait(250);
    await client.evaluate(`(()=>{const main=document.createElement('main');main.style.cssText='position:fixed;inset:0';main.innerHTML='<button style="width:100%;height:100%">Full screen checkout control</button>';document.body.append(main)})()`);await wait(200);
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-on-call="true"]')).position`),'relative','If no safe floating gap exists, the live-call launcher returns to document flow rather than covering checkout controls');
    await client.cmd("Emulation.setDeviceMetricsOverride", { width:390, height:844, mobile:true, deviceScaleFactor:1 });
    await client.cmd("Page.navigate", { url: origin });
    await wait(400);
    const listingImage = "/fixture-fx3.jpg";
    await client.evaluate(`(()=>{
      const timed = { listingId:'sony-fx3',slug:'sony-fx3',title:'Sony FX3 camera',image:null,imageSources:[${JSON.stringify(listingImage)}],start:'2030-01-01',end:'2030-01-15',days:14,perDay:88.57,total:1240,available:true };
      const unpriced = { listingId:'sony-fx6',slug:'sony-fx6',title:'Sony FX6 camera',imageSources:['/fixture-fx6.jpg'],start:'2030-01-04',end:'2030-01-06',days:3,perDay:55.67,total:167,pricing:{daily:62},estimated:true };
      const dateParts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
      const today=[dateParts.year,dateParts.month,dateParts.day].join('-');
      const sameDay={listingId:'same-day-lens',slug:'same-day-lens',title:'Same day lens',start:today,end:today,days:1,perDay:18,total:18,available:true};
      const rentalAddition={...sameDay,listingId:'same-day-addition',slug:'same-day-addition',title:'Rental addition',addonBookingId:'booking-1'};
      window.fixtureLiveRecommendations = { groups: {
        '0':{ready:true,preferred:{...timed,automaticEligible:true,requestCompatible:true},options:[]},
        '1':{ready:false,preferred:{...unpriced,start:null,end:null,days:1,perDay:62,total:62,available:null,automaticEligible:true,requestCompatible:true},options:[]},
        '2':{ready:true,preferred:{...sameDay,automaticEligible:true,requestCompatible:true},options:[]},
        '3':{ready:true,preferred:{...rentalAddition,automaticEligible:true,requestCompatible:true},options:[]},
      },basket:[] };
      window.fetch=async()=>({ok:true,json:async()=>({reply:'Here is my answer.',cards:[{kind:'add',item:timed},{kind:'add',item:unpriced},{kind:'add',item:sameDay},{kind:'add',item:rentalAddition}]})});
      document.querySelector('[aria-label="Contact us — chat with Gaffer"]').click();
    })()`);
    await wait(250);
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(input,'Can I rent a camera?');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.chat-panel button[aria-label="Send message"]').click()})()`);
    for(let attempt=0;attempt<150&&!await client.evaluate(`!!document.querySelector('[aria-label="Save chat and set up alerts"]')`);attempt++)await wait(50);
    const guestOrder=await client.evaluate(`(()=>{const panel=document.querySelector('.chat-panel');return {text:panel.textContent,card:!!panel.querySelector('[aria-label="Save chat and set up alerts"]')}})()`);
    assert(guestOrder.card && guestOrder.text.indexOf('Here is my answer.') < guestOrder.text.indexOf('Stay in the loop'),'Guest onboarding follows the Gaffer answer');
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:640,mobile:true,deviceScaleFactor:1});await wait(100);
    const activeLayout=await client.evaluate(`(()=>{const panel=document.querySelector('.chat-panel').getBoundingClientRect(),input=document.querySelector('[aria-label="Message Gaffer"]').getBoundingClientRect(),send=document.querySelector('.chat-panel button[aria-label="Send message"]').getBoundingClientRect();return{top:panel.top,bottom:panel.bottom,height:panel.height,viewport:innerHeight,inputTop:input.top,inputBottom:input.bottom,sendTop:send.top,sendBottom:send.bottom}})()`);
    fs.writeFileSync('/tmp/dbc-gaffer-active-320x640.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
    assert(activeLayout.height>=activeLayout.viewport*0.8 && activeLayout.top>=0 && activeLayout.bottom<=activeLayout.viewport && activeLayout.inputBottom<=activeLayout.bottom && activeLayout.sendBottom<=activeLayout.bottom,`An active conversation has room and keeps its composer visible: ${JSON.stringify(activeLayout)}`);
    for (const width of [320,390]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:1});await wait(80);
      const invitation = await client.evaluate(`(()=>{const card=document.querySelector('[aria-label="Save chat and set up alerts"]'),bounds=card.getBoundingClientRect();return{pageWidth:document.documentElement.scrollWidth,cardLeft:bounds.left,cardRight:bounds.right,fit:card.scrollWidth<=card.clientWidth+1,actions:[...card.querySelectorAll('button')].map(button=>{const rect=button.getBoundingClientRect();return{height:rect.height,left:rect.left,right:rect.right}})}})()`);
      assert(invitation.pageWidth<=width&&invitation.fit&&invitation.actions.length===2&&invitation.actions.every(action=>action.height>=44&&action.left>=invitation.cardLeft-1&&action.right<=invitation.cardRight+1),`Guest alert actions fit and remain touch-sized at ${width}px: ${JSON.stringify(invitation)}`);
    }
    const recommendationPrices = await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="gaffer-recommendation-card"]'), card => card.innerText)`);
    assert.match(recommendationPrices[0], /£1,240\.00\s+equipment total/, 'A dated recommendation shows a grouped GBP equipment total');
    assert.match(recommendationPrices[0], /14 rental days · 1[–-]15 Jan 2030/);
    assert.match(recommendationPrices[1], /From\s+£62\.00\s+\/ day/, 'An undated recommendation shows the base daily rate');
    assert.doesNotMatch(recommendationPrices[1], /equipment total|4[–-]6 Jan 2030|£167/, 'Placeholder dates and their provisional total stay hidden');
    assert.match(recommendationPrices[2], /£18\.00\s+equipment total[\s\S]*Same-day charge \(10%\) applies at checkout/, 'Same-day recommendation clearly labels equipment-only pricing');
    assert.doesNotMatch(recommendationPrices[3], /Same-day (fee|charge)/, 'A change to an existing rental does not advertise a new-checkout same-day fee');
    assert.equal(await client.evaluate(`document.querySelector('.chat-panel img[alt="Sony FX3 camera"]')?.getAttribute('src')`),listingImage,'A rental card uses its listing image when only imageSources is present');
    for (const width of [320,390]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:1});
      await wait(100);
      assert(await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="gaffer-recommendation-card"]')).every(card => card.scrollWidth <= card.clientWidth + 1)`), `Recommendation prices fit their cards at ${width}px`);
      fs.writeFileSync(`/tmp/dbc-gaffer-recommendation-prices-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    fs.writeFileSync('/tmp/dbc-guest-chat-notification-invitation.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`([...document.querySelectorAll('.chat-panel button')].find(button=>button.textContent.trim()==='Add to basket'))?.click()`);
    assert.equal(await client.evaluate(`window.fixtureAddedItem?.heroImage`),listingImage,'Adding a gallery-only listing preserves its selected image in the cart');
    await client.evaluate(`(()=>{
      window.fetch=()=>new Promise(resolve=>{window.finishSecondGuestReply=()=>resolve({ok:true,json:async()=>({reply:'Your quote is for collection in Trafalgar Square.',cards:[],suggestions:[]})})});
      const input=document.querySelector('[aria-label="Message Gaffer"]');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Where do I collect my kit?');
      input.dispatchEvent(new Event('input',{bubbles:true}));
      document.querySelector('.chat-panel button[aria-label="Send message"]').click();
    })()`);
    for(let attempt=0;attempt<80&&!await client.evaluate(`typeof window.finishSecondGuestReply === 'function'`);attempt++)await wait(25);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="gaffer-recommendation-card"]').length`),0,
      'A recommendation becomes read-only as soon as the next customer turn starts');
    assert.match(await client.evaluate(`document.querySelector('.chat-panel').textContent`),/Added to kit · Sony FX3 camera/,
      'The cart receipt remains visible when earlier card actions expire');
    await client.evaluate(`window.finishSecondGuestReply()`);
    for(let attempt=0;attempt<80&&!await client.evaluate(`document.querySelector('.chat-panel')?.textContent.includes('Trafalgar Square')`);attempt++)await wait(25);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="gaffer-recommendation-card"]').length`),0,
      'A fresh answer without cards cannot revive an earlier gear recommendation');
    fs.writeFileSync('/tmp/dbc-gaffer-recommendation-receipt-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`document.querySelector('[aria-label="Save chat and set up alerts"] button').click()`);
    await wait(300);
    const snapshot=await client.evaluate(`JSON.parse(localStorage.getItem('dbc_guest_chat_handoff_v1')||'null')`);
    assert.match(snapshot.transcript,/Can I rent a camera\?/);assert.match(snapshot.transcript,/Here is my answer/);
    await client.cmd("Page.navigate", { url: `${origin}/auth` });
    await wait(500);
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
    await client.evaluate(`window.fixtureThreads.rentalA=[{_id:'handoff-offer',sender:'bot',text:'Would you like me to connect you with the team?',meta:{offerHuman:true}},{_id:'pickup-reminder',sender:'system',text:'Your pickup is coming up.',meta:{kind:'rental_chat_reminder',reminderKind:'pickup'}}];window.dispatchEvent(new Event('fixture-thread'))`);await wait(350);
    assert(await client.evaluate(`!!document.querySelector('[data-testid="human-handoff-offer"] button')`),'A reminder does not hide the offered team handoff');
    fs.writeFileSync('/tmp/dbc-gaffer-handoff-after-reminder.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
    await client.evaluate(`document.querySelector('[data-testid="human-handoff-offer"] button').click()`);await wait(100);
    assert.deepEqual(await client.evaluate(`window.fixtureMutation`),{ref:'chat.requestHuman',args:{token:'fixture-token',offerMessageId:'handoff-offer',bookingId:'rentalA'}},'Handoff button sends the offered message and rental scope');
    await client.evaluate(`window.fixtureThreads.rentalA=[{_id:'rental-1',sender:'bot',text:'Rental conversation'}];window.dispatchEvent(new Event('fixture-thread'))`);await wait(100);
    await wait(400);
    assert.match(await client.evaluate(`document.querySelector('.chat-panel')?.textContent`), /Rental conversation/, "the selected rental thread is rendered in the widget");
    await client.evaluate(`window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'persisted-catalogue',sender:'bot',text:'Here is a camera.',meta:{catalogueItems:[{title:'Sony FX3',slug:'sony-fx3',category:'Cameras',daily:48,heroImage:'/fixture-fx3.jpg',availability:'dates_required'},{title:'Sony FX6 alternative',slug:'https://evil.invalid',category:'Cameras',daily:62,heroImage:'/fixture-fx6.jpg',availability:'available'}]}},{_id:'non-bot-catalogue',sender:'owner',text:'Team update',meta:{catalogueItems:[{title:'Not a Gaffer suggestion',slug:'fake-gear'}]}}];window.dispatchEvent(new Event('fixture-thread'))`);await wait(300);
    assert.equal(await client.evaluate(`document.querySelectorAll('.chat-panel [data-testid="gaffer-catalogue-card"]').length`),2,'Persisted authenticated catalogue suggestions render in the widget');
    assert.equal(await client.evaluate(`document.querySelector('.chat-panel [data-testid="gaffer-catalogue-card-link"]')?.getAttribute('href')`),'/gear/sony-fx3','The safe real listing link is preserved');
    assert.equal(await client.evaluate(`document.querySelectorAll('.chat-panel [data-testid="gaffer-catalogue-card-link"]').length`),1,'Unsafe listing paths never become clickable');
    assert.match(await client.evaluate(`document.querySelector('.chat-panel [aria-label="Gaffer gear suggestions"]')?.textContent??''`),/not reserved/i,'The widget does not promise a reservation');
    const catalogueLayouts=[];
    for(const width of [320,390,768,1280]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});await wait(100);
      catalogueLayouts.push(await client.evaluate(`(()=>{const card=document.querySelector('.chat-panel [data-testid="gaffer-catalogue-card"]'),image=card.querySelector('img').getBoundingClientRect(),title=card.querySelector('h4').getBoundingClientRect(),action=card.querySelector('[data-testid="gaffer-catalogue-card-link"]').getBoundingClientRect(),category=card.querySelector('[data-testid="gaffer-catalogue-availability"]').previousElementSibling,categoryBox=category.getBoundingClientRect();return{viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,cardWidth:card.clientWidth,cardScrollWidth:card.scrollWidth,imageWidth:image.width,imageBesideTitle:image.right<=title.left+1,categoryHeight:categoryBox.height,categoryLineHeight:parseFloat(getComputedStyle(category).lineHeight),actionHeight:action.height,cardRight:card.getBoundingClientRect().right}})()`));
      await client.evaluate(`document.querySelector('.chat-panel [data-testid="gaffer-catalogue-card"]').scrollIntoView({block:'center',behavior:'instant'})`);
      fs.writeFileSync(`/tmp/dbc-gaffer-catalogue-inline-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    assert(catalogueLayouts.every(layout=>layout.documentWidth<=layout.viewport&&layout.cardScrollWidth<=layout.cardWidth+1&&layout.imageBesideTitle&&layout.categoryHeight<=layout.categoryLineHeight+1&&layout.actionHeight>=44),`Real item thumbnails stay beside readable copy with visible actions on phone, tablet and desktop: ${JSON.stringify(catalogueLayouts)}`);
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:900,deviceScaleFactor:1,mobile:true});await wait(100);
    await client.evaluate(`document.querySelector('.chat-panel [data-testid="gaffer-catalogue-card"]').scrollIntoView({block:'center',behavior:'instant'})`);
    fs.writeFileSync('/tmp/dbc-gaffer-catalogue-inline-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`window.fixtureThreads.rentalA=window.fixtureThreads.rentalA.filter(message=>!['persisted-catalogue','non-bot-catalogue'].includes(message._id));window.dispatchEvent(new Event('fixture-thread'))`);await wait(100);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('.chat-panel')?.textContent`), /Support conversation/, "support messages do not appear in the rental thread");
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;window.fixtureExtensionState={rentalA:{actionReady:true,locked:false,requests:[]}};window.fixtureSendExtensionOffer={bookingId:'rentalA',quoteStatus:'duration_required',items:[{index:0,title:'Sony FX3',qty:1}]};setter.call(input,'Extend the camera');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(100);
    await client.evaluate(`document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
    await wait(400);
    const widgetRental = await client.evaluate(`({mutation:window.fixtureMutation,offer:!!document.querySelector('[data-testid="gaffer-extension-card"]'),href:document.querySelector('a[href*="rental=rentalA"]')?.getAttribute('href')})`);
    assert.equal(widgetRental.mutation.ref, "chat.send");
    assert.equal(widgetRental.mutation.args.bookingId, "rentalA");
    assert(widgetRental.offer, 'The signed-in widget renders the extension card returned by the conversation');
    assert.equal(widgetRental.href, '/account?rental=rentalA&extensionMessage=answer-rentalA#chat', 'The renter can open the exact extension message in the owned rental chat');
    await client.evaluate('window.fixtureSendExtensionOffer=undefined');
    await client.evaluate(`window.fixtureEarlyThread=true;window.fixtureWait=new Promise(resolve=>window.fixtureRelease=resolve);true`);
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(input,'Early subscription question');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(100); await client.evaluate(`document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
    await client.evaluate(`window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'early-question',sender:'renter',text:'Early subscription question'},{_id:'early-proactive',sender:'bot',text:'A proactive card'}];window.dispatchEvent(new Event('fixture-thread'))`);
    await wait(200); await client.evaluate(`window.fixtureRelease()`); await wait(250);
    assert.equal(await client.evaluate(`!!document.querySelector('.chat-panel [data-testid="gaffer-typing-indicator"]')`),true,'A proactive card does not end the waiting state');
    await client.evaluate(`window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'early-answer',sender:'bot',text:'Early subscription answer',gafferAnsweredRenterId:'early-question'}];window.dispatchEvent(new Event('fixture-thread'))`);await wait(250);
    assert.equal(await client.evaluate(`!!document.querySelector('.chat-panel [data-testid="gaffer-typing-indicator"]')`),false,'The recorded reply ends the waiting state');
    const ordered = await client.evaluate(`Array.from(document.querySelectorAll('.chat-panel [data-message-id]'),node=>({id:node.dataset.messageId,text:node.textContent}))`);
    assert.equal(ordered.filter(node=>node.id==='early-question').length,1,'a saved optimistic question is not duplicated');
    assert.equal(ordered.filter(node=>node.id==='early-answer'&&node.text.includes('Early subscription answer')).length,1,'the earlier subscription answer keeps its own identity after send completes');
    await client.evaluate(`window.fixtureEarlyThread=false;window.fixtureWait=null`);
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'))`);
    await wait(400);
    const supportView = await client.evaluate(`document.querySelector('.chat-panel')?.textContent`);
    assert.match(supportView, /Support conversation/);
    assert.doesNotMatch(supportView, /Rental conversation|extension estimate/, "switching threads clears the earlier rental content");
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));window.fixtureWait=new Promise(resolve=>window.fixtureRelease=resolve);true`);
    await wait(150);
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(input,'Another extension');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(100); await client.evaluate(`document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalB'}}));window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));window.fixtureRelease();window.fixtureWait=null`);
    await wait(400);
    assert.equal(await client.evaluate(`document.querySelector('.chat-panel')?.textContent.includes('on it…')`), false, 'an A-to-B-to-A switch fences the old asynchronous reply');
    await client.evaluate(`window.fixtureLoading=true;window.fixtureAccount={token:'other-token',me:{_id:'other-account'}};window.dispatchEvent(new Event('fixture-account'))`);
    await wait(150);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('.chat-panel')?.textContent`), /Rental conversation|extension estimate/, 'the previous account is hidden while the next account thread loads');
    await client.evaluate(`window.fixtureLoading=false;window.fixtureAccount={token:'fixture-token',me:{_id:'fixture-account'}};window.dispatchEvent(new Event('fixture-account'))`);
    await wait(150);
    await client.evaluate(`window.fixtureWait=new Promise(resolve=>window.fixtureRelease=resolve);true`);
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(input,'Account switch question');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(100); await client.evaluate(`document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
    await client.evaluate(`window.fixtureAccount=null;window.dispatchEvent(new Event('fixture-account'));window.fixtureRelease();window.fixtureWait=null`);
    await wait(400);
    assert.equal(await client.evaluate(`document.querySelector('.chat-panel')?.textContent.includes('on it…')`), false, 'signing out fences the prior account response');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('.chat-panel')?.textContent`), /Rental conversation|extension estimate/, 'sign-out clears the previous account’s private conversation');
    await client.cmd("Page.navigate", { url: origin }); await wait(350);
    await client.evaluate(`window.fetch=()=>new Promise(resolve=>window.releaseGuest=()=>resolve({ok:true,json:async()=>({reply:'Stale guest answer',cards:[]})}));document.querySelector('[aria-label="Contact us — chat with Gaffer"]').click()`);
    await wait(150);
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(input,'Guest question');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(100); await client.evaluate(`document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,mobile:true,deviceScaleFactor:1});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('.chat-panel [data-testid="gaffer-typing-indicator"]')`);attempt++)await wait(30);
    const thinking=await client.evaluate(`(()=>{const status=document.querySelector('.chat-panel [data-testid="gaffer-typing-indicator"]'),rect=status?.getBoundingClientRect();return{visible:!!status,fit:!!status&&rect.left>=0&&rect.right<=innerWidth,hidden:status?.querySelector('[aria-hidden="true"]')!==null,announced:status?.querySelector('.sr-only')?.textContent,page:document.documentElement.scrollWidth}})()`);
    assert(thinking.visible&&thinking.fit&&thinking.hidden&&thinking.announced==='Gaffer is preparing a reply'&&thinking.page<=320,`The pending reply indicator is labelled and fits at 320px: ${JSON.stringify(thinking)}`);
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('.chat-panel [role="status"] .typing-dot')).animationName`),'none','Typing dots respect reduced motion');
    fs.writeFileSync('/tmp/dbc-gaffer-thinking-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setEmulatedMedia',{features:[]});
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalB'}}));window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'));window.releaseGuest()`);
    await wait(400);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('.chat-panel')?.textContent`), /Stale guest answer/, 'a delayed guest reply cannot cross a conversation switch');
    await client.evaluate(`localStorage.removeItem('dbc_chat_notification_offer:fixture-account')`);
    await client.cmd('Page.navigate',{url:`${origin}/auth`});await wait(350);
    await client.evaluate(`window.fixtureThreads.support=[{_id:'account-question',sender:'renter',text:'Can you help?'},{_id:'proactive-card',sender:'bot',text:'A proactive card'}];window.dispatchEvent(new Event('fixture-thread'));window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'))`);
    await wait(250);assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),false,'A proactive card cannot trigger the invite before the actual answer');
    await client.evaluate(`window.fixtureThreads.support=[...window.fixtureThreads.support,{_id:'account-answer',sender:'bot',text:'Of course, what do you need?',notificationPromptAnchor:true}];window.dispatchEvent(new Event('fixture-thread'))`);
    for(let attempt=0;attempt<120&&!await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`);attempt++)await wait(50);
    assert(await client.evaluate(`(()=>{const answer=document.querySelector('[data-message-id="account-answer"]'),card=document.querySelector('[aria-label="Chat notification setup"]');return !!answer&&!!card&&answer.compareDocumentPosition(card)&Node.DOCUMENT_POSITION_FOLLOWING})()`),'The notification invitation follows the Gaffer answer in the conversation');
    for(const width of [320,390,768,1280]){
      const mobile=width<=390,height=mobile?844:900;
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height,mobile,deviceScaleFactor:1});await wait(80);
      const invitation=await client.evaluate(`(()=>{const card=document.querySelector('[aria-label="Chat notification setup"]'),box=card?.getBoundingClientRect(),actions=[...(card?.querySelectorAll('a,button')??[])].map(action=>{const rect=action.getBoundingClientRect();return{height:rect.height,left:rect.left,right:rect.right}});return{pageWidth:document.documentElement.scrollWidth,fit:!!card&&card.scrollWidth<=card.clientWidth+1,left:box?.left,right:box?.right,text:card?.innerText,actions}})()`);
      assert(invitation.fit&&invitation.pageWidth<=width&&invitation.actions.length===2&&invitation.actions.every(action=>action.height>=44&&action.left>=invitation.left-1&&action.right<=invitation.right+1),`Signed-in alert invitation fits at ${width}px: ${JSON.stringify(invitation)}`);
      assert.match(invitation.text,/On iPhone or iPad, add this site to your Home Screen first/);
      fs.writeFileSync(`/tmp/dbc-account-chat-notification-invitation-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:renter-notification-status',{detail:{accountId:'fixture-account',status:'denied'}}))`);await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"] a')`),true,'A denied permission leaves the setup guidance reachable so the renter can change browser settings');
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:renter-notification-status',{detail:{accountId:'fixture-account',status:'active'}}))`);await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),false,'An already-enabled device dismisses the invitation');
    assert.equal(await client.evaluate(`localStorage.getItem('dbc_chat_notification_offer:fixture-account')`),null,'An enabled device does not record an explicit dismissal');
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:renter-notification-status',{detail:{accountId:'fixture-account',status:'inactive'}}));window.dispatchEvent(new CustomEvent('dbc:chat-notification-offer-reset',{detail:'fixture-account'}))`);await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),true,'When status changes to inactive the invitation can reopen');
    await client.evaluate(`window.fixtureThreads.support=[{_id:'later-question',sender:'renter',text:'Another question',notificationPromptAnchorOutsidePage:true},{_id:'later-card',sender:'bot',text:'A proactive card',notificationPromptAnchorOutsidePage:true}];window.dispatchEvent(new Event('fixture-thread'))`);await wait(200);
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Chat notification setup"]').length`),1,'A confirmed unloaded answer shows one independent setup banner');
    assert.equal(await client.evaluate(`document.querySelector('[data-message-id="later-card"] [aria-label="Chat notification setup"]')!==null`),false,'The setup banner is not attached to a proactive message');
    await client.evaluate(`document.querySelector('[aria-label="Chat notification setup"] button').focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',modifiers:8,windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',modifiers:8,windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const link=document.querySelector('[aria-label="Chat notification setup"] a');return document.activeElement===link&&link.matches(':focus-visible')&&getComputedStyle(link).outlineStyle!=='none'})()`),'Setup action has visible keyboard focus');
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const button=document.querySelector('[aria-label="Chat notification setup"] button');return document.activeElement===button&&button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),'Dismiss action has visible keyboard focus');
    await client.evaluate(`document.querySelector('[aria-label="Chat notification setup"] button').click()`);await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),false,'Not now dismisses the account invitation');
    assert(await client.evaluate(`!!localStorage.getItem('dbc_chat_notification_offer:fixture-account')`),'Dismissal is stored for the signed-in account');
    await client.evaluate(`localStorage.removeItem('dbc_chat_notification_offer:fixture-account')`);
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:chat-notification-offer-reset',{detail:'another-account'}))`);await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),false,'Another account’s reset cannot change the signed-in invitation');
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:chat-notification-offer-reset',{detail:'fixture-account'}))`);await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),true,'The signed-in account sees the invitation after its own saved disable');
    await client.cmd('Page.navigate',{url:`${origin}/auth`});await wait(350);
    await client.evaluate(`window.fixtureThreads.support=[{_id:'account-question',sender:'renter',text:'Can you help?'},{_id:'account-answer',sender:'bot',text:'Of course, what do you need?',notificationPromptAnchor:true}];window.dispatchEvent(new Event('fixture-thread'));window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'))`);
    for(let attempt=0;attempt<120&&!await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"] a')`);attempt++)await wait(50);
    const setup=await client.evaluate(`(()=>{const link=document.querySelector('[aria-label="Chat notification setup"] a');link.addEventListener('click',event=>event.preventDefault(),{once:true});link.click();return{href:link.getAttribute('href'),pending:sessionStorage.getItem('dbc_open_chat_notification_settings'),visible:!!document.querySelector('[aria-label="Chat notification setup"]')}})()`);
    assert.deepEqual(setup,{href:'/account?conversation=general&chatAlerts=setup#chat',pending:null,visible:true},'Open setup carries the account conversation and setup intent in the link for a fresh tab, without claiming permission');
    console.log("PASS home search spacing, Gaffer launcher, mobile chat, notification answer ordering, responsive setup invitation, and permission-state handling.");
  } finally {
    if (client) { client.close(); try { await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`); } catch {} }
    if (browser && browser.exitCode === null) { const exited = new Promise(resolve => browser.once("exit", resolve)); browser.kill(); await exited; }
    await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
