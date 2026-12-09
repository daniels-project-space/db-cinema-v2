/** Normalise known equipment model spacing before tokenisation or catalogue lookup.
 * Keep model numbers whole: FX3 is never an alias for FX30.
 */
export function normalizeEquipmentName(value: string): string {
  return String(value ?? "").replace(/ø/gi, "o").normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[×✕]/g, "x")
    .replace(/\ba7[\s-]*([345])\b/g, (_, generation: string) => `a7${({3:"iii",4:"iv",5:"v"} as Record<string,string>)[generation]}`)
    .replace(/\b(fx|fs|a|rs|rsc|gh|bmpcc|pxw|eos|c|r|z)[\s-]+(?!\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b)(\d+[a-z]*)\b/g, "$1$2")
    .replace(/\b([a-z]+\d+[a-z]*)\s+(iii|ii|iv|vii|vi|v)\b/g, "$1$2");
}

export function equipmentModelTokens(value: string): string[] {
  const withoutPostcodes = String(value ?? "").replace(/\b(?:GIR\s*0AA|[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/gi, " ");
  return normalizeEquipmentName(withoutPostcodes).match(/\b[a-z]+\d+[a-z0-9]*\b/g)?.filter(token => !/^[ft]\d/.test(token)) ?? [];
}

export function explicitEquipmentQuantityNearModel(text: string, model: string, countArticles = true): number | undefined {
  const modelPattern = model.replace(/([a-z])(?=\d)/g, "$1[\\s-]*");
  const countWords = "one|two|three|four|five|six|seven|eight|nine|ten";
  const expression = new RegExp(`\\b(\\d{1,2}|${countWords}${countArticles ? "|a|an" : ""})\\s*(?:[x×]\\s*)?(?<bridge>(?:[a-z][a-z0-9-]*\\s+){0,2})${modelPattern}(?:s)?\\b`, "gi");
  for (let match = expression.exec(text); match; match = expression.exec(text)) {
    const prefix = text.slice(0, match.index);
    if (/(?:[£$€]|\b(?:gbp|usd|eur))\s*$/i.test(prefix) ||
        /\b(?:pounds?|pence|dollars?|euros?|gbp|usd|eur|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|seconds?|minutes?|hours?|days?|nights?|weeks?|months?|years?|people|persons?|renters?|crew)\b/i.test(match.groups?.bridge ?? "")) {
      expression.lastIndex = match.index + match[1].length;
      continue;
    }
    const value = String(match[1]).toLowerCase();
    const words = ["one","two","three","four","five","six","seven","eight","nine","ten"];
    const quantity = value === "a" || value === "an" ? 1 : /^\d+$/.test(value) ? Number(value) : words.indexOf(value) + 1;
    if (Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 100) return quantity;
  }
  return undefined;
}

export function relativeEquipmentQuantity(text: string): number | undefined {
  const match = text.trim().match(/^(?:actually[, ]+)?(?:please\s+)?(?:make\s+(?:it|that)|i\s+(?:want|need))\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s+(?:cameras?|bodies|lenses|lens|units?|items?))?(?:\s+please)?[.!]?$/i);
  if (!match) return undefined;
  const words = ["one","two","three","four","five","six","seven","eight","nine","ten"];
  const value = match[1].toLowerCase();
  const quantity = /^\d+$/.test(value) ? Number(value) : words.indexOf(value) + 1;
  return quantity >= 1 && quantity <= 100 ? quantity : undefined;
}

export function explicitCategoryQuantities(text: string): Partial<Record<"camera" | "lens", number>> {
  const count = "(?:\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)";
  const category = "(?:camera\\s+bodies|cameras?|bodies|lenses|lens)";
  const match = text.trim().match(new RegExp(`^(?:actually[, ]+)?(?:please\\s+)?(?:make\\s+(?:it|that)\\s+|i\\s+(?:want|need)\\s+)?(${count})\\s+(${category})(?:\\s+(?:and|,)\\s+(${count})\\s+(${category}))?(?:\\s*,?\\s*please)?[.!]?$`, "i"));
  if (!match) return {};
  const result: Partial<Record<"camera" | "lens", number>> = {};
  const words = ["one","two","three","four","five","six","seven","eight","nine","ten"];
  for (const [value, name] of [[match[1], match[2]], [match[3], match[4]]]) {
    if (!value || !name) continue;
    const key = /^lens/i.test(name) ? "lens" : "camera";
    const quantity = /^\d+$/.test(value) ? Number(value) : words.indexOf(value.toLowerCase()) + 1;
    if (quantity < 1 || quantity > 100 || result[key] !== undefined) return {};
    result[key] = quantity;
  }
  return result;
}

export function normalizeEquipmentQuantityAnswers<T extends { role?: string; content?: unknown }>(messages: T[]): T[] {
  return messages.map((message, index) => {
    const previous = messages[index - 1];
    if (message.role !== "user" || previous?.role !== "assistant") return message;
    const question = String(previous.content ?? "").trim().match(/(?:^|[.!?,]\s+)how many\s+(camera\s+bodies|cameras?|bodies|lenses|units?|items?)(?:\s+(?:do you (?:need|want)|would you like|are you looking for|will you need))?(?:\s+for\s+(?:your|the)\s+(?:rental|shoot|booking|production|project))?\s*\?$/i);
    const answer = String(message.content ?? "").trim().match(/^(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s*,?\s*please)?[.!]?$/i);
    if (!question || !answer) return message;
    return { ...message, content: `make it ${answer[1]} ${question[1].replace(/^camera\s+bodies$/i, "bodies")}` };
  });
}

export const EQUIPMENT_QUOTE_QUESTIONS = {
  camera: "How many cameras would you like?",
  lens: "How many lenses would you like?",
  items: "How many items would you like?",
  duration: "What pickup and return dates should I check?",
} as const;
export type EquipmentQuoteField = keyof typeof EQUIPMENT_QUOTE_QUESTIONS;

export function unresolvedEquipmentQuoteFields(messages: { role?: string; content?: unknown }[]) {
  const unresolved = new Set<EquipmentQuoteField>();
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const answer = String(message.content ?? "").trim();
    const previous = messages[index - 1];
    const question = previous?.role === "assistant" ? String(previous.content ?? "") : "";
    if (/^(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s*,?\s*please)?[.!]?$/i.test(answer) &&
        /\bhow many\s+(?:camera\s+bodies|cameras?|bodies|lenses|units?|items?)\b/i.test(question) &&
        (/\bhow many\s+(?:days?|nights?|weeks?|months?|camera\s+bodies|cameras?|bodies|lenses|units?|items?)\b/i.test(question.replace(/\bhow many\s+(?:camera\s+bodies|cameras?|bodies|lenses|units?|items?)\b/i, "")) ||
         /\bhow many\s+(?:camera\s+bodies|cameras?|bodies|lenses|units?|items?)(?:\s+(?:and|or)\s+|\s*,\s*(?:(?:and|or)\s+)?)(?:camera\s+bodies|cameras?|bodies|lenses|units?|items?)\b/i.test(question))) {
      if (/\b(?:cameras?|bodies)\b/i.test(question)) unresolved.add("camera");
      if (/\blenses\b/i.test(question)) unresolved.add("lens");
      if (/\bhow many\s+(?:days?|nights?|weeks?|months?)\b/i.test(question)) unresolved.add("duration");
      if (!/\b(?:cameras?|bodies|lenses)\b/i.test(question)) unresolved.add("items");
    } else {
      const quantities = explicitCategoryQuantities(answer);
      if (quantities.camera !== undefined) { unresolved.delete("camera"); unresolved.delete("items"); }
      if (quantities.lens !== undefined) { unresolved.delete("lens"); unresolved.delete("items"); }
      if (/\b(?:units?|items?)[.!]?$/i.test(answer) && relativeEquipmentQuantity(answer) !== undefined) unresolved.delete("items");
      const explicitDates = answer.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b)/gi) ?? [];
      if (!/\b(?:not|no|never|isn't|is not|wrong|incorrect)\b/i.test(answer) &&
          (/\b(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:days?|nights?|weeks?|months?)\b/i.test(answer) ||
           explicitDates.length >= 2 || (explicitDates.length === 1 && /\bpickup\b/i.test(answer) && /\breturn\b/i.test(answer)))) unresolved.delete("duration");
    }
  }
  return unresolved;
}

