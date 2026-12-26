"use client";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";

export type ProductionBillingDraft = {
  companyName: string;
  billingAddress: string;
  poNumber: string;
  vatNumber: string;
  accountsEmail: string;
};

const empty: ProductionBillingDraft = { companyName: "", billingAddress: "", poNumber: "", vatNumber: "", accountsEmail: "" };

export function ProductionBillingFields({
  bookingId,
  checkoutSessionId,
  onDraft,
}: {
  bookingId?: string | null;
  checkoutSessionId?: string | null;
  onDraft?: (draft: ProductionBillingDraft | null) => void;
}) {
  const account = useAccount();
  const saved = useQuery(api.productionBilling.myDefault, account.token ? { token: account.token } : "skip");
  const attach = useMutation(api.productionBilling.attachToBooking);
  const saveDefault = useMutation(api.productionBilling.saveDefault);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ProductionBillingDraft>(empty);
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!saved) return;
    setDraft({
      companyName: saved.companyName ?? "",
      billingAddress: saved.billingAddress ?? "",
      poNumber: saved.poNumber ?? "",
      vatNumber: saved.vatNumber ?? "",
      accountsEmail: saved.accountsEmail ?? "",
    });
  }, [saved]);

  useEffect(() => {
    const filled = draft.companyName.trim() && draft.billingAddress.trim() && draft.poNumber.trim();
    onDraft?.(open && filled ? draft : null);
    if (typeof window !== "undefined") {
      if (open && filled) sessionStorage.setItem("dbc-production-billing", JSON.stringify({ draft, saveAsDefault }));
      else sessionStorage.removeItem("dbc-production-billing");
    }
  }, [draft, open, saveAsDefault, onDraft]);

  async function persist() {
    if (!bookingId) return;
    try {
      await attach({
        bookingId: bookingId as any,
        token: account.token ?? undefined,
        checkoutSessionId: checkoutSessionId ?? undefined,
        billing: {
          companyName: draft.companyName,
          billingAddress: draft.billingAddress,
          poNumber: draft.poNumber,
          ...(draft.vatNumber.trim() ? { vatNumber: draft.vatNumber } : {}),
          ...(draft.accountsEmail.trim() ? { accountsEmail: draft.accountsEmail } : {}),
        },
        saveDefault: saveAsDefault,
      });
      setMessage("Company billing saved for the invoice.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save company billing.");
    }
  }

  async function persistDefault() {
    if (!account.token) return;
    try {
      await saveDefault({
        token: account.token,
        billing: {
          companyName: draft.companyName,
          billingAddress: draft.billingAddress,
          poNumber: draft.poNumber,
          ...(draft.vatNumber.trim() ? { vatNumber: draft.vatNumber } : {}),
          ...(draft.accountsEmail.trim() ? { accountsEmail: draft.accountsEmail } : {}),
        },
      });
      setMessage("Default production billing saved.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save default billing.");
    }
  }

  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-4" data-testid="production-billing">
      <button type="button" className="flex w-full items-center justify-between text-left text-sm text-white" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span>Production / Company Billing (PO & Invoice)</span>
        <span className="text-white/45">{open ? "Hide" : "Add"}</span>
      </button>
      {open && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-xs text-white/60">Company name
            <input className="input" value={draft.companyName} onChange={(e) => setDraft({ ...draft, companyName: e.target.value })} />
          </label>
          <label className="grid gap-1 text-xs text-white/60">PO reference
            <input className="input" value={draft.poNumber} onChange={(e) => setDraft({ ...draft, poNumber: e.target.value })} />
          </label>
          <label className="grid gap-1 text-xs text-white/60 sm:col-span-2">Billing address
            <textarea className="input" rows={2} value={draft.billingAddress} onChange={(e) => setDraft({ ...draft, billingAddress: e.target.value })} />
          </label>
          <label className="grid gap-1 text-xs text-white/60">VAT number (optional)
            <input className="input" value={draft.vatNumber} onChange={(e) => setDraft({ ...draft, vatNumber: e.target.value })} />
          </label>
          <label className="grid gap-1 text-xs text-white/60">Accounts email (optional)
            <input className="input" type="email" value={draft.accountsEmail} onChange={(e) => setDraft({ ...draft, accountsEmail: e.target.value })} />
          </label>
          {account.token && (
            <label className="flex items-center gap-2 text-xs text-white/65 sm:col-span-2">
              <input type="checkbox" checked={saveAsDefault} onChange={(e) => setSaveAsDefault(e.target.checked)} />
              Save as my default for future production bookings
            </label>
          )}
          {bookingId && <button type="button" className="rounded-full border border-white/15 px-4 py-2 text-sm text-white" onClick={() => void persist()}>Save billing on this booking</button>}
          {!bookingId && account.token && <button type="button" className="rounded-full border border-white/15 px-4 py-2 text-sm text-white" onClick={() => void persistDefault()}>Save default billing</button>}
          {message && <p role="status" className="text-xs text-white/65 sm:col-span-2">{message}</p>}
        </div>
      )}
    </section>
  );
}

export function ProductionBillingSummary({ billing }: { billing?: { companyName?: string; billingAddress?: string; poNumber?: string; vatNumber?: string; accountsEmail?: string } | null }) {
  if (!billing?.companyName) return null;
  return (
    <section className="mt-4 rounded-2xl border border-white/10 bg-white/[0.025] p-4 text-sm text-white/75" data-testid="production-billing-summary">
      <h2 className="font-medium text-white">Production / Company Billing</h2>
      <p className="mt-2">{billing.companyName}</p>
      {billing.billingAddress && <p>{billing.billingAddress}</p>}
      {billing.poNumber && <p>PO reference: {billing.poNumber}</p>}
      {billing.vatNumber && <p>VAT number: {billing.vatNumber}</p>}
      {billing.accountsEmail && <p>{billing.accountsEmail}</p>}
    </section>
  );
}
