/**
 * Deterministic cinema-gear compatibility knowledge for Gaffer.
 * Facts are manufacturer specifications only. What a DB Cinema listing actually
 * includes always comes from its verified rental contents, never from here.
 */
export type Mount = "Sony E" | "Canon RF" | "Canon EF" | "PL" | "Micro Four Thirds" | "L-Mount" | "Nikon Z";

type Body = { names: RegExp; label: string; mount: Mount; sensor: "full frame" | "Super 35 / APS-C" | "Micro Four Thirds"; media: string; battery: string; audio: string };

const BODIES: Body[] = [
  { names: /\bfx3\b/i, label: "Sony FX3", mount: "Sony E", sensor: "full frame", media: "CFexpress Type A or SD (UHS-II, V90 for the highest bitrates); not CFexpress Type B", battery: "Sony NP-FZ100", audio: "3.5mm mic input; Sony's XLR top handle adds 2 XLR/TRS inputs with phantom power" },
  { names: /\bfx30\b/i, label: "Sony FX30", mount: "Sony E", sensor: "Super 35 / APS-C", media: "CFexpress Type A or SD (UHS-II, V90 recommended); not CFexpress Type B", battery: "Sony NP-FZ100", audio: "3.5mm mic input; the XLR top handle adds 2 XLR/TRS inputs" },
  { names: /\bfx6\b/i, label: "Sony FX6", mount: "Sony E", sensor: "full frame", media: "CFexpress Type A or SD; not CFexpress Type B", battery: "Sony BP-U series (or V-mount via a plate)", audio: "2 built-in XLR inputs with phantom power" },
  { names: /\b(?:a7s\s*(?:iii|3)|a7siii)\b/i, label: "Sony A7S III", mount: "Sony E", sensor: "full frame", media: "CFexpress Type A or SD; not CFexpress Type B", battery: "Sony NP-FZ100", audio: "3.5mm mic input; XLR via an adapter such as the XLR-K3M" },
  { names: /\b(?:a7\s*(?:iv|4)|a7iv)\b/i, label: "Sony A7 IV", mount: "Sony E", sensor: "full frame", media: "slot 1 CFexpress Type A or SD, slot 2 SD", battery: "Sony NP-FZ100", audio: "3.5mm mic input" },
  { names: /\b(?:a7\s*v|alpha\s*7\s*v|a7v)\b/i, label: "Sony A7 V", mount: "Sony E", sensor: "full frame", media: "CFexpress Type A or SD", battery: "Sony NP-FZ100", audio: "3.5mm mic input" },
  { names: /\b(?:a7\s*(?:iii|3)|a7iii)\b/i, label: "Sony A7 III", mount: "Sony E", sensor: "full frame", media: "SD (dual slots)", battery: "Sony NP-FZ100", audio: "3.5mm mic input" },
  { names: /\b(?:canon\s+)?eos\s*r5\b|\br5\b(?!\s*c)/i, label: "Canon EOS R5", mount: "Canon RF", sensor: "full frame", media: "CFexpress Type B and SD; not CFexpress Type A", battery: "Canon LP-E6NH", audio: "3.5mm mic input" },
  { names: /\b(?:canon\s+)?(?:eos\s*)?r6\s*(?:mark\s*)?(?:ii|2)?\b/i, label: "Canon EOS R6 / R6 II", mount: "Canon RF", sensor: "full frame", media: "dual SD (UHS-II)", battery: "Canon LP-E6NH", audio: "3.5mm mic input" },
  { names: /\bc70\b/i, label: "Canon C70", mount: "Canon RF", sensor: "Super 35 / APS-C", media: "dual SD", battery: "Canon BP-A series", audio: "2 mini-XLR inputs with phantom power" },
  { names: /\bkomodo(?:[\s-]*x)?\b/i, label: "RED Komodo", mount: "Canon RF", sensor: "Super 35 / APS-C", media: "Komodo 6K: CFast 2.0; Komodo-X: CFexpress Type B", battery: "Komodo 6K: Canon BP-9 series; Komodo-X: Micro V-mount (V-mount via plate)", audio: "3.5mm input; XLR via an expansion module" },
  { names: /\bv[\s-]*raptor\b/i, label: "RED V-Raptor", mount: "Canon RF", sensor: "full frame", media: "CFexpress Type B", battery: "Micro V-mount (V-mount via plate)", audio: "3.5mm input; XLR via expansion module" },
  { names: /\b(?:bmpcc|pocket\s+cinema(?:\s+camera)?)\s*6k\b/i, label: "Blackmagic Pocket Cinema Camera 6K", mount: "Canon EF", sensor: "Super 35 / APS-C", media: "CFast 2.0, SD (UHS-II) or a USB-C SSD", battery: "6K G2/Pro: Sony NP-F570 style L-series; original 6K: Canon LP-E6", audio: "mini-XLR input with phantom power and a 3.5mm input" },
  { names: /\b(?:bmpcc|pocket\s+cinema(?:\s+camera)?)\s*4k\b/i, label: "Blackmagic Pocket Cinema Camera 4K", mount: "Micro Four Thirds", sensor: "Micro Four Thirds", media: "CFast 2.0, SD or a USB-C SSD", battery: "Canon LP-E6", audio: "mini-XLR input with phantom power and a 3.5mm input" },
  { names: /\bgh[567]\b/i, label: "Panasonic GH5/GH6/GH7", mount: "Micro Four Thirds", sensor: "Micro Four Thirds", media: "SD (GH6/GH7 also CFexpress Type B)", battery: "Panasonic DMW-BLK22 / BLF19", audio: "3.5mm mic input; XLR via the DMW-XLR1 adapter" },
  { names: /\b(?:s1h|s5\s*(?:ii|iix|2)?)\b/i, label: "Panasonic S1H / S5 II", mount: "L-Mount", sensor: "full frame", media: "SD", battery: "Panasonic DMW-BLK22 / BLJ31", audio: "3.5mm mic input" },
];

