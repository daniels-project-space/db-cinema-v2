"use client";
import {useMutation} from "convex/react";
import {useEffect,useRef,useState} from "react";
import {withActionDeadline} from "@/lib/withActionDeadline";
import {useChatReadTimeout} from "@/lib/useChatReadTimeout";
import {useOptionalConvexQuery} from "@/lib/useOptionalConvexQuery";
import {api} from "@cvx/_generated/api";
import {OwnerNotificationBell} from "./OwnerNotificationBell";
import styles from "./NotificationSettings.module.css";
function deliveryLabel(status:string,canRetry:boolean) {
  if(["retry","permanent_failure"].includes(status)&&!canRetry)return "Retry unavailable";
  const labels:Record<string,string>={sent:"Provider accepted",retry:"Retry needed",queued:"Queued",delivering:"Sending",permanent_failure:"Failed",skipped:"Skipped",uncertain:"Delivery uncertain"};
  return labels[status]??status.replaceAll("_"," ").replace(/\b[a-z]/g,letter=>letter.toUpperCase());
}
function conciseDeliveryError(error?:string|null) {
  if(!error)return null;
  const message=error.replace(/\s*(?:\.\s*)?You can retry this alert\.?$/i,"").trim();
  return message||error;
}
function AlertDetails({body,href,error}:{body?:string|null;href?:string|null;error?:string|null}) {
  const label = href?.includes("action=record-pickup") ? "Open pickup record" : href?.includes("action=manager-sync") ? "Open sync status" : href?.includes("action=stock-review") ? "Open stock review" : href?.includes("action=rental-access-email") ? "Open sign-in help" : href?.includes("refund-status") ? "Open refund status" : "Open conversation";
  return <>{body&&<p className={styles.alertBody}>{body}</p>}{error&&<p className={styles.error}>{error}</p>}{href&&<a className={styles.managerLink} href={href}>{label} <span aria-hidden="true">↗</span></a>}</>;
}
type DeliveryAttempt = {
  id: string;
  title: string;
  body?: string | null;
  href?: string | null;
  error?: string | null;
  device?: string;
  status: string;
  attempts: number;
  timestamp: number;
  canRetry: boolean;
};

