/**
 * 1-prompt Gaffer Bundle Builder: deterministic prompt parsing and the carousel's
 * pure state (remove / restore / add, live totals, basket payload).
 */
import { detectBodies, gearRole, SHOOT_BUNDLES, type ShootBundleId } from "./gearCompatibility";

export type BundleLine = {
  slot: string; listingId: string; slug: string; title: string; heroImage: string | null; imageSources?: string[];
  start: string; end: string; days: number; perDay: number; total: number; deposit: number; minimumRentalDays: number;
  contents?: string[];
};
export type ParsedBundlePrompt = { bundleId: ShootBundleId; cameras: number; start: string | null; end: string | null; days: number | null; reasons: string[] };

const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const WORD_NUM: Record<string, number> = { one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const INTENTS: { id: ShootBundleId; pattern: RegExp; reason: string }[] = [
  { id: "anamorphic-cinema", pattern: /\banamorphic/i, reason: "anamorphic look" },
  { id: "wedding-2cam", pattern: /\bwedding|\bceremony|\bevent\b|\bconference/i, reason: "wedding / event coverage" },
  { id: "audio-podcast", pattern: /\bpodcast|\bboom\b|\baudio[\s-]only|\bsound\s+recordist/i, reason: "audio-first shoot" },
  { id: "interview", pattern: /\binterview|\bdocumentar|\bdoc\b|\btalking\s+head|\bcorporate/i, reason: "interview / documentary" },
  { id: "ultimate-cinema", pattern: /\bcommercial|\bfeature\b|\bnarrative|\bshort\s+film|\bcinema\b|\bad\s+shoot/i, reason: "cinema build" },
  { id: "run-and-gun-fx3", pattern: /\brun[\s-]*(?:and|&|n)[\s-]*gun|\bmusic\s+video|\bfx\s*3\b|\bhandheld/i, reason: "run-and-gun / music video" },
];

/** Shoot type, camera count and rental dates from one natural sentence; today is the London date. */
export function parseBundlePrompt(prompt: string, today: string): ParsedBundlePrompt {
  const text = String(prompt ?? "").toLowerCase();
  const intent = INTENTS.find((i) => i.pattern.test(text)) ?? { id: "interview" as ShootBundleId, reason: "general shoot" };
  const reasons = [intent.reason];
  const camMatch = text.match(/\b(\d|one|single|two|three|four)[\s-]*(?:cam(?:era)?s?)\b/) ?? text.match(/\b(multi)[\s-]*cam/);
  let cameras = camMatch ? (camMatch[1] === "multi" ? 2 : Number(camMatch[1]) || WORD_NUM[camMatch[1]] || 1) : intent.id === "wedding-2cam" ? 2 : 1;
  cameras = Math.max(1, Math.min(4, cameras));
  if (cameras > 1) reasons.push(cameras + " cameras");

  let start: string | null = null;
  if (/\btoday\b|\btonight\b/.test(text)) start = today;
  else if (/\bday\s+after\s+tomorrow\b/.test(text)) start = addDays(today, 2);
  else if (/\btomorrow\b/.test(text)) start = addDays(today, 1);
  else if (/\b(?:this\s+|next\s+)?weekend\b/.test(text)) {
    const dow = new Date(today + "T00:00:00Z").getUTCDay();
    start = addDays(today, dow === 6 || dow === 0 ? 0 : 6 - dow);
    if (/\bnext\s+weekend\b/.test(text)) start = addDays(start, 7);
  } else {
    const iso = text.match(/\b(20\d\d-\d\d-\d\d)\b/);
    const dm = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/);
    const inDays = text.match(/\bin\s+(\d{1,2})\s+days?\b/);
    if (iso) start = iso[1];
    else if (dm) {
      const year = Number(today.slice(0, 4));
      const make = (y: number) => y + "-" + String(MONTHS.indexOf(dm[2]) + 1).padStart(2, "0") + "-" + dm[1].padStart(2, "0");
      start = make(year) < today ? make(year + 1) : make(year);
    } else if (inDays) start = addDays(today, Number(inDays[1]));
  }
  const durText = text.replace(/\bin\s+\d{1,2}\s+days?\b/g, " ");
  const dur = durText.match(/\b(?:for\s+)?(\d{1,2}|one|two|three|four|five|six|seven)[\s-]*days?\b(?!\s+(?:away|from\s+now))/);
  const weekend = /\bweekend\b/.test(text);
  let days: number | null = dur ? (Number(dur[1]) || WORD_NUM[dur[1]] || null) : weekend ? (start && new Date(start + "T00:00:00Z").getUTCDay() === 0 ? 1 : 2) : /\ba\s+week\b|\bweek[\s-]long\b/.test(text) ? 7 : null;
  if (days !== null) days = Math.max(1, Math.min(30, days));
  if (!start && days) start = addDays(today, 1);
  const end = start ? addDays(start, Math.max(0, (days ?? 1) - 1)) : null;
  if (start) reasons.push(start === end ? "1 day from " + start : (days ?? 1) + " days from " + start);
  return { bundleId: intent.id, cameras, start, end, days, reasons };
}

