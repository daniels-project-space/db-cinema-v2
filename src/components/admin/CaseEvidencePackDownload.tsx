"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Admin-only case evidence pack with 1-click Markdown/JSON download and regenerate. */
export function CaseEvidencePackDownload({ token, bookingId, caseId }: { token: string; bookingId: string; caseId?: string }) {
  const byCase = useOptionalConvexQuery(api.caseEvidencePacks.forCase, caseId ? { token, caseId: caseId as any } : "skip");
  const byBooking = useOptionalConvexQuery(api.caseEvidencePacks.forBooking, caseId ? "skip" : { token, bookingId: bookingId as any });
  const regenerate = useMutation(api.caseEvidencePacks.regenerate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const packs = caseId ? (byCase.data ? [byCase.data] : []) : (byBooking.data ?? []);
  async function rebuild() {
    setBusy(true); setError("");
    try { await regenerate({ token, bookingId: bookingId as any, ...(caseId ? { caseId: caseId as any } : {}) }); }
    catch (e: any) { setError(e?.message ?? "Could not regenerate the evidence pack."); }
    finally { setBusy(false); }
  }
  return <div data-testid="case-evidence-pack" className="mt-3 rounded-xl border border-white/10 bg-white/[.025] p-3 text-xs text-white/70">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-medium text-white/85">Case evidence pack</span>
      <button type="button" onClick={rebuild} disabled={busy} className="rounded-lg border border-white/15 px-2.5 py-1.5 text-white/80 hover:bg-white/10 disabled:opacity-40">{busy ? "Generating…" : packs.length ? "Regenerate" : "Generate evidence pack"}</button>
    </div>
    {packs.map((pack: any) => <div key={String(pack.id)} className="mt-2 flex flex-wrap items-center gap-2">
      <span>Generated {new Date(pack.generatedAt).toLocaleString("en-GB", { timeZone: "Europe/London" })} · revision {pack.revision}</span>
      <button type="button" data-testid="evidence-pack-download-md" onClick={() => download("evidence-pack-" + String(pack.caseId ?? bookingId) + ".md", pack.markdown, "text/markdown")} className="rounded-lg bg-accent-500 px-2.5 py-1.5 text-white hover:bg-accent-400">Download Markdown</button>
      <button type="button" data-testid="evidence-pack-download-json" onClick={() => download("evidence-pack-" + String(pack.caseId ?? bookingId) + ".json", pack.json, "application/json")} className="rounded-lg border border-white/15 px-2.5 py-1.5 text-white/80 hover:bg-white/10">Download JSON</button>
    </div>)}
    {error && <p role="alert" className="mt-2 text-rose-300">{error}</p>}
  </div>;
}
