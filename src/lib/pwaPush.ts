// Platform logic for the in-chat 1-tap app install + push alerts card.
// Pure functions are kept separate from browser reads so they can be tested in Node.

export type PwaPushMode =
  | "hidden"      // dismissed, unsupported iOS, or alerts already on
  | "on"          // alerts were just enabled from this card
  | "install"     // Chromium captured beforeinstallprompt: install + enable in one tap
  | "enable"      // push works here (desktop, installed Android, iOS standalone): enable in one tap
  | "ios-guide"   // iOS Safari tab: Share -> Add to Home Screen first
  | "setup-link"; // push unavailable/blocked/unconfigured: hand off to account notification setup

export type PwaPushEnvironment = {
  ios: boolean;
  iosTooOld: boolean;
  standalone: boolean;
  pushSupported: boolean;
  installPrompt: boolean;
  permission: NotificationPermission | "unsupported";
  configured: boolean;
  alertsOn: boolean;
  dismissed: boolean;
  justEnabled: boolean;
};

export function pwaPushMode(env: PwaPushEnvironment): PwaPushMode {
  if (env.justEnabled) return "on";
  if (env.dismissed || env.iosTooOld) return "hidden";
  if (env.alertsOn && env.permission === "granted") return "hidden";
  if (env.ios && !env.standalone) return "ios-guide";
  if (!env.pushSupported || !env.configured || env.permission === "denied") return "setup-link";
  if (env.installPrompt && !env.standalone) return "install";
  return "enable";
}

type DisplayWindow = { matchMedia?: (query: string) => { matches: boolean } };


export function isStandaloneDisplay(win: DisplayWindow, nav: object) {
  return !!win.matchMedia?.("(display-mode: standalone)").matches || (nav as { standalone?: unknown }).standalone === true;
}

export function supportsWebPush(win: object, nav: object, secure: boolean) {
  return secure && "serviceWorker" in nav && "PushManager" in win && "Notification" in win;
}

export const RENTER_PUSH_DEVICE_KEY = "dbc_renter_push_device";
const DEVICE_ID = /^[A-Za-z0-9_-]{8,80}$/;

/** Same device id the account notification bell uses, so both surfaces manage one row. */
export function readRenterPushDeviceId(storage: Pick<Storage, "getItem" | "setItem">, create: () => string) {
  const existing = storage.getItem(RENTER_PUSH_DEVICE_KEY);
  if (existing && DEVICE_ID.test(existing)) return existing;
  const id = create();
  storage.setItem(RENTER_PUSH_DEVICE_KEY, id);
  return id;
}

export function decodeVapidKey(publicKey: string) {
  return Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
}