/** Explicit model identities are constraints, not partial substring scores. */
export function equipmentModelsMatch(query: string, title: string): boolean {
  const identity = title.replace(/\((?:like|such as|similar to|comparable to|vs\.?|alternative to)[^)]*\)/gi, " ");
  const tokens = new Set(normalizeEquipmentName(identity).match(/[a-z0-9]+/g) ?? []);
  return equipmentModelTokens(query).every(model => tokens.has(model));
}

/** Remove advertising comparisons without hiding a package's real contents. */
export function equipmentOfferLabel(title: string): string {
  const clean = title.replace(/\(\s*(?:same sensor(?: as)?|like|such as|similar to|comparable to|vs\.?|alternative to)\b[^)]*(?:\)|$)/gi, " ")
    .replace(/\b(FX|FS|RS|GH|BMPCC)[\s-]+(\d+[a-z]*)\b/gi, "$1$2")
    .replace(/\s+/g, " ").replace(/[\s,+|]+$/, "").trim();
  const head = clean.match(/^(Sony|Canon|Nikon|Panasonic|Blackmagic)\s+([a-z]+\d+[a-z0-9]*(?:\s+(?:iii|ii|iv|vii|vi|v))?)\b/i);
  if (head && /\b(?:camera|mirrorless|body)\b/i.test(clean)) {
    const escaped = head[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const remainder = clean.slice(head[0].length).replace(new RegExp(escaped,"gi"), "")
      .replace(/\b(?:cinema|camera|full|frame|mirrorless|digital|body|4k|6k|8k)\b/gi, "").replace(/[\s,()–—-]/g, "");
    if (!remainder) return `${head[0]} camera body`;
  }
  return clean;
}

