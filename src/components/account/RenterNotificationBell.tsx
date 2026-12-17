"use client";
import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import styles from "./RenterNotificationBell.module.css";
import { IosNotificationSteps } from "./IosNotificationSteps";
import { getAppleNotificationDevice, getRenterNotificationStatus, notificationDeniedHelp } from "@/lib/renterNotificationStatus";
import { clearChatNotificationOfferDismissal } from "@/lib/chatNotificationOffer";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { readPushService, waitForActiveNotificationWorker } from "@/lib/waitForActiveNotificationWorker";
import { prepareNotificationSubscription } from "@/lib/prepareNotificationSubscription";
import { reserveNotificationOperation, runNotificationOperation } from "@/lib/notificationOperationQueue";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
type InstallEvent=Event&{prompt:()=>Promise<void>;userChoice:Promise<{outcome:string}>};
const DEVICE_REFRESH_ERROR = "Could not check this device’s alerts. Try reconnecting.";
const NOTIFICATION_READ_TIMEOUT_MS = 20_000;
class NotificationErrorBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError() { return {failed:true}; }
  componentDidCatch(error:unknown) { console.error("Rental notification settings failed to load",error); }
  render() { return this.state.failed?<button type="button" className={styles.retry} aria-label="Retry notification settings" onClick={()=>this.setState({failed:false})}>Retry alerts</button>:this.props.children; }
}
export function RenterNotificationBell(props:{token:string;accountId?:string;chatOpen?:boolean}) {
  return <NotificationErrorBoundary key={JSON.stringify([props.token,props.accountId])}><RenterNotificationBellContent {...props}/></NotificationErrorBoundary>;
}
function RenterNotificationBellContent({token,accountId}:{token:string;accountId?:string;chatOpen?:boolean}) {
  const [open,setOpen]=useState(false),[deviceId,setDeviceId]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
  const [supported,setSupported]=useState(false),[ios,setIos]=useState(false),[android,setAndroid]=useState(false),[installed,setInstalled]=useState(false),[install,setInstall]=useState<InstallEvent|null>(null);
  const [appleVersionTooOld,setAppleVersionTooOld]=useState(false);
  const [connected,setConnected]=useState(false);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const updateConnection = () => setOffline(!navigator.onLine);
    updateConnection();
    window.addEventListener("online", updateConnection);
    window.addEventListener("offline", updateConnection);
    return () => {
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
    };
  }, []);
  const [setupFailed,setSetupFailed]=useState(false),[setupAttempt,setSetupAttempt]=useState(0);
  const [deviceStorageFailed, setDeviceStorageFailed]=useState(false);
  const [browserEndpoint,setBrowserEndpoint]=useState<string|null>(null);
  const [ready,setReady]=useState(false),[permission,setPermission]=useState<NotificationPermission>("default");
  const registration=useRef<ServiceWorkerRegistration|null>(null),browserSubscription=useRef<PushSubscription|null>(null),epoch=useRef(0);
  const operationBusy=useRef(false);
  const installPromptInUse=useRef(false);
  const [installing,setInstalling]=useState(false);
  const [installError,setInstallError]=useState(false);
  const pendingDeviceRefresh=useRef(false);
  const panelRef=useRef<HTMLElement|null>(null),toggleRef=useRef<HTMLButtonElement|null>(null),focusOnOpen=useRef(false);
  const settingsOrigin = useRef<HTMLElement | null>(null);
  const enableOrigin = useRef<HTMLButtonElement | null>(null);
  const chatPreference = useRef<HTMLInputElement | null>(null);
  const blockedHeading = useRef<HTMLHeadingElement | null>(null);
  const storageRetry = useRef<HTMLButtonElement | null>(null);
  const readDeviceStorage = useCallback(() => {
    try {
      let id = localStorage.getItem("dbc_renter_push_device");
      if (!id || !/^[A-Za-z0-9_-]{8,80}$/.test(id)) {
        id = crypto.randomUUID();
        localStorage.setItem("dbc_renter_push_device", id);
      }
      setDeviceId(id);
      setDeviceStorageFailed(false);
      return true;
    } catch {
      setDeviceStorageFailed(true);
      return false;
    }
  }, []);
  const [deviceReadAttempt,setDeviceReadAttempt]=useState(0);
  const [timedOutDeviceRead, setTimedOutDeviceRead] = useState<string | null>(null);
  const retryArgs=deviceReadAttempt?{readAttempt:deviceReadAttempt}:{};
  const {data:state,failed:deviceReadFailed}=useOptionalConvexQuery(api.renterNotifications.device,deviceId?{token,deviceId,...retryArgs}:"skip");
  const {data:matchedDevice,failed:matchReadFailed}=useOptionalConvexQuery(api.renterNotifications.device,deviceId&&browserEndpoint?{token,deviceId,endpoint:browserEndpoint,...retryArgs}:"skip");
  const notificationReadPending = deviceId !== null &&
    (state === undefined || (browserEndpoint !== null && matchedDevice === undefined));
  const notificationQueryFailed = deviceReadFailed || matchReadFailed;
  const deviceReadScope = JSON.stringify([deviceId, browserEndpoint, deviceReadAttempt]);
  const notificationReadFailed = notificationQueryFailed || (notificationReadPending && timedOutDeviceRead === deviceReadScope);
  useEffect(() => {
    if (!notificationReadPending || notificationQueryFailed) {
      setTimedOutDeviceRead(null);
      return;
    }
    const timer = setTimeout(() => setTimedOutDeviceRead(deviceReadScope), NOTIFICATION_READ_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [deviceReadScope, notificationQueryFailed, notificationReadPending]);
  const subscribe=useMutation(api.renterNotifications.subscribe),disable=useMutation(api.renterNotifications.disable),preferences=useMutation(api.renterNotifications.preferences);
  useEffect(()=>{
    readDeviceStorage();
    const apple=getAppleNotificationDevice(navigator);
    setIos(apple.ios);setAppleVersionTooOld(apple.tooOld);setAndroid(/Android/i.test(navigator.userAgent));setInstalled(matchMedia("(display-mode: standalone)").matches||!!(navigator as Navigator&{standalone?:boolean}).standalone);
    setSupported(isSecureContext&&"serviceWorker"in navigator&&"PushManager"in window&&"Notification"in window);
    if("Notification"in window)setPermission(Notification.permission);
    const prompt=(event:Event)=>{event.preventDefault();setInstallError(false);setInstall(event as InstallEvent);};const done=()=>{setInstalled(true);setInstall(null);setInstallError(false);};
    window.addEventListener("beforeinstallprompt",prompt);window.addEventListener("appinstalled",done);
    return()=>{window.removeEventListener("beforeinstallprompt",prompt);window.removeEventListener("appinstalled",done);};
  },[readDeviceStorage]);
  useEffect(()=>{
    const generation=++epoch.current;setReady(false);setSetupFailed(false);setConnected(false);setBrowserEndpoint(null);setBusy(false);operationBusy.current=false;registration.current=null;browserSubscription.current=null;
    if(!supported||!state?.configured||!state.publicKey||appleVersionTooOld||ios&&!installed)return;
    const controller=new AbortController();
    const initialise=async()=>{try {
      if(controller.signal.aborted||epoch.current!==generation)return;
      const reg=await readPushService(navigator.serviceWorker.register("/renter-notifications-sw.js",{scope:"/account",updateViaCache:"none"}),controller.signal,DEVICE_REFRESH_ERROR);
      await waitForActiveNotificationWorker(reg,controller.signal);
      const key=Uint8Array.from(atob(state.publicKey!.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
      const existing=await readPushService(prepareNotificationSubscription(reg,key,()=>!controller.signal.aborted&&epoch.current===generation),controller.signal,DEVICE_REFRESH_ERROR);
      if(existing===undefined)return;
      if(epoch.current!==generation)return;registration.current=reg;browserSubscription.current=existing;setBrowserEndpoint(existing?.endpoint??null);setConnected(!!existing&&Notification.permission==="granted");setPermission(Notification.permission);setError(null);setReady(true);
    }catch(e){if(epoch.current===generation){setSetupFailed(true);setError(e instanceof Error?e.message:"Notifications could not initialise.");}}};
    void runNotificationOperation(initialise);
    return()=>{++epoch.current;controller.abort();};
  },[token,supported,ios,appleVersionTooOld,installed,state?.configured,state?.publicKey,setupAttempt]);
  const publicKey = state?.publicKey;
  useEffect(() => {
    let revision = 0;
    const controller = new AbortController();
    const refreshVisibleDevice = () => {
      if (document.visibilityState !== "visible" || !("Notification" in window)) return;
      if (operationBusy.current) {
        pendingDeviceRefresh.current = true;
        return;
      }
      pendingDeviceRefresh.current = false;
      const request = ++revision;
      if (Notification.permission !== permission) {
        setConnected(false);
        setReady(false);
        setPermission(Notification.permission);
        setSetupAttempt(attempt => attempt + 1);
        return;
      }

      const currentRegistration = registration.current;
      if (permission !== "granted" || !publicKey || !currentRegistration) return;
      const generation = epoch.current;
      const previousSubscription = browserSubscription.current;
      const isCurrent = () => request === revision && generation === epoch.current &&
        browserSubscription.current === previousSubscription && !operationBusy.current;
      void runNotificationOperation(async () => {
        if (!isCurrent()) return;
        const key = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), character => character.charCodeAt(0));
        const subscription = await readPushService(prepareNotificationSubscription(currentRegistration, key, isCurrent), controller.signal, DEVICE_REFRESH_ERROR);
        if (subscription === undefined || !isCurrent()) return;
        setError(message => message === DEVICE_REFRESH_ERROR ? null : message);
        if (subscription?.endpoint === previousSubscription?.endpoint) return;
        browserSubscription.current = subscription;
        setBrowserEndpoint(subscription?.endpoint ?? null);
        setConnected(!!subscription && Notification.permission === "granted");
      }).catch(() => {
        if (!isCurrent()) return;
        browserSubscription.current = null;
        setBrowserEndpoint(null);
        setConnected(false);
        setError(DEVICE_REFRESH_ERROR);
      });
    };
    document.addEventListener("visibilitychange", refreshVisibleDevice);
    window.addEventListener("pageshow", refreshVisibleDevice);
    window.addEventListener("focus", refreshVisibleDevice);
    if (!busy && pendingDeviceRefresh.current) refreshVisibleDevice();
    return () => {
      revision++;
      controller.abort();
      document.removeEventListener("visibilitychange", refreshVisibleDevice);
      window.removeEventListener("pageshow", refreshVisibleDevice);
      window.removeEventListener("focus", refreshVisibleDevice);
    };
  }, [busy, permission, publicKey]);
  const closeSettings = useCallback(() => {
    const origin = settingsOrigin.current;
    settingsOrigin.current = null;
    setOpen(false);
    if (origin?.isConnected && origin.getClientRects().length > 0) {
      origin.focus();
      if (document.activeElement === origin) return;
    }
    toggleRef.current?.focus();
  }, []);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      if (document.activeElement === toggleRef.current || panelRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        closeSettings();
      } else {
        settingsOrigin.current = null;
        setOpen(false);
      }
    };
    const dismissOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || panelRef.current?.contains(event.target) || toggleRef.current?.contains(event.target)) return;
      settingsOrigin.current = null;
      setOpen(false);
    };
    window.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", dismissOutside);
    return () => {
      window.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", dismissOutside);
    };
  }, [open, closeSettings]);
  function toggleSettings() {
    if (open) {
      settingsOrigin.current = null;
      closeSettings();
      return;
    }
    focusOnOpen.current = true;
    setOpen(true);
  }
  useEffect(()=>{
    const openFromChat=()=>{
      const origin = document.activeElement;
      if (origin instanceof HTMLElement && origin !== document.body && !panelRef.current?.contains(origin)) settingsOrigin.current = origin;
      if(panelRef.current){panelRef.current.focus();return;}
      focusOnOpen.current=true;setOpen(true);
    };
    window.addEventListener("dbc:open-renter-notifications",openFromChat);
    return()=>window.removeEventListener("dbc:open-renter-notifications",openFromChat);
  },[]);
  useEffect(()=>{if(open&&focusOnOpen.current){panelRef.current?.focus();focusOnOpen.current=false;}},[open]);
  function retryDeviceStorage() {
    // Keep focus inside settings when a successful read removes this button.
    if (readDeviceStorage() && document.activeElement === storageRetry.current) panelRef.current?.focus();
  }
  async function addToHomeScreen(button: HTMLButtonElement) {
    if (!install || installPromptInUse.current) return;
    installPromptInUse.current = true;
    setInstall(null);
    setInstallError(false);
    setInstalling(true);
    try {
      await withActionDeadline(
        Promise.all([install.prompt(), install.userChoice]),
        "The installation prompt did not respond.",
      );
    } catch {
      setInstallError(true);
    } finally {
      installPromptInUse.current = false;
      setInstalling(false);
      if (document.activeElement === button) panelRef.current?.focus();
    }
  }
  async function enable() {
    if(operationBusy.current||busy||!navigator.onLine||!ready||ios&&!installed||notificationReadPending||notificationReadFailed||!deviceId||!state?.publicKey||!registration.current)return;
    const generation=epoch.current;operationBusy.current=true;setBusy(true);setError(null);
    const subscriptionCheck = new AbortController();
    let operation: ReturnType<typeof reserveNotificationOperation> | undefined;
    try {
      if(Notification.permission==="denied")throw Error("Notifications are blocked. Allow them in your browser or phone notification settings, then reopen this page.");
      if(Notification.permission==="default"){
        const choice=await withActionDeadline(Notification.requestPermission(), "The permission prompt did not respond. Check browser notification settings, then try again.");
        if(epoch.current!==generation)return;
        setPermission(choice);
        if(choice!=="granted")throw Error("Allow notifications in the browser prompt to receive rental updates.");
      }
      operation = reserveNotificationOperation();
      await operation.previous;
      if(epoch.current!==generation)return;
      const key=Uint8Array.from(atob(state.publicKey.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
      const existing = await readPushService(
        prepareNotificationSubscription(registration.current, key, () => !subscriptionCheck.signal.aborted && epoch.current === generation, true),
        subscriptionCheck.signal,
        "Couldn’t check your browser subscription. Try reconnecting.",
      );
      if(existing===undefined||epoch.current!==generation)return;
      const subscription=existing??await withActionDeadline(
        registration.current.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key}),
        "Your push service did not respond. Try reconnecting.",
      );
      if(epoch.current!==generation)return;
      setPermission(Notification.permission);browserSubscription.current=subscription;const json=subscription.toJSON();
      if(!json.endpoint||!json.keys?.p256dh||!json.keys.auth)throw Error("The browser returned an incomplete subscription.");
      const receipt = await withActionDeadline(
        subscribe({token,deviceId,endpoint:json.endpoint,p256dh:json.keys.p256dh,auth:json.keys.auth}),
        "We couldn’t confirm notifications on this device. Try reconnecting.",
      );
      if (receipt?.enabled !== true) throw Error("We couldn’t confirm notifications on this device. Try reconnecting.");
      if(epoch.current===generation){setBrowserEndpoint(json.endpoint);setConnected(true);}
    }catch(e){if(epoch.current===generation){setPermission(Notification.permission);setError(e instanceof Error?e.message:"Notifications could not be enabled.");}}
    finally{subscriptionCheck.abort();operation?.release();if(epoch.current===generation){operationBusy.current=false;setBusy(false);}}
  }
  function resetChatInvitation(){if(accountId){clearChatNotificationOfferDismissal(accountId);window.dispatchEvent(new CustomEvent("dbc:chat-notification-offer-reset",{detail:accountId}));}}
  async function updateDevice(action: () => Promise<unknown>, errorMessage: string, onSaved?: () => void) {
    if (busy || operationBusy.current || !navigator.onLine) return;
    const generation = epoch.current;
    operationBusy.current = true;
    setBusy(true);
    setError(null);
    try {
      await runNotificationOperation(async () => {
        if (epoch.current !== generation) return;
        await withActionDeadline(action(), errorMessage);
        if (epoch.current === generation) onSaved?.();
      });
    } catch {
      if (epoch.current === generation) setError(errorMessage);
    } finally {
      if (epoch.current === generation) {
        operationBusy.current = false;
        setBusy(false);
      }
    }
  }
  function stop() {
    if (!deviceId) return;
    void updateDevice(
      () => disable({token,deviceId}),
      "Couldn’t confirm that alerts were turned off. Check the current setting before trying again.",
      resetChatInvitation,
    );
  }
  function change(kind: "messagesEnabled" | "bookingEnabled", value: boolean) {
    if (!deviceId || !state) return;
    void updateDevice(
      () => preferences({token,deviceId,[kind]:value}),
      "Couldn’t confirm that this preference was saved. Check the current setting before trying again.",
      kind === "messagesEnabled" && !value ? resetChatInvitation : undefined,
    );
  }
  const active=!!state?.enabled&&matchedDevice?.endpointMatches===true&&connected&&permission==="granted";
  useLayoutEffect(() => {
    const origin = enableOrigin.current;
    if (!origin) return;
    if (!open || (document.activeElement !== origin && document.activeElement !== document.body)) {
      enableOrigin.current = null;
      return;
    }
    const target = permission === "denied" ? blockedHeading.current : active && !busy ? chatPreference.current : null;
    if (target) {
      enableOrigin.current = null;
      target.focus();
    }
  }, [active, busy, open, permission]);
  const connectionLabel = active ? state?.messagesEnabled === false && state?.bookingEnabled === false ? "Device connected; all notification types are off" : state?.messagesEnabled === false ? "Device connected; chat alerts are off" : "Notification device connected" : "Notification device not connected";
  const deviceStatus = deviceStorageFailed || notificationReadFailed ? "unavailable" : getRenterNotificationStatus({
    stateLoaded: state !== undefined && !notificationReadPending,
    configured: !!state?.configured,
    publicKey: state?.publicKey,
    supported,
    ios,
    appleVersionTooOld,
    installed,
    ready,
    setupError: !!error,
    enabled: !!state?.enabled,
    connected: connected && matchedDevice?.endpointMatches === true,
    permissionGranted: permission === "granted",
    messagesEnabled: state?.messagesEnabled !== false,
  });
  useEffect(() => {
    const publish = () => { if (accountId) window.dispatchEvent(new CustomEvent("dbc:renter-notification-status", { detail: {accountId:String(accountId),status:deviceStatus} })); };
    window.addEventListener("dbc:request-renter-notification-status", publish);
    publish();
    return () => window.removeEventListener("dbc:request-renter-notification-status", publish);
  }, [deviceStatus,accountId]);
  return <div className={styles.root}>
    <button ref={toggleRef} type="button" onClick={toggleSettings} aria-expanded={open} aria-controls={open ? "renter-notification-settings" : undefined} aria-label={`${connectionLabel} — ${open ? "close" : "open"} notification settings`} title={connectionLabel} data-enabled={active} data-testid="renter-notification-toggle" className={styles.bell}><svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M18 8a6 6 0 00-12 0v5l-2 3v1h16v-1l-2-3V8ZM9 20h6"/></svg><span className={styles.state} aria-hidden="true" /></button>
    {open&&<section id="renter-notification-settings" ref={panelRef} tabIndex={-1} className={styles.panel} aria-label="Rental notification settings"><header><span className={styles.panelIcon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M18 8a6 6 0 0 0-12 0v5l-2 3v1h16v-1l-2-3V8ZM9 20h6"/><path d="M18.5 3v3m-1.5-1.5h3"/></svg></span><h2>Stay connected</h2><button type="button" onClick={closeSettings} aria-label="Close notification settings">×</button></header>
      {appleVersionTooOld ? <p role="status">Chat alerts need iOS or iPadOS 16.4 or later. You can still read replies in Messages.</p> : <>
      <p>{active ? "These settings affect browser alerts only; rental reminders stay in chat." : "Booking alerts start on when you enable this device; change them anytime."}</p>
      {offline && <p role="status">You’re offline. Reconnect to change alerts.</p>}
      {active && state.messagesEnabled === false && <p role="status">Chat alerts are off. Turn on “Chat replies from Gaffer and the team” below.</p>}
      {!installed&&ios&&<IosNotificationSteps/>}
      {!installed&&!ios&&android&&<div className={styles.install}>
        <h3>Optional: add to Home Screen</h3>
        <p>Alerts work in your browser. For quicker access, choose Install app or Add to Home Screen.</p>
        {(install || installing) && <button type="button" aria-disabled={installing || undefined} onClick={event=>void addToHomeScreen(event.currentTarget)}>Add to Home Screen</button>}
        {installing && <p role="status">Waiting for the install prompt…</p>}
        {installError && <p role="alert">Couldn’t open the install prompt. In your browser, tap <span aria-label="More options">⋮</span> and choose Add to Home Screen.</p>}
      </div>}
      {!supported&&!(ios&&!installed)&&<p>Alerts aren’t available here. Your chats stay in your account.</p>}
      {state && !state.configured && !notificationReadPending && !notificationReadFailed && !(ios&&!installed) && <p>Alerts aren’t ready yet. You can still use Messages.</p>}
      {deviceStorageFailed ? <><p role="alert">Allow website storage in your browser settings, then check again.</p><button ref={storageRetry} type="button" onClick={retryDeviceStorage}>Check storage again</button></>
      : notificationReadFailed ? <><p role="alert">Couldn’t check your notification settings.</p><button type="button" data-testid="renter-notification-read-retry" onClick={()=>setDeviceReadAttempt(attempt=>attempt+1)}>Retry notification check</button></>
      : notificationReadPending ? <p role="status">Checking this device’s alerts…</p>
      : active?<><label><input ref={chatPreference} type="checkbox" checked={state.messagesEnabled} disabled={busy || offline} onChange={e=>void change("messagesEnabled",e.target.checked)}/>Chat replies from Gaffer and the team</label><label><input type="checkbox" checked={state.bookingEnabled} disabled={busy || offline} onChange={e=>void change("bookingEnabled",e.target.checked)}/>Booking and required-action updates</label><button type="button" disabled={busy || offline} onClick={()=>void stop()}>Turn off on this device</button></>
      : ios&&!installed ? null
      : permission==="denied" ? <div className={styles.install} role="status"><h3 ref={blockedHeading} tabIndex={-1}>Allow alerts in settings</h3><p>{notificationDeniedHelp(ios,installed)}</p></div>
      : <button type="button" disabled={!busy&&!ready} aria-disabled={busy||offline||undefined} onClick={event=>{
        if (!busy && !offline && document.activeElement === event.currentTarget) enableOrigin.current = event.currentTarget;
        void enable();
      }}>{busy?"Enabling…":state?.enabled?"Reconnect notifications":"Enable notifications"}</button>}
      {!notificationReadFailed&&permission!=="denied"&&(error||state?.lastError)&&<p role="alert">{error??state?.lastError}</p>}
      {setupFailed&&<button type="button" onClick={()=>{setError(null);setSetupAttempt(attempt=>attempt+1);}}>Retry notification setup</button>}
      </>}
      <small>Alerts never show message or document details.</small>
    </section>}
  </div>;
}
