import { NextRequest, NextResponse } from "next/server";
import { convexClient, type ConvexCaller } from "@/server/convexCaller";
import { api } from "@cvx/_generated/api";
import { quote } from "@/lib/pricing";
import { rateLimit } from "@/lib/ratelimit";
import { addDaysIso, isCalendarDate, londonDateIso } from "@/lib/dates";
import { rentalPricingDays } from "../../../../shared/rentalDuration";
import { bookableCandidate, compatibleAddOns, resolveShootBundle, SHOOT_BUNDLES, type ShootBundleId } from "../../../../shared/gearCompatibility";
import { addOnPool, kitContents } from "../../../../shared/kitCompatibility";
import { parseBundlePrompt, withCameraCount } from "../../../../shared/gafferBundleBuilder";

export const maxDuration = 30;
const CATALOGUE_LIMIT = 500;
const dayMs = (iso: string) => Date.parse(iso + "T00:00:00Z");
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Validated date-only window, or null when the renter has not chosen dates. */
function windowFrom(params: URLSearchParams): { start: string; end: string; days: number } | null | "invalid" {
  const start = params.get("start"), end = params.get("end");
  if (!start && !end) return null;
  if (!start || !end || !isCalendarDate(start) || !isCalendarDate(end) || end < start) return "invalid";
  const today = londonDateIso();
  if (start < today || start > addDaysIso(today, 730) || dayMs(end) - dayMs(start) > 365 * 86_400_000) return "invalid";
  return { start, end, days: rentalPricingDays(dayMs(start), dayMs(end)) };
}

function line(card: any, window: { start: string; end: string; days: number }) {
  const q = quote(card.pricing, window.days);
  return {
    listingId: card._id, slug: card.slug, title: card.title, heroImage: card.heroImage ?? null, imageSources: card.imageSources,
    start: window.start, end: window.end, days: window.days,
    perDay: Math.round(q.total / window.days * 100) / 100, total: q.total, deposit: card.depositAmount ?? 0,
    minimumRentalDays: card.minimumRentalDays ?? 1, marketingOnly: false, contents: kitContents(card),
  };
}

/** Date-only stock read over any valid pickup/return slot pair; null when stock can't be confirmed yet. */
async function stockOk(c: ConvexCaller, cards: any[], window: { start: string; end: string }): Promise<(boolean | null)[]> {
  if (!cards.length) return [];
  // Date-only: the shared availability engine treats the range as bookable when
  // any 09:00-22:00 pickup/return pair fits, including evening-only windows.
  const res: any = await c.query(api.availability.forCartLines, { items: cards.map((card) => ({
    listingId: card._id, start: dayMs(window.start), end: dayMs(window.end), qty: 1,
  })) });
  return cards.map((_, index) => res?.lines?.[index]?.ok ?? null);
}

