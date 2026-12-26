/**
 * Monotonic guard for async reads that write React state. Each begin() supersedes
 * every earlier request, so a slow, stale response can never overwrite a fresher one.
 */
export type RequestSequence = {
  begin(): number;
  isCurrent(request: number): boolean;
  invalidate(): void;
};

export function createRequestSequence(): RequestSequence {
  let latest = 0;
  return {
    begin: () => ++latest,
    isCurrent: request => request === latest,
    invalidate: () => { latest++; },
  };
}