const LENS_MOUNTS: { pattern: RegExp; mount: Mount }[] = [
  { pattern: /\b(?:e[\s-]?mount|sony\s+(?:fe|e)\b|\bG\s*Master\b|\bGM\b|\bFE\s+\d)/i, mount: "Sony E" },
  { pattern: /\brf[\s-]?(?:mount|\d)|\bcanon\s+rf\b/i, mount: "Canon RF" },
  { pattern: /\bef[\s-]?(?:mount|\d)|\bcanon\s+ef\b/i, mount: "Canon EF" },
  { pattern: /\bpl[\s-]?mount\b|\bcine\s+primes?\s+pl\b/i, mount: "PL" },
  { pattern: /\b(?:mft|m4\/3|micro\s+four\s+thirds)\b/i, mount: "Micro Four Thirds" },
  { pattern: /\bl[\s-]?mount\b/i, mount: "L-Mount" },
];

/** Lens mount onto body mount: native, adapter, or not possible (flange distance). */
export function mountCompatibility(lens: Mount, body: Mount): { fit: "native" | "adapter" | "no"; note: string } {
  if (lens === body) return { fit: "native", note: `${lens} lens on a ${body} body fits natively.` };
  const adapters: Record<string, string> = {
    "Canon EF>Sony E": "needs an EF-to-E adapter (e.g. Metabones or Sigma MC-11); autofocus works with most Canon/Sigma EF lenses",
    "Canon EF>Canon RF": "needs Canon's EF-EOS R adapter; full autofocus and aperture control",
    "Canon EF>Micro Four Thirds": "needs an EF-to-MFT adapter or speed booster",
    "Canon EF>L-Mount": "needs an EF-to-L adapter (e.g. Sigma MC-21)",
    "PL>Sony E": "needs a PL-to-E adapter; manual focus only",
    "PL>Canon EF": "needs a PL-to-EF adapter; manual focus only",
    "PL>Canon RF": "needs a PL-to-RF adapter; manual focus only",
    "PL>L-Mount": "needs a PL-to-L adapter; manual focus only",
    "PL>Micro Four Thirds": "needs a PL-to-MFT adapter; manual focus only",
    "L-Mount>Micro Four Thirds": "no common adapter; not a practical combination",
  };
  const note = adapters[`${lens}>${body}`];
  if (note) return { fit: note.startsWith("no common") ? "no" : "adapter", note: `${lens} lens on a ${body} body ${note}.` };
  return { fit: "no", note: `${lens} lenses cannot be mounted on a ${body} body (the lens sits too close to the sensor to adapt). Choose a ${body} lens instead.` };
}

const GIMBALS: { pattern: RegExp; label: string; payloadKg: number }[] = [
  { pattern: /\brs\s*4\s*pro\b/i, label: "DJI RS 4 Pro", payloadKg: 4.5 },
  { pattern: /\brs\s*3\s*pro\b/i, label: "DJI RS 3 Pro", payloadKg: 4.5 },
  { pattern: /\brs\s*4\s*mini\b/i, label: "DJI RS 4 Mini", payloadKg: 2 },
  { pattern: /\brs\s*3\s*mini\b/i, label: "DJI RS 3 Mini", payloadKg: 2 },
  { pattern: /\brs\s*4\b(?!\s*(?:pro|mini))/i, label: "DJI RS 4", payloadKg: 3 },
  { pattern: /\brs\s*3\b(?!\s*(?:pro|mini))/i, label: "DJI RS 3", payloadKg: 3 },
];

