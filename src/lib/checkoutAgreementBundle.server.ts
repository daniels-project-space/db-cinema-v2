import { resolveCheckoutAgreementBundle } from "./checkoutAgreementBundles";
import { resolveVersionedCheckoutDocument } from "./legalDocumentResolve";

export { resolveVersionedCheckoutDocument } from "./legalDocumentResolve";

export function loadCheckoutAgreementBundle(groupId: string, serializedDocuments: string) {
  return resolveCheckoutAgreementBundle(groupId, serializedDocuments, resolveVersionedCheckoutDocument);
}
