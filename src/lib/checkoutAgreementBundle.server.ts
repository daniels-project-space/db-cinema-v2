import { CURRENT_PRIVACY_NOTICE, CURRENT_PRIVACY_NOTICE_VERSION, PRIVACY_NOTICE_2026_11_28 } from "../../shared/currentPrivacyNotice";
import { LEGAL_ARCHIVE, LEGAL_DOCS, type LegalDoc } from "../../shared/legalDocuments";
import { LEGAL_VERSION } from "./legal";
import { resolveCheckoutAgreementBundle } from "./checkoutAgreementBundles";

export function resolveVersionedCheckoutDocument(kind: string, version: string): LegalDoc | null {
  if (kind === "privacy") {
    if (version === CURRENT_PRIVACY_NOTICE_VERSION) return CURRENT_PRIVACY_NOTICE;
    if (version === "2026-11-28") return PRIVACY_NOTICE_2026_11_28;
  }
  if (version === LEGAL_VERSION) return LEGAL_DOCS[kind] ?? null;
  return LEGAL_ARCHIVE[version]?.[kind] ?? null;
}

export function loadCheckoutAgreementBundle(groupId: string, serializedDocuments: string) {
  return resolveCheckoutAgreementBundle(groupId, serializedDocuments, resolveVersionedCheckoutDocument);
}
