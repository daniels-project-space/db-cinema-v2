export const WEEKEND_CAP_PENCE = 10_000;

function validPence(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= WEEKEND_CAP_PENCE;
}

export function weekendCapRemainingPence(booking: any): number | null {
  return validPence(booking?.weekendCapUsedPence) ? WEEKEND_CAP_PENCE - booking.weekendCapUsedPence : null;
}

export function weekendCapAfterSaving(booking: any, benefitKind: string | undefined, savingPence: number): number | null {
  if (!Number.isSafeInteger(savingPence) || savingPence < 0) throw Error("The weekend benefit needs review.");
  const remaining = weekendCapRemainingPence(booking);
  if (benefitKind !== "weekend" || savingPence === 0) return remaining === null ? null : booking.weekendCapUsedPence;
  if (remaining === null || savingPence > remaining) throw Error("The weekend benefit needs review before this change.");
  return booking.weekendCapUsedPence + savingPence;
}

export function weekendCapAtCheckout(benefitKind: string | undefined, saving: number | undefined): number {
  if (benefitKind === "weekend" && saving === undefined) throw Error("The weekend benefit needs review.");
  const amount = benefitKind === "weekend" ? saving! : 0;
  const pence = Math.round(amount * 100);
  if (!Number.isFinite(amount) || Math.abs(amount * 100 - pence) > 0.000001 || !validPence(pence)) throw Error("The weekend benefit needs review.");
  return pence;
}

export function weekendCapAfterSwap(booking: any, newSaving: number): number {
  const remaining = weekendCapRemainingPence(booking);
  const oldPence = Math.round((booking.weekendSaving ?? NaN) * 100);
  const newPence = Math.round(newSaving * 100);
  if (remaining === null || !validPence(oldPence) || !validPence(newPence) ||
      Math.abs((booking.weekendSaving ?? NaN) * 100 - oldPence) > 0.000001 ||
      Math.abs(newSaving * 100 - newPence) > 0.000001 || booking.weekendCapUsedPence !== oldPence)
    throw Error("This weekend benefit needs manual review before equipment changes.");
  return newPence;
}
