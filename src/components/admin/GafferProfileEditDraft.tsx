"use client";

import { useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { withActionDeadline } from "@/lib/withActionDeadline";
import type { AdminGafferProfileDraft } from "../../../shared/adminGafferProfileDraft";

export function GafferProfileEditDraft({ draft, token, accountId, onDone }: {
  draft: AdminGafferProfileDraft; token: string; accountId: string; onDone: (message: string) => void;
}) {
  const update = useMutation(api.accountAdmin.updateProfile);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const inFlight = useRef(false);
  const fieldLabel = draft.field === "phone" ? "phone number" : draft.field === "address" ? "account address" : "name";

  async function save() {
    if (inFlight.current || uncertain || reason.trim().length < 3 || reason.trim().length > 500) return;
    inFlight.current = true;
    setBusy(true);
    const next = {
      name: draft.expected.name ?? "", phone: draft.expected.phone ?? "", address: draft.expected.address ?? "",
      [draft.field]: draft.value,
    };
    try {
      const result = await withActionDeadline(update({ token, accountId: accountId as Id<"accounts">,
        ...next, expected: draft.expected, reason: reason.trim() }), "Profile update timed out");
      onDone(result.updated ? `Account ${fieldLabel} saved.` : "Account details were already up to date.");
    } catch {
      setUncertain(true);
    } finally { inFlight.current = false; setBusy(false); }
  }
  if (!open) return <button type="button" onClick={() => setOpen(true)}
    className="min-h-11 rounded-lg border border-amber-200/30 px-3 text-xs text-amber-100">Review {fieldLabel} change</button>;
  return <section aria-label="Review account detail change" className="space-y-3 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3">
    <p className="text-sm font-semibold text-amber-100">Change {fieldLabel}</p>
    <div className="grid gap-2 text-xs text-white/75">
      <p className="break-words">Current · {draft.expected[draft.field] || "Not recorded"}</p>
      <p className="break-words text-white">New · {draft.value}</p>
    </div>
    {draft.field === "name" && <p className="text-xs text-amber-100">Changing the account name can invalidate reused identity verification and require a new check.</p>}
    <label className="block space-y-1 text-xs text-white/75">Reason for this edit
      <textarea className="block w-full rounded-lg border border-white/15 bg-black/20 p-2 text-sm text-white"
        value={reason} maxLength={500} disabled={busy || uncertain} onChange={event => setReason(event.target.value)} />
    </label>
    {uncertain && <p role="status" className="text-xs text-amber-100">The update could not be confirmed. Check the current account details before retrying.</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy || uncertain || reason.trim().length < 3} onClick={() => void save()}
        className="min-h-11 rounded-lg bg-amber-200 px-3 text-xs font-semibold text-black disabled:opacity-40">{busy ? "Saving…" : "Confirm change"}</button>
      <button type="button" disabled={busy} onClick={() => uncertain ? onDone("Check the current account details before retrying.") : setOpen(false)}
        className="min-h-11 rounded-lg border border-white/20 px-3 text-xs text-white">{uncertain ? "Close" : "Cancel"}</button>
    </div>
  </section>;
}