const TOPICS: { pattern: RegExp; fact: string }[] = [
  { pattern: /\bcfexpress|\bcf\s*express|\bsd\s*card|\bmemory\s*card|\bcards?\b|\bmedia\b|\bv90\b|\bcfast\b/i, fact: "Media: CFexpress Type A and Type B are physically different cards and are not interchangeable. CFast 2.0 is a third format. SD V90 cards are needed for the highest bitrates on SD-based cameras." },
  { pattern: /\bbatter(?:y|ies)\b|\bv[\s-]?mount\b|\bnp[\s-]?f|\bbp[\s-]?u\b|\bgold\s*mount\b|\bpower\b/i, fact: "Batteries: NP-FZ100 fits Sony mirrorless bodies (FX3, FX30, A7 series). BP-U fits Sony FX6. V-mount batteries power cinema bodies, monitors and many LED lights through a plate or the light's own V-mount. NP-F (L-series) batteries power small monitors and LED panels. Canon LP-E6NH fits Canon R5/R6." },
  { pattern: /\bxlr\b|\b3\.5\s*mm\b|\blav(?:alier)?s?\b|\bwireless\s+mics?\b|\bmic(?:rophone)?s?\b|\bshotgun\b|\bphantom\b|\bwireless\s+go\b|\bdji\s+mic\b|\baudio\b|\brecorder\b/i, fact: "Audio: XLR mics need an XLR input (FX6, C70, the FX3/FX30 XLR handle, or a recorder such as a Zoom). Condenser shotguns need 48V phantom power. Wireless lav kits (Rode Wireless GO, DJI Mic) connect to a camera's 3.5mm mic input with a TRS cable, or to phones by USB-C/Lightning." },
  { pattern: /\bbowens\b|\bsoftbox\b|\blantern\b|\bmodifier\b|\bdome\b|\bc[\s-]?stand\b|\blight\s*stand\b|\bbaby\s*pin\b|\baputure\b|\bamaran\b|\bnanlite\b|\bgodox\b/i, fact: "Lighting: most Aputure, Amaran, Godox and Nanlite COB lights use a Bowens mount, so Bowens softboxes, lanterns and domes fit them. Standard light stands and C-stands take the light's 5/8\" (baby pin) spigot. Check the listing's verified contents for which stands, modifiers and power the rental includes." },
  { pattern: /\bgimbal\b|\bronin\b|\brs\s*\d\b|\bpayload\b|\bstabili[sz]er\b/i, fact: "Gimbals: DJI tested payloads are RS 3 Mini / RS 4 Mini 2 kg, RS 3 / RS 4 3 kg, RS 3 Pro / RS 4 Pro 4.5 kg. A body with lens, cage, monitor and wireless adds up quickly; stay under the payload with balancing room." },
  { pattern: /\badapter\b|\bspeed\s*booster\b|\bmetabones\b|\bmc[\s-]?11\b/i, fact: "Adapters: EF lenses adapt to Sony E, Canon RF, L-Mount and MFT bodies. PL lenses adapt to mirrorless bodies with manual focus. Sony E and Canon RF lenses cannot be adapted to each other or to EF bodies." },
];

const APPROX_WEIGHT_KG: { pattern: RegExp; label: string; kg: number }[] = [
  { pattern: /\bfx3\b/i, label: "Sony FX3 body", kg: 0.72 },
  { pattern: /\bfx30\b/i, label: "Sony FX30 body", kg: 0.65 },
  { pattern: /\bfx6\b/i, label: "Sony FX6 body", kg: 0.89 },
  { pattern: /\b24[\s-]?70\b.*\bgm\s*ii\b|\bgm\s*ii\b.*\b24[\s-]?70\b/i, label: "Sony 24-70mm GM II", kg: 0.7 },
  { pattern: /\b24[\s-]?70\b/i, label: "a 24-70mm f/2.8 zoom", kg: 0.9 },
  { pattern: /\b70[\s-]?200\b/i, label: "a 70-200mm f/2.8 zoom", kg: 1.1 },
];

export function detectBodies(text: string): Body[] {
  return BODIES.filter((body) => body.names.test(text));
}

export function detectLensMount(text: string): Mount | null {
  return LENS_MOUNTS.find((entry) => entry.pattern.test(text))?.mount ?? null;
}

