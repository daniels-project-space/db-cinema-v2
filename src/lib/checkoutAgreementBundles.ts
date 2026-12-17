export const CHECKOUT_AGREEMENT_GROUPS = [
  { id: "rental", title: "Rental terms", summary: "Rental conditions and agreement", kinds: ["terms", "rental-agreement"] },
  { id: "cancellation", title: "Cancellation & refunds", summary: "Refund options and timelines", kinds: ["cancellation"] },
  { id: "equipment", title: "Saved card & return claims", summary: "Saved-card and evidenced return-claim terms", kinds: ["rental-terms", "insurance", "deposit-agreement"] },
  { id: "account", title: "Privacy & account terms", summary: "Privacy, account credit and referral terms", kinds: ["privacy", "credit-funding", "referrals"] },
] as const;

export type CheckoutAgreementGroup = (typeof CHECKOUT_AGREEMENT_GROUPS)[number];
export type CheckoutAgreementVersion = { kind: string; version: string };

export function checkoutAgreementBundleHref(groupId: string, documents: readonly CheckoutAgreementVersion[]): string | null {
  const group = CHECKOUT_AGREEMENT_GROUPS.find(candidate => candidate.id === groupId);
  if (!group || documents.length !== group.kinds.length) return null;
  const byKind = new Map(documents.map(document => [document.kind, document]));
  if (byKind.size !== documents.length) return null;
  const ordered = group.kinds.map(kind => byKind.get(kind));
  if (ordered.some(document => !document || !/^[a-z0-9][a-z0-9.-]*$/i.test(document.version))) return null;
  const encoded = ordered.map(document => `${document!.kind}@${document!.version}`).join(",");
  const query = new URLSearchParams({ group: group.id, documents: encoded });
  return `/legal/checkout?${query.toString()}`;
}

export function resolveCheckoutAgreementBundle<T>(
  groupId: string,
  serializedDocuments: string,
  resolveDocument: (kind: string, version: string) => T | null | undefined,
): { group: CheckoutAgreementGroup; documents: Array<CheckoutAgreementVersion & { document: T }> } | null {
  const group = CHECKOUT_AGREEMENT_GROUPS.find(candidate => candidate.id === groupId);
  if (!group || !serializedDocuments) return null;
  const entries = serializedDocuments.split(",");
  if (entries.length !== group.kinds.length) return null;

  const documents: Array<CheckoutAgreementVersion & { document: T }> = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const separator = entry.lastIndexOf("@");
    if (separator <= 0) return null;
    const kind = entry.slice(0, separator);
    const version = entry.slice(separator + 1);
    if (kind !== group.kinds[index] || !/^[a-z0-9][a-z0-9.-]*$/i.test(version)) return null;
    const document = resolveDocument(kind, version);
    if (!document) return null;
    documents.push({ kind, version, document });
  }
  return { group, documents };
}
