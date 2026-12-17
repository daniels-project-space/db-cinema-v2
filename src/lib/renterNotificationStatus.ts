export type RenterNotificationStatus = "unknown" | "active" | "inactive" | "unavailable";

type NotificationDevice = Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints">;

export function getAppleNotificationDevice(device: NotificationDevice) {
  const ios = /iPhone|iPad|iPod/i.test(device.userAgent) ||
    (device.platform === "MacIntel" && device.maxTouchPoints > 1);
  const version = ios && device.userAgent.match(/\b(?:CPU (?:iPhone )?OS|iPhone OS) (\d+)(?:[_.](\d+))?/i);
  const tooOld = !!version && (Number(version[1]) < 16 || (Number(version[1]) === 16 && Number(version[2] ?? 0) < 4));
  return { ios, tooOld };
}

export function notificationDeniedHelp(ios: boolean, installed: boolean) {
  return ios && installed
    ? "Notifications are blocked. Open iPhone or iPad Settings → Notifications → DB Cinema and allow alerts, then reopen the app."
    : "Notifications are blocked in your browser settings. Allow them there, then reopen your account.";
}

export function getRenterNotificationStatus(input: {
  stateLoaded: boolean;
  configured: boolean;
  publicKey: string | null | undefined;
  supported: boolean;
  ios: boolean;
  appleVersionTooOld?: boolean;
  installed: boolean;
  ready: boolean;
  setupError: boolean;
  enabled: boolean;
  connected: boolean;
  permissionGranted: boolean;
  messagesEnabled: boolean;
}): RenterNotificationStatus {
  if (!input.stateLoaded) return "unknown";
  if (!input.configured || !input.publicKey || input.appleVersionTooOld) return "unavailable";
  if (input.ios && !input.installed) return "inactive";
  if (!input.supported) return "unavailable";
  if (!input.ready) return input.setupError ? "unavailable" : "unknown";
  return input.enabled && input.connected && input.permissionGranted && input.messagesEnabled
    ? "active"
    : "inactive";
}
