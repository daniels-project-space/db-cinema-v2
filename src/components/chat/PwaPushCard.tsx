"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { chatNotificationSetupUrl } from "@/lib/chatNotificationOffer";
import { getAppleNotificationDevice, notificationDeniedHelp } from "@/lib/renterNotificationStatus";
import { prepareNotificationSubscription } from "@/lib/prepareNotificationSubscription";
import { readPushService, waitForActiveNotificationWorker } from "@/lib/waitForActiveNotificationWorker";
import { hasInstallPrompt, promptInstall, subscribeInstallPrompt } from "@/lib/pwaInstallPrompt";
import { decodeVapidKey, isStandaloneDisplay, pwaPushMode, readRenterPushDeviceId, supportsWebPush } from "@/lib/pwaPush";

type Device = { ios: boolean; iosTooOld: boolean; standalone: boolean; pushSupported: boolean; permission: NotificationPermission | "unsupported"; deviceId: string | null };

const SLOW = "Alerts took too long to switch on. Try again.";
const action = "inline-flex min-h-11 items-center rounded-xl border border-[#e6be87]/30 bg-[#e6be87]/[.1] px-3 font-semibold text-[#f5d5a4] transition hover:bg-[#e6be87]/[.16] disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100";
const quiet = "min-h-11 rounded-xl px-3 text-white/65 transition hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100";

function readDevice(): Device {
  const apple = getAppleNotificationDevice(navigator);
  let deviceId: string | null = null;
  try { deviceId = readRenterPushDeviceId(localStorage, () => crypto.randomUUID()); } catch {}
  return {
    ios: apple.ios, iosTooOld: apple.tooOld, standalone: isStandaloneDisplay(window, navigator),
    pushSupported: supportsWebPush(window, navigator, isSecureContext),
    permission: "Notification" in window ? Notification.permission : "unsupported", deviceId,
  };
}

/** In-chat card: 1-tap app install + reply alerts, or the iOS Home Screen guide. */
export function PwaPushCard({ token, accountId, rentalBookingId, alertsActive, onDismiss, className = "" }: {
  token: string; accountId: string; rentalBookingId: string | null; alertsActive: boolean; onDismiss: () => void; className?: string;
}) {
  const [device, setDevice] = useState<Device | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justEnabled, setJustEnabled] = useState(false);
  useEffect(() => setDevice(readDevice()), []);
  const installPrompt = useSyncExternalStore(subscribeInstallPrompt, hasInstallPrompt, () => false);
  const { data: state } = useOptionalConvexQuery(api.renterNotifications.device, device?.deviceId ? { token, deviceId: device.deviceId } : "skip");
  const subscribe = useMutation(api.renterNotifications.subscribe);
  if (!device) return null;
  const publicKey = state?.configured ? state.publicKey : null;
  const mode = pwaPushMode({
    ...device, installPrompt, configured: !!publicKey, justEnabled, dismissed: false,
    alertsOn: alertsActive || (!!state?.enabled && device.permission === "granted"),
  });
  if (mode === "hidden") return null;
  if (mode === "on") return (
    <div role="status" className={`inline-flex items-center gap-2 rounded-full border border-emerald-300/25 bg-emerald-400/[.08] px-3 py-1.5 text-xs font-semibold text-emerald-200 ${className}`}>
      <span className="h-2 w-2 rounded-full bg-emerald-300 shadow-[0_0_8px_#6ee7b7]" aria-hidden="true" />Instant alerts on
    </div>
  );

  async function enable() {
    if (busy || !publicKey || !device?.deviceId) return;
    setBusy(true); setError(null);
    const controller = new AbortController();
    try {
      // Chromium's install sheet needs the tap's user activation, so it goes first.
      if (mode === "install") await promptInstall().catch(() => false);
      const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
      setDevice(current => current && { ...current, permission });
      if (permission === "denied") throw Error(notificationDeniedHelp(device.ios, device.standalone));
      if (permission !== "granted") throw Error("Allow notifications in the prompt to get reply alerts.");
      const registration = await readPushService(navigator.serviceWorker.register("/renter-notifications-sw.js", { scope: "/account", updateViaCache: "none" }), controller.signal, SLOW);
      await waitForActiveNotificationWorker(registration, controller.signal);
      const key = decodeVapidKey(publicKey);
      const existing = await readPushService(prepareNotificationSubscription(registration, key, () => !controller.signal.aborted, true), controller.signal, SLOW);
      const subscription = existing ?? await readPushService(registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }), controller.signal, SLOW);
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw Error("The browser returned an incomplete subscription.");
      const receipt = await subscribe({ token, deviceId: device.deviceId, endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth });
      if (receipt?.enabled !== true) throw Error("We couldn’t confirm alerts on this device. Try again.");
      setJustEnabled(true);
      window.dispatchEvent(new CustomEvent("dbc:renter-notification-status", { detail: { accountId, status: "active" } }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Alerts could not be switched on.");
    } finally {
      controller.abort();
      setBusy(false);
    }
  }

  return (
    <div aria-label="Chat notification setup" data-pwa-mode={mode} className={`flex min-w-0 gap-3 rounded-[20px] border border-white/15 bg-[radial-gradient(ellipse_at_100%_100%,rgba(186,133,76,.16),transparent_52%),linear-gradient(145deg,rgba(43,44,48,.96),rgba(23,24,27,.97))] p-3 text-xs text-white/80 shadow-[inset_0_1px_rgba(255,255,255,.1),0_12px_32px_#0005] backdrop-blur-2xl ${className}`}>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[0.08] text-amber-100" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4"><path d="M18 8a6 6 0 00-12 0v5l-2 3v1h16v-1l-2-3V8ZM9 20h6"/><path d="M18.5 3v3m-1.5-1.5h3"/></svg></span>
      <div className="min-w-0 flex-1">
        <strong className="text-sm text-white">{mode === "install" ? "Get the app + instant replies" : "Get instant reply alerts"}</strong>
        {mode === "ios-guide" ? (
          <>
            <ol className="mt-2 space-y-1.5 leading-relaxed">
              <li className="flex items-center gap-2"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#e6be87]/[.14] text-[10px] font-bold text-[#f5d5a4]">1</span>Tap <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 text-[#f5d5a4]" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4M6 11H5v10h14V11h-1"/></svg><b className="text-white">Share</b></li>
              <li className="flex items-center gap-2"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#e6be87]/[.14] text-[10px] font-bold text-[#f5d5a4]">2</span>Choose <b className="text-white">Add to Home Screen</b></li>
            </ol>
            <p className="mt-1.5 text-white/60">Then open the app to turn on instant reply alerts.</p>
          </>
        ) : (
          <p className="mt-1 leading-relaxed">{mode === "install" ? "Add DB Cinema to your home screen and get replies the moment we answer." : mode === "enable" ? "Get a notification the moment we reply." : "Get replies here, even when this tab is closed."}</p>
        )}
        {error && <p role="alert" className="mt-2 text-amber-100">{error}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {mode === "install" || mode === "enable"
            ? <button type="button" onClick={enable} disabled={busy} className={action}>{busy ? "Switching on…" : mode === "install" ? "Add App & Enable Alerts" : "Enable Alerts"}</button>
            : mode === "setup-link" && <Link href={chatNotificationSetupUrl(rentalBookingId)} className={action}>Set up chat alerts</Link>}
          <button type="button" data-pwa-dismiss className={quiet} onClick={onDismiss}>Not now</button>
        </div>
      </div>
    </div>
  );
}
