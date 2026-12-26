/**
 * Deterministic, set-aware kit completeness + compatibility.
 *
 * A listing's verified rental contents (inventoryFacts.contents) count as part of
 * the kit: a camera set that already ships batteries, cards, a matte box, a lens
 * or a mic never gets those flagged as missing, and a separate listing that
 * duplicates them is called out as redundant. Mount, media and power facts come
 * from gearCompatibility.ts (manufacturer specs), never from a model guess.
 */
import {
  acceptedMedia, adapterPair, bookableCandidate, detectBodies, gearRole, lensMountOf, mediaFormatOf, mountCompatibility,
  type CatalogueCandidate, type MediaFormat, type Mount,
} from "./gearCompatibility";

export type KitListing = {
  _id: string; title: string; slug?: string;
  contents?: readonly string[] | null;
  inventoryFacts?: { contents?: readonly string[] | null; reviewRequired?: boolean | null } | null;
};
export type KitNeed =
  | { kind: "adapter"; from: Mount; to: Mount }
  | { kind: "lens"; mount: Mount }
  | { kind: "battery"; tokens: string[]; label: string }
  | { kind: "media"; formats: MediaFormat[] }
  | { kind: "support" };
export type KitIssue = {
  level: "mismatch" | "missing" | "redundant";
  dimension: "mount" | "adapter" | "lens" | "power" | "media" | "support" | "audio" | "matte box";
  text: string; listingIds: string[]; need?: KitNeed;
};
export type KitSuggestion<T> = { card: T; need: KitNeed; reason: string };

