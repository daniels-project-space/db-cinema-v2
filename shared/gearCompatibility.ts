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