const isBody = (title: string) => gearRole(title) === "body";

/** Adds extra matched camera bodies (same mount as the A camera) until the kit has the requested count. */
export function withCameraCount<C extends { _id: string; title: string }>(lines: { slot: string; card: C }[], catalogue: readonly C[], cameras: number, eligible: (card: C) => boolean): { slot: string; card: C }[] {
  const out = [...lines];
  const bodies = () => out.filter((l) => isBody(l.card.title));
  const first = bodies()[0];
  const mount = first ? detectBodies(first.card.title)[0]?.mount : undefined;
  if (!first || !mount) return out;
  const used = new Set(out.map((l) => l.card._id));
  const sameModel = (c: C) => detectBodies(c.title)[0]?.label === detectBodies(first.card.title)[0]?.label;
  const pool = catalogue.filter((c) => !used.has(c._id) && isBody(c.title) && detectBodies(c.title)[0]?.mount === mount && !/^\s*\d+\s*[x×]/i.test(c.title) && eligible(c))
    .sort((a, b) => Number(sameModel(b)) - Number(sameModel(a)));
  const letters = "BCD";
  for (const card of pool) {
    if (bodies().length >= cameras) break;
    out.splice(out.indexOf(first) + bodies().length, 0, { slot: letters[bodies().length - 1] + " camera", card });
  }
  return out;
}

export type BundleState = { lines: BundleLine[]; removed: string[]; start: string; end: string; days: number };
export type BundleAction = { type: "remove"; listingId: string } | { type: "restore"; listingId: string } | { type: "add"; line: BundleLine } | { type: "load"; lines: BundleLine[]; start: string; end: string; days: number };

export function bundleReducer(state: BundleState, action: BundleAction): BundleState {
  if (action.type === "load") return { lines: action.lines, removed: [], start: action.start, end: action.end, days: action.days };
  if (action.type === "remove") return state.removed.includes(action.listingId) ? state : { ...state, removed: [...state.removed, action.listingId] };
  if (action.type === "restore") return { ...state, removed: state.removed.filter((id) => id !== action.listingId) };
  if (state.lines.some((l) => l.listingId === action.line.listingId)) return bundleReducer(state, { type: "restore", listingId: action.line.listingId });
  return { ...state, lines: [...state.lines, action.line] };
}
export const activeLines = (s: BundleState) => s.lines.filter((l) => !s.removed.includes(l.listingId));
const money = (n: number) => Math.round(n * 100) / 100;
export function bundleTotals(s: BundleState): { count: number; perDay: number; total: number; deposit: number } {
  const lines = activeLines(s);
  return { count: lines.length, perDay: money(lines.reduce((n, l) => n + l.perDay, 0)), total: money(lines.reduce((n, l) => n + l.total, 0)), deposit: money(lines.reduce((n, l) => n + (l.deposit || 0), 0)) };
}
/** Exactly what the basket's addManyAsync expects, skipping anything already in the basket. */
export function basketPayload(s: BundleState, inBasket: readonly string[] = []) {
  const skip = new Set(inBasket);
  return activeLines(s).filter((l) => !skip.has(l.listingId)).map((l) => ({
    listingId: l.listingId, slug: l.slug, title: l.title, heroImage: l.heroImage, imageSources: l.imageSources,
    start: s.start, end: s.end, days: s.days, perDay: l.perDay, total: l.total, deposit: l.deposit, minimumRentalDays: l.minimumRentalDays, marketingOnly: false as const,
  }));
}
export const bundleIds = SHOOT_BUNDLES.map((b) => b.id);
