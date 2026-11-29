import { assertLegacyBasketUnchanged, runLegacyFencedBasketOperation, type LegacyBasketState } from "./guestBasketLegacyFence";

type Snapshot = { items: { key: string; listingId: string; start: string; end: string; pickupTime?: string; returnTime?: string; offerType?: string }[]; promo: string | null; membership: null };
type Session = { capability: string; baseline: LegacyBasketState; bootstrap: Snapshot; requestId: string };
const sessionKey = "dbc_guest_basket_v2_session";

export function existingVersionedBasketCapability(storage: Pick<Storage, "getItem">): string {
  let saved: unknown;
  try { saved = JSON.parse(storage.getItem(sessionKey) ?? "null"); } catch { throw Error("Your basket session needs review."); }
  if (!saved || typeof saved !== "object" || typeof (saved as {capability?:unknown}).capability !== "string" || !(saved as {capability:string}).capability) throw Error("Your basket session needs review.");
  return (saved as {capability:string}).capability;
}

export async function ensureVersionedBasketSession(storage: Storage, locks: LockManager | undefined, bootstrap: Snapshot, expectedBaseline: LegacyBasketState): Promise<string> {
  if (!locks || !globalThis.crypto?.randomUUID) throw Error("This browser cannot safely synchronize your basket. Your saved basket is unchanged.");
  return locks.request("dbc-guest-basket-v2-bootstrap", async () => {
    async function request(body: Record<string, unknown>) {
      const response = await fetch("/api/basket-v2", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
      if (!response.ok) throw Error("Your basket could not be safely synchronized.");
      return response.json();
    }
    let saved: Session | null;
    try { saved = JSON.parse(storage.getItem(sessionKey) ?? "null"); }
    catch { throw Error("Your basket session needs review. Your saved basket is unchanged."); }
    if (saved && (typeof saved.capability !== "string" || !saved.capability || typeof saved.requestId !== "string" || !saved.baseline || !saved.bootstrap)) throw Error("Your basket session needs review. Your saved basket is unchanged.");
    if (!saved) {
      const baseline = expectedBaseline;
      assertLegacyBasketUnchanged(storage, baseline);
      const issued = await runLegacyFencedBasketOperation(storage, baseline, () => request({ type: "issue" }));
      if (!issued || typeof issued.capability !== "string" || !issued.capability || issued.revision !== 0) throw Error("Your basket could not be safely synchronized.");
      saved = { capability: issued.capability, baseline, bootstrap, requestId: crypto.randomUUID() };
      storage.setItem(sessionKey, JSON.stringify(saved));
    }
    const current = await request({ type: "read", capability: saved.capability });
    if (!current || !Number.isSafeInteger(current.revision) || current.revision < 0) throw Error("Your basket could not be safely synchronized.");
    if (current.revision === 0) {
      await runLegacyFencedBasketOperation(storage, saved.baseline, () => request({ type: "execute", capability: saved!.capability, expectedRevision: 0, requestId: saved!.requestId, command: { type: "bootstrap", snapshot: saved!.bootstrap } }));
    }
    return saved.capability;
  });
}
