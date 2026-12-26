"use client";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { ProductionBillingSummary } from "@/components/checkout/ProductionBillingFields";
import { ForgotEssentialsStrip } from "@/components/rentals/ForgotEssentialsStrip";

export function PostBookingExtras({ bookingId, checkoutSessionId }: { bookingId?: string | null; checkoutSessionId?: string | null }) {
  const account = useAccount();
  const attach = useMutation(api.productionBilling.attachToBooking);
  const billing = useQuery(
    api.productionBilling.forBooking,
    bookingId ? { bookingId: bookingId as any, token: account.token ?? undefined, checkoutSessionId: checkoutSessionId ?? undefined } : "skip",
  );
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!bookingId || saved) return;
    const raw = sessionStorage.getItem("dbc-production-billing");
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      const draft = parsed.draft ?? parsed;
      if (!draft?.companyName || !draft?.poNumber || !draft?.billingAddress) return;
      void attach({
        bookingId: bookingId as any,
        token: account.token ?? undefined,
        checkoutSessionId: checkoutSessionId ?? undefined,
        billing: {
          companyName: draft.companyName,
          billingAddress: draft.billingAddress,
          poNumber: draft.poNumber,
          ...(draft.vatNumber ? { vatNumber: draft.vatNumber } : {}),
          ...(draft.accountsEmail ? { accountsEmail: draft.accountsEmail } : {}),
        },
        saveDefault: !!parsed.saveAsDefault,
      }).then(() => {
        sessionStorage.removeItem("dbc-production-billing");
        setSaved(true);
      }).catch(() => undefined);
    } catch {
      sessionStorage.removeItem("dbc-production-billing");
    }
  }, [bookingId, checkoutSessionId, account.token, attach, saved]);

  if (!bookingId) return null;
  return (
    <div className="mx-auto mt-6 w-full max-w-2xl px-4">
      <ProductionBillingSummary billing={billing} />
      <ForgotEssentialsStrip bookingId={bookingId} checkoutSessionId={checkoutSessionId} />
    </div>
  );
}
