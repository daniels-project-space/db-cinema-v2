let tail: Promise<void> = Promise.resolve();

export function reserveNotificationOperation() {
  const previous = tail;
  let release: () => void = () => {};
  const finished = new Promise<void>(resolve => { release = resolve; });
  tail = previous.then(() => finished, () => finished);
  return { previous, release };
}

export async function runNotificationOperation(operation: () => Promise<void>) {
  const reservation = reserveNotificationOperation();
  try { await reservation.previous; await operation(); } finally { reservation.release(); }
}
