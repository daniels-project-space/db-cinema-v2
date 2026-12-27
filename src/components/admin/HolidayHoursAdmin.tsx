"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { resolveHolidayHours } from "@/lib/holidayHours";

const field = "mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-white/85 outline-none focus:border-accent-500/60";

/** /admin Holiday Hours: banner toggle + copy, closed dates, auto-hide, closed-day checkout notice. */
export function HolidayHoursAdmin({ token }: { token: string }) {
  const data = useQuery(api.settings.adminHolidayHours, { token });
  const save = useMutation(api.settings.adminSaveHolidayHours);
  const [enabled, setEnabled] = useState(true);
  const [bannerText, setBannerText] = useState("");
  const [dates, setDates] = useState<string[]>([]);
  const [newDate, setNewDate] = useState("");
  const [autoHide, setAutoHide] = useState("");
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!data || !data.authorized || loaded) return;
    const effective = resolveHolidayHours(data.stored);
    setEnabled(effective.bannerEnabled);
    setBannerText(effective.bannerText);
    setDates(effective.closedDates);
    setAutoHide(effective.autoHideAfter.slice(0, 10));
    setNotice(effective.checkoutNotice);
    setLoaded(true);
  }, [data, loaded]);

  if (data && !data.authorized) return null;

  function addDate() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) { setStatus("Pick a date to add."); return; }
    setDates((current) => [...new Set([...current, newDate])].sort());
    setNewDate("");
    setStatus("");
  }

  async function submit() {
    setBusy(true);
    setStatus("");
    try {
      const result = await save({ token, bannerEnabled: enabled, bannerText, closedDates: dates, autoHideAfter: autoHide, checkoutNotice: notice });
      setDates(result.effective.closedDates);
      setStatus("Saved. The banner, closed-day notices, Shoot Kits and Gaffer now use these holiday hours.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message.replace(/^[\s\S]*Uncaught Error: /, "").split("\n")[0] : "Could not save holiday hours.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section data-testid="holiday-hours-admin" className="rounded-3xl border border-white/[0.07] bg-[#141414] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white/90">Holiday hours</h2>
          <p className="mt-1 text-xs leading-5 text-white/45">Closed days never block booking or checkout. Renters who pick a closed day see a friendly notice instead.</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-white/75">
          <input data-testid="holiday-banner-toggle" type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-5 w-5 accent-[#ff7a00]" />
          Show holiday banner
        </label>
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <label className="block text-xs text-white/55">Banner message
          <textarea data-testid="holiday-banner-text" rows={3} maxLength={300} value={bannerText} onChange={(e) => setBannerText(e.target.value)} className={field} />
        </label>
        <div className="grid gap-4">
          <label className="block text-xs text-white/55">Auto-hide banner after (optional)
            <input data-testid="holiday-auto-hide" type="date" value={autoHide} onChange={(e) => setAutoHide(e.target.value)} className={field} />
          </label>
          <label className="block text-xs text-white/55">Closed-day notice for renters (optional)
            <input data-testid="holiday-checkout-notice" maxLength={400} placeholder="Leave empty for the default message" value={notice} onChange={(e) => setNotice(e.target.value)} className={field} />
          </label>
        </div>
      </div>
      <div className="mt-4">
        <p className="text-xs text-white/55">Closed dates</p>
        <ul data-testid="holiday-closed-dates" className="mt-2 flex flex-wrap gap-2">
          {dates.map((date) => (
            <li key={date} className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] py-1 pl-3 pr-1 text-xs text-white/80">
              {date}
              <button type="button" aria-label={"Remove closed date " + date} onClick={() => setDates((current) => current.filter((d) => d !== date))} className="grid h-7 w-7 place-items-center rounded-full text-white/50 hover:bg-white/10 hover:text-white">×</button>
            </li>
          ))}
          {!dates.length && <li className="text-xs text-white/40">No closed dates.</li>}
        </ul>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input data-testid="holiday-new-date" type="date" aria-label="Closed date to add" value={newDate} onChange={(e) => setNewDate(e.target.value)} className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-white/85" />
          <button type="button" data-testid="holiday-add-date" onClick={addDate} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-white/75 hover:bg-white/5">Add closed date</button>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="button" data-testid="holiday-save" disabled={busy || !loaded} onClick={submit} className="btn-primary px-4 py-2 text-sm disabled:opacity-40">{busy ? "Saving…" : "Save holiday hours"}</button>
        {status && <p role="status" data-testid="holiday-save-status" className="text-xs text-white/65">{status}</p>}
      </div>
    </section>
  );
}
