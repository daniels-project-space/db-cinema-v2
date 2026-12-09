"use client";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import styles from "./RenterNotificationBell.module.css";
import { IosNotificationSteps } from "./IosNotificationSteps";
import { getRenterNotificationStatus, notificationDeniedHelp } from "@/lib/renterNotificationStatus";
import { clearChatNotificationOfferDismissal, dismissChatNotificationOffer } from "@/lib/chatNotificationOffer";
import { waitForActiveNotificationWorker } from "@/lib/waitForActiveNotificationWorker";
import { prepareNotificationSubscription } from "@/lib/prepareNotificationSubscription";
import { reserveNotificationOperation, runNotificationOperation } from "@/lib/notificationOperationQueue";
type InstallEvent=Event&{prompt:()=>Promise<void>;userChoice:Promise<{outcome:string}>};
const DEVICE_REFRESH_ERROR = "Could not check this device’s alerts. Try reconnecting.";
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
  const [connected,setConnected]=useState(false);
  const [setupFailed,setSetupFailed]=useState(false),[setupAttempt,setSetupAttempt]=useState(0);
  const [browserEndpoint,setBrowserEndpoint]=useState<string|null>(null);
  const [ready,setReady]=useState(false),[permission,setPermission]=useState<NotificationPermission>("default");
  const registration=useRef<ServiceWorkerRegistration|null>(null),browserSubscription=useRef<PushSubscription|null>(null),epoch=useRef(0);
  const operationBusy=useRef(false);
  const panelRef=useRef<HTMLElement|null>(null),toggleRef=useRef<HTMLButtonElement|null>(null),focusOnOpen=useRef(false);
  useEffect(()=>{try{if(sessionStorage.getItem("dbc_open_chat_notification_settings")==="1"){sessionStorage.removeItem("dbc_open_chat_notification_settings");focusOnOpen.current=true;setOpen(true);}}catch{}},[]);
  const state=useQuery(api.renterNotifications.device,deviceId?{token,deviceId}:"skip");
  const matchedDevice=useQuery(api.renterNotifications.device,deviceId&&browserEndpoint?{token,deviceId,endpoint:browserEndpoint}:"skip");
  const subscribe=useMutation(api.renterNotifications.subscribe),disable=useMutation(api.renterNotifications.disable),preferences=useMutation(api.renterNotifications.preferences);
  useEffect(()=>{
    try {let id=localStorage.getItem("dbc_renter_push_device");if(!id||!/^[A-Za-z0-9_-]{8,80}$/.test(id)){id=crypto.randomUUID();localStorage.setItem("dbc_renter_push_device",id);}setDeviceId(id);}catch{setError("Allow website storage to save this device's notification settings.");}
    const apple=/iPad|iPhone|iPod/.test(navigator.userAgent)||navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1;
    setIos(apple);setAndroid(/Android/i.test(navigator.userAgent));setInstalled(matchMedia("(display-mode: standalone)").matches||!!(navigator as Navigator&{standalone?:boolean}).standalone);
    setSupported(isSecureContext&&"serviceWorker"in navigator&&"PushManager"in window&&"Notification"in window);
    if("Notification"in window)setPermission(Notification.permission);
    const prompt=(event:Event)=>{event.preventDefault();setInstall(event as InstallEvent);};const done=()=>{setInstalled(true);setInstall(null);};
    window.addEventListener("beforeinstallprompt",prompt);window.addEventListener("appinstalled",done);
    return()=>{window.removeEventListener("beforeinstallprompt",prompt);window.removeEventListener("appinstalled",done);};
  },[]);
  useEffect(()=>{
    const generation=++epoch.current;setReady(false);setSetupFailed(false);setConnected(false);setBrowserEndpoint(null);setBusy(false);operationBusy.current=false;registration.current=null;browserSubscription.current=null;
    if(!supported||!state?.configured||!state.publicKey||ios&&!installed)return;
    const controller=new AbortController();
    const initialise=async()=>{try {
      if(controller.signal.aborted||epoch.current!==generation)return;
      const reg=await navigator.serviceWorker.register("/renter-notifications-sw.js",{scope:"/account",updateViaCache:"none"});
      await waitForActiveNotificationWorker(reg,controller.signal);
      const key=Uint8Array.from(atob(state.publicKey!.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
      const existing=await prepareNotificationSubscription(reg,key,()=>!controller.signal.aborted&&epoch.current===generation);
      if(existing===undefined)return;
      if(epoch.current!==generation)return;registration.current=reg;browserSubscription.current=existing;setBrowserEndpoint(existing?.endpoint??null);setConnected(!!existing&&Notification.permission==="granted");setPermission(Notification.permission);setError(null);setReady(true);
    }catch(e){if(epoch.current===generation){setSetupFailed(true);setError(e instanceof Error?e.message:"Notifications could not initialise.");}}};
    void runNotificationOperation(initialise);
    return()=>{++epoch.current;controller.abort();};
  },[token,supported,ios,installed,state?.configured,state?.publicKey,setupAttempt]);
  const publicKey = state?.publicKey;
  useEffect(() => {
    let revision = 0;
    const refreshVisibleDevice = () => {
      if (document.visibilityState !== "visible" || !("Notification" in window) || operationBusy.current) return;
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
        const subscription = await prepareNotificationSubscription(currentRegistration, key, isCurrent);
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
    return () => {
      revision++;
      document.removeEventListener("visibilitychange", refreshVisibleDevice);
      window.removeEventListener("pageshow", refreshVisibleDevice);
    };
  }, [permission, publicKey]);
  useEffect(()=>{if(!open)return;const close=(e:KeyboardEvent)=>{if(e.key==="Escape"){setOpen(false);toggleRef.current?.focus();}};window.addEventListener("keydown",close);return()=>window.removeEventListener("keydown",close);},[open]);
  useEffect(()=>{
    const openFromChat=()=>{if(panelRef.current){panelRef.current.focus();return;}focusOnOpen.current=true;setOpen(true);};
    window.addEventListener("dbc:open-renter-notifications",openFromChat);
    return()=>window.removeEventListener("dbc:open-renter-notifications",openFromChat);
  },[]);
  useEffect(()=>{if(open&&focusOnOpen.current){panelRef.current?.focus();focusOnOpen.current=false;}},[open]);
  async function enable() {
    if(operationBusy.current||busy||!deviceId||!state?.publicKey||!registration.current)return;
    const generation=epoch.current;operationBusy.current=true;setBusy(true);setError(null);
    const operation=reserveNotificationOperation();
    try {
      if(Notification.permission==="denied")throw Error("Notifications are blocked. Allow them in your browser or phone notification settings, then reopen this page.");
      if(Notification.permission==="default"){
        const choice=await Notification.requestPermission();
        if(epoch.current!==generation)return;
        setPermission(choice);
        if(choice!=="granted")throw Error("Allow notifications in the browser prompt to receive rental updates.");
      }
      await operation.previous;
      if(epoch.current!==generation)return;
      const key=Uint8Array.from(atob(state.publicKey.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
      const existing=await prepareNotificationSubscription(registration.current,key,()=>epoch.current===generation,true);
      if(existing===undefined||epoch.current!==generation)return;
      const subscription=existing??await registration.current.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      if(epoch.current!==generation)return;
      setPermission(Notification.permission);browserSubscription.current=subscription;const json=subscription.toJSON();
      if(!json.endpoint||!json.keys?.p256dh||!json.keys.auth)throw Error("The browser returned an incomplete subscription.");
      await subscribe({token,deviceId,endpoint:json.endpoint,p256dh:json.keys.p256dh,auth:json.keys.auth});
      if(epoch.current===generation){setBrowserEndpoint(json.endpoint);setConnected(true);}
    }catch(e){if(epoch.current===generation){setPermission(Notification.permission);setError(e instanceof Error?e.message:"Notifications could not be enabled.");}}
    finally{operation.release();if(epoch.current===generation){operationBusy.current=false;setBusy(false);}}
  }
  function resetChatInvitation(){if(accountId){clearChatNotificationOfferDismissal(accountId);window.dispatchEvent(new CustomEvent("dbc:chat-notification-offer-reset",{detail:accountId}));}}
  async function stop(){if(!deviceId||busy||operationBusy.current)return;const generation=epoch.current;operationBusy.current=true;setBusy(true);setError(null);try{await runNotificationOperation(async()=>{if(epoch.current!==generation)return;await disable({token,deviceId});if(epoch.current!==generation)return;resetChatInvitation();});}catch(e){if(epoch.current===generation)setError(e instanceof Error?e.message:"Notifications could not be disabled.");}finally{if(epoch.current===generation){operationBusy.current=false;setBusy(false);}}}
  async function change(kind:"messagesEnabled"|"bookingEnabled",value:boolean){if(!deviceId||!state||busy||operationBusy.current)return;const generation=epoch.current;operationBusy.current=true;setBusy(true);setError(null);try{await runNotificationOperation(async()=>{if(epoch.current!==generation)return;await preferences({token,deviceId,[kind]:value});if(epoch.current!==generation)return;if(kind==="messagesEnabled"&&!value)resetChatInvitation();});}catch(e){if(epoch.current===generation)setError(e instanceof Error?e.message:"Preferences could not be saved.");}finally{if(epoch.current===generation){operationBusy.current=false;setBusy(false);}}}
  const active=!!state?.enabled&&matchedDevice?.endpointMatches===true&&connected&&permission==="granted";
  const connectionLabel = active ? state?.messagesEnabled === false && state?.bookingEnabled === false ? "Device connected; all notification types are off" : state?.messagesEnabled === false ? "Device connected; chat alerts are off" : "Notification device connected" : "Notification device not connected";
  const deviceStatus = getRenterNotificationStatus({
    stateLoaded: state !== undefined,
    configured: !!state?.configured,
    publicKey: state?.publicKey,
    supported,
    ios,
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
  useEffect(()=>{if(accountId&&deviceStatus==="active")dismissChatNotificationOffer(accountId);},[accountId,deviceStatus]);
  return <div className={styles.root}>
    <button ref={toggleRef} type="button" onClick={()=>setOpen(!open)} aria-expanded={open} aria-controls="renter-notification-settings" aria-label={`${connectionLabel} — ${open ? "close" : "open"} notification settings`} title={connectionLabel} data-enabled={active} data-testid="renter-notification-toggle" className={styles.bell}><svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M18 8a6 6 0 00-12 0v5l-2 3v1h16v-1l-2-3V8ZM9 20h6"/></svg><span className={styles.state} aria-hidden="true" /></button>
    {open&&<section id="renter-notification-settings" ref={panelRef} tabIndex={-1} className={styles.panel} aria-label="Rental notification settings"><header><span className={styles.panelIcon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M18 8a6 6 0 0 0-12 0v5l-2 3v1h16v-1l-2-3V8ZM9 20h6"/><path d="M18.5 3v3m-1.5-1.5h3"/></svg></span><h2>Stay connected</h2><button type="button" onClick={()=>{setOpen(false);toggleRef.current?.focus();}} aria-label="Close notification settings">×</button></header>
      <p>Choose which updates reach this device.</p>
      {active && state.messagesEnabled === false && <p role="status">Chat alerts are off. Turn on “Chat replies from Gaffer and the team” below.</p>}
      {!installed&&ios&&<IosNotificationSteps/>}
      {!installed&&!ios&&android&&<div className={styles.install}><h3>Optional: add to Home Screen</h3><p>Alerts work in your browser. For quicker access, choose Install app or Add to Home Screen.</p>{install&&<button type="button" onClick={async()=>{try{await install.prompt();await install.userChoice;setInstall(null);}catch{setError("The installation prompt could not open. Use your browser’s Add to Home Screen menu instead.");}}}>Add to Home Screen</button>}</div>}
      {!supported&&!(ios&&!installed)&&<p>Alerts aren’t available here. Your chats stay in your account.</p>}
      {!state?.configured&&<p>Alerts aren’t ready yet. You can still use Messages.</p>}
      {active?<><label><input type="checkbox" checked={state.messagesEnabled} disabled={busy} onChange={e=>void change("messagesEnabled",e.target.checked)}/>Chat replies from Gaffer and the team</label><label><input type="checkbox" checked={state.bookingEnabled} disabled={busy} onChange={e=>void change("bookingEnabled",e.target.checked)}/>Booking and required-action updates</label><button type="button" disabled={busy} onClick={()=>void stop()}>Turn off on this device</button></>:<button type="button" disabled={busy||!ready||ios&&!installed} onClick={()=>void enable()}>{busy?"Enabling…":state?.enabled?"Reconnect notifications":"Enable notifications"}</button>}
      {(error||state?.lastError||permission==="denied")&&<p role="alert">{permission==="denied"?notificationDeniedHelp(ios,installed):error??state?.lastError}</p>}
      {setupFailed&&<button type="button" onClick={()=>{setError(null);setSetupAttempt(attempt=>attempt+1);}}>Retry notification setup</button>}
      <small>Alerts never show message or document details.</small>
    </section>}
  </div>;
}
