"use client";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { useState } from "react";

export function ForgotEssentialsStrip({ bookingId, checkoutSessionId }: { bookingId?: string | null; checkoutSessionId?: string | null }) {
  const account = useAccount();
  const data = useQuery(
    api.forgotEssentials.forBooking,
    bookingId ? { bookingId: bookingId as any, token: account.token ?? undefined, checkoutSessionId: checkoutSessionId ?? undefined } : "skip",
  );
  const request = useMutation(api.forgotEssentials.requestAddOn);
  const [note, setNote] = useState<string | null>(null);
  if (!bookingId || !data?.authorized || !data.offers.length) return null;
  return (
    <section className="mt-5 rounded-2xl border border-white/10 bg-white/[0.025] p-4" data-testid="forgot-essentials">
      <h2 className="font-medium text-white">Forgot Essentials?</h2>
      <p className="mt-1 text-xs text-white/45">Available accessories for these shoot dates. Adding one sends a request on this booking; payment is confirmed before the item is added.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {data.offers.map((offer) => (
          <button
            key={String(offer.listingId)}
            type="button"
            className="rounded-full border border-white/15 px-3 py-2 text-left text-xs text-white"
            onClick={() => {
              void request({
                bookingId: bookingId as any,
                listingId: offer.listingId,
                token: account.token ?? undefined,
                checkoutSessionId: checkoutSessionId ?? undefined,
              }).then((result) => setNote(result.title + " requested for £" + result.price.toFixed(2) + ". The team will confirm payment before it is added."))
                .catch((error) => setNote(error instanceof Error ? error.message : "Could not request this accessory."));
            }}
          >
            {offer.title} · £{offer.price.toFixed(2)}
          </button>
        ))}
      </div>
      {note && <p role="status" className="mt-2 text-xs text-white/65">{note}</p>}
    </section>
  );
}
