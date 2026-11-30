export async function prepareNotificationSubscription(registration: ServiceWorkerRegistration, key: Uint8Array, isCurrent: () => boolean, replaceMismatched = false): Promise<PushSubscription | null | undefined> {
  const existing = await registration.pushManager.getSubscription();
  if (!isCurrent()) return undefined;
  const existingKey = existing?.options.applicationServerKey;
  if (existing && existingKey && Array.from(new Uint8Array(existingKey)).join() !== Array.from(key).join()) {
    if (!replaceMismatched) return null;
    const removed = await existing.unsubscribe();
    if (!isCurrent()) return undefined;
    if (!removed) throw new Error("Notifications could not reconnect. Reload to try again.");
    return null;
  }
  return existing;
}
