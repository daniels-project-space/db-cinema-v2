import { LEGAL_VERSION } from "@/lib/legal";
import { LEGAL_ARCHIVE, LEGAL_DOCS, type LegalDoc } from "../../shared/legalDocuments";
import { CURRENT_PRIVACY_NOTICE, CURRENT_PRIVACY_NOTICE_VERSION, PREVIOUS_PRIVACY_NOTICE_VERSION, PRIVACY_NOTICE_2026_12_13, PRIVACY_NOTICE_2026_11_28 } from "../../shared/currentPrivacyNotice";

export function resolveVersionedCheckoutDocument(kind: string, version: string): LegalDoc | null {
  if (kind === "privacy") {
    if (version === CURRENT_PRIVACY_NOTICE_VERSION) return CURRENT_PRIVACY_NOTICE;
    if (version === "2026-11-28") return PRIVACY_NOTICE_2026_11_28;
    if (version === PREVIOUS_PRIVACY_NOTICE_VERSION) return PRIVACY_NOTICE_2026_12_13;
  }
  if (version === LEGAL_VERSION) return LEGAL_DOCS[kind] ?? null;
  return LEGAL_ARCHIVE[version]?.[kind] ?? null;
}