export async function GET(req: NextRequest) {
  const rl = await rateLimit(req, "kit-check", 60, 60_000);
  if (!rl.allowed) return NextResponse.json({ error: "Too many requests." }, { status: 429, headers: { "retry-after": String(rl.retryAfterSec) } });
  const params = req.nextUrl.searchParams;
  const window = windowFrom(params);
  if (window === "invalid") return fail("Choose valid future rental dates.", 400);
  const slug = params.get("slug");
  const bundleId = params.get("bundle") as ShootBundleId | "all" | null;
  const prompt = (params.get("prompt") ?? "").trim().slice(0, 300);
  if (!slug && !bundleId && !prompt) return fail("Missing listing or shoot kit.", 400);
  if (bundleId && bundleId !== "all" && !SHOOT_BUNDLES.some((b) => b.id === bundleId)) return fail("Unknown shoot kit.", 404);
  if (bundleId && !window) return fail("Choose rental dates first.", 400);

  const c = convexClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
  let catalogue: any[];
  try {
    catalogue = await c.query(api.catalog.listListings, { limit: CATALOGUE_LIMIT + 1 });
    if (!Array.isArray(catalogue) || catalogue.length > CATALOGUE_LIMIT) throw new Error("catalogue too large");
  } catch {
    return fail("Could not read the current catalogue.", 503);
  }

  if (prompt) {
    // 1-prompt Gaffer Bundle Builder: deterministic shoot type, camera count and dates from the sentence.
    const today = londonDateIso();
    const parsed = parseBundlePrompt(prompt, today);
    let win = window;
    if (!win) {
      const start = parsed.start && parsed.start >= today && parsed.start <= addDaysIso(today, 730) ? parsed.start : addDaysIso(today, 1);
      const end = parsed.end && parsed.end >= start ? parsed.end : start;
      win = { start, end, days: rentalPricingDays(dayMs(start), dayMs(end)) };
    }
    const kit = await bundlePayload(c, catalogue, parsed.bundleId, win, { cameras: parsed.cameras, pool: true });
    return NextResponse.json({ ...kit, parsed, window: win }, { headers: { "cache-control": "private, max-age=30" } });
  }

  if (slug) {
    const base = catalogue.find((card) => card.slug === slug);
    if (!base) return fail("Listing not found.", 404);
    let addOns = compatibleAddOns(base.title, catalogue, 8);
    let stockChecked = false;
    if (window && addOns.length) {
      try {
        // Each add-on is offered on its own, so check each one alone (shared units must not double count).
        const ok = (await Promise.all(addOns.map((a) => stockOk(c, [a.card], window)))).map((r) => r[0]);
        addOns = addOns.filter((_, i) => ok[i] !== false);
        stockChecked = ok.every((value) => value !== null);
      } catch { /* show compatible gear; the basket rechecks live stock */ }
    }
    return NextResponse.json({
      addOns: addOns.map((a) => ({ role: a.role, reason: a.reason, ...(window ? line(a.card, window) : {}),
        listingId: a.card._id, slug: a.card.slug, title: a.card.title, heroImage: a.card.heroImage ?? null, imageSources: a.card.imageSources,
        fromPerDay: Math.round(quote(a.card.pricing, 1).total * 100) / 100, minimumRentalDays: a.card.minimumRentalDays ?? 1 })),
      stockChecked,
    }, { headers: { "cache-control": "private, max-age=30" } });
  }


  const win = window!;
  if (bundleId === "all") {
    const bundles = await Promise.all(SHOOT_BUNDLES.map((b) => bundlePayload(c, catalogue, b.id, win)));
    return NextResponse.json({ bundles }, { headers: { "cache-control": "private, max-age=30" } });
  }
  return NextResponse.json(await bundlePayload(c, catalogue, bundleId!, win), { headers: { "cache-control": "private, max-age=30" } });
}

/** One preset resolved against bookable listings, swapping out lines that are out of stock for the window. */
async function bundlePayload(c: ConvexCaller, catalogue: any[], bundleId: ShootBundleId, win: { start: string; end: string; days: number }, opts: { cameras?: number; pool?: boolean } = {}) {
  const eligible = (card: any) => (card.minimumRentalDays ?? 1) <= win.days;
  const resolve = (available: (card: any) => boolean) => {
    const r = resolveShootBundle(bundleId, catalogue, available);
    return { lines: withCameraCount(r.lines, catalogue, opts.cameras ?? 1, (card) => bookableCandidate(card) && available(card)), skipped: r.skipped };
  };
  let resolved = resolve(eligible);
  let stockChecked = false;
  try {
    const ok = await stockOk(c, resolved.lines.map((l) => l.card), win);
    const failed = new Set(resolved.lines.filter((_, i) => ok[i] === false).map((l) => l.card._id));
    stockChecked = ok.every((value) => value !== null);
    if (failed.size) {
      resolved = resolve((card) => eligible(card) && !failed.has(card._id));
      const recheck = await stockOk(c, resolved.lines.map((l) => l.card), win);
      const stillFailed = new Set(resolved.lines.filter((_, i) => recheck[i] === false).map((l) => l.slot));
      resolved = { lines: resolved.lines.filter((l) => !stillFailed.has(l.slot)), skipped: [...resolved.skipped, ...stillFailed] };
    }
  } catch { /* stock is rechecked live in the basket before checkout */ }
  const bundle = SHOOT_BUNDLES.find((b) => b.id === bundleId)!;
  let pool: any[] = [];
  if (opts.pool) {
    // Compatible add-ons for any need the kit could develop when the renter removes items; each checked alone.
    pool = addOnPool(resolved.lines.map((l) => l.card), catalogue).filter(eligible).slice(0, 10);
    try {
      const ok = (await Promise.all(pool.map((card) => stockOk(c, [card], win)))).map((r) => r[0]);
      pool = pool.filter((_, i) => ok[i] !== false);
    } catch { /* the basket rechecks live stock */ }
  }
  return {
    bundle: { id: bundle.id, name: bundle.name },
    lines: resolved.lines.map((l) => ({ slot: l.slot, ...line(l.card, win) })),
    skipped: [...new Set(resolved.skipped)],
    stockChecked,
    ...(opts.pool ? { pool: pool.map((card) => ({ slot: "Add-on", ...line(card, win), demandScore: card.demandScore ?? 0, bookable: true })) } : {}),
  };
}