/** Grounded compatibility facts for the gear named in the conversation and booking. */
export function gearCompatibilityFacts(texts: string[], limit = 10): string[] {
  const all = texts.filter((text) => typeof text === "string").join(" \n ").slice(0, 8000);
  if (!all.trim()) return [];
  const facts: string[] = [];
  const bodies = detectBodies(all).filter((body, index, list) => list.findIndex((other) => other.label === body.label) === index);
  for (const body of bodies.slice(0, 4)) facts.push(`${body.label}: ${body.mount} mount, ${body.sensor} sensor. Media: ${body.media}. Battery: ${body.battery}. Audio: ${body.audio}.`);
  const lensMount = detectLensMount(all);
  if (lensMount) for (const body of bodies.slice(0, 3)) facts.push(mountCompatibility(lensMount, body.mount).note);
  for (const gimbal of GIMBALS.filter((g) => g.pattern.test(all)).slice(0, 2)) {
    const weights = APPROX_WEIGHT_KG.filter((w) => w.pattern.test(all));
    const unique = weights.filter((w, i) => !(w.label === "a 24-70mm f/2.8 zoom" && weights.some((o) => o.label === "Sony 24-70mm GM II")) && weights.findIndex((o) => o.label === w.label) === i);
    const total = Math.round(unique.reduce((sum, w) => sum + w.kg, 0) * 100) / 100;
    facts.push(`${gimbal.label}: tested payload ${gimbal.payloadKg} kg.${unique.length ? ` Approximate weight of ${unique.map((w) => w.label).join(" + ")}: ${total} kg, which ${total <= gimbal.payloadKg ? "is within" : "exceeds"} that payload before accessories.` : ""}`);
  }
  for (const topic of TOPICS) if (topic.pattern.test(all)) facts.push(topic.fact);
  return [...new Set(facts)].slice(0, limit);
}

// ---------------------------------------------------------------------------
// Basket kit check, compatible add-ons and preset shoot bundles.
// Pure and title-based so the cart can run it instantly; listing data always
// comes from the live catalogue passed in, never from this file.
// ---------------------------------------------------------------------------
export type GearRole = "body" | "lens" | "adapter" | "media" | "battery" | "audio" | "light" | "gimbal" | "other";
export type MediaFormat = "CFexpress Type A" | "CFexpress Type B" | "CFast" | "SD";

const PACK = /^\s*\d+\s*[x×]\s*/i;
const ACTION_CAM = /\bgo\s*pro\b|\bhero\s*\d+\b|\bosmo\s+action\b|\binsta360\b|\baction\s+cam/i;
const isPack = (title: string) => PACK.test(title);

export function gearRole(title: string): GearRole {
  const full = String(title ?? "");
  const head = full.split("|")[0];
  const role = classifyRole(head);
  return role === "other" && head !== full ? classifyRole(full) : role;
}

function classifyRole(t: string): GearRole {
  if (!detectBodies(t).length && !/\badapter/i.test(t) && /\blens(?:es)?\b/i.test(t) && /\b\d{1,3}(?:\s*[-–]\s*\d{1,3})?\s?mm\b/i.test(t) && !/\bfilters?\b|\bvnd\b/i.test(t.split("|")[0])) return "lens";
  if (/\bfilters?\b|\bvnd\b|\bsoftbox|\bsoft\s+box|\breflector\b|\bmodifier\b/i.test(t)) return "other";
  if (/\b(?:lens|mount)\s+adapters?\b|\b(?:PL|EF|RF|FE|E|L|MFT)[\s-]*(?:mount\s*)?to[\s-]*(?:PL|EF|RF|FE|E|L|MFT)\b[^|]*\badapter|\bmetabones\b|\bmc[\s-]?11\b|\bspeed\s*booster\b/i.test(t)) return "adapter";
  if (detectBodies(t).length) return "body";
  if (/\bmonitor\b|\batomos\b|\bhollyland\b|\bshoulder\s+rig\b/i.test(t)) return "other";
  if (/\bmic(?:rophone)?s?\b|\blav(?:alier)?s?\b|\brecorder\b|\bzoom\s+h\d\b|\bwireless\s+(?:pro|go)\b|\bshotgun\b|\bmke\s*\d+/i.test(t)) return "audio";
  if (/\b(?:digital\s+)?cinema\s+camera\b|\bbmpcc\s*\d|\bblackmagic\b[^|]*\bcamera\b/i.test(t)) return "body";
  if (/\bcf\s*express\b|\bsd\s*card\b|\bv90\b|\bmemory\s*card\b|\bcfast\b/i.test(t)) return "media";
  if (/\bbatter(?:y|ies)\b|\bnp[\s-]?fz100\b/i.test(t)) return "battery";
  if (/\bgimbal\b|\bronin\b/i.test(t)) return "gimbal";
  if (/\blens(?:es)?\b|\b\d{1,3}(?:\s*[-–]\s*\d{1,3})?\s?mm\b[^|]*\b[ft]\s?\/?\d/i.test(t)) return "lens";
  if (!/\bsmoke|\bhazer|\bfog|\bspeedlight|\bflash\b/i.test(t) && /\bvideo\s+light|\bstudio\s+light|\blight\s+panel|\btube\s+lights?\b|\bpavotube\b|\bforza\b|\bled\b[^|]*\blights?\b/i.test(t)) return "light";
  if (/\bcamera\b/i.test(t) && !/\btripod\b|\brig\b|\bcage\b/i.test(t.split("|")[0])) return "body";
  return "other";
}

