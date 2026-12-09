const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const {ownerConversationUrl, parseOwnerConversationUrl, parseOwnerRentalWorkspaceUrl} = load('shared/ownerConversationRoute.ts');
const chat = load('convex/rentalChat.ts');
const origin='https://dbcinemarentals.com';
const events={},opened=[],shown=[];
let windows=[], openFails=false;
const botAvatar=fs.readFileSync('src/components/chat/BotAvatar.tsx','utf8'),chatIdentity=fs.readFileSync('src/components/rentals/ChatIdentity.tsx','utf8'),botBubble=fs.readFileSync('src/components/BotBubble.tsx','utf8'),aperture=fs.readFileSync('public/db-cinema-aperture-blue.png');
assert(botAvatar.includes('viewBox="0 0 48 48"') && botAvatar.includes('className="ba-wave"'),'Gaffer keeps the animated illustrated avatar');
assert(chatIdentity.includes('if (sender === "bot")') && chatIdentity.includes('<GafferIcon />'),'Rental-chat Gaffer messages keep the Gaffer icon');
assert(chatIdentity.includes('<Image src="/db-cinema-aperture-blue.png" alt="DB Cinema team"'),'DB Cinema team messages use the blue Aperture avatar');
assert(botBubble.includes('BotAvatarBadge'),'The shared chat bubble uses the avatar component');
assert.equal(aperture.subarray(0,8).toString('hex'),'89504e470d0a1a0a','The blue Aperture asset is a valid PNG');
vm.runInNewContext(fs.readFileSync('public/admin-notifications-sw.js','utf8'),{URL,self:{
 location:{origin},addEventListener:(name,fn)=>events[name]=fn,
 registration:{showNotification:async(title,options)=>shown.push({title,options})},
 clients:{matchAll:async()=>windows,openWindow:async url=>{if(openFails)throw Error('blocked');opened.push(url);return {url};}}
}});
async function click(url){let pending;let closed=false;events.notificationclick({notification:{data:{url},close:()=>closed=true},waitUntil:p=>pending=p});if(pending)await pending;return closed;}
function client(url,{focused=false,navigable=true,failed=false}={}){const record={url,focused,navigations:[],messages:[],focuses:0};record.navigate=async target=>{if(failed)throw Error('closed');record.navigations.push(target);return navigable?record:null};record.postMessage=payload=>record.messages.push(payload);record.focus=async()=>{record.focuses++;return record};return record;}
(async()=>{
 const rental=ownerConversationUrl({bookingId:'rental-123',accountId:'account-123'});
 const general=ownerConversationUrl({accountId:'account-123'});
 const email=ownerConversationUrl({emailThreadId:'thread-123'});assert.equal(email,'/admin?emailThread=thread-123#messages');assert.equal(parseOwnerConversationUrl(email,origin).emailThreadId,'thread-123');assert.equal(parseOwnerConversationUrl('/admin?emailThread=x&account=y#messages',origin),null);
 assert.equal(rental,'/admin?rental=rental-123#messages');
 const handover='/admin?rental=rental-123&action=handover';
 assert.deepEqual(parseOwnerRentalWorkspaceUrl(handover,origin),{bookingId:'rental-123',action:'handover'});
 assert.equal(parseOwnerRentalWorkspaceUrl(rental,origin),null,'Keeps the separate website chat link');
 assert.equal(parseOwnerRentalWorkspaceUrl('https://elsewhere.test'+handover,origin),null);
 assert.deepEqual(parseOwnerRentalWorkspaceUrl('/admin?rental=rental-123',origin),{bookingId:'rental-123',action:undefined});
 assert.equal(general,'/admin?account=account-123#messages');
 assert.equal(parseOwnerConversationUrl(general,origin).accountId,'account-123');
 for(const url of ['https://evil.example/admin?rental=x#messages','/account?rental=x','/admin?rental=x&account=y','/admin?rental=x&rental=y','/admin?rental=','javascript:alert(1)'])assert.equal(parseOwnerConversationUrl(url,origin),null);
 windows=[];await click(email);assert.equal(opened.at(-1),origin+email);
 windows=[];await click(rental);assert.equal(opened.at(-1),origin+rental);
 const shopper=client(origin+'/gear',{focused:true}),owner=client(origin+'/admin');windows=[shopper,owner];await click(general);
 assert.equal(shopper.navigations.length,0,'push must not replace the customer shopping tab');
 assert.equal(owner.navigations.length,0,'push must not replace a different admin page with an unsent draft');
 assert.equal(opened.at(-1),origin+general,'a different conversation opens in a separate window');
 const matchingOwner=client(origin+general);windows=[owner,matchingOwner];await click(general);
 assert.equal(matchingOwner.navigations.length,0,'An already-open conversation does not reload and lose a draft');assert.equal(matchingOwner.focuses,1);assert.equal(matchingOwner.messages.at(-1).url,origin+general,'An exact match still instructs the app to select the conversation');
 const otherOwner=client(origin+'/admin'),focusedOwner=client(origin+'/admin',{focused:true});windows=[otherOwner,focusedOwner];await click(rental);assert.equal(focusedOwner.navigations.length,0);assert.equal(otherOwner.navigations.length,0);assert.equal(opened.at(-1),origin+rental);
 windows=[client(origin+'/admin',{navigable:false})];await click(general);assert.equal(opened.at(-1),origin+general,'closed/nonnavigable clients fall back to the exact URL');
 windows=[client(origin+'/admin',{failed:true})];await click(rental);assert.equal(opened.at(-1),origin+rental);
 openFails=true;windows=[client(origin+'/admin')];assert.equal(await click(rental),false,'an unsuccessful open leaves the notification available to retry');assert.equal(windows[0].navigations.length,0);openFails=false;
 const before=opened.length;for(const url of ['https://evil.example/admin','/account#chat','/admin?rental=x&account=y','/admin?rental=x&rental=y','/admin?rental='])await click(url);assert.equal(opened.length,before);
 let push;events.push({data:{json:()=>({url:general,title:'New message'})},waitUntil:p=>push=p});await push;assert.equal(shown[0].options.data.url,general,'displayed notification retains the scoped destination');
 process.env.ADMIN_TOKEN='fixture-owner-push-links';
 const account=put('accounts',{email:'thread@rental-test.invalid'});
 put('chat_threads',{accountId:account._id,bookingId:undefined,escalated:true,updatedAt:1,unreadOwner:2,lastMessage:'General support fixture'});
 // Resolve directly, independently of the first page and its selected stage.
 const direct=await chat.getGeneralConversation.handler({db},{token:process.env.ADMIN_TOKEN,accountId:account._id});
 assert.equal(direct._id,account._id);assert.equal(direct.status,'support');assert.equal(direct.unreadOwner,2);
 assert.equal(await chat.getGeneralConversation.handler({db},{token:'renter-token',accountId:account._id}),null);
 assert.equal(await chat.getGeneralConversation.handler({db},{token:process.env.ADMIN_TOKEN,accountId:'missing-account'}),null);
 console.log('PASS push chat links: rental/general exact scope, warm/cold/admin login destination, focused admin preference, shopper tab preserved, closed-window fallback, unsafe URLs rejected and owner-only direct thread lookup.');
})().catch(e=>{console.error(e);process.exit(1)});
