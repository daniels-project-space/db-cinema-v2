"use client";
import { useRef, useState } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { RentalKit } from "@/components/rentals/RentalKit";
import Link from "next/link";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withActionDeadline } from "@/lib/withActionDeadline";
const day = (n: number) =>
  new Date(n).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
  });
export function ShootLists() {
  const { token, me } = useAccount();
  return <ScopedShootLists key={JSON.stringify([me?._id, token])} />;
}

function ScopedShootLists() {
  const { token, me } = useAccount();
  const [listAttempt, setListAttempt] = useState(0);
  const [alertAttempt, setAlertAttempt] = useState(0);
  const {data:plans,failed:plansFailed} = useOptionalConvexQuery(api.kitPlans.list, token ? { token, ...(listAttempt ? {readAttempt:listAttempt} : {}) } : "skip");
  const {data:alerts,failed:alertsFailed} = useOptionalConvexQuery(api.waitlist.mine, token ? { token, ...(alertAttempt ? {readAttempt:alertAttempt} : {}) } : "skip");
  const plansTimedOut = useChatReadTimeout(token && !plansFailed && plans === undefined ? JSON.stringify([me?._id,listAttempt]) : null);
  const alertsTimedOut = useChatReadTimeout(token && !alertsFailed && alerts === undefined ? JSON.stringify([me?._id,alertAttempt]) : null);
  const share = useMutation(api.kitPlans.share),
    remove = useMutation(api.kitPlans.remove);
  const [err, setErr] = useState("");
  const activePlans = useRef(new Set<string>());
  const [busyPlans, setBusyPlans] = useState<string[]>([]);
  async function act(planId: string, work: () => Promise<unknown>, failure: string) {
    if (activePlans.current.has(planId)) return;
    activePlans.current.add(planId);
    setBusyPlans([...activePlans.current]);
    setErr("");
    try {
      await withActionDeadline(work(), failure);
    } catch {
      setErr(failure);
    } finally {
      activePlans.current.delete(planId);
      setBusyPlans([...activePlans.current]);
    }
  }
  return (
    <div className="mt-6 space-y-8">
      <div>
        <div className="flex items-center justify-between">
          <h1 className="font-display text-2xl text-white">Shoot lists</h1>
          <Link href="/gear" className="text-sm text-white/50">
            Build a kit ↗
          </Link>
        </div>
        <p className="mt-2 text-sm text-white/40">
          Save from your basket. Edit quantities and dates, share a quote, then
          book at current prices.
        </p>
        {err && (
          <p role="alert" className="mt-3 text-sm text-rose-300">
            {err}
          </p>
        )}
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {plans?.map((p) => (
            <article
              key={p._id}
              className="rounded-2xl border border-white/10 bg-white/[0.025] p-5"
            >
              <div className="mb-4 flex items-start justify-between gap-3">
                <h2 className="min-w-0 break-words font-medium text-white">{p.title}</h2>
                <span className="shrink-0 text-xs text-white/35">
                  {p.start && p.end
                    ? `${day(p.start)} – ${day(p.end)}`
                    : "Dates to choose"}
                </span>
              </div>
              <RentalKit items={p.items} compact />
              <div className="mt-5 flex flex-wrap gap-3 text-xs">
                <Link
                  href={`/plan?plan=${p._id}`}
                  className="rounded-full bg-white px-4 py-2 text-black"
                >
                  Edit / book
                </Link>
                <button
                  type="button"
                  disabled={busyPlans.includes(p._id)}
                  className="text-white/60"
                  onClick={() =>
                    act(p._id, async () => {
                      await share({
                        token: token!,
                        planId: p._id,
                        enabled: !p.shareKey,
                      });
                    }, "Couldn’t confirm the sharing change. Check this shoot list before trying again.")
                  }
                >
                  {p.shareKey ? "Revoke sharing" : "Create share link"}
                </button>
                <button
                  type="button"
                  disabled={busyPlans.includes(p._id)}
                  className="text-white/35"
                  onClick={() => {
                    if (
                      confirm(
                        "Delete this shoot list and revoke its shared quote?",
                      )
                    )
                      void act(p._id, () => remove({ token: token!, planId: p._id }), "Couldn’t confirm deletion. Check your shoot lists before trying again.");
                  }}
                >
                  Delete
                </button>
              </div>
              {p.shareKey && (
                <div className="mt-4 flex items-center gap-3 border-t border-white/10 pt-3">
                  <Link
                    className="min-w-0 truncate text-xs text-white/50"
                    href={`/kit/${p.shareKey}`}
                  >
                    View shared quote ↗
                  </Link>
                  <button
                    type="button"
                    disabled={busyPlans.includes(p._id)}
                    className="ml-auto shrink-0 text-xs text-white/65"
                    onClick={() =>
                      act(p._id, () =>
                        navigator.clipboard.writeText(
                          `${location.origin}/kit/${p.shareKey}`,
                        ), "Couldn’t copy the link. Open the shared quote to copy its address.",
                      )
                    }
                  >
                    Copy link
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
        {plansFailed || plansTimedOut
          ? <div className="mt-4 flex flex-wrap items-center gap-3">
              <p role="status" className="text-sm text-white/70">Couldn’t load your shoot lists.</p>
              <button type="button" data-testid="retry-shoot-lists" onClick={()=>setListAttempt(attempt=>attempt+1)} className="min-h-11 rounded-lg border border-amber-200/30 px-3 text-xs text-amber-100 hover:bg-amber-100/[.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Retry shoot lists</button>
            </div>
          : plans === undefined && <p role="status" className="mt-4 text-sm text-white/55">Loading your shoot lists…</p>}
        {plans?.length === 0 && (
          <p className="mt-5 rounded-2xl border border-dashed border-white/10 p-8 text-sm text-white/40">
            Your next shoot starts with a saved kit. Add gear to your basket,
            then choose “Save shoot list”.
          </p>
        )}
      </div>
      <section>
        <h2 className="font-display text-xl text-white">Availability alerts</h2>
        <p className="mt-2 text-sm text-white/40">
          Set an alert on a booked-out item’s page. An email never reserves
          stock.
        </p>
        <div className="mt-4 divide-y divide-white/10">
          {alerts?.map((w) => (
            <div key={w._id} className="flex flex-wrap items-center gap-3 py-4">
              <div className="min-w-0 flex-1">
                <Link
                  className="text-sm text-white/80"
                  href={`/gear/${w.slug}?start=${new Date(w.start).toISOString().slice(0, 10)}&end=${new Date(w.end).toISOString().slice(0, 10)}`}
                >
                  {w.listingTitle}
                </Link>
                <p className="mt-1 text-xs text-white/40">
                  {day(w.start)} – {day(w.end)}
                </p>
              </div>
              {token && <AvailabilityAlertAction token={token} alert={w} />}
            </div>
          ))}
        </div>
        {alertsFailed || alertsTimedOut
          ? <div className="mt-4 flex flex-wrap items-center gap-3">
              <p role="status" className="text-sm text-white/70">Couldn’t load your availability alerts.</p>
              <button type="button" data-testid="retry-shoot-list-alerts" onClick={()=>setAlertAttempt(attempt=>attempt+1)} className="min-h-11 rounded-lg border border-amber-200/30 px-3 text-xs text-amber-100 hover:bg-amber-100/[.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Retry alerts</button>
            </div>
          : alerts === undefined && <p role="status" className="mt-4 text-sm text-white/55">Loading your alerts…</p>}
        {alerts?.length === 0 && (
          <p className="mt-4 text-sm text-white/35">No alerts yet.</p>
        )}
      </section>
    </div>
  );
}

function AvailabilityAlertAction({ token, alert }: {
  token: string;
  alert: FunctionReturnType<typeof api.waitlist.mine>[number];
}) {
  const cancel = useMutation(api.waitlist.cancel);
  const pending = useRef(false);
  const generation = useRef(0);
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [error, setError] = useState(false);
  const stopped = alert.cancelled || cancelled;

  async function stop() {
    if (pending.current || stopped || alert.notified) return;
    pending.current = true;
    const requestId = ++generation.current;
    setBusy(true);
    setError(false);
    try {
      const request = cancel({ token, id: alert._id });
      void request.then(() => {
        if (generation.current !== requestId) return;
        setCancelled(true);
        setError(false);
      }, () => {});
      await withActionDeadline(request, "Couldn’t confirm the alert cancellation.");
    } catch {
      if (generation.current === requestId) setError(true);
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }

  return <>
    <span className="text-xs text-white/45" role="status">{stopped
      ? "Cancelled" : alert.deliveryReviewAt ? "Alert needs attention" : alert.deliveredAt ? "Email sent" : alert.notified ? "Expired" : "Watching"}</span>
    {!alert.notified && !stopped && <button type="button" onClick={stop} aria-disabled={busy} className="min-h-11 rounded-lg px-2 text-xs text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-60">
      {busy ? "Cancelling…" : "Cancel alert"}
    </button>}
    {error && !stopped && <p role="alert" className="basis-full text-xs text-rose-200">Couldn’t confirm cancellation. Try again.</p>}
  </>;
}
