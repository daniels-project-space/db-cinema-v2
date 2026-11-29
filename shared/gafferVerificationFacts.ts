const verificationCheckLabels = {
  identity: "Photo ID",
  selfie: "Selfie and face match",
  address: "Proof of address",
} as const;

const verificationCheckStateLabels: Record<string, string> = {
  approved: "passed",
  waiting: "waiting for documents",
  processing: "processing",
  requires_input: "needs new input",
  review: "under review",
  rejected: "not approved",
};

export function requestedPersonalDocumentCheck(value: unknown): "identity" | "address" | null {
  const text = String(value ?? "");
  if (!/\b(?:my|our)\b/i.test(text) || !/\b(?:pass(?:ed)?|approv(?:ed|al)|verif(?:ied|ication)|accept(?:ed)?|complete(?:d)?|review(?:ed)?|receiv(?:e|ed)|upload(?:ed)?)\b/i.test(text)) return null;
  if (/\bproof\s+of\s+address\b/i.test(text)) return null;
  const identity = /\b(?:passport|driv(?:ing|er['’]?s?)\s+licen[cs]e|id)\b/i.test(text);
  const address = /\b(?:utility\s+bill|bank\s+statement|address)\b/i.test(text);
  if (address && /\b(?:delivery|deliver|courier|shipping)\b/i.test(text) && !/\b(?:verification|verify|verified|document)\b/i.test(text)) return null;
  return identity === address ? null : identity ? "identity" : "address";
}

export function personalDocumentCheckReply(kind: "identity" | "address", checks: unknown, source: unknown): string {
  const facts = gafferVerificationCheckFacts(checks, source);
  const label = kind === "identity" ? "Photo ID" : "Proof of address";
  const detail = facts?.summary.match(new RegExp(`${label}: ([^;.]+)`))?.[1];
  const recorded = detail && detail !== "status unclear" ? `The last recorded Didit ${label.toLowerCase()} check is ${detail}. ` : "I can't confirm the current check result from this rental record. ";
  return `${recorded}The record doesn't identify the specific document, so I can't confirm whether that particular file was received or approved. Please check your verification page or ask the team to check.`;
}

export function gafferVerificationCheckFacts(checks: unknown, source: unknown): { summary: string; incomplete: boolean } | null {
  if (source === "manual") return null;
  if (source !== "didit" && source !== "reused_didit") return null;
  if (!checks || typeof checks !== "object" || Array.isArray(checks)) {
    return { summary: "Required Didit document-check results are not available in this rental record.", incomplete: true };
  }
  const record = checks as Record<string, unknown>;
  const details = (Object.keys(verificationCheckLabels) as (keyof typeof verificationCheckLabels)[]).map((key) => {
    const value = typeof record[key] === "string" ? record[key].toLowerCase() : "";
    const state = verificationCheckStateLabels[value] ?? "status unclear";
    return { text: `${verificationCheckLabels[key]}: ${state}`, approved: value === "approved" };
  });
  return {
    summary: `Didit document checks: ${details.map((detail) => detail.text).join("; ")}.`,
    incomplete: details.some((detail) => !detail.approved),
  };
}
