"use client";
import {useEffect,useRef,useState} from "react";
import {useMutation} from "convex/react";
import {api} from "@cvx/_generated/api";
import {IosNotificationSteps} from "@/components/account/IosNotificationSteps";
import guideStyles from "@/components/account/IosNotificationSteps.module.css";
import { prepareNotificationSubscription } from "@/lib/prepareNotificationSubscription";
import { reserveNotificationOperation, runNotificationOperation } from "@/lib/notificationOperationQueue";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { readPushService, waitForActiveNotificationWorker } from "@/lib/waitForActiveNotificationWorker";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";

const DEVICE_CHECK_ERROR = "Could not check this device’s phone alerts. Try again.";

function pushDetails(subscription: PushSubscription | null) {
  const data = subscription?.toJSON();
  return data?.endpoint && data.keys?.p256dh && data.keys.auth
    ? { endpoint: data.endpoint, p256dh: data.keys.p256dh, auth: data.keys.auth }
    : null;
}

function applicationKey(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/")), character => character.charCodeAt(0));
}


export function OwnerNotificationBell({token}:{token:string}) {
  const [deviceId,setDeviceId]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[supported,setSupported]=useState(false),[ready,setReady]=useState(false),[connected,setConnected]=useState(false),[iosNeedsInstall,setIosNeedsInstall]=useState(false);
  const [browserSubscription,setBrowserSubscription]=useState<{endpoint:string;p256dh:string;auth:string}|null>(null);
  const [setupFailed,setSetupFailed]=useState(false),[setupAttempt,setSetupAttempt]=useState(0);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const readConnection = () => setOffline(!navigator.onLine);
    readConnection();
    window.addEventListener("online", readConnection);
    window.addEventListener("offline", readConnection);
    return () => {
      window.removeEventListener("online", readConnection);
      window.removeEventListener("offline", readConnection);
    };
  }, []);
  const registration=useRef<ServiceWorkerRegistration|null>(null),epoch=useRef(0),operationBusy=useRef(false);
  const [resetDeviceRead,setResetDeviceRead]=useState(false),[deviceReadAttempt,setDeviceReadAttempt]=useState(0);
  useEffect(() => { if (resetDeviceRead) setResetDeviceRead(false); }, [resetDeviceRead]);
  const {data:device,failed:deviceFailed}=useOptionalConvexQuery(api.adminNotifications.device,!resetDeviceRead&&deviceId?{token,deviceId}:"skip");
  const {data:matchedDevice,failed:matchFailed}=useOptionalConvexQuery(api.adminNotifications.device,!resetDeviceRead&&deviceId&&browserSubscription?{token,deviceId,browserSubscription}:"skip");
  const pendingDeviceRead = !resetDeviceRead&&!!deviceId&&(!device||!!browserSubscription&&!matchedDevice);
  const deviceReadTimedOut = useChatReadTimeout(pendingDeviceRead&&!deviceFailed&&!matchFailed ? JSON.stringify([token,deviceId,deviceReadAttempt,browserSubscription?.endpoint]) : null);
  const deviceReadFailed = deviceFailed||matchFailed||deviceReadTimedOut;
  const subscribe=useMutation(api.adminNotifications.subscribe),disable=useMutation(api.adminNotifications.disable);
  useEffect(()=>{try{let id=localStorage.getItem("dbc_owner_push_device");if(!id){id=crypto.randomUUID();localStorage.setItem("dbc_owner_push_device",id);}setDeviceId(id);}catch{setError("Allow website storage to save this phone's settings.");}const apple=/iPad|iPhone|iPod/.test(navigator.userAgent)||navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1;const standalone=matchMedia("(display-mode: standalone)").matches||!!(navigator as Navigator&{standalone?:boolean}).standalone;setIosNeedsInstall(apple&&!standalone);setSupported(isSecureContext&&"serviceWorker"in navigator&&"PushManager"in window&&"Notification"in window&&(!apple||standalone));},[]);
  const publicKey = device?.publicKey;
  useEffect(() => {
    const generation = ++epoch.current;
    const controller = new AbortController();
    const isCurrent = () => generation === epoch.current && !controller.signal.aborted;
    setBusy(false);
    setReady(false);
    setSetupFailed(false);
    setConnected(false);
    setBrowserSubscription(null);
    registration.current = null;
    operationBusy.current = false;
    if (!supported || !device?.configured || !publicKey) return;

    async function readSubscription() {
      const currentRegistration = registration.current;
      if (!currentRegistration) return false;
      const existing = await readPushService(prepareNotificationSubscription(currentRegistration, applicationKey(publicKey!), isCurrent), controller.signal, DEVICE_CHECK_ERROR);
      if (!isCurrent() || existing === undefined) return false;
      const details = pushDetails(existing);
      setBrowserSubscription(details);
      setConnected(!!details && Notification.permission === "granted");
      return true;
    }

    void runNotificationOperation(async () => {
      if (!isCurrent()) return;
      try {
        const registered = await readPushService(navigator.serviceWorker.register("/admin-notifications-sw.js", {scope:"/admin",updateViaCache:"none"}), controller.signal, DEVICE_CHECK_ERROR);
        await waitForActiveNotificationWorker(registered, controller.signal);
        if (!isCurrent()) return;
        registration.current = registered;
        if (await readSubscription() && isCurrent()) {
          setReady(true);
          setError(null);
        }
      } catch (error) {
        if (!isCurrent()) return;
        setSetupFailed(true);
        setError(error instanceof Error ? error.message : "Notifications could not initialise.");
      }
    });

    let checking = false;
    let permissionStatus: PermissionStatus | undefined;
    function onReturn() {
      if (document.visibilityState !== "visible" || operationBusy.current || checking) return;
      checking = true;
      void runNotificationOperation(async () => {
        try {
          if (!isCurrent() || operationBusy.current) return;
          const checked = await readSubscription();
          if (!checked || !isCurrent()) return;
          setReady(true);
          setSetupFailed(false);
          setError(previous => previous === DEVICE_CHECK_ERROR ? null : previous);
        } catch {
          if (!isCurrent()) return;
          setBrowserSubscription(null);
          setConnected(false);
          setSetupFailed(true);
          setError(DEVICE_CHECK_ERROR);
        } finally {
          checking = false;
        }
      });
    }

    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("pageshow", onReturn);
    window.addEventListener("focus", onReturn);
    void Promise.resolve().then(() => navigator.permissions?.query({ name: "notifications" })).then(status => {
      if (!isCurrent() || !status) return;
      permissionStatus = status;
      status.addEventListener("change", onReturn);
    }).catch(() => {});
    return () => {
      ++epoch.current;
      controller.abort();
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("pageshow", onReturn);
      window.removeEventListener("focus", onReturn);
      permissionStatus?.removeEventListener("change", onReturn);
    };
  }, [token, supported, device?.configured, publicKey, setupAttempt]);

  const active = !!matchedDevice?.matchesSubscription && connected;
  async function toggle() {
    if (!deviceId || operationBusy.current || !navigator.onLine) return;
    if (deviceReadFailed) {
      setError(null);
      setDeviceReadAttempt(attempt => attempt + 1);
      setResetDeviceRead(true);
      return;
    }
    if (pendingDeviceRead || resetDeviceRead) return;
    if (setupFailed) {
      setError(null);
      setSetupAttempt(attempt => attempt + 1);
      return;
    }

    const generation = epoch.current;
    const isCurrent = () => generation === epoch.current;
    operationBusy.current = true;
    setBusy(true);
    setError(null);
    let operation: ReturnType<typeof reserveNotificationOperation> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const registered = registration.current;
      if (!active) {
        if (!supported) throw Error("On iPhone, add the admin page to your Home Screen, open it there, then enable Phone alerts.");
        if (!device?.configured || !publicKey) throw Error("Phone notifications are not configured yet.");
        if (!registered || !ready) throw Error("Notifications are still initialising. Try again in a moment.");
        if (Notification.permission === "denied") throw Error("Allow notifications in your browser or phone settings, then reopen this page.");
        if (Notification.permission === "default") {
          const permission = await withActionDeadline(Notification.requestPermission(), "The permission prompt did not respond. Check browser notification settings, then try again.");
          if (!isCurrent()) return;
          if (permission !== "granted") throw Error("Allow phone alerts in the browser prompt to continue.");
        }
      }

      operation = reserveNotificationOperation();
      await operation.previous;
      if (!isCurrent()) return;
      if (active) {
        await withActionDeadline(
          disable({token,deviceId}),
          "Couldn’t confirm that phone alerts were turned off. Check the current setting before trying again.",
        );
        if (!isCurrent()) return;
        setBrowserSubscription(null);
        setConnected(false);
        try {
          const existing = registered && await withActionDeadline(registered.pushManager.getSubscription(), DEVICE_CHECK_ERROR);
          if (!isCurrent()) return;
          const details = pushDetails(existing ?? null);
          if (details && browserSubscription && details.endpoint === browserSubscription.endpoint &&
              details.p256dh === browserSubscription.p256dh && details.auth === browserSubscription.auth && existing) {
            const removed = await withActionDeadline(existing.unsubscribe(), DEVICE_CHECK_ERROR);
            if (!removed) throw Error(DEVICE_CHECK_ERROR);
          }
        } catch {
          if (isCurrent()) setError("Phone alerts are off for this device. The browser subscription could not be removed.");
        }
        return;
      }
      if (!registered || !publicKey) return;
      const key = applicationKey(publicKey);
      const existing = await prepareNotificationSubscription(registered, key, isCurrent, true);
      if (!isCurrent() || existing === undefined) return;
      const current = existing ?? await Promise.race([
        registered.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key}),
        new Promise<never>((_,reject) => {timer=setTimeout(()=>reject(Error("Your push service did not respond. Try again.")),20000);}),
      ]);
      if (!isCurrent()) return;
      const details = pushDetails(current);
      if (!details) throw Error("Browser returned an incomplete subscription.");
      const receipt = await withActionDeadline(
        subscribe({token,deviceId,...details}),
        "Couldn’t confirm phone alerts on this device. Try reconnecting.",
      );
      if (receipt?.enabled !== true) throw Error("Couldn’t confirm phone alerts on this device. Try reconnecting.");
      if (!isCurrent()) return;
      setBrowserSubscription(details);
      setConnected(Notification.permission === "granted");
    } catch (error) {
      if (isCurrent()) setError(error instanceof Error ? error.message : "Phone alerts could not be changed.");
    } finally {
      clearTimeout(timer);
      operation?.release();
      if (isCurrent()) {
        operationBusy.current = false;
        setBusy(false);
      }
    }
  }
  return <div className="relative">
    <button type="button" onClick={()=>void toggle()} disabled={offline||busy||resetDeviceRead||!deviceReadFailed&&(!device||pendingDeviceRead||supported&&!!device?.configured&&!ready&&!setupFailed)} aria-label={active?"Disable phone alerts":(setupFailed||deviceReadFailed)?"Retry phone alerts":"Enable phone alerts"} aria-pressed={active} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${active?"border-amber-300/30 bg-amber-300/10 text-amber-200":"border-white/10 text-white/50"}`}>
      <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill={active?"currentColor":"none"} stroke="currentColor" strokeWidth="1.5"><path d="M18 8a6 6 0 00-12 0v5l-2 3v1h16v-1l-2-3V8ZM9 20h6"/></svg>
      {busy?"Updating…":active?"Phone alerts on":(setupFailed||deviceReadFailed)?"Retry alerts":device?.enabled?"Reconnect alerts":"Phone alerts"}
    </button>
    {offline ? <p role="status" className="mt-2 max-w-xs text-xs text-amber-200">Reconnect to change phone alerts.</p>
      : (error||deviceReadFailed||device?.lastError)&&<p role="alert" className="mt-2 max-w-xs text-xs text-amber-200">{error??(deviceReadFailed?DEVICE_CHECK_ERROR:device?.lastError)}</p>}
    {!offline&&iosNeedsInstall&&!!error&&<div className={guideStyles.ownerOverlay} role="region" aria-label="iPhone notification setup"><button type="button" onClick={()=>setError(null)}>Close</button><IosNotificationSteps admin/></div>}
  </div>;
}