const head = (t: string) => String(t ?? "").split("|")[0].trim();
const short = (t: string, n = 40) => { const s = head(t); return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s; };
const norm = (t: string) => String(t ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const mountShort: Record<Mount, string> = { "Sony E": "E", "Canon RF": "RF", "Canon EF": "EF", PL: "PL", "Micro Four Thirds": "MFT", "L-Mount": "L", "Nikon Z": "Z" };
const a = (word: string) => (/^[AEFHILMNORSX]/i.test(word) ? "an" : "a");

const SUPPORT = /\btripod\b|\bsticks\b|\bmonopod\b|\bgimbal\b|\bronin\b|\brs\s*\d\b|\bshoulder\s+rig\b|\beasyrig\b|\bsteadicam\b|\bslider\b|\bfluid\s+head\b/i;
const MATTE_BOX = /\bmatte\s*box\b/i;
const MIC = /\bmic(?:rophone)?s?\b|\blav(?:alier)?s?\b|\bshotgun\b|\bwireless\s+(?:go|pro)\b|\bxlr\s+(?:top\s+)?handle\b/i;
const WIRELESS_MIC = /\bwireless\b|\blav(?:alier)?s?\b|\bdji\s+mic\b/i;
const SHOTGUN = /\bshotgun\b|\bvideomic\b|\bboom\b|\bmke\s*\d+/i;
const VMOUNT = /\bv[\s-]?(?:mount|lock)\b/i;
const ANY_BATTERY = /\bbatter(?:y|ies)\b|\bnp[\s-]?f|\blp[\s-]?e6|\bbp[\s-]?(?:u|a|9)|\bv[\s-]?mount\b/i;
const ANY_MEDIA = /\bcf\s*express\b|\bcfast\b|\bsd\s*cards?\b|\bmemory\s*cards?\b|\bv90\b|\bssd\b|\bmedia\s+card/i;
const CONTENT_LENS = /\b\d{1,3}(?:\s*[-–]\s*\d{1,3})?\s?mm\b/i;

/** Verified contents of a listing; unreviewed contents are not trusted. */
export function kitContents(listing: KitListing): string[] {
  const facts = listing.inventoryFacts;
  const verified = facts && facts.reviewRequired !== true && Array.isArray(facts.contents) ? facts.contents : [];
  return [...new Set([...verified, ...(Array.isArray(listing.contents) ? listing.contents : [])].map((c) => String(c ?? "").trim()).filter(Boolean))];
}

/** Battery families a body accepts, as normalised tokens (e.g. NPFZ100, LPE6, VMOUNT). */
export function batteryTokens(battery: string): string[] {
  const out = new Set<string>();
  for (const m of battery.match(/\b[A-Z]{2,3}-[A-Z0-9]+\b/g) ?? []) {
    const t = norm(m);
    out.add(/^NPF\d/.test(t) ? "NPF" : /^LPE6/.test(t) ? "LPE6" : t);
  }
  if (VMOUNT.test(battery)) out.add("VMOUNT");
  return [...out];
}
function textHasBattery(text: string, tokens: string[]): boolean {
  const n = norm(text);
  return tokens.some((t) => t === "VMOUNT" ? VMOUNT.test(text) : t === "NPF" ? /NPF\d/.test(n) && !/NPFZ/.test(n) : n.includes(t));
}

type Part = { listingId: string; title: string; text: string; own: boolean };

/** Every piece of gear in the kit: listing titles plus each listing's verified contents. */
function partsOf(items: readonly KitListing[]): Part[] {
  return items.flatMap((item) => [
    { listingId: item._id, title: item.title, text: item.title, own: true },
    ...kitContents(item).map((text) => ({ listingId: item._id, title: item.title, text, own: false })),
  ]);
}

/** Deterministic issues for a kit: real mismatches, uncovered essentials, and redundant add-ons. */
export function checkKit(items: readonly KitListing[]): KitIssue[] {
  const parts = partsOf(items);
  const titled = items.map((item) => ({ item, role: gearRole(item.title) }));
  const bodies = titled.filter((r) => r.role === "body").map((r) => ({ item: r.item, spec: detectBodies(r.item.title)[0] })).filter((b) => b.spec);
  const issues: KitIssue[] = [];
  const seen = new Set<string>();
  const push = (issue: KitIssue) => { if (!seen.has(issue.text)) { seen.add(issue.text); issues.push(issue); } };

  const adapters = parts.map((p) => (gearRole(p.text) === "adapter" || /\badapter\b/i.test(p.text) ? adapterPair(p.text) : null)).filter(Boolean) as { from: Mount; to: Mount }[];
  const lensParts = parts.filter((p) => (p.own ? gearRole(p.text) === "lens" : CONTENT_LENS.test(p.text) && gearRole(p.text) === "lens"));
  const mountedLenses = lensParts.map((p) => ({ part: p, mount: lensMountOf(p.text) })).filter((l) => l.mount) as { part: Part; mount: Mount }[];

  // 1. Mount: every lens must fit at least one body natively or through an adapter in the kit.
  if (bodies.length) for (const lens of mountedLenses) {
    const fits = bodies.map((b) => ({ b, fit: mountCompatibility(lens.mount, b.spec.mount).fit }));
    if (fits.some((f) => f.fit === "native")) continue;
    const adaptable = fits.filter((f) => f.fit === "adapter");
    if (adaptable.some((f) => adapters.some((ad) => ad.from === lens.mount && ad.to === f.b.spec.mount))) continue;
    const body = (adaptable[0] ?? fits[0]).b;
    const where = lens.part.own ? short(lens.part.text) : short(lens.part.text) + " (in " + short(lens.part.title, 28) + ")";
    if (adaptable.length) {
      const from = mountShort[lens.mount], to = mountShort[body.spec.mount];
      push({ level: "mismatch", dimension: "adapter", listingIds: [lens.part.listingId, body.item._id], need: { kind: "adapter", from: lens.mount, to: body.spec.mount },
        text: where + " is " + lens.mount + " mount; the " + body.spec.label + " is " + body.spec.mount + ". Add " + a(from) + " " + from + "-to-" + to + " adapter." });
    } else {
      push({ level: "mismatch", dimension: "mount", listingIds: [lens.part.listingId, body.item._id], need: { kind: "lens", mount: body.spec.mount },
        text: where + " is " + lens.mount + " mount and cannot fit the " + body.spec.label + " (" + body.spec.mount + "), even with an adapter. Swap for a " + body.spec.mount + " lens." });
    }
  }

  // 2. Media: cards in the kit must fit at least one body.
  if (bodies.length) for (const p of parts) {
    const format = mediaFormatOf(p.text);
    if (!format || !(gearRole(p.text) === "media" || !p.own)) continue;
    if (bodies.some((b) => acceptedMedia(b.spec.media).includes(format))) continue;
    const body = bodies[0].spec;
    push({ level: "mismatch", dimension: "media", listingIds: [p.listingId], need: { kind: "media", formats: acceptedMedia(body.media) },
      text: short(p.text) + " is " + format + ", which the " + body.label + " cannot take. It needs " + acceptedMedia(body.media).join(" or ") + "." });
  }

  // 3. Essentials per body, satisfied by any listing title OR any verified contents in the kit.
  for (const b of bodies) {
    const own = parts.filter((p) => p.listingId === b.item._id);
    const label = b.spec.label;
    const lensCovered = /\bwith\s+lens\b|\bkit\b/i.test(head(b.item.title)) || CONTENT_LENS.test(head(b.item.title))
      || mountedLenses.some((l) => { const fit = mountCompatibility(l.mount, b.spec.mount).fit; return fit === "native" || (fit === "adapter" && adapters.some((ad) => ad.from === l.mount && ad.to === b.spec.mount)); })
      || own.some((p) => !p.own && gearRole(p.text) === "lens");
    if (!lensCovered && !mountedLenses.some((l) => l.part.listingId !== b.item._id && mountCompatibility(l.mount, b.spec.mount).fit !== "no"))
      push({ level: "missing", dimension: "lens", listingIds: [b.item._id], need: { kind: "lens", mount: b.spec.mount }, text: "No " + b.spec.mount + " lens for the " + label + " yet." });

    const tokens = batteryTokens(b.spec.battery);
    const powered = own.some((p) => !p.own && ANY_BATTERY.test(p.text)) || parts.some((p) => textHasBattery(p.text, tokens) && (p.own ? gearRole(p.text) === "battery" : true));
    if (!powered && tokens.length) push({ level: "missing", dimension: "power", listingIds: [b.item._id], need: { kind: "battery", tokens, label: b.spec.battery }, text: "No " + b.spec.battery + " power for the " + label + " in the kit." });

    const formats = acceptedMedia(b.spec.media);
    const carded = own.some((p) => !p.own && ANY_MEDIA.test(p.text)) || parts.some((p) => { const f = mediaFormatOf(p.text); return !!f && formats.includes(f) && (p.own ? gearRole(p.text) === "media" : true); });
    if (!carded && formats.length) push({ level: "missing", dimension: "media", listingIds: [b.item._id], need: { kind: "media", formats }, text: "No " + formats.join(" / ") + " card for the " + label + " in the kit." });
  }
  if (bodies.length && !parts.some((p) => SUPPORT.test(p.text)))
    push({ level: "missing", dimension: "support", listingIds: bodies.map((b) => b.item._id), need: { kind: "support" }, text: "No tripod, gimbal or rig in the kit." });

  // 4. Redundant: a separate listing for something another listing already ships with.
  for (const { item, role } of titled) {
    const others = parts.filter((p) => p.listingId !== item._id && !p.own);
    const t = item.title;
    const dup = (dimension: KitIssue["dimension"], test: (text: string) => boolean) => {
      const hit = others.find((p) => test(p.text));
      if (hit) push({ level: "redundant", dimension, listingIds: [item._id, hit.listingId], text: short(t) + " may be redundant: " + short(hit.title, 32) + " already includes " + short(hit.text, 32) + "." });
    };
    if (role === "battery") { const tokens = batteryTokens(t.toUpperCase().replace(/\b(NP|LP|BP)\s+/g, "$1-")); dup("power", (x) => tokens.length ? textHasBattery(x, tokens) : ANY_BATTERY.test(x)); if (!tokens.length && VMOUNT.test(t)) dup("power", (x) => VMOUNT.test(x)); }
    else if (role === "media") { const f = mediaFormatOf(t); dup("media", (x) => (f ? mediaFormatOf(x) === f : ANY_MEDIA.test(x))); }
    else if (role === "adapter") { const pair = adapterPair(t); if (pair) dup("adapter", (x) => { const o = adapterPair(x); return !!o && o.from === pair.from && o.to === pair.to; }); }
    else if (role === "audio") { const wireless = WIRELESS_MIC.test(t); dup("audio", (x) => MIC.test(x) && (wireless ? WIRELESS_MIC.test(x) : !WIRELESS_MIC.test(x) && SHOTGUN.test(x) === SHOTGUN.test(t))); }
    else if (MATTE_BOX.test(head(t))) dup("matte box", (x) => MATTE_BOX.test(x));
  }
  const rank = { mismatch: 0, missing: 1, redundant: 2 } as const;
  return issues.sort((x, y) => rank[x.level] - rank[y.level]);
}

export function needMatches(need: KitNeed, title: string): boolean {
  const role = gearRole(title);
  if (need.kind === "adapter") { const p = adapterPair(title); return role === "adapter" && !!p && p.from === need.from && p.to === need.to; }
  if (need.kind === "lens") return role === "lens" && lensMountOf(title) === need.mount;
  if (need.kind === "battery") return role === "battery" && textHasBattery(title, need.tokens);
  if (need.kind === "media") { const f = mediaFormatOf(title); return role === "media" && !!f && need.formats.includes(f); }
  return SUPPORT.test(head(title)) && role !== "body" && role !== "lens";
}
const needReason = (need: KitNeed) => need.kind === "adapter" ? mountShort[need.from] + "-to-" + mountShort[need.to] + " adapter for your lens"
  : need.kind === "lens" ? "Native " + need.mount + " lens" : need.kind === "battery" ? "Powers it: " + need.label
  : need.kind === "media" ? "Fits: " + need.formats.join(" / ") : "Tripod / support";
const needKey = (need: KitNeed) => JSON.stringify(need);

/** Exact catalogue add-ons that resolve the kit's issues; never anything the kit already covers. */
export function suggestAddOns<T extends CatalogueCandidate>(items: readonly KitListing[], catalogue: readonly T[], perNeed = 1, limit = 6): KitSuggestion<T>[] {
  const inKit = new Set(items.map((i) => i._id));
  const inKitTitles = new Set(items.map((i) => norm(head(i.title))));
  const pool = catalogue.filter((c) => bookableCandidate(c) && !inKit.has(c._id) && !inKitTitles.has(norm(head(c.title))) && !/^\s*\d+\s*[x×]\s*/i.test(c.title))
    .sort((x, y) => (y.demandScore ?? 0) - (x.demandScore ?? 0) || x.title.localeCompare(y.title));
  const out: KitSuggestion<T>[] = [];
  const used = new Set<string>(), needs = new Set<string>();
  for (const issue of checkKit(items)) {
    if (!issue.need || needs.has(needKey(issue.need))) continue;
    needs.add(needKey(issue.need));
    for (const card of pool.filter((c) => !used.has(c._id) && needMatches(issue.need!, c.title)).slice(0, perNeed)) {
      used.add(card._id); out.push({ card, need: issue.need, reason: needReason(issue.need) });
    }
  }
  return out.slice(0, limit);
}

/** Candidates for every need this kit could develop if items were removed (so the client re-checks offline). */
export function addOnPool<T extends CatalogueCandidate>(items: readonly KitListing[], catalogue: readonly T[], perNeed = 2): T[] {
  const bodies = items.map((i) => detectBodies(i.title)[0]).filter(Boolean);
  const lensMounts = partsOf(items).map((p) => (gearRole(p.text) === "lens" ? lensMountOf(p.text) : null)).filter(Boolean) as Mount[];
  const needs: KitNeed[] = [{ kind: "support" }];
  for (const b of bodies) {
    needs.push({ kind: "lens", mount: b.mount }, { kind: "media", formats: acceptedMedia(b.media) });
    const tokens = batteryTokens(b.battery);
    if (tokens.length) needs.push({ kind: "battery", tokens, label: b.battery });
    for (const m of lensMounts) if (mountCompatibility(m, b.mount).fit === "adapter") needs.push({ kind: "adapter", from: m, to: b.mount });
  }
  const inKit = new Set(items.map((i) => i._id));
  const pool = catalogue.filter((c) => bookableCandidate(c) && !inKit.has(c._id) && !/^\s*\d+\s*[x×]\s*/i.test(c.title))
    .sort((x, y) => (y.demandScore ?? 0) - (x.demandScore ?? 0) || x.title.localeCompare(y.title));
  const out = new Map<string, T>();
  for (const need of needs) for (const c of pool.filter((card) => needMatches(need, card.title)).slice(0, perNeed)) out.set(c._id, c);
  return [...out.values()];
}
