"use client";
import { useEffect, useState, useRef } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { useCart } from "@/components/cart/CartProvider";
import { RentalKit } from "@/components/rentals/RentalKit";
import { SiteHeader } from "@/components/SiteHeader";
import { expandKitCart, mergeKitLines } from "../../../shared/kitCart";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { dayMs } from "@/lib/dates";
import { SAVED_SHOOT_LISTS_PATH } from "@/lib/siteNavigation";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { createClientRequestId } from "@/lib/clientRequestId";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
const iso = (n: number) => new Date(n).toISOString().slice(0, 10);
function today() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts();
  const get = (k: string) => parts.find((p) => p.type === k)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
export function KitPlanner({
  planId,
  bookingId,
  shareKey,
  recoveryId,
}: {
  planId?: string;
  bookingId?: string;
  shareKey?: string;
  recoveryId?: string;
}) {
  const account = useAccount(),
    cart = useCart(),
    router = useRouter();
  const [kitReadAttempt, setKitReadAttempt] = useState(0);
  const kitRetryArgs = kitReadAttempt ? { readAttempt: kitReadAttempt } : {};
  const ownedKit = !!account.me && !!account.token;
  const canReadKit = recoveryId ? ownedKit : !!shareKey || ownedKit;
  const { data: source, failed: sourceFailed } = useOptionalConvexQuery(
    api.kitPlans.source,
    !recoveryId && canReadKit
      ? {
          token: shareKey ? undefined : account.token ?? undefined,
          planId: planId as any,
          bookingId: bookingId as any,
          shareKey,
          ...kitRetryArgs,
        }
      : "skip",
  );
  const { data: recovery, failed: recoveryFailed } = useOptionalConvexQuery(
    api.checkoutRecovery.resume,
    recoveryId && ownedKit
      ? { token: account.token!, id: recoveryId, ...kitRetryArgs }
      : "skip",
  );
  const data = recoveryId ? recovery : source;
  const kitReadFailed = recoveryId ? recoveryFailed : sourceFailed;
  const kitReadTimedOut = useChatReadTimeout(canReadKit && data === undefined && !kitReadFailed
    ? JSON.stringify([planId, bookingId, shareKey, recoveryId, shareKey ? null : account.me?._id, kitReadAttempt]) : null);
  const { data: catalog, failed: catalogFailed } = useOptionalConvexQuery(api.catalog.allBasic, {});
  const save = useMutation(api.kitPlans.save),
    share = useMutation(api.kitPlans.share);
  const [lines, setLines] = useState<{ listingId: string; qty: number }[]>([]),
    [title, setTitle] = useState(""),
    [start, setStart] = useState(""),
    [end, setEnd] = useState("");
  const [err, setErr] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [replaceReady, setReplaceReady] = useState<string|null>(null),
    [addId, setAddId] = useState("");
  const initialized = useRef("");
  const [editVersion, setEditVersion] = useState<number|null>(null);
  const submittedEdit = useRef<{fingerprint:string;version:number}|null>(null);
  const [reloadingEdit, setReloadingEdit] = useState(false);
  const saving = useRef<symbol|null>(null);
  const bookingPending = useRef<symbol|null>(null);
  const [bookProgress,setBookProgress]=useState<"adding"|"checking"|null>(null);
  const identity = `${planId ?? ""}|${bookingId ?? ""}|${shareKey ?? ""}|${recoveryId ?? ""}`;
  const scope = JSON.stringify([account.token, identity]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const createAttempts = useRef(new Map<string,string>());
  useEffect(()=>{
    saving.current=null;
    bookingPending.current=null;
    setBookProgress(null);
    createAttempts.current.clear();
    submittedEdit.current=null;
    initialized.current="";
    setBusy(false);
    setReloadingEdit(false);
    setErr("");
    setNotice("");
    return()=>{saving.current=null;bookingPending.current=null;};
  },[scope]);
  useEffect(() => {
    if (!data || (!reloadingEdit && initialized.current === scope)) return;
    if (reloadingEdit && (kitReadFailed || source?.editVersion === undefined)) return;
    initialized.current = scope;
    setEditVersion(planId && !shareKey ? source?.editVersion ?? null : null);
    setLines(mergeKitLines(data.lines));
    setTitle(data.title);
    setStart("");
    setEnd("");
    if (reloadingEdit) {
      submittedEdit.current=null;
      setReloadingEdit(false);
      setErr("");
      setNotice("Latest saved shoot list loaded.");
    }
    if (
      "start" in data &&
      data.start &&
      data.end &&
      iso(data.start) >= today()
    ) {
      setStart(iso(data.start));
      setEnd(iso(data.end));
    } else if (recoveryId && data.lines.length) {
      const first = data.lines[0] as { start?: number; end?: number };
      const uniform = data.lines.every(
        (l: any) =>
          (l as any).start === first.start && (l as any).end === first.end,
      );
      if (uniform && first.start && first.end && iso(first.start) >= today()) {
        setStart(iso(first.start));
        setEnd(iso(first.end));
      }
    }
  }, [data, scope, planId, shareKey, recoveryId, source?.editVersion, reloadingEdit, kitReadFailed]);
  useEffect(()=>{
    if (!planId || !source || source.editVersion===undefined || !submittedEdit.current) return;
    const saved=JSON.stringify([source.title,source.lines.map((line:{listingId:string;qty:number})=>[line.listingId,line.qty]),source.start??null,source.end??null]);
    if (submittedEdit.current.fingerprint===saved && source.editVersion>submittedEdit.current.version) {
      submittedEdit.current=null;
      setEditVersion(source.editVersion);
    }
  },[planId,source]);
  const datesOK =
    start >= today() &&
    end >= start &&
    !!start &&
    !!end &&
    dayMs(end) - dayMs(start) <= 365 * 86400000;
  const validLines =
    lines.length > 0 &&
    lines.every((l) => l.qty >= 1 && Number.isInteger(l.qty) && l.qty <= 20) &&
    lines.reduce((n, l) => n + l.qty, 0) <= 100;
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const previewArgs = datesOK && validLines
    ? { lines: lines as any, start: dayMs(start), end: dayMs(end), ...(previewAttempt ? { readAttempt: previewAttempt } : {}) }
    : "skip";
  const { data: preview, failed: previewFailed } = useOptionalConvexQuery(api.kitPlans.preview, previewArgs);
  const previewTimedOut = useChatReadTimeout(previewArgs !== "skip" && !preview && !previewFailed
    ? JSON.stringify(previewArgs) : null);
  const previewUnavailable = previewFailed || previewTimedOut;
  const replacementSource=JSON.stringify([previewArgs,preview?.lines]);
  const currentReplacementSource=useRef(replacementSource);
  currentReplacementSource.current=replacementSource;
  const details = lines.map((l) => ({
    ...data?.items.find((i) => i.listingId === l.listingId),
    ...preview?.lines.find((i) => i.listingId === l.listingId),
    ...l,
    title:
      data?.items.find((i) => i.listingId === l.listingId)?.title ??
      catalog?.find((i) => i._id === l.listingId)?.title ??
      "Item",
  }));
  async function persist(sharing = false) {
    const token = account.token;
    if (!token || saving.current) return;
    const operation = Symbol();
    saving.current = operation;
    const isCurrent = () => currentScope.current===scope && saving.current===operation;
    setBusy(true);
    setErr("");
    setNotice("");
    try {
      const target = !shareKey ? (planId as any) : undefined;
      if (target && editVersion === null) {
        setErr("Couldn’t check the saved version. Reopen this shoot list before saving.");
        return;
      }
      const payload = {
        token,
        planId: target,
        title,
        lines: lines as any,
        ...(datesOK ? { start: dayMs(start), end: dayMs(end) } : {}),
      };
      let requestId: string|undefined;
      if (!target) {
        const fingerprint = JSON.stringify([payload.title, payload.lines, payload.start, payload.end]);
        requestId = createAttempts.current.get(fingerprint) ?? createClientRequestId();
        createAttempts.current.set(fingerprint,requestId);
      } else submittedEdit.current={
        fingerprint:JSON.stringify([payload.title.trim(),lines.map(line=>[line.listingId,line.qty]),payload.start??null,payload.end??null]),
        version:editVersion!,
      };
      const id = await withActionDeadline(
        save({...payload,...(requestId?{createRequestId:requestId}:target?{expectedEditVersion:editVersion!}:{})}),
        "Couldn’t confirm the save. Your draft is still here. Try again.",
      );
      if (!isCurrent()) return;
      if (sharing) {
        const key = await withActionDeadline(
          share({token,planId:id,enabled:true}),
          "The shoot list was saved. Couldn’t confirm sharing. Try again.",
        );
        if (!isCurrent()) return;
        setNotice(`${location.origin}/kit/${key}`);
      } else {
        setNotice("Shoot list saved.");
        if (!planId) router.replace(`/plan?plan=${id}`);
      }
    } catch (e) {
      if(isCurrent())setErr((e as Error).message);
    } finally {
      if(isCurrent()){saving.current=null;setBusy(false);}
    }
  }
  const editConflict = !!planId && !shareKey && (
    err.includes("changed in another window") ||
    (source?.editVersion !== undefined && editVersion !== null && source.editVersion !== editVersion)
  );
  function loadLatestEdit() {
    if (busy || reloadingEdit) return;
    if (!window.confirm("Replace your unsaved changes with the latest saved shoot list?")) return;
    setReloadingEdit(true);
    setKitReadAttempt(attempt=>attempt+1);
  }
  async function book() {
    if (previewUnavailable || !preview?.available || bookingPending.current) return;
    const expectedBasket = cartReplacementSnapshot(cart.items);
    if (cart.items.length && replaceReady!==expectedBasket) {
      setReplaceReady(expectedBasket);
      return;
    }
    const operation=Symbol();
    bookingPending.current=operation;
    const current=()=>bookingPending.current===operation&&currentScope.current===scope;
    let timedOut=false;
    setErr("");
    setBookProgress("adding");
    const request=Promise.resolve().then(()=>cart.replaceAsync(expandKitCart(preview.lines),{
      expectedBasket,isCurrent:()=>current()&&!timedOut&&currentReplacementSource.current===replacementSource,
    })).then(()=>{
      if(current())router.push("/cart");
    },()=>{
      if(current()){
        setReplaceReady(null);
        setErr("Couldn’t confirm this kit. Review your basket before trying again.");
      }
    }).finally(()=>{
      if(current()){bookingPending.current=null;setBookProgress(null);}
    });
    try {await withActionDeadline(request,"Basket update timed out");}
    catch {
      timedOut=true;
      if(current())setBookProgress("checking");
    }
  }
  const privateLogin = !shareKey && !ownedKit;
  return (
    <>
      <SiteHeader />
      <main className="section-window mx-auto max-w-4xl px-6 py-12">
        <Link
          href={shareKey ? "/gear" : SAVED_SHOOT_LISTS_PATH}
          className="text-xs text-white/45"
        >
          ← {shareKey ? "Browse gear" : "Shoot lists"}
        </Link>
        <p className="hud-label mt-8">
          {shareKey
            ? "Shared kit quote"
            : bookingId
              ? "Book the whole kit again"
              : recoveryId
                ? "Resume your checkout"
                : "Shoot planner"}
        </p>
        {!shareKey && account.loading ? (
          <p role="status" className="mt-8 text-white/55">Loading your kit…</p>
        ) : privateLogin ? (
          <section className="mt-6 rounded-2xl border border-white/10 p-8">
            <h1 className="font-display text-2xl text-white">
              Sign in to open your kit
            </h1>
            <p className="mt-3 text-sm text-white/50">
              Your saved kit is private. Sign in, then return to this page.
            </p>
            <Link href="/account" className="btn-primary mt-5 px-5 py-3">
              Sign in
            </Link>
          </section>
        ) : kitReadFailed || kitReadTimedOut ? (
          <section className="mt-6 max-w-lg rounded-2xl border border-amber-200/20 bg-white/[.035] p-4">
            <p role="status" className="text-sm text-white/75">Couldn’t load this kit.</p>
            <button type="button" data-testid="retry-kit-details" onClick={()=>setKitReadAttempt(attempt=>attempt+1)}
              className="mt-3 min-h-11 rounded-lg border border-amber-200/30 px-3 text-sm text-amber-100 hover:bg-amber-100/[.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Retry kit</button>
          </section>
        ) : data === null ? (
          <p className="mt-8 text-white/55">
            This kit is unavailable. Its link may have expired or sharing was
            revoked.
          </p>
        ) : data === undefined ? (
          <p className="mt-8 text-white/40">Loading your kit…</p>
        ) : (
          <>
            <h1 className="mt-3 font-display text-3xl text-white">
              {title || data.title}
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-6 text-white/45">
              Choose dates for the whole kit. This is a live estimate; stock,
              discounts, security and delivery are confirmed at checkout.
              Account credit is applied there.
            </p>
            <div className="mt-8 grid gap-6 md:grid-cols-[minmax(0,1fr)_300px]">
              <section className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.025] p-5">
                <RentalKit items={details as any} />
                <div className="mt-5 divide-y divide-white/10">
                  {details.map((l, i) => (
                    <div
                      key={l.listingId}
                      className="flex items-center gap-3 py-3"
                    >
                      <span className="min-w-0 flex-1 text-sm text-white/70">
                        {l.title}
                      </span>
                      <input
                        aria-label={`Quantity for ${l.title}`}
                        type="number"
                        min={1}
                        max={20}
                        value={l.qty}
                        onChange={(e) => {
                          setReplaceReady(null);
                          setLines((prev) =>
                            prev.map((x, j) =>
                              j === i
                                ? { ...x, qty: Number(e.target.value) }
                                : x,
                            ),
                          );
                        }}
                        className="input w-16 text-sm"
                      />
                      <button
                        aria-label={`Remove ${l.title}`}
                        onClick={() => {
                          setReplaceReady(null);
                          setLines((prev) => prev.filter((_, j) => i !== j));
                        }}
                        className="text-xs text-white/35"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
                {catalogFailed && <p role="status" className="mt-2 text-xs text-white/60">Can’t load more gear right now. You can still check this kit.</p>}
                <div className="mt-4 flex gap-2">
                  <select
                    aria-label="Add gear to shoot list"
                    disabled={catalogFailed}
                    value={addId}
                    onChange={(e) => setAddId(e.target.value)}
                    className="input min-w-0 flex-1 text-sm"
                  >
                    <option value="">Add gear…</option>
                    {catalog
                      ?.filter((l) => !lines.some((x) => x.listingId === l._id))
                      .map((l) => (
                        <option key={l._id} value={l._id}>
                          {l.title}
                        </option>
                      ))}
                  </select>
                  <button
                    disabled={!addId || lines.length >= 50}
                    onClick={() => {
                      setLines((prev) => [
                        ...prev,
                        { listingId: addId, qty: 1 },
                      ]);
                      setAddId("");
                      setReplaceReady(null);
                    }}
                    className="rounded-full border border-white/15 px-4 text-sm text-white/65 disabled:opacity-30"
                  >
                    Add
                  </button>
                </div>
              </section>
              <aside className="self-start rounded-2xl border border-white/10 p-5">
                <label className="block text-xs text-white/45">
                  Pickup date
                  <input
                    type="date"
                    aria-label="Pickup date"
                    min={today()}
                    value={start}
                    onChange={(e) => {
                      setStart(e.target.value);
                      setReplaceReady(null);
                    }}
                    className="input mt-2 w-full text-sm"
                  />
                </label>
                <label className="mt-4 block text-xs text-white/45">
                  Return date
                  <input
                    type="date"
                    aria-label="Return date"
                    min={start || today()}
                    value={end}
                    onChange={(e) => {
                      setEnd(e.target.value);
                      setReplaceReady(null);
                    }}
                    className="input mt-2 w-full text-sm"
                  />
                </label>
                <div className="mt-6 border-t border-white/10 pt-5">
                  <p className="text-xs text-white/40">
                    Current rental estimate
                  </p>
                  <p className="mt-1 text-3xl font-medium text-white">
                    {preview?.lines.length
                      ? `£${preview.subtotal.toFixed(2)}`
                      : "—"}
                  </p>
                  <p
                    className={`mt-3 text-xs leading-5 ${preview?.available ? "text-emerald-300" : "text-white/50"}`}
                  >
                    {!datesOK
                      ? "Choose upcoming pickup and return dates."
                      : !validLines
                        ? "Choose valid item quantities."
                        : !preview
                          ? (previewUnavailable ? "Couldn’t check stock and prices." : "Checking stock and prices…")
                          : preview.available
                            ? "Whole kit available for these dates"
                            : preview.issue}
                  </p>
                  {previewUnavailable && <button type="button" data-testid="kit-preview-retry" onClick={() => setPreviewAttempt(attempt => attempt + 1)}
                    className="min-h-11 rounded-lg border border-amber-200/30 px-3 text-xs font-medium text-amber-100 hover:bg-amber-100/[.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Retry stock and price</button>}
                </div>
                {replaceReady && (
                  <p
                    role="alert"
                    className="mt-4 text-xs leading-5 text-amber-200"
                  >
                    This will replace the {cart.count} items in your current
                    basket with this whole kit.
                  </p>
                )}
                <button
                  disabled={previewUnavailable || !preview?.available || !!bookProgress}
                  onClick={book}
                  className="btn-primary mt-5 w-full justify-center px-4 py-3 disabled:opacity-35"
                >
                  {bookProgress==="checking" ? "Checking basket…" : bookProgress==="adding" ? "Updating basket…" : replaceReady ? "Replace basket & continue" : "Use this kit"}
                </button>
                {replaceReady && (
                  <button
                    disabled={!!bookProgress}
                    onClick={() => setReplaceReady(null)}
                    className="mt-3 w-full text-xs text-white/50"
                  >
                    Keep current basket
                  </button>
                )}
                <p className="mt-3 text-xs leading-5 text-white/35">
                  Not reserved. Rental-security terms and delivery are shown
                  separately at checkout.
                </p>
              </aside>
            </div>
            <section className="mt-6 rounded-2xl border border-white/10 p-5">
              <h2 className="font-medium text-white">
                {shareKey ? "Save your own copy" : "Save & share"}
              </h2>
              {account.me ? (
                <div className="mt-3 flex flex-wrap gap-3">
                  <input
                    aria-label="Shoot list title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={80}
                    className="input min-w-0 flex-1 text-sm"
                  />
                  <button
                    disabled={busy || reloadingEdit || editConflict || !validLines}
                    onClick={() => persist()}
                    className="rounded-full border border-white/15 px-4 py-2 text-sm text-white disabled:opacity-40"
                  >
                    Save list
                  </button>
                  <button
                    disabled={busy || reloadingEdit || editConflict || !validLines}
                    onClick={() => persist(true)}
                    className="rounded-full border border-white/15 px-4 py-2 text-sm text-white disabled:opacity-40"
                  >
                    Save & share quote
                  </button>
                </div>
              ) : (
                <p className="mt-3 text-sm text-white/45">
                  <Link className="underline" href="/account">
                    Sign in
                  </Link>{" "}
                  to save a copy to your account.
                </p>
              )}
              {err && (
                <p role="alert" className="mt-3 text-xs text-rose-300">
                  {err}
                </p>
              )}
              {editConflict && !reloadingEdit && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                  {!err && <p role="status" className="text-amber-100">This shoot list changed in another window. Your draft is still here.</p>}
                  <button type="button" onClick={loadLatestEdit} className="min-h-11 rounded-lg border border-amber-100/25 px-3 text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">
                    Load latest saved list
                  </button>
                </div>
              )}
              {notice && (
                <div
                  role="status"
                  className="mt-3 flex flex-wrap gap-3 text-xs text-white/65"
                >
                  {notice.startsWith("http") ? (
                    <>
                      <a className="break-all underline" href={notice}>
                        {notice}
                      </a>
                      <button
                        onClick={() =>
                          navigator.clipboard
                            .writeText(notice)
                            .catch(() =>
                              setErr(
                                "Copy failed. Select and copy the link above.",
                              ),
                            )
                        }
                      >
                        Copy link
                      </button>
                    </>
                  ) : (
                    notice
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </>
  );
}