/**
 * A short, customer-facing name for the product they asked for. Listing titles
 * can include bundle extras; those belong on the quoted line, not in the
 * requested-item summary.
 */
export function equipmentRequestLabel(title: string, itemType: string): string {
  if (itemType === "camera-body" || itemType === "camera") {
    const clean = String(title ?? "").replace(/\s+/g, " ").trim();
    // Keep the quoted listing's real contents visible. This helper is used for
    // the customer-facing offer line, so shortening an FX3 body kit to "camera
    // body" would hide the cage/media bundle the customer is actually renting.
    const hasPackageContents = /\b(?:kit|set|bundle|package|cage|cfexpress|xqd|sd(?:xc|hc)?|cards?|media|lens|gimbal|tripod|monitor|microphones?|mics?|audio|rig|v-?mount|batter(?:y|ies)|charger|handle)\b|\b\d{2,4}\s*(?:gb|tb)\b/i.test(clean);
    if (hasPackageContents) return equipmentOfferLabel(clean);
    const brand = clean.match(/\b(Sony|Canon|Nikon|Panasonic|Blackmagic)\b/i);
    if (brand) {
      const afterBrand = clean.slice((brand.index ?? 0) + brand[0].length, (brand.index ?? 0) + brand[0].length + 48);
      const model = afterBrand.match(/^\s*((?:EOS\s+)?[A-Za-z]{1,6}\s*-?\s*\d+[A-Za-z0-9]*(?:\s+(?:VII|VI|IV|III|II|V))?)/i)?.[1];
      if (model) return equipmentOfferLabel(`${brand[1]} ${model} camera body`);
    }
  }
  return equipmentOfferLabel(title);
}

/** Keep the requested camera identity separate from the listing's bundled title. */
export function equipmentRequestDisplayLabel(request: string, listingTitle: string, itemType: string): string {
  if (itemType !== "camera-body") return equipmentRequestLabel(listingTitle, itemType);
  const requested = String(request ?? "").replace(/\s+/g, " ").trim();
  const requestedModels = equipmentModelTokens(requested);
  const offeredModels = equipmentModelTokens(listingTitle);
  if (requestedModels.length !== 1 || !offeredModels.includes(requestedModels[0])) {
    return equipmentRequestLabel(listingTitle, itemType);
  }

  const brand = requested.match(/\b(Sony|Canon|Nikon|Panasonic|Blackmagic)\b/i)?.[1] ??
    listingTitle.match(/\b(Sony|Canon|Nikon|Panasonic|Blackmagic)\b/i)?.[1];
  const titleWords = String(listingTitle ?? "").match(/[A-Za-z0-9]+/g) ?? [];
  let displayModel = "";
  for (let start = 0; start < titleWords.length && !displayModel; start++) {
    for (let width = 1; width <= 3 && start + width <= titleWords.length; width++) {
      const candidate = titleWords.slice(start, start + width).join(" ");
      if (equipmentModelTokens(candidate).includes(requestedModels[0])) {
        displayModel = candidate;
        break;
      }
    }
  }
  displayModel ||= requestedModels[0].toUpperCase();
  if (brand) displayModel = displayModel.replace(new RegExp(`^${brand}\\s+`, "i"), "");
  return equipmentOfferLabel(`${brand ? `${brand} ` : ""}${displayModel} camera body`);
}

/** Read a leading equipment count, never a focal range or model generation. */
export function equipmentRequest(value: string): { subject: string; quantity: number; explicit: boolean } {
  const words = ["one","two","three","four","five","six","seven","eight","nine","ten"];
  const match = value.match(/^\s*(?:(\d{1,2})(?:\s*[x×]\s*|\s+)|(one|two|three|four|five|six|seven|eight|nine|ten)\s+)/i);
  return { subject: (match ? value.slice(match[0].length) : value).replace(/^complete\s+/i, "").trim(),
    quantity: match ? Number(match[1] ?? words.indexOf(match[2].toLowerCase()) + 1) : 1, explicit: !!match };
}