function DeliveryAttempts({title, rows, empty, availability, busy, error, onRetry}: {
  title: string;
  rows: DeliveryAttempt[];
  empty: string;
  availability?: string;
  busy: string | null;
  error: {key:string;text:string} | null;
  onRetry: (id: string) => void;
}) {
  const needsAttention = (row: DeliveryAttempt) => row.canRetry || row.status === "uncertain";
  const active = rows.filter(needsAttention);
  const history = rows.filter(row => !needsAttention(row));
  const renderRow = (row: DeliveryAttempt) => (
    <article key={row.id}>
      <div>
        <strong>{row.title}</strong>
        <span>{row.device && `${row.device} · `}{row.attempts} attempt{row.attempts === 1 ? "" : "s"}</span>
        <AlertDetails body={row.body} href={row.href} error={conciseDeliveryError(row.error)} />
        {error?.key === row.id && <p role="alert" className={styles.error}>{error.text}</p>}
      </div>
      <div className={styles.deliveryState}>
        <span>{deliveryLabel(row.status, row.canRetry)}</span>
        <small>{new Date(row.timestamp).toLocaleString("en-GB")}</small>
        {row.canRetry && <button type="button" disabled={!!busy} onClick={() => onRetry(row.id)}>{busy === row.id ? "Retrying…" : "Retry delivery"}</button>}
      </div>
    </article>
  );
  return <section aria-label={title}>
    <h3>{title}</h3>
    {availability && <p className={styles.note}>{availability}</p>}
    {!rows.length && <p>{empty}</p>}
    {!!active.length && <div className={styles.deliveries}>{active.map(renderRow)}</div>}
    {!!history.length && <details className={styles.history}>
      <summary>Delivery history <span>{history.length}</span></summary>
      <div className={styles.deliveries}>{history.map(renderRow)}</div>
    </details>}
  </section>;
}
export function NotificationSettings({token}:{token:string}) {
  return <NotificationSettingsForSession key={token} token={token} />;
}
function NotificationSettingsForSession({token}:{token:string}) {
  const [resetRead,setResetRead]=useState(false),[readAttempt,setReadAttempt]=useState(0);
  useEffect(() => { if (resetRead) setResetRead(false); }, [resetRead]);
  const {data,failed:readFailed}=useOptionalConvexQuery(api.adminNotifications.settings,resetRead?"skip":{token});
  const readTimedOut=useChatReadTimeout(data===undefined&&!readFailed&&!resetRead?String(readAttempt):null);
  const save=useMutation(api.adminNotifications.preferences),disable=useMutation(api.adminNotifications.disable),retry=useMutation(api.adminNotifications.retry),retryTelegram=useMutation(api.ownerTelegram.retry);
  const [busy,setBusy]=useState<string|null>(null),[error,setError]=useState<{key:string;text:string}|null>(null);
  const telegramDeliveries=data?.telegramDeliveries ?? [];
  const managerNeedsReview=data?.managerNeedsReview ?? [];
  const pending = useRef(false);
  async function run(key:string,action:()=>Promise<unknown>){
    if (pending.current) return;
    pending.current = true;
    setBusy(key);
    setError(null);
    const timeout = "Notification update timed out";
    try {
      await withActionDeadline(action(), timeout);
    } catch (cause) {
      setError({key, text: cause instanceof Error && cause.message === timeout
        ? "Couldn’t confirm the update. Check the current status before trying again."
        : "Couldn’t update this setting. Check the current status and try again."});
    } finally {
      pending.current = false;
      setBusy(null);
    }
  }
  return <section className={styles.root} aria-label="Admin notification settings"><header><div><h2>Notifications</h2><p>Manage phone alerts for your rental team.</p></div><OwnerNotificationBell token={token}/></header>
    {readFailed||readTimedOut?<div className={styles.guide}>
      <p role="status">Couldn’t load notification settings.</p>
      <div className={styles.actions}><button type="button" onClick={()=>{setReadAttempt(attempt=>attempt+1);setResetRead(true);}}>Reload settings</button></div>
    </div>:!data?<p role="status">Loading notification settings…</p>:<>
      <div className={styles.status}><span className={data.configured?styles.on:styles.off}>{data.configured?"Push service configured":"Push service not configured"}</span><p>Phone alerts cover messages and essential rental updates. The admin inbox stays available when alerts are off.</p></div>
      <div className={styles.guide}><h3>Set up this phone</h3><p>Open the admin page and enable Phone alerts. On iPhone or iPad, tap Share → Add to Home Screen, open that icon, then enable alerts.</p></div>
      {data.managerPaused&&<div className={styles.managerReview} role="status"><strong>Rental Manager alerts paused</strong><p>{data.managerWaiting?"Queued alerts are waiting for Manager delivery.":"Manager delivery is switched off. The admin inbox remains available."}</p></div>}
      {!!managerNeedsReview.length&&<details className={styles.managerReview}><summary>Rental Manager alerts need attention <span>{data.moreManagerNeedsReview?"5+":managerNeedsReview.length}</span></summary><div className={styles.deliveries}>{managerNeedsReview.map(item=><article key={item._id}><div><strong>{item.title}</strong><span>{item.outcomeUncertain?"Delivery uncertain · ":"Needs review · "}{new Date(item.createdAt).toLocaleString("en-GB")}</span><AlertDetails body={item.body} href={item.href} error={item.lastError}/></div></article>)}</div></details>}
      <h3>Team devices</h3><p className={styles.note}>Settings apply separately to each device. {data.moreDevices?"Showing the 50 newest devices.":""}</p>
      {!data.devices.length?<p>No team devices are registered yet.</p>:<div className={styles.devices}>{data.devices.map(device=><form key={device.deviceId} onSubmit={e=>{e.preventDefault();const form=new FormData(e.currentTarget);void run(device.deviceId,()=>save({token,deviceId:device.deviceId,label:String(form.get("label")),humanRequests:form.has("humanRequests"),renterMessages:form.has("renterMessages")}));}}>
        <div className={styles.deviceHeading}><label>Device name<input name="label" required maxLength={80} defaultValue={device.label} key={device.label}/></label><span className={device.enabled?styles.on:styles.off}>{device.enabled?"Enabled":"Off"}</span></div>
        <label className={styles.toggle}><input name="humanRequests" type="checkbox" defaultChecked={device.humanRequests} key={`human-${device.humanRequests}`}/>Requests to speak with the team</label>
        <label className={styles.toggle}><input name="renterMessages" type="checkbox" defaultChecked={device.renterMessages} key={`message-${device.renterMessages}`}/>New renter messages</label>
        <small>Registered {new Date(device.createdAt).toLocaleDateString("en-GB")}</small>
        {device.lastError&&<p className={styles.error}>{device.lastError}</p>}
        {error?.key===device.deviceId&&<p role="alert" className={styles.error}>{error.text}</p>}
        <div className={styles.actions}><button type="submit" disabled={!!busy}>{busy===device.deviceId?"Saving…":"Save preferences"}</button>{device.enabled&&<button type="button" disabled={!!busy} onClick={()=>void run(device.deviceId,()=>disable({token,deviceId:device.deviceId}))}>Disable device</button>}</div>
      </form>)}</div>}
      <DeliveryAttempts title="Phone alert delivery" empty="No delivery attempts yet."
        rows={data.deliveries.map(d => ({...d, id:d._id, error:d.lastError, device:d.deviceLabel, timestamp:d.updatedAt}))}
        busy={busy} error={error} onRetry={id => {
          const delivery = data.deliveries.find(row => row._id === id && row.canRetry);
          if (delivery) void run(id, () => retry({token,deliveryId:delivery._id}));
        }} />
      <DeliveryAttempts title="Telegram alerts" empty="No recent Telegram alerts."
        availability={data.telegramConfigured ? undefined : "Telegram is disconnected."}
        rows={telegramDeliveries.map(d => ({...d, id:d._id, error:d.lastError, timestamp:d.createdAt}))}
        busy={busy} error={error} onRetry={id => {
          const delivery = telegramDeliveries.find(row => row._id === id && row.canRetry);
          if (delivery) void run(id, () => retryTelegram({token,notificationId:delivery._id}));
        }} />
    </>}
  </section>;
}