/** Lens mount from a listing title, with conservative fallbacks for terse titles. */
export function lensMountOf(title: string): Mount | null {
  const t = String(title ?? "");
  return detectLensMount(t)
    ?? (/\bPL\b/.test(t) ? "PL" : /\bRF\b/.test(t) ? "Canon RF" : /\bEF\b/.test(t) ? "Canon EF" : /\bsony\b/i.test(t) ? "Sony E" : null);
}

const MOUNT_TOKEN: Record<string, Mount> = { pl: "PL", ef: "Canon EF", rf: "Canon RF", e: "Sony E", fe: "Sony E", l: "L-Mount", mft: "Micro Four Thirds" };
export function adapterPair(title: string): { from: Mount; to: Mount } | null {
  const t = String(title ?? "");
  const m = t.match(/\b(PL|EF|RF|FE|E|L|MFT)[\s-]*(?:mount\s*)?to[\s-]*(PL|EF|RF|FE|E|L|MFT)\b/i);
  if (m) return { from: MOUNT_TOKEN[m[1].toLowerCase()], to: MOUNT_TOKEN[m[2].toLowerCase()] };
  if (/\bmetabones\b|\bmc[\s-]?11\b/i.test(t)) return { from: "Canon EF", to: "Sony E" };
  if (/\bef[\s-]?eos\s*r\b/i.test(t)) return { from: "Canon EF", to: "Canon RF" };
  return null;
}

export function mediaFormatOf(title: string): MediaFormat | null {
  const t = String(title ?? "");
  if (/\bcf\s*express\b[^|]*?\btype\s*a\b/i.test(t)) return "CFexpress Type A";
  if (/\bcf\s*express\b[^|]*?\btype\s*b\b/i.test(t)) return "CFexpress Type B";
  if (/\bcfast\b/i.test(t)) return "CFast";
  if (/\bmicro\s*sd\b/i.test(t)) return null;
  if (/\bsd\b|\bsdxc\b|\bv90\b/i.test(t)) return "SD";
  return null;
}

const MEDIA_FORMATS: MediaFormat[] = ["CFexpress Type A", "CFexpress Type B", "CFast", "SD"];
export function acceptedMedia(media: string): MediaFormat[] {
  const allowed = media.split(";").filter((part) => !/^\s*not\b/i.test(part)).join(" ");
  return MEDIA_FORMATS.filter((format) => format === "SD" ? /\bSD\b/.test(allowed) : new RegExp(format.replace(/ /g, "\\s*"), "i").test(allowed));
}

const bodyIncludesLens = (title: string) => /\bkit\b|\b\d{2,3}(?:\s*[-–]\s*\d{2,3})?\s?mm\b|\bwith\s+lens/i.test(title);
const short = (title: string, n = 42) => { const t = String(title ?? "").split("|")[0].trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };
const mountShort: Record<Mount, string> = { "Sony E": "E", "Canon RF": "RF", "Canon EF": "EF", PL: "PL", "Micro Four Thirds": "MFT", "L-Mount": "L", "Nikon Z": "Z" };

export type CartCompatWarning = { level: "mismatch" | "tip"; dimension: "mount" | "adapter" | "media" | "lens"; text: string };

/**
 * Obvious basket mismatches a renter should see before checkout. "mismatch" means the
 * parts physically cannot work together; "tip" is a gentle reminder that never blocks.
 */
