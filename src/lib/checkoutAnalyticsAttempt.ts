import { CHECKOUT_ATTEMPT_PREFIX, isCheckoutAttemptId } from "../../shared/analyticsTraffic";

type AttemptStorage = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">>;
const KEY = "dbc_checkout_analytics_attempt_v1";
const TTL = 24 * 60 * 60 * 1000;

export function clearCheckoutAnalyticsAttempt(storage: AttemptStorage | null) {
  try { storage?.removeItem?.(KEY); } catch { /* Optional browser storage. */ }
}

/** Separate from basket recovery, agreement consent and financial idempotency. */
export function claimCheckoutAnalyticsAttempt(storage: AttemptStorage | null, scope: string, locks?: LockManager, now = Date.now()) {
  const createId = () => CHECKOUT_ATTEMPT_PREFIX + crypto.randomUUID();
  let saved: { id?: unknown; scope?: unknown; createdAt?: unknown } | null = null;
  try { saved = JSON.parse(storage?.getItem(KEY) ?? "null"); } catch { /* Optional browser storage. */ }
  const previous = typeof saved?.id === "string" && isCheckoutAttemptId(saved.id) &&
    typeof saved.createdAt === "number" && Number.isSafeInteger(saved.createdAt) &&
    saved.createdAt <= now && now - saved.createdAt < TTL && saved.scope === scope
    ? { id: saved.id, createdAt: saved.createdAt }
    : null;
  let stopped = false;
  let unlock!: () => void;
  const held = new Promise<void>(resolve => { unlock = resolve; });
  const release = () => { stopped = true; unlock(); };

  const id = new Promise<string | null>(resolve => {
    if (!locks) {
      // Some browsers disable Web Locks. A fresh ID keeps cloned tabs apart.
      resolve(createId());
      return;
    }

    const request = (candidate: NonNullable<typeof previous>, fresh: boolean): void => {
      void locks.request(candidate.id, { ifAvailable: true }, lock => {
        if (stopped) { resolve(null); return; }
        if (!lock) {
          if (fresh) resolve(createId());
          else request({ id: createId(), createdAt: now }, true);
          return;
        }
        try { storage?.setItem(KEY, JSON.stringify({ ...candidate, scope })); } catch { /* Optional browser storage. */ }
        resolve(candidate.id);
        return held;
      }).catch(() => resolve(stopped ? null : createId()));
    };
    request(previous ?? { id: createId(), createdAt: now }, previous === null);
  });
  return { id, release };
}
