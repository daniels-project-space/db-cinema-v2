"use client";

import { useEffect, useState } from "react";
import { api } from "@cvx/_generated/api";
import { useCart } from "./CartProvider";
import { useAccount } from "@/components/account/AccountProvider";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";

export function usePromo(eligibleSubtotal: number) {
  const { promo, setPromoAsync, subtotal } = useCart();
  const account = useAccount();
  const [draft, setDraft] = useState(promo ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setDraft(promo ?? ""); }, [promo]);

  const { data: res, failed: previewFailed } = useOptionalConvexQuery(
    api.promo.validate,
    promo
      ? {
          code: promo,
          token:account.token??undefined,
          eligibleSubtotal,
          rentalSubtotal: subtotal,
          tier: account.me?.membershipTier ?? undefined,
          membershipActive: !!account.me?.membershipActive,
          email: account.me?.email,
        }
      : "skip",
  );
  const discount = res && res.valid ? res.discount : 0;

  return {
    draft,
    setDraft,
    applied: promo,
    status: res,
    previewFailed,
    discount,
    pending,
    error,
    apply: async () => { setPending(true); setError(null); try { await setPromoAsync(draft.trim() || null); } catch { setError("Couldn’t confirm the code change. Review your basket before trying again."); } finally { setPending(false); } },
    remove: async () => { setPending(true); setError(null); try { await setPromoAsync(null); setDraft(""); } catch { setError("Couldn’t confirm the code removal. Review your basket before trying again."); } finally { setPending(false); } },
  };
}