export function cartCompatibilityWarnings(items: { title: string }[]): CartCompatWarning[] {
  const rows = items.filter((item) => item && typeof item.title === "string").map((item) => ({ title: item.title, role: gearRole(item.title) }));
  const bodies = rows.filter((row) => row.role === "body").map((row) => ({ title: row.title, spec: detectBodies(row.title)[0] ?? null, action: ACTION_CAM.test(row.title) }));
  const known = bodies.filter((body) => body.spec);
  const adapters = rows.filter((row) => row.role === "adapter").map((row) => adapterPair(row.title)).filter(Boolean) as { from: Mount; to: Mount }[];
  const lenses = rows.filter((row) => row.role === "lens");
  const out: CartCompatWarning[] = [];
  const seen = new Set<string>();
  const push = (warning: CartCompatWarning) => { if (!seen.has(warning.text)) { seen.add(warning.text); out.push(warning); } };

  if (known.length) for (const lens of lenses) {
    const mount = lensMountOf(lens.title);
    if (!mount) continue;
    const fits = known.map((body) => ({ body, fit: mountCompatibility(mount, body.spec!.mount).fit }));
    if (fits.some((f) => f.fit === "native")) continue;
    const adaptable = fits.filter((f) => f.fit === "adapter");
    if (adaptable.length) {
      if (adaptable.some((f) => adapters.some((a) => a.from === mount && a.to === f.body.spec!.mount))) continue;
      const body = adaptable[0].body.spec!;
      push({ level: "tip", dimension: "adapter", text: `${short(lens.title)} is ${mount} mount. To use it on your ${body.label} you need ${mountShort[mount] === "PL" ? "a" : "an"} ${mountShort[mount]}-to-${mountShort[body.mount]} adapter. Add one unless your lens kit or your own bag already has it.` });
      continue;
    }
    const body = fits[0].body.spec!;
    push({ level: "mismatch", dimension: "mount", text: `${short(lens.title)} is ${mount} mount and cannot be mounted on your ${body.label} (${body.mount} mount), even with an adapter. Choose a ${body.mount} lens instead.` });
  }

  if (known.length) for (const card of rows.filter((row) => row.role === "media")) {
    const format = mediaFormatOf(card.title);
    if (!format) continue;
    if (known.some((body) => acceptedMedia(body.spec!.media).includes(format))) continue;
    const body = known[0].spec!;
    push({ level: "mismatch", dimension: "media", text: `${short(card.title)} is a ${format} card, which does not fit the ${body.label}. It takes ${acceptedMedia(body.media).join(" or ")}.` });
  }

  const needsLens = bodies.filter((body) => !body.action && !bodyIncludesLens(body.title));
  if (needsLens.length && !lenses.length && bodies.every((body) => !bodyIncludesLens(body.title) || body.action)) {
    const spec = needsLens.find((body) => body.spec)?.spec;
    push({ level: "tip", dimension: "lens", text: `No lens in your basket yet. Check what's included on your ${spec ? spec.label : short(needsLens[0].title, 32)} listing${spec ? `, or add a ${spec.mount} lens` : ""} if you aren't bringing your own.` });
  }
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === "mismatch" ? -1 : 1));
}

export type CatalogueCandidate = { _id: string; slug?: string; title: string; bookable?: boolean; marketingOnly?: boolean; displayOnly?: boolean; demandScore?: number; pricing?: unknown; minimumRentalDays?: number };

/** Only listings a renter can actually book right now. */
export function bookableCandidate(card: CatalogueCandidate | null | undefined): boolean {
  return !!card && card.bookable === true && card.marketingOnly !== true && card.displayOnly !== true && !!card.pricing && typeof card._id === "string";
}

const titleKey = (title: string) => String(title).toLowerCase().split("|")[0].replace(/[^a-z0-9]+/g, "");
function rankUnique<T extends CatalogueCandidate>(cards: T[]): T[] {
  const best = new Map<string, T>();
  for (const card of cards) {
    const key = titleKey(card.title);
    const prev = best.get(key);
    if (!prev || (card.demandScore ?? 0) > (prev.demandScore ?? 0)) best.set(key, card);
  }
  return [...best.values()].sort((a, b) => (b.demandScore ?? 0) - (a.demandScore ?? 0) || a.title.localeCompare(b.title));
}

export type AddOnSuggestion<T> = { card: T; role: GearRole; reason: string };
const WIRELESS_AUDIO = (title: string) => gearRole(title) === "audio" && /\bwireless\b|\bdji\s+mic\b|\blav/i.test(title) && !/\bjbl\b|\bhandheld\b/i.test(title);

