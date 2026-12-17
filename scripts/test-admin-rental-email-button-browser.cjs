const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const helperSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helperSource.slice(0, helperSource.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const bookingId = "bookings-SYNTHETIC-EMAIL-01";
const accountId = "accounts-SYNTHETIC-RENTER-01";
const verifiedEmail = "verified-renter@example.invalid";

const componentPath = path.join(root, "src/components/rentals/RentalConversation.tsx");
const componentText = fs.readFileSync(componentPath, "utf8");
const sourceFile = ts.createSourceFile(componentPath, componentText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const imports = new Map();
for (const node of sourceFile.statements) {
  if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
  const modulePath = node.moduleSpecifier.text;
  const clause = node.importClause;
  if (!clause || clause.isTypeOnly || modulePath === "react" || modulePath === "react-dom") continue;
  if (modulePath.endsWith(".module.css")) continue;
  const names = imports.get(modulePath) ?? new Set();
  if (clause.name) names.add("default");
  if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
    for (const element of clause.namedBindings.elements) if (!element.isTypeOnly) names.add(element.propertyName?.text ?? element.name.text);
  }
  imports.set(modulePath, names);
}

const apiModule = `const refs=new Proxy({}, {get:(_,group)=>new Proxy({}, {get:(_,name)=>String(group)+"."+String(name)})});export const api=refs;`;
const convexModule = `
import React from "react";
export function useConvex(){return {query:async(ref,args)=>useQuery(ref,args)};}
export function useQuery(ref,args) {
  const key=String(ref);
  if(key==="rentalChat.messages") {
    if(window.__syntheticMessagesStatus==="loading") return undefined;
    if(window.__syntheticMessagesStatus==="error") throw Error("Synthetic message query failure");
    const sent=window.__syntheticEmailSent;
    const renterMessage=window.__syntheticEmailInbound
      ? {_id:"messages-SYNTHETIC-INBOUND-EMAIL",sender:"renter",text:"Thanks, I have one more question.",at:Date.UTC(2030,0,1,12),meta:{channel:"email",emailThreadId:"email_threads-SYNTHETIC-01",emailMessageId:"email_messages-SYNTHETIC-IN-02"}}
      : {_id:"messages-SYNTHETIC-INBOUND",sender:"renter",text:"Could you confirm the pickup details?",at:Date.UTC(2030,0,1,10),meta:{channel:"chat"}};
    const emailMessage=sent?{_id:"messages-SYNTHETIC-EMAIL-OUT",sender:"owner",text:sent.text,at:Date.UTC(2030,0,1,11),meta:{channel:"email",emailThreadId:"email_threads-SYNTHETIC-01",emailMessageId:"email_messages-SYNTHETIC-OUT-01"}}:null;
    return {page:emailMessage?[renterMessage,emailMessage]:[renterMessage],isDone:true,continueCursor:null,renter:{name:"Synthetic Renter",phone:"+447700900123"},quickReplies:[]};
  }
  if(key==="rentalChat.getSendAttempt") return null;
  if(key==="rentalChat.ownerRenterActions") return [];
  if(key==="rentalExtensions.state") return {requests:[],actionReady:false,locked:false,serverNow:Date.now()};
  if(key==="emailInbox.adminThread") {
    if(window.__linkedStatusStalled && !args.readAttempt) return undefined;
    const status=window.__syntheticEmailThreadStatus;
    if(status==="query_error") throw Error("Synthetic email status read failure");
    if(status==="loading") return undefined;
    if(status==="unauthorized") return {authorized:false,thread:null,messages:[]};
    return {authorized:true,thread:status==="missing"?null:{_id:args.threadId},messages:[],replyConfigured:status!=="unconfigured",replyDeliveryStatus:null};
  }
  if(key==="emailInbox.rentalOwnerEmailReceipt") {
    if(window.__rentalReceiptReadFails && !args.readAttempt) throw Error("Synthetic rental receipt read failure");
    const sent=window.__syntheticEmailSent;
    if(!sent||sent.bookingId!==args.bookingId||sent.accountId!==args.accountId||sent.replyId!==args.replyId) return null;
    return { state:"sent", deliveryStatus:window.__syntheticRentalReceipt??"accepted", emailThreadId:"email_threads-SYNTHETIC-01" };
  }
  return null;
}
export function useMutation(ref){return async args=>({ok:true,args})}
export function useOptionalFixtureQuery(ref,args) {
  if(args==="skip")return {data:undefined,failed:false};
  if(String(ref)==="emailInbox.rentalOwnerEmailTarget" && window.__emailTargetStalled && !args.readAttempt) return {data:undefined,failed:false};
  if(["emailInbox.adminThread","emailInbox.rentalOwnerEmailReceipt","rentalChat.messages","rentalChat.getSendAttempt","rentalExtensions.state"].includes(String(ref))) {
    try { return {data:useQuery(ref,args),failed:false}; }
    catch { return {data:undefined,failed:true}; }
  }
  return {data:String(ref)==="emailInbox.rentalOwnerEmailTarget"?window.__fixtureEmailTarget??null:null,failed:false};
}
export function useAction(ref){return async args=>{
  if(String(ref)==="emailInbox.sendRentalOwnerEmail") {
    window.__syntheticEmailCalls.push(args);
    if(window.__holdRentalEmail) return new Promise(resolve=>window.__finishRentalEmail=resolve);
    const result=window.__syntheticEmailResult??{ok:true};
    window.__syntheticEmailResult=null;
    if(result.ok) { window.__syntheticEmailSent={...args}; window.__refreshSyntheticFixture?.(); }
    return result;
  }
  if(String(ref)==="emailInbox.sendChatOwnerReply") {
    window.__syntheticThreadReplyCalls.push(args);
    if(window.__holdThreadEmail) return new Promise(resolve=>window.__finishThreadEmail=resolve);
    return {ok:true};
  }
  if(String(ref)==="chatAttachments.availability") return {available:false};
  return {ok:true};
}}
`;

const componentExports = new Set([
  "ChatAttachmentPreview", "SmartImage", "RentalAdditionApproval", "RentalPricePanel", "SavedCardCharges",
  "ChatAvatar", "GafferIcon", "RentalCreditOffer", "BookingReview", "RentalExtensionPanel",
  "RentalVerificationSummary", "RentalVerificationMessageCard", "RentalChangeMessageCard",
  "RentalDeliveryQuoteApproval", "AttachmentAdminControls", "RentalSwapApproval", "ActiveExchangeEstimate",
  "HumanHandoffOffer", "GafferExtensionOfferCard", "ChatAperture", "GafferCatalogueCards",
  "GafferSelectionSummary", "EmailLink", "FormattedChatMessage", "AutomatedRentalMessageCard",
]);
const specialValues = {
  CHAT_ATTACHMENT_ACCEPT: '"image/*"',
  CHAT_ATTACHMENT_HELP: '"Attach a supported file"',
  CHAT_ATTACHMENT_PDF_ACCEPT: '"image/*,.pdf"',
  CHAT_ATTACHMENT_PDF_HELP: '"Attach a supported file"',
  CHAT_PDF_TYPE: '"application/pdf"',
  CHAT_PHONE_IMAGE_SOURCE_LIMIT: "20_000_000",
  BUSINESS_CONTACT_EMAIL: '"bookings@dbcinemarentals.com"',
  RENTAL_STAGE_LABELS: "{}",
  RENTER_CHAT_ACTIONS: "[]",
  availableRenterRequestActions: "()=>[]",
  renterRequestActionAvailable: "()=>false",
  renterChatActionFromChoice: "()=>null",
  renterChatActionMessage: "()=>\"\"",
  normalizeRenterChatAction: "()=>null",
  useConservativeServerClock: "()=>Date.now()",
  createClientRequestId: "()=>\"synthetic-request-id-00000001\"",
  clearCompletedChatAttempt: "()=>{}",
  recoveredDraftMatches: "()=>false",
  sendDirectChat: "async()=>{window.__syntheticDirectCalls=(window.__syntheticDirectCalls??0)+1;return {state:\"sent\"};}",
  approvedCheckoutCartPath: "()=>null",
  approvedStripeCheckoutUrl: "()=>null",
  removeRedundantBusinessEmailLines: "text=>text",
  resolveRentalChatLink: "()=>null",
  stripeCheckoutDeadline: "()=>null",
  rentalTitle: "value=>value",
  convexHttpSiteUrl: "()=>\"https://synthetic.convex.site\"",
  createCleanChatImage: "async file=>file",
  attachmentRetryKey: "()=>\"\"",
  attachmentSourceIdentity: "()=>\"\"",
  clearAttachmentRetryKey: "()=>{}",
  isPublishedUploadMismatch: "()=>false",
  renterFacingError: "(_error,fallback)=>fallback",
  dismissChatNotificationOffer: "()=>{}",
  isChatNotificationOfferDismissed: "()=>false",
  visibleChatNotificationOfferAnchor: "()=>null",
  retryVisibleChatRead: "()=>{}",
  laterPickupBlocked: "()=>false",
  gafferAddonRequestDraftKey: "()=>\"synthetic-draft-key\"",
  chatAttachmentSizeLimit: "()=>20_000_000",
  isChatAttachmentNameMatched: "()=>false",
  isChatAttachmentType: "()=>false",
  isChatImageType: "()=>false",
  isConvertiblePhoneImage: "()=>false",
  rentalChangeMessageOutcome: "()=>null",
};

const fixtures = {
  name: "rental-email-button-browser-fixture",
  setup(build) {
    build.onResolve({ filter: /^convex\/react$/ }, () => ({ path: "convex-react", namespace: "email-fixture" }));
    build.onResolve({ filter: /^@cvx\/_generated\/api$/ }, () => ({ path: "generated-api", namespace: "email-fixture" }));
    build.onResolve({ filter: /\.module\.css$/ }, () => ({ path: "styles", namespace: "email-fixture" }));
    build.onResolve({ filter: /^@\/lib\/useChatReadTimeout$/ }, () => ({ path: path.join(root, "src/lib/useChatReadTimeout.ts") }));
    build.onResolve({ filter: /^@\/lib\/useChatVisualViewport$/ }, () => ({ path: path.join(root, "src/lib/useChatVisualViewport.ts") }));
    build.onResolve({ filter: /^@\/lib\/withActionDeadline$/ }, () => ({ path: path.join(root, "src/lib/withActionDeadline.ts") }));
    build.onResolve({ filter: /^@\/lib\/clientRequestId$/ }, () => ({ path: path.join(root, "src/lib/clientRequestId.ts") }));
    build.onResolve({ filter: /shared\/(?:checkoutPhone|emailDeliveryStatus|ownerConversationRoute)$/ }, args => ({ path: path.resolve(args.resolveDir, args.path + ".ts") }));
    build.onResolve({ filter: /.*/ }, args => imports.has(args.path) ? ({ path: args.path, namespace: "email-fixture" }) : undefined);
    build.onLoad({ filter: /.*/, namespace: "email-fixture" }, args => {
      if (args.path === "convex-react") return { contents: convexModule, resolveDir: root, loader: "js" };
      if (args.path === "generated-api") return { contents: apiModule, resolveDir: root, loader: "js" };
      if (args.path === "styles") return { contents: 'const styles=new Proxy({}, {get:(_,key)=>String(key)});export default styles;', resolveDir: root, loader: "js" };
      const exports = [...(imports.get(args.path) ?? [])].map(name => {
        if (name === "default") return `const defaultExport=()=>null;export default defaultExport;`;
        if (name === "ChatErrorBoundary") return `export const ChatErrorBoundary=({children})=>children;`;
        if (name === "useOptionalConvexQuery") return `export {useOptionalFixtureQuery as useOptionalConvexQuery} from "convex/react";`;
        if (name === "FormattedChatMessage") return `import{createElement}from"react";export const FormattedChatMessage=({text})=>createElement("span",null,text);`;
        if (componentExports.has(name)) return `export const ${name}=()=>null;`;
        return `export const ${name}=${specialValues[name] ?? "(()=>null)"};`;
      }).join("\n");
      return { contents: exports, resolveDir: root, loader: "js" };
    });
  },
};

const fixtureEntry = `
import React,{useState}from"react";
import{createRoot}from"react-dom/client";
import{RentalConversation}from"./src/components/rentals/RentalConversation";
function Fixture(){
 const[eligible,setEligible]=useState(false);const[,refresh]=useState(0);
 window.__setEmailEligible=setEligible;window.__refreshSyntheticFixture=()=>refresh(n=>n+1);
 window.__fixtureEmailTarget=eligible?{email:${JSON.stringify(verifiedEmail)}}:null;
 return <section className="inboxScreen" data-stage="rentals" data-conversation-open="true"><div className="inboxOverview">Messaging inbox</div><div className="inbox"><aside className="directory" data-conversation-open="true"/><div className="inboxConversationPane"><div className="inboxSelection"><RentalConversation token="synthetic-admin-token" bookingId=${JSON.stringify(bookingId)} accountId=${JSON.stringify(accountId)} admin title="Synthetic Sony FX3 rental" stage="confirmed" stageLabel="Confirmed" renterDisplayName="Synthetic Renter" onOpenRentalEmailThread={(email,booking)=>window.__openRentalEmailThreadCalls.push({email,bookingId:booking})}/></div></div></div></section>;
}
window.__syntheticEmailCalls=[];window.__syntheticThreadReplyCalls=[];window.__openRentalEmailThreadCalls=[];window.__syntheticEmailSent=null;window.__syntheticEmailInbound=false;window.__syntheticEmailResult=null;window.__syntheticEmailThreadStatus="ready";
${process.env.DBC_ADMIN_RENTAL_KEYBOARD_ONLY === "1" ? 'import{useChatVisualViewport}from"./src/lib/useChatVisualViewport";function App(){const ref=React.useRef(null);useChatVisualViewport(ref,true);return <div ref={ref} className="inboxScreen" data-stage="rentals" data-conversation-open="true"><Fixture/></div>}createRoot(document.getElementById("root")).render(<App/>);' : 'createRoot(document.getElementById("root")).render(<Fixture/>);'}
`;

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-rental-email-button-"));
  const bundle = await esbuild.build({
    stdin: { contents: fixtureEntry, resolveDir: root, loader: "tsx" }, bundle: true, write: false,
    platform: "browser", format: "iife", jsx: "automatic", plugins: [fixtures],
    define: { "process.env.NODE_ENV": '"test"', "process.env.NEXT_PUBLIC_CONVEX_URL": '"https://synthetic.convex.cloud"', "process.env.NEXT_PUBLIC_CONVEX_SITE_URL": '"https://synthetic.convex.site"' },
  });
  const css = (await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") })).css;
  const componentCss = fs.readFileSync(path.join(root, "src/components/rentals/RentalConversation.module.css"), "utf8").replace(/:global\(([^()]*)\)/g, "$1");
  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/conversation.css"></head><body style="margin:0;background:#101010;color:#eee"><header style="height:61px;display:flex;align-items:center;padding:0 20px;background:#080809;border-bottom:1px solid #ffffff12">DB CINEMA · Management · Messages</header><main id="root" style="height:calc(100dvh - 61px);min-height:0;padding:0;overflow:hidden"></main><script src="/bundle.js"></script></body></html>';
  const server = http.createServer((request, response) => {
    const files = { "/": ["text/html", html], "/styles.css": ["text/css", css], "/conversation.css": ["text/css", componentCss], "/bundle.js": ["text/javascript", bundle.outputFiles[0].text] };
    const file = files[new URL(request.url, "http://localhost").pathname];
    response.writeHead(file ? 200 : 404, { "Content-Type": file?.[0] ?? "text/plain" });
    response.end(file?.[1] ?? "Not found");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = path.join(directory, "chrome");
  const chromePath = process.env.DBC_CHROME_PATH || (fs.existsSync("/opt/google/chrome/chrome") ? "/opt/google/chrome/chrome" : "google-chrome");
  const chrome = spawn(chromePath, ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
  let browser;
  try {
    const portFile = path.join(profile, "DevToolsActivePort");
    for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await wait(100);
    assert(fs.existsSync(portFile), "temporary browser starts for the synthetic UI regression");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${fs.readFileSync(portFile, "utf8").split("\n")[0]}`;
    browser = await connect();
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    const keyboardOnly = process.env.DBC_ADMIN_RENTAL_KEYBOARD_ONLY === "1";
    if (keyboardOnly) await browser.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`
      const viewport=new EventTarget();
      Object.assign(viewport,{height:844,offsetTop:0,scale:1});
      Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport});
    `});
    if (keyboardOnly) {
      for (const width of [320,390,768]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:true});
        await browser.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/`});
        for(let i=0;i<80&&!await browser.evaluate(`!!document.querySelector('textarea[aria-label="Message"]')`);i++)await wait(40);
        const draft=Array(10).fill("Following up on the rental.").join("\n");
        await browser.evaluate(`(()=>{
          window.__setEmailEligible(true);
          const field=document.querySelector('textarea[aria-label="Message"]');
          field.focus({preventScroll:true});
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(field,${JSON.stringify(draft)});
          field.dispatchEvent(new Event('input',{bubbles:true}));
          visualViewport.height=480;visualViewport.dispatchEvent(new Event('resize'));
        })()`);
        await wait(100);
        const geometry=await browser.evaluate(`(()=>{
          const field=document.querySelector('textarea[aria-label="Message"]'),footer=field.closest('footer'),send=field.form.querySelector('[aria-label="Send message in chat"]');
          const box=node=>node?.getBoundingClientRect().toJSON();
          return {field:box(field),footer:box(footer),send:box(send),height:visualViewport.height,draft:field.value,width:document.documentElement.scrollWidth};
        })()`);
        fs.writeFileSync(`/tmp/dbc-admin-rental-keyboard-fit-${width}.png`,Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(geometry.field.top>=geometry.footer.top-1&&geometry.field.bottom<=geometry.height+1&&geometry.send?.bottom<=geometry.height+1&&geometry.width<=width,`Admin rental chat keeps the composer and send visible at ${width}px: ${JSON.stringify({...geometry,draft:undefined})}`);
        assert.equal(geometry.draft,draft,"The original rental chat draft survives the resize");
        const emailOption=await browser.evaluate(`(()=>{
          const button=document.querySelector('[data-testid="admin-rental-send-email"]'),footer=button?.closest('footer');
          button?.scrollIntoView({block:'nearest'});
          const area=button?.getBoundingClientRect();
          return !!area&&area.top>=footer.getBoundingClientRect().top-1&&area.bottom<=visualViewport.height+1;
        })()`);
        assert(emailOption,"Send by email stays reachable within the keyboard-constrained composer");
        await browser.evaluate(`visualViewport.height=844;visualViewport.dispatchEvent(new Event('resize'))`);
        assert.equal(await browser.evaluate(`!!document.querySelector('[data-chat-keyboard]')`),false,"Dismissing the keyboard restores the full inbox");
      }
      console.log("PASS admin rental composer keyboard viewport across phone and tablet.");
      return;
    }
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate('!!document.querySelector("textarea[aria-label=Message]")'); attempt++) await wait(50);
    assert(await browser.evaluate('!!document.querySelector("textarea[aria-label=Message]")'), "the real rental chat component renders its composer");
    assert.equal(await browser.evaluate('document.querySelector("header")?.innerText'), "DB CINEMA · Management · Messages", "the synthetic shell declares UTF-8 so breadcrumb separators render correctly");
    const contact = await browser.evaluate(`(()=>{const header=document.querySelector('[data-conversation-scope] header'),call=header.querySelector('a[href^="tel:"]');return {phoneOccurrences:header.innerText.split("+447700900123").length-1,href:call?.getAttribute("href"),label:call?.getAttribute("aria-label")}})()`);
    assert.deepEqual(contact, { phoneOccurrences: 1, href: "tel:+447700900123", label: "Call Synthetic Renter at +447700900123" }, "The chat header shows one phone number and a clearly labeled call action");

    const textareaSelector = 'textarea[aria-label="Message"]';
    const fillDraft = value => browser.evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(textareaSelector)});
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await fillDraft("Please confirm the collection details.");
    await wait(40);
    assert.equal(await browser.evaluate('!!document.querySelector("[data-testid=admin-rental-send-email]")'), false, "email send stays unavailable until the verified recipient query qualifies this rental");

    await browser.evaluate('window.__setEmailEligible(true)');
    await wait(80);
    await browser.evaluate(`(() => {
      const schedule = window.setTimeout;
      window.setTimeout = (run, delay, ...args) => schedule(run, delay === 15000 ? 160 : delay, ...args);
      window.__emailTargetStalled=true;
      window.__refreshSyntheticFixture();
    })()`);
    for (let attempt = 0; attempt < 80 && !await browser.evaluate('!!document.querySelector("[data-testid=admin-rental-retry-email-target]")'); attempt++) await wait(40);
    assert.equal(await browser.evaluate('document.querySelector("[data-testid=admin-rental-retry-email-target]")?.textContent?.trim()'),'Retry email address');
    assert.equal(await browser.evaluate('document.querySelector("[data-testid=admin-rental-send-chat]").disabled'),false,'A stalled email-address lookup does not block the ordinary chat action');
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 760, deviceScaleFactor: 1, mobile: true });
    await browser.evaluate('document.querySelector("[data-testid=admin-rental-retry-email-target]").scrollIntoView({block:"end",behavior:"instant"})');
    assert.equal(await browser.evaluate('document.documentElement.scrollWidth'),320,'The email retry fits the narrow chat composer');
    fs.writeFileSync("/tmp/dbc-admin-rental-email-address-retry-320.png", Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate('document.querySelector("[data-testid=admin-rental-retry-email-target]").click()');
    await wait(80);
    const option = await browser.evaluate(`(()=>{const node=document.querySelector('[data-testid="admin-rental-email-option"]');return node?.innerText??null})()`);
    assert.match(option ?? "", new RegExp(verifiedEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "eligible email control displays the verified destination");
    assert.match(option ?? "", /button back to this rental chat/i, "the renter is told the email links back into the exact rental chat");
    assert.equal(await browser.evaluate('document.querySelector("[data-testid=admin-rental-send-email]").disabled'), false, "a nonempty draft and verified destination enable email send");
    const channelChoices = await browser.evaluate(`(()=>({chat:{label:document.querySelector('[data-testid="admin-rental-send-chat"]')?.getAttribute('aria-label'),text:document.querySelector('[data-testid="admin-rental-send-chat"]')?.innerText},email:document.querySelector('[data-testid="admin-rental-send-email"]')?.innerText,destination:document.querySelector('[data-testid="admin-rental-email-option"]')?.innerText}))()`);
    assert.match(channelChoices.chat.label ?? "", /send message in chat/i, "the primary action clearly identifies chat delivery");
    assert.match(channelChoices.chat.text ?? "", /chat/i, "the primary action has a visible chat label");
    assert.match(channelChoices.email ?? "", /send by email/i, "the alternate action clearly identifies email delivery");
    assert.match(channelChoices.destination ?? "", /registered email/i, "the email destination is identified as the renter's registered address");
    const eligibleScreenshot = await browser.cmd("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync("/tmp/dbc-admin-rental-send-email-eligible.png", Buffer.from(eligibleScreenshot.data, "base64"));
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await wait(60);
    const mobileControls = await browser.evaluate(`(()=>{const box=selector=>{const r=document.querySelector(selector)?.getBoundingClientRect();return r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}:null};const scrolling=document.scrollingElement;return {width:innerWidth,viewportHeight:innerHeight,documentWidth:document.documentElement.scrollWidth,documentHeight:document.documentElement.scrollHeight,bodyHeight:document.body.scrollHeight,scrollY:scrolling?.scrollTop,maxScroll:scrolling?scrolling.scrollHeight-scrolling.clientHeight:0,send:box('[data-testid="admin-rental-send-chat"]'),email:box('[data-testid="admin-rental-send-email"]'),destination:box('[data-testid="admin-rental-email-option"]'),composer:box('footer'),emailVisible:getComputedStyle(document.querySelector('[data-testid="admin-rental-send-email"]')).visibility}})()`);
    assert.equal(mobileControls.documentWidth, 390, `390px chat controls have no horizontal overflow: ${JSON.stringify(mobileControls)}`);
    assert(mobileControls.send?.width > 0 && mobileControls.email?.width > 0 && mobileControls.destination?.width > 0, `390px keeps both message actions and recipient visible: ${JSON.stringify(mobileControls)}`);
    assert(mobileControls.send.right <= 391 && mobileControls.email.right <= 391 && mobileControls.destination.right <= 391, `390px email controls stay inside the viewport: ${JSON.stringify(mobileControls)}`);
    await browser.evaluate(`document.querySelector('[data-testid="admin-rental-send-email"]').scrollIntoView({block:"end",behavior:"instant"})`);
    await wait(60);
    await browser.evaluate(`document.querySelector('[data-testid="admin-rental-send-email"]').scrollIntoView({block:"end",behavior:"instant"})`);
    await wait(60);
    const mobileReachability = await browser.evaluate(`(()=>{const box=selector=>{const r=document.querySelector(selector)?.getBoundingClientRect();return r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}:null};const scrolling=document.scrollingElement;return {width:innerWidth,viewportHeight:innerHeight,documentWidth:document.documentElement.scrollWidth,documentHeight:document.documentElement.scrollHeight,bodyHeight:document.body.scrollHeight,scrollY:scrolling?.scrollTop,maxScroll:scrolling?scrolling.scrollHeight-scrolling.clientHeight:0,email:box('[data-testid="admin-rental-send-email"]'),destination:box('[data-testid="admin-rental-email-option"]'),send:box('[data-testid="admin-rental-send-chat"]')}})()`);
    assert.equal(mobileReachability.documentWidth, 390, `390px composer remains horizontally unclipped after scrolling: ${JSON.stringify(mobileReachability)}`);
    assert(mobileReachability.email?.top >= -1 && mobileReachability.email?.bottom <= mobileReachability.viewportHeight + 1 && mobileReachability.destination?.top >= -1 && mobileReachability.destination?.bottom <= mobileReachability.viewportHeight + 1, `390px email action can be scrolled fully into view: ${JSON.stringify({ mobileControls, mobileReachability })}`);
    const mobileScreenshot = await browser.cmd("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync("/tmp/dbc-admin-rental-send-email-mobile.png", Buffer.from(mobileScreenshot.data, "base64"));
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 760, deviceScaleFactor: 1, mobile: true });
    await wait(60);
    const narrowMobile = await browser.evaluate(`(()=>{const box=selector=>{const r=document.querySelector(selector)?.getBoundingClientRect();return r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}:null};return {width:innerWidth,viewportHeight:innerHeight,documentWidth:document.documentElement.scrollWidth,chat:box('[data-testid="admin-rental-send-chat"]'),email:box('[data-testid="admin-rental-send-email"]'),destination:box('[data-testid="admin-rental-email-option"]'),chatLabel:document.querySelector('[data-testid="admin-rental-send-chat"]')?.innerText,emailLabel:document.querySelector('[data-testid="admin-rental-send-email"]')?.innerText}})()`);
    assert.equal(narrowMobile.documentWidth, 320, `320px chat/email choices have no horizontal overflow: ${JSON.stringify(narrowMobile)}`);
    assert(narrowMobile.chat?.width > 0 && narrowMobile.email?.width > 0 && narrowMobile.destination?.width > 0, `320px keeps both message destinations visible: ${JSON.stringify(narrowMobile)}`);
    assert(narrowMobile.chat.right <= 321 && narrowMobile.email.right <= 321 && narrowMobile.destination.right <= 321, `320px channel choices stay inside the viewport: ${JSON.stringify(narrowMobile)}`);
    assert.match(narrowMobile.chatLabel ?? "", /send in chat/i, "320px still labels the chat action clearly");
    assert.match(narrowMobile.emailLabel ?? "", /send by email/i, "320px still labels the email action clearly");
    await browser.evaluate(`document.querySelector('[data-testid="admin-rental-send-email"]').scrollIntoView({block:"end",behavior:"instant"})`);
    await wait(60);
    await browser.evaluate(`document.querySelector('[data-testid="admin-rental-send-email"]').scrollIntoView({block:"end",behavior:"instant"})`);
    await wait(60);
    const narrowReachability = await browser.evaluate(`(()=>{const box=selector=>{const r=document.querySelector(selector)?.getBoundingClientRect();return r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}:null};return {viewportHeight:innerHeight,documentWidth:document.documentElement.scrollWidth,email:box('[data-testid="admin-rental-send-email"]'),destination:box('[data-testid="admin-rental-email-option"]')}})()`);
    assert.equal(narrowReachability.documentWidth, 320, `320px remains horizontally unclipped after scrolling: ${JSON.stringify(narrowReachability)}`);
    assert(narrowReachability.email.top >= -1 && narrowReachability.email.bottom <= narrowReachability.viewportHeight + 1 && narrowReachability.destination.top >= -1 && narrowReachability.destination.bottom <= narrowReachability.viewportHeight + 1, `320px email action can be scrolled fully into view: ${JSON.stringify(narrowReachability)}`);
    fs.writeFileSync(`/tmp/dbc-admin-rental-send-email-mobile-320.png`, Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    for (const width of [768, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 1024 });
      await wait(60);
      const layout = await browser.evaluate(`(()=>{const box=selector=>{const r=document.querySelector(selector)?.getBoundingClientRect();return r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}:null};return {width:innerWidth,viewportHeight:innerHeight,documentWidth:document.documentElement.scrollWidth,conversation:box('.conversation'),composer:box('footer'),email:box('[data-testid="admin-rental-send-email"]'),destination:box('[data-testid="admin-rental-email-option"]')}})()`);
      assert.equal(layout.documentWidth, width, `${width}px has no horizontal clipping: ${JSON.stringify(layout)}`);
      assert(layout.conversation?.width > 0 && layout.composer?.width > 0 && layout.email?.width > 0 && layout.destination?.width > 0, `${width}px keeps chat and email controls rendered: ${JSON.stringify(layout)}`);
      assert(layout.email.left >= 0 && layout.email.right <= width + 1 && layout.destination.left >= 0 && layout.destination.right <= width + 1, `${width}px email destination and action stay in view bounds: ${JSON.stringify(layout)}`);
      fs.writeFileSync(`/tmp/dbc-admin-rental-send-email-responsive-${width}.png`, Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    }
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await wait(60);

    await browser.evaluate(`(()=>{const email=document.querySelector('[data-testid="admin-rental-send-email"]');const chat=document.querySelector('[data-testid="admin-rental-send-chat"]');email.click();email.click();chat.form.requestSubmit()})()`);
    for (let attempt = 0; attempt < 100 && await browser.evaluate('window.__syntheticEmailCalls.length===0'); attempt++) await wait(30);
    const sent = await browser.evaluate('window.__syntheticEmailCalls[0]??null');
    assert(sent, "clicking Send by email reaches the mocked email action");
    assert.equal(sent.token, "synthetic-admin-token");
    assert.equal(sent.bookingId, bookingId, "the request is scoped to the exact rental whose chat is open");
    assert.equal(sent.accountId, accountId, "the request is scoped to the renter account");
    assert.equal(sent.expectedEmail, verifiedEmail, "the action receives only the verified recipient displayed to the admin");
    assert.equal(sent.text, "Please confirm the collection details.", "the typed message body is sent unchanged");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate('!!document.querySelector("[data-message-id=messages-SYNTHETIC-EMAIL-OUT]")'); attempt++) await wait(30);
    const mirrored = await browser.evaluate(`(()=>{const message=document.querySelector('[data-message-id="messages-SYNTHETIC-EMAIL-OUT"]');return message?{text:message.innerText,sender:message.dataset.sender,channel:window.__syntheticEmailSent?.expectedEmail}:null})()`);
    assert(mirrored, "the successful email is mirrored into the same rental conversation");
    assert.equal(mirrored.sender, "owner");
    assert.match(mirrored.text, /Please confirm the collection details\./);
    for (let attempt = 0; attempt < 30 && await browser.evaluate(`!!document.querySelector(${JSON.stringify(textareaSelector)}).value`); attempt++) await wait(30);
    assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(textareaSelector)}).value`), "", "successful email send clears the submitted draft");
    assert.equal(await browser.evaluate('window.__syntheticEmailCalls.length'), 1, "Rapid email confirmations make exactly one synthetic send request");
    assert.equal(await browser.evaluate('window.__syntheticDirectCalls??0'),0,"A simultaneous chat submission cannot send the draft a second way");
    const rentalReceipt = () => browser.evaluate(`document.querySelector('[data-testid="admin-rental-email-status"]')?.innerText`);
    assert.match(await rentalReceipt(), /Email accepted.*delivery unconfirmed/i);
    await browser.evaluate('window.__syntheticRentalReceipt="bounced"; window.__refreshSyntheticFixture()');
    await wait(60);
    assert.match(await rentalReceipt(), /Email bounced/i, "the same rental chat can show definitive failure after the earlier acceptance");
    assert.match(await browser.evaluate(`document.querySelector('[data-testid="admin-rental-open-email-thread"]')?.getAttribute("href")`), /emailThread=email_threads-SYNTHETIC-01#messages$/);
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await wait(60);
    assert.equal(await browser.evaluate("document.documentElement.scrollWidth"), 390, "the bounce and thread link fit on a phone");
    fs.writeFileSync("/tmp/dbc-admin-rental-email-bounced-mobile.png", Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate('window.__syntheticRentalReceipt="delivered"; window.__refreshSyntheticFixture()');
    await wait(60);
    assert.match(await rentalReceipt(), /Email delivered/i);
    assert.equal(await browser.evaluate('window.__syntheticEmailCalls.length'), 1, "background delivery updates never send a second email");
    await browser.evaluate(`window.__syntheticEmailResult={ok:false,unavailable:true};document.querySelector(${JSON.stringify(textareaSelector)}).focus()`);
    await fillDraft("Please check the delivery time.");
    await wait(50);
    await browser.evaluate('document.querySelector("[data-testid=admin-rental-send-email]").click()');
    for (let attempt = 0; attempt < 100 && !await browser.evaluate('document.querySelector("[data-testid=admin-rental-email-status]")?.innerText.includes("Email is unavailable")'); attempt++) await wait(30);
    assert.match(await browser.evaluate('document.querySelector("[data-testid=admin-rental-email-status]")?.innerText??""'),/Your draft is still here.*Send it in chat/i);
    assert.equal(await browser.evaluate('!!document.querySelector("[data-testid=admin-rental-open-email-thread]")'),false,"A preflight failure does not offer a phantom email thread");
    assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(textareaSelector)}).value`),"Please check the delivery time.");
    await browser.evaluate('window.__syntheticEmailResult={ok:false,uncertain:true};document.querySelector("[data-testid=admin-rental-send-email]").click()');
    for (let attempt = 0; attempt < 100 && !await browser.evaluate('document.querySelector("[data-testid=admin-rental-email-status]")?.innerText.includes("Delivery is unclear")'); attempt++) await wait(30);
    const uncertainNotice = await browser.evaluate('document.querySelector("[data-testid=admin-rental-email-status]")?.innerText??""');
    assert.match(uncertainNotice, /delivery is unclear/i, "ambiguous delivery is surfaced without claiming success or failure");
    assert.match(uncertainNotice, /may have reached the renter/i, "the warning explains the duplicate-send risk");
    assert.match(uncertainNotice, /check its email thread/i, "the warning tells the admin where to verify delivery");
    assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(textareaSelector)}).value`), "Please check the delivery time.", "an uncertain outcome keeps the admin's draft intact");
    fs.writeFileSync("/tmp/dbc-admin-rental-email-uncertain-desktop.png", Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await browser.evaluate('document.querySelector("[data-testid=admin-rental-email-status]").scrollIntoView({block:"end",behavior:"instant"})');
    await wait(50);
    const uncertainMobile = await browser.evaluate(`(()=>({width:innerWidth,docWidth:document.documentElement.scrollWidth,status:document.querySelector('[data-testid="admin-rental-email-status"]')?.getBoundingClientRect().toJSON(),action:document.querySelector('[data-testid="admin-rental-open-email-thread"]')?.getBoundingClientRect().toJSON()}))()`);
    assert.equal(uncertainMobile.docWidth, 390, `390px uncertain-email recovery has no horizontal overflow: ${JSON.stringify(uncertainMobile)}`);
    assert(uncertainMobile.action?.right <= 391, `390px email-thread action remains inside the viewport: ${JSON.stringify(uncertainMobile)}`);
    fs.writeFileSync("/tmp/dbc-admin-rental-email-uncertain-mobile.png", Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await browser.evaluate('document.querySelector("[data-testid=admin-rental-open-email-thread]").click()');
    const openThreadCall = await browser.evaluate('window.__openRentalEmailThreadCalls.at(-1)??null');
    assert.deepEqual(openThreadCall, { email: verifiedEmail, bookingId }, "the check action opens the email thread for the exact renter and rental");
    const rentalSend = 'document.querySelector("[data-testid=admin-rental-send-email]")';
    await browser.evaluate(`(() => {
      const schedule=window.setTimeout.bind(window);
      window.setTimeout=(run,delay,...args)=>schedule(run,delay===45000?150:delay,...args);
      window.__holdRentalEmail=true;
      ${rentalSend}.click();
    })()`);
    await wait(240);
    assert.equal(await browser.evaluate(`${rentalSend}.disabled`), false, "A stalled rental email no longer leaves the composer locked");
    assert.match(await browser.evaluate('document.querySelector("[data-testid=admin-rental-email-status]").innerText'), /delivery is unclear/i);
    const firstRentalId = await browser.evaluate('window.__syntheticEmailCalls.at(-1).replyId');
    await browser.evaluate('window.__finishRentalEmail({ok:true});window.__holdRentalEmail=false');
    assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(textareaSelector)}).value`), "Please check the delivery time.");
    await browser.evaluate('window.__syntheticEmailResult={ok:false,uncertain:true}');
    await browser.evaluate(`${rentalSend}.click()`);
    await wait(80);
    assert.equal(await browser.evaluate('window.__syntheticEmailCalls.at(-1).replyId'), firstRentalId, "A retry uses the original server deduplication identity");
    const callsBeforeReceiptRecovery = await browser.evaluate("window.__syntheticEmailCalls.length");
    await fillDraft("This newer draft stays unsent.");
    await browser.evaluate('window.__rentalReceiptReadFails=true;window.__syntheticRentalReceipt="accepted"; window.__syntheticEmailSent={...window.__syntheticEmailCalls.at(-1)};window.__refreshSyntheticFixture()');
    await wait(80);
    assert.match(await rentalReceipt(), /delivery is unclear/i);
    await browser.evaluate('document.querySelector("[data-testid=admin-rental-retry-email-receipt]").click()');
    await wait(80);
    assert.match(await rentalReceipt(), /Earlier email accepted.*current draft is unsent/i);
    assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(textareaSelector)}).value`), "This newer draft stays unsent.");
    assert.equal(await browser.evaluate("window.__syntheticEmailCalls.length"), callsBeforeReceiptRecovery);
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate('window.__syntheticEmailInbound=true;window.__refreshSyntheticFixture()');
    await wait(60);
    assert.equal(await browser.evaluate('!!document.querySelector("[data-testid=admin-rental-send-email]")'), false, "an inbound email reply reuses its existing thread instead of offering a second standalone email route");
    assert.match(await browser.evaluate('document.querySelector("[data-testid=email-chat-reply-routing]")?.innerText??""'), /emailed and saved here/i, "email-originated renter messages keep the existing email-and-chat threading flow");
    await browser.evaluate(`(() => {const draft=document.querySelector(${JSON.stringify(textareaSelector)});draft.focus();draft.select();})()`);
    await fillDraft("Following up on the same email thread.");
    await wait(50);
    for (const phase of ["loading", "error"]) {
      await browser.evaluate(`window.__syntheticMessagesStatus=${JSON.stringify(phase)};window.__refreshSyntheticFixture()`);
      await wait(50);
      assert.equal(await browser.evaluate(`document.querySelector('form button[aria-label^="Send"]')?.disabled`),true,`Reply waits until the latest renter message determines the channel (${phase})`);
      assert.equal(await browser.evaluate('!!document.querySelector("[data-testid=admin-rental-send-email]")'),false,"The standalone route stays unavailable during channel verification");
      await browser.evaluate(`document.querySelector(${JSON.stringify(textareaSelector)}).dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))`);
      assert.equal(await browser.evaluate('window.__syntheticDirectCalls??0'),0,"Enter cannot send a chat reply before channel verification");
      assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(textareaSelector)}).value`),"Following up on the same email thread.");
      if (phase==="error") assert.match(await browser.evaluate('document.querySelector("[data-testid=chat-history-unavailable]")?.innerText || ""'),/couldn’t load the conversation/i);
    }
    await browser.evaluate('window.__syntheticMessagesStatus=null;window.__refreshSyntheticFixture()');
    await wait(50);
    for (const status of ["loading", "unconfigured", "missing", "unauthorized", "query_error"]) {
      await browser.evaluate(`window.__syntheticEmailThreadStatus=${JSON.stringify(status)};window.__refreshSyntheticFixture()`);
      await wait(50);
      assert.equal(await browser.evaluate('document.querySelector(\'button[aria-label="Send email reply"]\')?.disabled'), true, `Email reply is blocked while the thread is ${status}`);
      assert.equal(await browser.evaluate('!!document.querySelector("[data-testid=email-chat-reply-routing]")'), false, "The composer only promises email delivery when sending is available");
      if (status !== "loading") {
        assert.match(await browser.evaluate('document.querySelector("[data-testid=email-chat-reply-unavailable]")?.innerText??""'), status === "unconfigured" ? /Business email settings/ : status === "query_error" ? /couldn’t check this email thread.*draft/i : /thread is unavailable/);
      }
      await browser.evaluate(`document.querySelector(${JSON.stringify(textareaSelector)}).dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))`);
      assert.equal(await browser.evaluate('window.__syntheticThreadReplyCalls.length'), 0, "Enter also honors email reply availability");
      assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(textareaSelector)}).value`), "Following up on the same email thread.", "Availability changes preserve the draft");
    }
    assert.equal(await browser.evaluate('document.querySelector("[data-testid=retry-linked-email-status]")?.textContent?.trim()'),'Retry email status','A linked email read failure offers recovery without leaving the rental');
    await browser.evaluate('window.__syntheticEmailThreadStatus="ready";window.__linkedStatusStalled=true;window.__refreshSyntheticFixture()');
    await wait(260);
    assert.equal(await browser.evaluate('document.querySelector(\'button[aria-label="Send email reply"]\')?.disabled'),true,'A timed-out email-status check continues to block sending');
    await browser.evaluate('document.querySelector("[data-testid=retry-linked-email-status]").click()');
    await wait(50);
    assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify('button[aria-label="Send email reply"]')})?.disabled`), false, "an inbound email thread keeps its dedicated reply action available");
    const threadSend = `document.querySelector('button[aria-label="Send email reply"]')`;
    await browser.evaluate(`window.__holdThreadEmail=true;${threadSend}.click()`);
    for (let attempt = 0; attempt < 100 && await browser.evaluate('window.__syntheticThreadReplyCalls.length===0'); attempt++) await wait(30);
    const threadedReply = await browser.evaluate('window.__syntheticThreadReplyCalls[0]??null');
    assert(threadedReply, "the renter's follow-up uses the existing email-thread reply action");
    assert.equal(threadedReply.bookingId, undefined, "the email-thread reply uses its email conversation context rather than opening a new rental-email thread");
    assert.equal(threadedReply.threadId, "email_threads-SYNTHETIC-01");
    assert.equal(threadedReply.emailMessageId, "email_messages-SYNTHETIC-IN-02");
    assert.equal(threadedReply.chatMessageId, "messages-SYNTHETIC-INBOUND-EMAIL");
    assert.equal(threadedReply.text, "Following up on the same email thread.");
    await wait(200);
    assert.equal(await browser.evaluate(`${threadSend}.disabled`), false, "A stalled email-thread reply releases the composer");
    assert.match(await browser.evaluate("document.body.innerText"), /email reply could not be confirmed/i);
    await browser.evaluate('window.__finishThreadEmail({ok:true});window.__holdThreadEmail=false');
    assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(textareaSelector)}).value`), "Following up on the same email thread.");
    await browser.evaluate(`${threadSend}.click()`);
    await wait(80);
    assert.equal(await browser.evaluate('window.__syntheticThreadReplyCalls[1].replyId'), threadedReply.replyId);
    const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync("/tmp/dbc-admin-rental-send-email-browser.png", Buffer.from(screenshot.data, "base64"));
    console.log("PASS synthetic admin rental send-by-email browser flow: verified-recipient gating, displayed destination, typed text, exact rental/account scope, return-to-chat disclosure, ambiguous-delivery status and exact email-thread navigation, 390px mobile scroll reachability, same-chat mirroring and existing email-thread replies.");
    console.log(`Mobile initial geometry: ${JSON.stringify(mobileControls)}; after scroll: ${JSON.stringify(mobileReachability)}`);
    console.log("Screenshots: /tmp/dbc-admin-rental-send-email-eligible.png, /tmp/dbc-admin-rental-send-email-mobile.png, /tmp/dbc-admin-rental-send-email-uncertain-desktop.png, /tmp/dbc-admin-rental-email-uncertain-mobile.png, /tmp/dbc-admin-rental-send-email-browser.png");
  } finally {
    if (browser) { browser.close(); await fetch(`${process.env.DBC_CDP_URL}/json/close/${browser.tabId}`).catch(() => {}); }
    if (chrome.exitCode === null) { const exited = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await exited; }
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await wait(300);
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
