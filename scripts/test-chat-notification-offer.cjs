const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const { buildSync } = require("esbuild");

const root = path.resolve(__dirname, "..");
const helperPath = path.join(root, "src/lib/chatNotificationOffer.ts");
const compiled = buildSync({ entryPoints: [helperPath], bundle: true, platform: "node", format: "cjs", write: false });
const helperModule = new Module(helperPath, module);
helperModule.filename = helperPath;
helperModule.paths = Module._nodeModulePaths(path.dirname(helperPath));
helperModule._compile(compiled.outputFiles[0].text, helperPath);
const { chatNotificationOfferKey, chatNotificationSetupTarget, chatNotificationSetupUrl, clearChatNotificationOfferDismissal, dismissChatNotificationOffer, isChatNotificationOfferDismissed, isChatNotificationOfferReady, latestAnsweredQuestionReplyId, visibleChatNotificationOfferAnchor } = helperModule.exports;

assert.equal(chatNotificationSetupUrl(null),'/account?conversation=general&chatAlerts=setup#chat','General support remains selected even when active rentals exist');
assert.equal(chatNotificationSetupUrl('booking-1'),'/account?rental=booking-1&chatAlerts=setup#chat','A rental chat remains selected in notification setup');
assert.equal(chatNotificationSetupUrl('booking&next=other'),'/account?rental=booking%26next%3Dother&chatAlerts=setup#chat','A rental identifier cannot inject navigation parameters');
const setupTarget = href => chatNotificationSetupTarget(new URL(href, "https://fixture.invalid"));
assert.equal(setupTarget(chatNotificationSetupUrl(null)), "general");
assert.equal(setupTarget(chatNotificationSetupUrl("booking-1")), "booking-1");
assert.equal(setupTarget("/account?rental=booking-1&chatAlerts=setup&view=recent#chat"), "booking-1");
for (const href of [
  "/account?chatAlerts=setup#chat",
  "/account?rental=booking-1&rental=booking-2&chatAlerts=setup#chat",
  "/account?rental=booking-1&conversation=general&chatAlerts=setup#chat",
  "/account?rental=general&chatAlerts=setup#chat",
  "/account?rental=booking-1&chatAlerts=setup&chatAlerts=setup#chat",
  "/account?rental=booking-1&chatAlerts=setup#rentals",
]) assert.equal(setupTarget(href), null, href);

const oldHistory = [
  { _id: "renter-old", sender: "renter", text: "An earlier question" },
  { _id: "bot-old", sender: "bot", text: "An earlier answer" },
];
assert.equal(latestAnsweredQuestionReplyId(oldHistory), "bot-old", "a fresh device can attach the prompt to the latest visible answer in the saved conversation");
const currentUnanswered = [...oldHistory, { _id: "renter-current", sender: "renter", text: "A new question" }];
assert.equal(latestAnsweredQuestionReplyId(currentUnanswered), null, "the prompt waits until Gaffer answers the renter's current question");
const currentAnswered = [...currentUnanswered, { _id: "bot-current", sender: "bot", text: "The current answer" }];
assert.equal(latestAnsweredQuestionReplyId(currentAnswered), "bot-current", "the prompt follows the answer to the latest renter question, not old history");
assert.equal(visibleChatNotificationOfferAnchor(currentAnswered, "bot-old"), "bot-old", "a loaded original answer retains the original placement");
assert.equal(visibleChatNotificationOfferAnchor(currentAnswered.slice(2), "bot-old"), null, "an unloaded first answer cannot be replaced by an unverified proactive message");
assert.equal(visibleChatNotificationOfferAnchor(currentUnanswered.slice(2), "bot-old"), null, "an absent first answer does not prompt before the current question is answered");
assert.equal(visibleChatNotificationOfferAnchor(currentAnswered, null), null, "no prompt appears before the server records a first answer");
assert.equal(latestAnsweredQuestionReplyId([...currentAnswered, { _id: "renter-next", sender: "renter", text: "Another question" }]), null, "a later unanswered message never places the prompt before the answer");
const humanFirstAnswered = [
  { _id: "renter-human-first", sender: "renter", text: "Can someone help me?" },
  { _id: "owner-first-answer", sender: "owner", text: "Yes, I can help with that." },
];
assert.equal(latestAnsweredQuestionReplyId(humanFirstAnswered), "owner-first-answer", "an owner-first support reply also anchors the invitation after the renter has received an answer");
assert.equal(latestAnsweredQuestionReplyId([...humanFirstAnswered, { _id: "renter-follow-up", sender: "renter", text: "One more question" }]), null, "a human answer never causes the invitation to appear before the renter's next question is answered");
assert.equal(latestAnsweredQuestionReplyId([{ _id: "renter-question", sender: "renter", text: "Question" }, { _id: "system-note", sender: "system", text: "A system note" }]), null, "system messages are not treated as customer-facing answers");
assert.equal(isChatNotificationOfferReady("bot-current", null, true), false, "the notification invitation waits while the answer is still streaming");
assert.equal(isChatNotificationOfferReady("bot-current", "bot-old", true), false, "a completed earlier answer cannot release the invitation for a new answer");
assert.equal(isChatNotificationOfferReady("bot-current", "bot-current", true), true, "the invitation appears immediately after the current answer finishes streaming");
assert.equal(isChatNotificationOfferReady("bot-current", null, false), true, "an answer shown in full before a later message also displays the invitation");
assert.equal(isChatNotificationOfferReady(null, null, false), false, "a missing answer never displays an invitation");

function createStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

const firstDevice = createStorage();
const secondDevice = createStorage();
assert.equal(isChatNotificationOfferDismissed("account-a", firstDevice), false, "the invitation stays visible while notification setup is open");
assert.equal(isChatNotificationOfferDismissed("account-b", firstDevice), false, "another renter on the same device remains eligible");
assert.equal(isChatNotificationOfferDismissed("account-a", secondDevice), false, "the renter can receive the offer on another device");
assert.equal(chatNotificationOfferKey("account-a"), "dbc_chat_notification_offer:account-a");
dismissChatNotificationOffer("account-a", firstDevice);
assert.equal(isChatNotificationOfferDismissed("account-a", firstDevice), true, "choosing Not now dismisses the invitation for that account and device");
clearChatNotificationOfferDismissal("account-a", firstDevice);
assert.equal(isChatNotificationOfferDismissed("account-a", firstDevice), false, "turning alerts back off makes the invitation eligible again");

const botBubble = fs.readFileSync(path.join(root, "src/components/BotBubble.tsx"), "utf8");
const rentalConversation = fs.readFileSync(path.join(root, "src/components/rentals/RentalConversation.tsx"), "utf8");
const notificationBell = fs.readFileSync(path.join(root, "src/components/account/RenterNotificationBell.tsx"), "utf8");
const permissionFlow = notificationBell.match(/async function enable\(\)\s*\{([\s\S]*?)\n  \}/)?.[1] ?? "";
assert.doesNotMatch(notificationBell, /\bdismissChatNotificationOffer\(/, "active subscription status never persists a Not now choice");
assert.match(botBubble, /setActiveNotificationAccount\(detail\.status === "active" \? String\(accountId\) : null\)/, "storefront uses current subscription status to hide setup temporarily");
assert.equal((notificationBell.match(/Notification\.requestPermission\(\)/g) ?? []).length, 1, "browser permission is requested only once, inside the explicit enable flow");
assert.doesNotMatch(notificationBell.split("async function enable")[0], /Notification\.requestPermission\(\)/, "mounting the chat or opening settings never silently requests browser permission");
assert.match(notificationBell, /onClick=\{event=>\{[\s\S]*?void enable\(\);\s*\}\}/, "the browser permission request can only start from the renter's Enable button");
assert(permissionFlow.indexOf("await subscribe({token,deviceId,endpoint:json.endpoint,p256dh:json.keys.p256dh,auth:json.keys.auth})") < permissionFlow.indexOf("setConnected(true)"), "the UI reports alerts active only after the server accepts the device subscription");
assert.equal((notificationBell.match(/install\.prompt\(\)/g) ?? []).length, 1, "there is one browser installation prompt");
assert.match(notificationBell, /async function addToHomeScreen\([\s\S]*?Promise\.all\(\[install\.prompt\(\), install\.userChoice\]\)/, "installation waits for the optional browser prompt result");
assert.match(notificationBell, /onClick=\{event=>void addToHomeScreen\(event\.currentTarget\)\}>Add to Home Screen<\/button>/, "installation only starts from the explicit install button");
assert.match(botBubble, /accountThread\?\.find\(message => message\.notificationPromptAnchor\)/, "the storefront uses the server's actual answer anchor, not proactive messages");
assert.match(botBubble, /onStreamComplete=\{streamReply \? \(\) => \{\s*if \(m\.id === notificationPromptReplyId\) setStreamedNotificationReplyId\(m\.id!\)/, "the exact answer completion releases the notification invitation");
assert.match(botBubble, /isChatNotificationOfferReady\(notificationPromptReplyId, streamedNotificationReplyId, streamReply\)/, "the invitation follows the same streaming condition as the answer");
assert.match(botBubble, /m\.id === notificationPromptReplyId/, "the chat-alert prompt is placed immediately after that answer");
const pwaPushCard = fs.readFileSync(path.join(root, "src/components/chat/PwaPushCard.tsx"), "utf8");
assert.equal((botBubble.match(/<PwaPushCard /g) ?? []).length, 2, "both storefront invitation paths use the shared PWA push card");
assert.match(pwaPushCard, /<Link href=\{chatNotificationSetupUrl\(rentalBookingId\)\}[\s\S]*?>Set up chat alerts<\/Link>/, "the fallback CTA opens notification setup on the selected conversation");
assert.doesNotMatch(botBubble, /Tap to enable|>Turn on notifications<\/Link>/, "chat copy does not imply the navigation tap itself enables browser permission");
const rentalInvitationAction = rentalConversation.match(/function dismissNotificationInvitation\(openSettings: boolean\)\s*\{([\s\S]*?)\n  \}/)?.[1] ?? "";
assert.match(rentalInvitationAction, /if \(openSettings\)\s*\{\s*window\.dispatchEvent\(new Event\("dbc:open-renter-notifications"\)\);\s*return;/, "the in-chat enable action opens persistent notification settings");
assert.doesNotMatch(rentalInvitationAction.split("if (openSettings)")[1]?.split("dismissChatNotificationOffer")[0] ?? "", /dismissChatNotificationOffer|setNotificationInvitation/, "opening settings leaves the invitation visible until permission is active or Not now is chosen");
assert.match(rentalInvitationAction, /dismissChatNotificationOffer\(String\(invitationAccount\)\)[\s\S]*setNotificationInvitation\(\{ id: invitationId, visible: false \}\)/, "choosing Not now dismisses the in-chat invitation");
assert.match(notificationBell, /const openFromChat\s*=\s*\(\)\s*=>\s*\{[\s\S]*?if\(panelRef.current\)\{panelRef.current.focus\(\);return;\}\s*focusOnOpen.current=true;setOpen\(true\);/, "the persistent bell focuses or opens setup from the chat action");
assert.match(notificationBell, /window.addEventListener\("dbc:open-renter-notifications",openFromChat\)/, "the persistent bell listens for the chat setup action");
assert.match(rentalConversation, /visibleInvitationId === String\(m\._id\) && notificationInvitation\?\.id === invitationId && notificationInvitation\?\.visible/, "the invitation stays bound to the current conversation and is placed after an answered question");
assert.match(rentalConversation, /platform === "ios" \? <>[\s\S]*?Open DB Cinema from there to enable alerts\.[\s\S]*?Turn on chat alerts to get replies here\. Installing the app is optional\./, "guidance follows the actual device and installation state");
assert.match(rentalConversation, /onClick=\{onSetup\}>Set up chat alerts<\/button>/, "rental-chat CTA opens the notification panel without pretending to grant permission");
assert.equal(rentalConversation.match(/<ChatNotificationInvitation platform=\{notificationPlatform\} onSetup=\{\(\) => dismissNotificationInvitation\(true\)\}/g)?.length, 2, "both placements use the same device guidance and setup action");

console.log("PASS chat notification invitation: first-answer anchor, persistent setup handoff, Not now dismissal, account/device scoping, and reset.");
