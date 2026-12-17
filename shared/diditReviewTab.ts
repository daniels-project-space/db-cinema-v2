import { verificationBookingOpen, verificationNoticeBlocked } from "./verificationProgress";

export function isActionableDiditReview(booking: {
  verificationProvider?: string | null;
  idVerifyStatus?: string | null;
  diditProviderStatus?: string | null;
  diditCreationUnknown?: boolean | null;
  cancellationDecision?: unknown;
  returnDecision?: unknown;
  returnedAt?: number | null;
  noHandoverClosureFence?: unknown;
  verificationNoticeBlocked?: boolean;
} | null | undefined) {
  return !!booking &&
    !booking.diditCreationUnknown &&
    !verificationNoticeBlocked(booking) &&
    booking.verificationProvider === "didit" &&
    booking.idVerifyStatus === "manual_review" &&
    booking.diditProviderStatus === "In Review";
}

export function needsDiditReviewTab(booking: (NonNullable<Parameters<typeof isActionableDiditReview>[0]> & {
  status: string;
  verificationLateBlockedAt?: number | null;
  verificationLateBlockedProviderStatus?: string | null;
}) | null | undefined) {
  return !!booking &&
    verificationBookingOpen(booking.status) &&
    isActionableDiditReview(booking) &&
    !(booking.verificationLateBlockedAt && booking.verificationLateBlockedProviderStatus === "Approved");
}

export function rentalWorkspaceTabs(booking: Parameters<typeof needsDiditReviewTab>[0]): [string, string][] {
  const tabs: [string, string][] = [["order", "Order & payments"]];
  if (needsDiditReviewTab(booking)) tabs.push(["verification", "Verification review"]);
  return tabs;
}
