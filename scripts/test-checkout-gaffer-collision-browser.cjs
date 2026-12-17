const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const fixturePath = path.join(__dirname, 'test-checkout-visual-browser.cjs');
let source = fs.readFileSync(fixturePath, 'utf8');
const mocks = `
Object.assign(mockModules, {
 'next/navigation': mockModules['next/navigation']+";export const usePathname=()=>location.pathname",
 '@/components/useLiveRecommendations': "export const useLiveRecommendations=()=>null",
 '@/lib/liveRecommendations': "export const liveWindow=()=>({});export const stockLines=()=>[];export const liveChatChoices=()=>[]",
 '@/lib/clientRequestId': "export const createClientRequestId=()=> 'fixture-request'",
 '@/components/chat/BotAvatar': "export function BotAvatar(){return <span>G</span>}export function BotAvatarBadge(){return <span>G</span>}",
 '@/components/chat/ChatKit': "export function ChatBubble(){return null}export function TypingIndicator(){return null}export function Chips(){return null}",
 '@/components/GlowSlider': "export function GlowSlider(){return null}",
 '@/components/GafferCall': "export function GafferCall(){return null}",
 '@/components/gaffer/GafferSession': "export function useGafferSession(){return {state:location.search.includes('fixture-call')?'live':'idle',speaking:false,secs:0,dockOpen:false,setDockOpen(value){window.fixtureDockOpen=value}}}",
 '@/components/rentals/HumanHandoffOffer': "export function HumanHandoffOffer(){return null}export function WidgetTeamSupport(){return null}",
 '@/components/rentals/GafferExtensionOfferCard': "export function GafferExtensionOfferCard(){return null}",
 '@/lib/chatNotificationOffer': "export function chatNotificationSetupUrl(){return '/account#chat'}export function chatNotificationOfferKey(){return 'fixture-alert'}export function dismissChatNotificationOffer(){}export function isChatNotificationOfferDismissed(){return false}export function isChatNotificationOfferReady(){return false}export function latestAnsweredQuestionReplyId(){return null}",
});
mockModules['@/components/icons'] += ';export const IconSliders=()=>null,IconSend=()=>null,IconTrash=()=>null';
`;
source = source.replace('const bundleEntry=', mocks + '\nconst bundleEntry=');
source = source.replace('export const useQueries=requests', 'export const usePaginatedQuery=()=>({results:[],status:"Exhausted",loadMore(){}});export const useQueries=requests');
source = source.replace("import CheckoutPage from './src/app/checkout/page';", "import CheckoutPage from './src/app/checkout/page';import {BotBubble} from './src/components/BotBubble';");
source = source.replace('<CheckoutPage/>);`;', '<><CheckoutPage/><BotBubble/></>);`;');
const checkpoint = "  await until(`!!document.querySelector('[data-testid=\"checkout-pay-button\"]')`,'Checkout page renders');";
if (!source.includes(checkpoint) || !source.includes('<BotBubble/>')) throw Error('Checkout visual fixture changed; update the integration test.');
const integration = `
  for(const width of [320,390,1440]) for(const call of [false,true]){
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:width===320?640:844,deviceScaleFactor:1,mobile:true});
    await browser.cmd('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/checkout'+(call?'?fixture-call':'')});
    await until('!!document.querySelector("[data-testid=checkout-step-continue-01]") && !!document.querySelector("[data-on-call=true], .launcher")','Actual checkout and launcher render');
    for(const target of ['[data-testid="checkout-step-continue-01"]','[data-testid="checkout-pay-button"]']){
      await browser.evaluate('(()=>{const node=document.querySelector('+JSON.stringify(target)+');window.scrollTo(0,node.getBoundingClientRect().top+scrollY-(innerHeight-55))})()');await wait(250);
      const bounds=await browser.evaluate("(()=>{const launcher=document.querySelector('.launcher'),b=launcher.getBoundingClientRect();const controls=[...document.querySelectorAll('main [data-testid=checkout-summary],main button,main a,main input,main select,main textarea,main h1,main h2,main h3,main p,main label,main summary,main span,main strong,main small')].map(node=>({tag:node.tagName,id:node.getAttribute('data-testid'),r:node.getBoundingClientRect()})).filter(({r})=>r.width&&r.height&&r.top<innerHeight&&r.bottom>0&&r.left<b.right&&r.right>b.left&&r.top<b.bottom&&r.bottom>b.top);return {position:getComputedStyle(launcher).position,top:b.top,controls}})()");
      assert.equal(bounds.controls.length,0,'Launcher must not cover actual checkout controls: '+JSON.stringify(bounds));
      if(width===1440)assert.equal(bounds.position,'fixed','Desktop checkout keeps chat accessible in the side gutter');
      if(bounds.position==='fixed')assert(bounds.top>=0,'Floating launcher remains on screen');
      fs.writeFileSync('/tmp/dbc-actual-checkout-gaffer-'+width+'-'+(call?'call':'chat')+'-'+(target.includes('pay')?'pay':'continue')+'.png',Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    if(call){await browser.evaluate('document.querySelector("[data-on-call=true]").click()');assert.equal(await browser.evaluate('window.fixtureDockOpen'),true,'Call launcher still opens its controls');}
  }
  console.log('PASS checkout and Gaffer launcher integration, 320/390/1440px, chat and call; synthetic data.');return;
`;
source = source.replace(checkpoint, integration + checkpoint);
const fixture = new Module(fixturePath, module);
fixture.filename = fixturePath;
fixture.paths = Module._nodeModulePaths(path.dirname(fixturePath));
fixture._compile(source, fixturePath);