/** Bookable add-ons that genuinely work with a camera body listing. Empty for non-bodies. */
export function compatibleAddOns<T extends CatalogueCandidate>(baseTitle: string, candidates: T[], limit = 8): AddOnSuggestion<T>[] {
  const body = gearRole(baseTitle) === "body" ? detectBodies(baseTitle)[0] : undefined;
  if (!body) return [];
  const pool = candidates.filter((card) => bookableCandidate(card) && titleKey(card.title) !== titleKey(baseTitle) && !isPack(card.title));
  const media = acceptedMedia(body.media);
  const battery = body.battery.match(/\b[A-Z]{2,3}-[A-Z0-9]+\b/)?.[0] ?? null;
  const pick = (filter: (card: T) => boolean, max: number, reason: (card: T) => string, role: GearRole) =>
    rankUnique(pool.filter(filter)).slice(0, max).map((card) => ({ card, role, reason: reason(card) }));
  const focal = (title: string) => (title.match(/\b(\d{1,3}(?:\s*[-–]\s*\d{1,3})?)\s?mm\b/i)?.[1] ?? title).replace(/\s|–/g, (ch) => ch === "–" ? "-" : "");
  const lenses = rankUnique(pool.filter((c) => gearRole(c.title) === "lens" && lensMountOf(c.title) === body.mount))
    .filter((card, index, list) => list.findIndex((other) => focal(other.title) === focal(card.title)) === index)
    .slice(0, 2).map((card) => ({ card, role: "lens" as GearRole, reason: `Native ${body.mount} mount` }));
  const out = [
    ...lenses,
    ...pick((c) => gearRole(c.title) === "media" && !!mediaFormatOf(c.title) && media.includes(mediaFormatOf(c.title)!), 2, (c) => `${mediaFormatOf(c.title)} fits the ${body.label}`, "media"),
    ...(battery ? pick((c) => gearRole(c.title) === "battery" && c.title.toUpperCase().replace(/\s+/g, "").includes(battery.replace(/-/g, "")) || gearRole(c.title) === "battery" && c.title.toUpperCase().includes(battery), 1, () => `Spare ${battery}`, "battery") : []),
    ...pick((c) => WIRELESS_AUDIO(c.title), 2, () => `Plugs into the ${body.label}'s mic input`, "audio"),
  ];
  return out.slice(0, limit);
}

export type ShootBundleId = "wedding-2cam" | "interview" | "run-and-gun-fx3" | "audio-podcast" | "ultimate-cinema" | "anamorphic-cinema";
type BundleSlot = { label: string; qty?: number; pack?: (title: string) => boolean; match: (title: string) => boolean };
const fx3 = (t: string) => gearRole(t) === "body" && /\bfx\s*3\b/i.test(t) && !isPack(t);
const sonyZoom = (range: RegExp) => (t: string) => gearRole(t) === "lens" && lensMountOf(t) === "Sony E" && range.test(t) && !isPack(t);
const z2470 = sonyZoom(/\b24\s*[-–]?\s*70(?!\d)/);
const z70200 = sonyZoom(/\b70\s*[-–]?\s*200(?!\d)/);
const lav = (t: string) => WIRELESS_AUDIO(t) && !isPack(t);
// BMPCC 6K Pro is the EF-mount body, so the PL-to-EF adapter fits it (the "6K Full Frame" bodies are L-mount).
const bmpccBody = (t: string) => gearRole(t) === "body" && /\bbmpcc\s*6k\s*pro\b/i.test(t) && !/\bfull\s+frame\b|\bpyxis\b|\bvespid\b|\bblazar\b|\bremus\b|\bzoom\b|\blens(?:es)?\b|\b\d{2,3}\s*-\s*\d{2,3}\s*mm\b/i.test(t) && !isPack(t);
const vespid = (t: string) => gearRole(t) === "lens" && /\bvespid\b/i.test(t) && !detectBodies(t).length;
const plToEf = (t: string) => gearRole(t) === "adapter" && adapterPair(t)?.from === "PL" && adapterPair(t)?.to === "Canon EF";
const nucleusPro = (t: string) => gearRole(t) === "body" && /\bbmpcc\s*6k\s*pro\b/i.test(t) && /\bnucleus\b/i.test(t) && !isPack(t);
const monitor = (t: string) => /\batomos\b|\bmonitor\s+recorder\b/i.test(t) && /\bninja\b|\bmonitor\b/i.test(t) && !/\btransmitter\b|\bwireless\b|\bstream/i.test(t) && !isPack(t);
const shoulderRig = (t: string) => /\bshoulder\s+rig\b/i.test(t) && !isPack(t);
const anamorphicSet = (t: string) => gearRole(t) === "lens" && /\banamorphic\b/i.test(t) && /\bblazar\b|\bremus\b/i.test(t);
const boomKit = (t: string) => gearRole(t) === "audio" && /\bboom\b|\bmke\s*600\b/i.test(t) && !/\bc[\s-]?stand\b|\bboom\s+arm\b/i.test(t) && !isPack(t);
export const SHOOT_BUNDLES: { id: ShootBundleId; name: string; blurb: string; slots: BundleSlot[] }[] = [
  { id: "wedding-2cam", name: "Wedding 2-Cam", blurb: "Two FX3 bodies, ceremony and candid zooms, wireless lavs for vows.", slots: [
    { label: "2 × Sony FX3", qty: 2, pack: (t) => /^\s*2\s*[x×]\s*sony\b/i.test(t) && /\bfx\s*3\b/i.test(t) && gearRole(t) === "body", match: fx3 },
    { label: "24-70mm f/2.8 zoom", match: z2470 },
    { label: "70-200mm telephoto", match: z70200 },
    { label: "Wireless lav mics", match: lav },
  ] },
  { id: "interview", name: "Interview Kit", blurb: "FX3, 24-70mm, wireless lavs and a key light for sit-downs.", slots: [
    { label: "Sony FX3", match: fx3 },
    { label: "24-70mm f/2.8 zoom", match: z2470 },
    { label: "Wireless lav mics", match: lav },
    { label: "Key light", match: (t) => gearRole(t) === "light" && !isPack(t) },
  ] },
  { id: "run-and-gun-fx3", name: "Cinema Set · BMPCC + Vespid", blurb: "BMPCC 6K cinema body with DZOFilm Vespid cine primes and the PL adapter they need.", slots: [
    { label: "BMPCC 6K cinema body", match: bmpccBody },
    { label: "DZOFilm Vespid cine primes", match: vespid },
    { label: "PL-to-EF lens adapter", match: plToEf },
  ] },
  { id: "audio-podcast", name: "Boom Mic & Lavs", blurb: "Sennheiser boom mic with boom pole and recorder, plus wireless lavs.", slots: [
    { label: "Boom mic, pole & recorder", match: boomKit },
    { label: "Wireless lav mics", match: lav },
  ] },
  { id: "ultimate-cinema", name: "Ultimate Cinematography Set", blurb: "BMPCC 6K Pro with follow focus, lens, cage, shoulder rig and monitor.", slots: [
    { label: "BMPCC 6K Pro + follow focus & lens", match: nucleusPro },
    { label: "Tilta shoulder rig", match: shoulderRig },
    { label: "Atomos monitor recorder", match: monitor },
  ] },
  { id: "anamorphic-cinema", name: "Anamorphic Cinema Set", blurb: "BMPCC 6K Pro with Blazar Remus 1.5x anamorphic primes and a PL-to-EF adapter.", slots: [
    { label: "BMPCC 6K cinema body", match: bmpccBody },
    { label: "Blazar Remus anamorphic primes", match: anamorphicSet },
    { label: "PL-to-EF lens adapter", match: plToEf },
  ] },
];

