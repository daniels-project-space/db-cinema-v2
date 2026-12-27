// DCW-27: proactive 1-tap PWA install + push alerts chat card.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const { buildSync } = require("esbuild");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
function load(file) {
  const full = path.join(root, file);
  const out = buildSync({ entryPoints: [full], bundle: true, platform: "node", format: "cjs", write: false });
  const mod = new Module(full, module);
  mod.filename = full;
  mod.paths = Module._nodeModulePaths(path.dirname(full));
  mod._compile(out.outputFiles[0].text, full);
  return mod.exports;
}
let checks = 0;
const check = (fn, ...args) => { fn(...args); checks++; };

// ---- Platform detection ----
const { pwaPushMode, isStandaloneDisplay, supportsWebPush, readRenterPushDeviceId, decodeVapidKey, RENTER_PUSH_DEVICE_KEY } = load("src/lib/pwaPush.ts");
const base = { ios: false, iosTooOld: false, standalone: false, pushSupported: true, installPrompt: false, permission: "default", configured: true, alertsOn: false, dismissed: false, justEnabled: false };
const mode = over => pwaPushMode({ ...base, ...over });
check(assert.equal, mode({ installPrompt: true }), "install", "Android/desktop Chromium with captured beforeinstallprompt gets 1-tap install + alerts");
check(assert.equal, mode({}), "enable", "desktop without an install prompt enables alerts in one tap");
check(assert.equal, mode({ installPrompt: true, standalone: true }), "enable", "an installed app never offers install again");
check(assert.equal, mode({ ios: true }), "ios-guide", "iOS Safari tab shows the Share -> Add to Home Screen guide");
check(assert.equal, mode({ ios: true, pushSupported: false, configured: false }), "ios-guide", "iOS Safari tab gets the guide even though Safari tabs lack PushManager");
check(assert.equal, mode({ ios: true, standalone: true }), "enable", "iOS standalone PWA gets the 1-tap Enable Alerts button");
check(assert.equal, mode({ ios: true, iosTooOld: true }), "hidden", "iOS below 16.4 cannot receive web push, so no card");
check(assert.equal, mode({ alertsOn: true, permission: "granted" }), "hidden", "already-subscribed device hides the card");
check(assert.equal, mode({ alertsOn: true, ios: true, standalone: true, permission: "granted" }), "hidden", "already-subscribed iOS PWA hides the card");
check(assert.equal, mode({ dismissed: true, installPrompt: true }), "hidden", "a dismissed card never nags");
check(assert.equal, mode({ justEnabled: true, alertsOn: true, permission: "granted" }), "on", "a just-enabled device shows the compact green state");
check(assert.equal, mode({ permission: "denied" }), "setup-link", "blocked permission hands off to the settings guide");
check(assert.equal, mode({ pushSupported: false }), "setup-link", "browsers without web push hand off to the account guide");
check(assert.equal, mode({ configured: false }), "setup-link", "unconfigured or still-loading push keys never show a dead Enable button");

const mm = matches => ({ matchMedia: q => ({ matches: matches && q === "(display-mode: standalone)" }) });
check(assert.equal, isStandaloneDisplay(mm(true), {}), true, "display-mode: standalone counts as installed");
check(assert.equal, isStandaloneDisplay(mm(false), { standalone: true }), true, "iOS navigator.standalone counts as installed");
check(assert.equal, isStandaloneDisplay(mm(false), {}), false, "a browser tab is not installed");
check(assert.equal, isStandaloneDisplay({}, {}), false, "missing matchMedia is treated as a browser tab");
check(assert.equal, supportsWebPush({ PushManager: 1, Notification: 1 }, { serviceWorker: 1 }, true), true);
check(assert.equal, supportsWebPush({ Notification: 1 }, { serviceWorker: 1 }, true), false, "no PushManager means no push");
check(assert.equal, supportsWebPush({ PushManager: 1, Notification: 1 }, { serviceWorker: 1 }, false), false, "insecure contexts cannot push");

const store = new Map();
const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
check(assert.equal, readRenterPushDeviceId(storage, () => "device-abc123"), "device-abc123", "a missing device id is created");
check(assert.equal, readRenterPushDeviceId(storage, () => "device-other99"), "device-abc123", "the same device id is reused");
store.set(RENTER_PUSH_DEVICE_KEY, "bad id!");
check(assert.equal, readRenterPushDeviceId(storage, () => "device-fresh77"), "device-fresh77", "an invalid stored id is replaced");
check(assert.equal, RENTER_PUSH_DEVICE_KEY, "dbc_renter_push_device", "card shares the account bell's device id");
const vapid = Buffer.from([251, 255, 0, 1, 2]).toString("base64url");
check(assert.deepEqual, Array.from(decodeVapidKey(vapid)), [251, 255, 0, 1, 2], "base64url VAPID keys decode to bytes");

