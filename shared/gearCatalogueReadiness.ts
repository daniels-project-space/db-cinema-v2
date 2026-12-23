/** The reveal can show either the main results or their actionable retry state. */
export function catalogueRevealReady(results: unknown[] | undefined, unavailable: boolean) {
  return results !== undefined || unavailable;
}