export type BundleSlotOptions<T> = { label: string; qty: number; options: T[][] };
/**
 * Ranked bookable choices for every slot of a preset. Each option is the set of
 * listings that fills the slot (a 2× pack, or two separate single listings).
 */
export function shootBundleOptions<T extends CatalogueCandidate>(id: ShootBundleId, candidates: T[]): BundleSlotOptions<T>[] {
  const bundle = SHOOT_BUNDLES.find((b) => b.id === id);
  if (!bundle) return [];
  const pool = candidates.filter(bookableCandidate);
  return bundle.slots.map((slot) => {
    const qty = slot.qty ?? 1;
    const packs = slot.pack ? rankUnique(pool.filter((c) => slot.pack!(c.title))).map((c) => [c]) : [];
    const singles = pool.filter((c) => slot.match(c.title)).sort((a, b) => (b.demandScore ?? 0) - (a.demandScore ?? 0) || a.title.localeCompare(b.title));
    const unique = qty === 1 ? rankUnique(singles).map((c) => [c]) : [];
    const groups: T[][] = [];
    if (qty > 1) for (let i = 0; i + qty <= singles.length && groups.length < 4; i += qty) groups.push(singles.slice(i, i + qty));
    return { label: slot.label, qty, options: [...packs, ...unique, ...groups] };
  });
}

/** First choice per slot, never reusing a listing across slots. */
export function resolveShootBundle<T extends CatalogueCandidate>(id: ShootBundleId, candidates: T[], isAvailable: (card: T) => boolean = () => true): { lines: { slot: string; card: T }[]; skipped: string[] } {
  const used = new Set<string>();
  const lines: { slot: string; card: T }[] = [];
  const skipped: string[] = [];
  for (const slot of shootBundleOptions(id, candidates)) {
    const choice = slot.options.find((set) => set.every((card) => !used.has(card._id) && isAvailable(card)));
    if (!choice) { skipped.push(slot.label); continue; }
    for (const card of choice) { used.add(card._id); lines.push({ slot: slot.label, card }); }
  }
  return { lines, skipped };
}
