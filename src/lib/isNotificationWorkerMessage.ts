/** A window or another worker must not be able to navigate the admin workspace. */
export function isNotificationWorkerMessage(source: MessageEventSource | null, controller: ServiceWorker | null | undefined) {
  return !!controller && source === controller;
}
