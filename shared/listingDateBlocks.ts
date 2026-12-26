/** Hygglo publishes a per-listing "RENTED" marker for dates on which that one
 * Hygglo listing was booked. It describes one listing, not the physical pool:
 * a multi-unit or shared-stock listing can still have free units on that day.
 * Availability is therefore decided by physical stock capacity and active
 * reservations. Every other entry in unavailableDates stays an explicit block. */
export function isHyggloRentedMarker(entry: unknown): boolean {
  if (typeof entry !== "string" || !entry.startsWith("{")) return false;
  try {
    const value = JSON.parse(entry);
    return !!value && typeof value === "object" && !Array.isArray(value) &&
      typeof value.type === "string" && value.type.toUpperCase() === "RENTED";
  } catch {
    return false;
  }
}

/** Entries that remain authoritative day blocks. */
export function explicitUnavailableDates(raw: unknown): string[] {
  if (!Array.isArray(raw)) return raw as string[];
  return raw.filter(entry => !isHyggloRentedMarker(entry));
}