// ---- beforeinstallprompt capture ----
const target = new EventTarget();
global.window = { addEventListener: target.addEventListener.bind(target) };
const installPrompt = load("src/lib/pwaInstallPrompt.ts");
delete global.window;
let notified = 0;
installPrompt.subscribeInstallPrompt(() => notified++);
check(assert.equal, installPrompt.hasInstallPrompt(), false);
const promptEvent = new Event("beforeinstallprompt", { cancelable: true });
let prompted = 0;
promptEvent.prompt = async () => { prompted++; };
promptEvent.userChoice = Promise.resolve({ outcome: "accepted" });
target.dispatchEvent(promptEvent);
check(assert.equal, promptEvent.defaultPrevented, true, "the mini-infobar is suppressed so the chat card owns the moment");
check(assert.equal, installPrompt.hasInstallPrompt(), true, "the prompt is captured");
check(assert.equal, notified, 1, "subscribers re-render on capture");

// ---- Manifest, service worker and chat wiring ----
const manifest = read("src/app/manifest.ts");
check(assert.match, manifest, /display: "standalone"/, "root manifest installs as a standalone app");
check(assert.match, manifest, /id: "\/"[\s\S]*start_url: "\/"[\s\S]*scope: "\/"/, "root manifest has a stable id and site-wide scope");
check(assert.match, manifest, /sizes: "512x512"/, "root manifest has an installable icon");
const sw = read("public/renter-notifications-sw.js");
check(assert.match, sw, /addEventListener\(["']push["']/, "renter service worker handles push");
check(assert.match, sw, /notificationclick/, "renter service worker opens the chat from a notification");

const card = read("src/components/chat/PwaPushCard.tsx");
const enableFlow = card.match(/async function enable\(\) \{([\s\S]*?)\n  \}\n/)?.[1] ?? "";
check(assert.ok, enableFlow.length > 0, "enable flow found");
check(assert.equal, (card.match(/Notification\.requestPermission\(\)/g) ?? []).length, 1, "permission is requested only inside the tap handler");
check(assert.ok, enableFlow.indexOf("promptInstall()") < enableFlow.indexOf("Notification.requestPermission()"), "install sheet runs first while the tap's activation is fresh");
check(assert.match, enableFlow, /register\("\/renter-notifications-sw\.js", \{ scope: "\/account", updateViaCache: "none" \}\)/, "same worker and scope as the account bell");
check(assert.ok, enableFlow.indexOf("await subscribe({") < enableFlow.indexOf("setJustEnabled(true)"), "green state only after the server accepts the subscription");
check(assert.match, card, />\{busy \? "Switching on…" : mode === "install" \? "Add App & Enable Alerts" : "Enable Alerts"\}</, "1-tap button labels");
check(assert.match, card, /<b className="text-white">Share<\/b>[\s\S]*<b className="text-white">Add to Home Screen<\/b>[\s\S]*Then open the app to turn on instant reply alerts\./, "iOS 2-step guide copy");
check(assert.match, card, /Instant alerts on/, "compact green on-state");
check(assert.match, card, /aria-label="Chat notification setup"/, "card keeps the established accessible name");
check(assert.match, card, /data-pwa-dismiss[^>]*onClick=\{onDismiss\}>Not now</, "Not now is always available");
check(assert.doesNotMatch, card.replace(enableFlow, ""), /requestPermission|pushManager\.subscribe|promptInstall\(\)/, "mounting the card never prompts or subscribes");

const bubble = read("src/components/BotBubble.tsx");
check(assert.equal, (bubble.match(/<PwaPushCard token=\{account\.token\} accountId=\{String\(account\.me\._id\)\} rentalBookingId=\{rentalBookingId\} alertsActive=\{activeNotificationAccount === String\(account\.me\._id\)\} onDismiss=\{\(\) => \{ dismissChatNotificationOffer\(String\(account\.me!\._id\)\); setNotificationOfferDismissed\(true\); \}\}/g) ?? []).length, 2, "both chat placements render the card and persist dismissal");
check(assert.match, bubble, /!notificationOfferDismissed && m\.id === notificationPromptReplyId && isChatNotificationOfferReady\([^)]*\) && <PwaPushCard/, "card appears proactively right after the first answered renter message");
check(assert.doesNotMatch, bubble, /Get replies here\. On iPhone or iPad/, "old inline offer markup is removed");
check(assert.match, read("src/components/DeferredSiteWidgets.tsx"), /^import "@\/lib\/pwaInstallPrompt";$/m, "install prompt is captured before the lazy chat loads");

console.log(`PASS DCW-27 PWA push chat card: ${checks} checks (platform detection, install capture, manifest/worker, chat wiring).`);
