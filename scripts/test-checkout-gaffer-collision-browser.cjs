const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const fixturePath = path.join(__dirname, 'test-checkout-visual-browser.cjs');
let source = fs.readFileSync(fixturePath, 'utf8');
const mocks = `
Object.assign(mockModules, {
 'next/navigation': mockModules['next/navigation']+";import {useState as usePathState,useEffect as usePathEffect} from 'react';export function usePathname(){const [path,setPath]=usePathState(location.pathname);usePathEffect(()=>{const update=()=>setPath(location.pathname);window.addEventListener('popstate',update);return()=>window.removeEventListener('popstate',update)},[]);return path}",
 '@/components/useLiveRecommendations': "export const useLiveRecommendations=()=>null",
 '@/lib/liveRecommendations': "export const liveWindow=()=>({});export const stockLines=()=>[];export const liveChatChoices=()=>[]",
 '@/lib/clientRequestId': "export const createClientRequestId=()=> 'fixture-request'",
 '@/components/chat/BotAvatar': "export function BotAvatar(){return <span>G</span>}export function BotAvatarBadge(){return <span>G</span>}",
 '@/components/chat/ChatKit': "export function ChatBubble(){return null}export function TypingIndicator(){return null}export function Chips(){return null}",
 '@/components/GlowSlider': "export function GlowSlider(){return null}",
 '@/components/GafferCall': "export function GafferCall(){return null}",
 '@/components/gaffer/GafferSession': "import {useState,useEffect,useCallback} from 'react';export function useGafferSession(){const setDockOpen=useCallback(value=>{window.fixtureDockOpen=value;window.dispatchEvent(new Event('fixture-dock'))},[]);const [dockOpen,update]=useState(false);useEffect(()=>{const listener=()=>update(!!window.fixtureDockOpen);window.addEventListener('fixture-dock',listener);return()=>window.removeEventListener('fixture-dock',listener)},[]);return {state:location.search.includes('fixture-call')?'live':'idle',speaking:false,secs:0,dockOpen,setDockOpen,end:async()=>{},voiceRecovery:null}}",
 '@/components/rentals/HumanHandoffOffer': "export function HumanHandoffOffer(){return null}export function WidgetTeamSupport(){return null}",
 '@/components/rentals/GafferExtensionOfferCard': "export function GafferExtensionOfferCard(){return null}",
 '@/lib/chatNotificationOffer': "export function chatNotificationSetupUrl(){return '/account#chat'}export function chatNotificationOfferKey(){return 'fixture-alert'}export function dismissChatNotificationOffer(){}export function isChatNotificationOfferDismissed(){return false}export function isChatNotificationOfferReady(){return false}export function latestAnsweredQuestionReplyId(){return null}",
});
mockModules['@/components/icons'] += ';export const IconSliders=()=>null,IconSend=()=>null,IconTrash=()=>null';
`;
source = source.replace('const bundleEntry=', mocks + '\nconst bundleEntry=');
source = source.replace('return{hydrated:true,checkoutBasketIsCurrent', 'return{hydrated:!window.__fixtureNotHydrated,checkoutBasketIsCurrent');
source = source.replace('export const useQueries=requests', 'export const usePaginatedQuery=()=>({results:[],status:"Exhausted",loadMore(){}});export const useQueries=requests');
source = source.replace("import CheckoutPage from './src/app/checkout/page';", "import CheckoutPage from './src/app/checkout/page';import {BotBubble} from './src/components/BotBubble';import {GafferDock} from './src/components/gaffer/GafferDock';");
source = source.replace('<CheckoutPage/>);`;', '<><CheckoutPage/><BotBubble/><GafferDock/></>);`;');
const checkpoint = "  await until(`!!document.querySelector('[data-testid=\"checkout-pay-button\"]')`,'Checkout page renders');";
if (!source.includes(checkpoint) || !source.includes('<BotBubble/>')) throw Error('Checkout visual fixture changed; update the integration test.');
const integration = `
  for(const width of [320,390,768,1024,1440]) for(const call of [false,true]){
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
    await browser.cmd('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/checkout'+(call?'?fixture-call':'')});
    await until('!!document.querySelector("[data-testid=checkout-gaffer-help]") && !!document.querySelector(".launcher")','Actual checkout and help render');
    const state=await browser.evaluate(\`(()=>{const launcher=document.querySelector('.launcher'),help=document.querySelector('[data-testid="checkout-gaffer-help"]'),r=help.getBoundingClientRect();return {launcher:getComputedStyle(launcher).display,help:{left:r.left,right:r.right,width:r.width,height:r.height},scrollWidth:document.documentElement.scrollWidth}})()\`);
    assert.equal(state.launcher,'none',\`No floating launcher obscures checkout at \${width}px\`);
    assert(state.help.left>=0 && state.help.right<=width && state.help.height>=44 && state.help.width>0 && state.scrollWidth<=width,\`In-flow help remains usable at \${width}px: \${JSON.stringify(state)}\`);
    fs.writeFileSync('/tmp/dbc-checkout-help-closed-'+width+'.png',Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await browser.evaluate(\`(()=>{const help=document.querySelector('[data-testid="checkout-gaffer-help"]');help.focus();help.click()})()\`);
    if(call){
      assert.equal(await browser.evaluate('window.fixtureDockOpen'),true,'Help opens active call controls');
      await until(\`document.querySelector('[aria-label="Call with Gaffer"]')?.getAttribute('aria-hidden')==='false' && document.activeElement?.textContent?.includes('End call')\`,'Active-call controls receive keyboard focus');
      if(width===768){
        await browser.evaluate(\`(()=>{const help=document.querySelector('[data-testid="checkout-gaffer-help"]');help.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));help.click()})()\`);
        await until(\`window.fixtureDockOpen && document.activeElement?.textContent?.includes('End call')\`,'Repeated Help activation keeps call controls usable');
        await browser.evaluate(\`(()=>{const old=document.querySelector('[data-testid="checkout-gaffer-help"]');const replacement=old.cloneNode(true);old.replaceWith(replacement)})()\`);
      }
      await wait(100); await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await until(\`document.activeElement?.getAttribute('data-testid')==='checkout-gaffer-help' && !window.fixtureDockOpen\`,'Escape closes call controls and returns keyboard focus to Help');
    }
    else {
      await until(\`!!document.querySelector('[role="dialog"]')\`,'Help opens Gaffer chat');
      assert.equal(await browser.evaluate(\`document.activeElement?.getAttribute('aria-label')\`),'Close chat','Chat moves keyboard focus to its close control');
      await browser.evaluate(\`document.querySelector('[aria-label="Close chat"]').click()\`);
      await until(\`document.activeElement?.getAttribute('data-testid')==='checkout-gaffer-help'\`,'Closing chat restores focus to help');
      await browser.evaluate(\`document.querySelector('#co-email').focus()\`);
      assert.equal(await browser.evaluate(\`document.activeElement?.id\`),'co-email','Checkout inputs remain focusable after closing chat');
      if(width===768){
        await browser.evaluate(\`(()=>{window.__chatOpenEvents=[];window.addEventListener('dbc:gaffer-chat-open',e=>window.__chatOpenEvents.push(e.detail.open));document.querySelector('[data-testid="checkout-gaffer-help"]').click()})()\`);
        await until(\`document.activeElement?.getAttribute('aria-label')==='Close chat'\`,'Chat is open before route change');
        await browser.evaluate(\`(()=>{document.querySelector('main').remove();history.pushState({},'', '/account');window.dispatchEvent(new PopStateEvent('popstate'))})()\`);
        await until(\`!document.querySelector('[aria-label="Close chat"]') && window.__chatOpenEvents.at(-1)===false\`,'Account navigation closes chat and clears open state');
        assert.notEqual(await browser.evaluate(\`document.activeElement?.getAttribute('aria-label')\`),'Close chat','Account navigation leaves no focus in the removed chat');
      }

    }
    fs.writeFileSync('/tmp/dbc-actual-checkout-gaffer-'+width+'-'+(call?'call':'chat')+'.png',Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  }
  for(const width of [320,768,1440]) for(const call of [false,true]) for(const scenario of ['profile-loading','profile-error','kit-loading','empty']) {
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
    await browser.cmd('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/checkout'+(call?'?fixture-call':'')});
    await until(\`!!window.__setCartFixture && !!document.querySelector('[data-testid="checkout-step-continue-01"]')\`,'Checkout fixture loads');
    await browser.evaluate(\`(()=>{const scenario=\${JSON.stringify(scenario)};if(scenario.startsWith('profile'))window.__accountOverride={token:'fixture',me:null,loading:true,profileReadFailed:scenario==='profile-error',retryProfileRead(){}};if(scenario==='kit-loading')window.__fixtureNotHydrated=true;window.__setCartFixture(scenario==='empty'?[]:[...window.__cartLines])})()\`);
    await until(\`!!document.querySelector('main [data-testid="checkout-gaffer-help"]') && !document.querySelector('[data-testid="checkout-step-continue-01"]')\`,'Help appears on early checkout state');
    const geometry=await browser.evaluate(\`(()=>{const help=document.querySelector('main [data-testid="checkout-gaffer-help"]'),r=help.getBoundingClientRect();return {width:r.width,height:r.height,left:r.left,right:r.right,scroll:document.documentElement.scrollWidth}})()\`);
    assert(geometry.width>=44&&geometry.height>=44&&geometry.left>=0&&geometry.right<=width&&geometry.scroll<=width,\`Help fits in \${scenario} at \${width}: \${JSON.stringify(geometry)}\`);
    await browser.evaluate(\`(()=>{const button=document.querySelector('main [data-testid="checkout-gaffer-help"]');button.focus();button.click()})()\`);
    if(call){await until(\`window.fixtureDockOpen && document.activeElement?.textContent?.includes('End call')\`,'Early-state Help opens call controls');await wait(100);await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});}
    else{await until(\`document.activeElement?.getAttribute('aria-label')==='Close chat'\`,'Early-state Help opens chat');await browser.evaluate(\`document.querySelector('[aria-label="Close chat"]').click()\`);}
    await until(\`document.activeElement?.getAttribute('data-testid')==='checkout-gaffer-help'\`,'Closing Help restores focus in early state');
    if(width===320)fs.writeFileSync('/tmp/dbc-checkout-early-'+scenario+'-'+(call?'call':'chat')+'.png',Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  }
  console.log('PASS checkout and Gaffer launcher integration, 320/390/768/1024/1440px, chat and call; synthetic data.');return;
`;
source = source.replace(checkpoint, integration + checkpoint);
const fixture = new Module(fixturePath, module);
fixture.filename = fixturePath;
fixture.paths = Module._nodeModulePaths(path.dirname(fixturePath));
fixture._compile(source, fixturePath);
