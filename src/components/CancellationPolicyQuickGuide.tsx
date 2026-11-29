const CURRENT_CANCELLATION_VERSIONS = ["2026-11-v21", "2026-11-v22", "2026-11-v23", "2026-11-v24", "2026-11-v25", "2026-11-v26", "2026-11-v27", "2026-11-v28", "2026-11-v29", "2026-11-v30", "2026-11-v31", "2026-11-v32", "2026-11-v33", "2026-11-v34"];

export function CancellationPolicyQuickGuide({
  includeCompanyCancellation = true,
  version = "2026-11-v18",
}: {
  includeCompanyCancellation?: boolean;
  version?: string;
}) {
  const currentPolicy = CURRENT_CANCELLATION_VERSIONS.includes(version);
  const inclusiveSevenDayBoundary = version === "2026-11-v23" || version === "2026-11-v24" || version === "2026-11-v25" || version === "2026-11-v26" || version === "2026-11-v27" || version === "2026-11-v28" || version === "2026-11-v29" || version === "2026-11-v30" || version === "2026-11-v31" || version === "2026-11-v32" || version === "2026-11-v33" || version === "2026-11-v34";
  const lessThan48HourBoundary = version === "2026-11-v28" || version === "2026-11-v29" || version === "2026-11-v33";
  const companyCancellationForAnyReason = version === "2026-11-v24" || version === "2026-11-v25" || version === "2026-11-v26" || version === "2026-11-v27" || version === "2026-11-v28" || version === "2026-11-v29" || version === "2026-11-v30" || version === "2026-11-v31" || version === "2026-11-v32" || version === "2026-11-v33" || version === "2026-11-v34";
  const companyCancellationLabel = companyCancellationForAnyReason ? "DB Cinema cancels" : "Equipment unexpectedly unavailable";
  const cancellationStages = currentPolicy
    ? [
        {
          range: inclusiveSevenDayBoundary ? "7+ days before first item starts" : "More than 7 days before first item starts",
          timing: "The seven-day window uses London calendar days",
          outcome: "Full refund",
          alternative: "or 100% account credit",
          cashPercent: 100,
          creditPercent: 100,
          choice: "Choose one",
          tone: "emerald",
        },
        {
          range: lessThan48HourBoundary ? "48 hours or more before pickup" : "More than 48 hours before pickup",
          timing: inclusiveSevenDayBoundary ? "But fewer than 7 days before the first item starts" : "And 7 days or less before the first item starts",
          outcome: "100% account credit",
          alternative: "No cash refund",
          cashPercent: 0,
          creditPercent: 100,
          choice: "Credit only",
          tone: "sky",
        },
        {
          range: lessThan48HourBoundary ? "Less than 48 hours before pickup" : "48 hours or less before pickup",
          timing: "The cutoff uses scheduled London pickup time",
          outcome: "No refund",
          alternative: "No account credit",
          cashPercent: 0,
          creditPercent: 0,
          choice: "No refund or credit",
          tone: "rose",
        },
      ]
    : [
        {
          range: "More than 7 days",
          timing: "Before the first item starts",
          outcome: "Full rental refund",
          alternative: "To the original payment method",
          cashPercent: 100,
          creditPercent: 0,
          choice: "Refund only",
          tone: "emerald",
        },
        {
          range: "7 days or less",
          timing: "Before the first item starts",
          outcome: "Account credit",
          alternative: "100% of the remaining rental value · valid 365 days",
          cashPercent: 0,
          creditPercent: 100,
          choice: "Credit only",
          tone: "sky",
        },
      ];

  return (
    <section aria-labelledby="cancellation-quick-guide-title" className="cancel-policy-quick-guide relative isolate mx-auto my-10 max-w-7xl scroll-mt-24 overflow-hidden rounded-[30px] border border-accent-300/20 bg-[radial-gradient(ellipse_at_0%_0%,rgba(198,153,105,0.11),transparent_52%),linear-gradient(145deg,rgba(255,255,255,0.045),rgba(255,255,255,0.012))] shadow-[0_24px_80px_rgba(0,0,0,0.28)]">
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-28 -z-10 h-80 w-80 rounded-full bg-accent-300/[.07] blur-3xl" />
      <div className="relative p-4 sm:p-7 lg:p-9">
        <header className="flex flex-col gap-4 border-b border-white/[.08] pb-5 sm:flex-row sm:items-center sm:justify-between sm:pb-6">
          <div className="flex min-w-0 items-center gap-4 sm:gap-6">
            <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-accent-300/25 bg-accent-300/[.09] text-accent-200 shadow-[inset_0_1px_rgba(255,255,255,.14)] sm:h-14 sm:w-14">
              <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6 sm:h-7 sm:w-7" stroke="currentColor" strokeWidth="1.45"><path strokeLinecap="round" strokeLinejoin="round" d="M7 3.75v2.5m10-2.5v2.5M4.75 9h14.5M6.5 5.75h11A2.25 2.25 0 0 1 19.75 8v10A2.25 2.25 0 0 1 17.5 20.25h-11A2.25 2.25 0 0 1 4.25 18V8A2.25 2.25 0 0 1 6.5 5.75Z"/><path strokeLinecap="round" strokeLinejoin="round" d="m9 14 2 2 4-4"/></svg>
            </span>
            <span className="hidden shrink-0 border-r border-[#e6bf80]/35 pr-6 text-xs font-semibold uppercase tracking-[.2em] text-white/85 xl:block">DB Cinema Rentals</span>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#f2ce94] sm:text-[11px]">Cancellation &amp; refunds</p>
              <h2 id="cancellation-quick-guide-title" className="mt-1 font-display text-2xl font-semibold leading-tight text-white sm:text-3xl">If plans change</h2>
              <p className="mt-1 text-sm leading-5 text-white/60 sm:text-base">Your accepted rental terms set the options below.</p>
            </div>
          </div>
          <span className="ml-16 inline-flex w-fit items-center gap-2 rounded-full border border-white/10 bg-white/[.035] px-3 py-2 text-[11px] font-medium text-white/65 sm:ml-0 sm:text-xs">
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4 text-accent-200"><path d="M5 7.5V6a5 5 0 0 1 10 0v1.5m-11 0h12v9H4v-9Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/><path d="M10 10.25v3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg>
            Based on accepted terms
          </span>
        </header>

        <div className="relative mt-6 sm:mt-8">
          <div aria-hidden="true" className={`relative mb-4 hidden items-center lg:grid lg:gap-4 ${cancellationStages.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
            <span className="cancel-policy-timeline-rule absolute top-1/2 h-px -translate-y-1/2 bg-[#d8a863]/60" style={{left:`${50/cancellationStages.length}%`,right:`${50/cancellationStages.length}%`}} />
            {cancellationStages.map(stage => <span key={stage.range} className="cancel-policy-timeline-marker relative mx-auto h-3 w-3 rounded-full border border-[#f4d49a] bg-[#d8a863] shadow-[0_0_0_4px_rgba(221,177,108,.08),0_0_18px_rgba(221,177,108,.45)]" />)}
          </div>
          <ol aria-label="Cancellation options in order of time before the rental" className={`grid gap-3 lg:gap-4 ${cancellationStages.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
            {cancellationStages.map((stage, index) => {
              const tone = stage.tone === "emerald"
                ? { border: "border-emerald-200/20", wash: "from-emerald-300/[.09]", text: "text-emerald-100", soft: "text-emerald-200/75", badge: "border-emerald-200/20 bg-emerald-300/[.08]", fill: "bg-emerald-300 shadow-[0_0_15px_rgba(110,231,183,.38)]", icon: "border-emerald-200/20 bg-emerald-300/[.08] text-emerald-200" }
                : stage.tone === "sky"
                  ? { border: "border-sky-200/20", wash: "from-sky-300/[.09]", text: "text-sky-100", soft: "text-sky-200/75", badge: "border-sky-200/20 bg-sky-300/[.08]", fill: "bg-sky-300 shadow-[0_0_15px_rgba(125,211,252,.38)]", icon: "border-sky-200/20 bg-sky-300/[.08] text-sky-200" }
                  : { border: "border-rose-200/20", wash: "from-rose-300/[.08]", text: "text-rose-100", soft: "text-rose-200/75", badge: "border-rose-200/20 bg-rose-300/[.08]", fill: "bg-rose-300 shadow-[0_0_15px_rgba(253,164,175,.35)]", icon: "border-rose-200/20 bg-rose-300/[.08] text-rose-200" };
              return <li key={stage.range} className={`relative flex min-w-0 flex-col rounded-[22px] border bg-gradient-to-br to-white/[.018] p-4 text-left shadow-[inset_0_1px_rgba(255,255,255,.045)] sm:p-5 lg:p-6 ${tone.border} ${tone.wash}`}>
                <div className="flex items-center justify-between gap-3">
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl border ${tone.icon}`}>
                    {index === 2
                      ? <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="13" r="7.25"/><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4l2.6 1.6M9 2.75h6m-3 0v2.5"/></svg>
                      : <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d="M7 3.75v2.5m10-2.5v2.5M4.75 9h14.5M6.5 5.75h11A2.25 2.25 0 0 1 19.75 8v10A2.25 2.25 0 0 1 17.5 20.25h-11A2.25 2.25 0 0 1 4.25 18V8A2.25 2.25 0 0 1 6.5 5.75Z"/>{index === 0 && <path strokeLinecap="round" strokeLinejoin="round" d="m9 14 2 2 4-4"/>}{index === 1 && <path strokeLinecap="round" strokeLinejoin="round" d="m9 13 2 2 4-4"/>}</svg>}
                  </span>
                  <span className="mr-auto text-[10px] font-semibold uppercase tracking-[.2em] text-[#f2ce94] sm:text-xs">Window {String(index + 1).padStart(2, "0")}</span>
                  <span className={`sr-only ${tone.badge} ${tone.text}`}>{stage.choice}</span>
                </div>
                <h3 data-testid="cancellation-stage-range" className="mt-4 min-w-0 font-display text-lg font-semibold leading-snug text-[#f2ce94] sm:text-xl lg:min-h-14 lg:text-[1.3rem]">{stage.range}</h3>
                <p data-testid="cancellation-stage-timing" className="mt-1 min-h-10 text-xs leading-5 text-white/55 sm:text-sm lg:min-h-14">{stage.timing}</p>

                <div data-testid="cancellation-stage-outcome" className="mt-5 flex items-center gap-4 border-t border-[#e6bf80]/20 pt-4 lg:min-h-[5.5rem]">
                  <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center border-r border-[#e6bf80]/35 pr-4 text-[#f2ce94]">
                    {index === 0 ? <svg viewBox="0 0 24 24" fill="none" className="h-7 w-7" stroke="currentColor" strokeWidth="1.5"><ellipse cx="9" cy="8" rx="5.5" ry="2.5"/><path d="M3.5 8v7c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5V8M3.5 11.5C3.5 13 6 14 9 14s5.5-1 5.5-2.5M14.5 5.5c3.3 0 6 1.1 6 2.5v7c0 1.3-2.3 2.4-5.2 2.5M14.5 11c3.3 0 6-1.1 6-3"/></svg> : index === 1 ? <svg viewBox="0 0 24 24" fill="none" className="h-7 w-7" stroke="currentColor" strokeWidth="1.5"><path strokeLinejoin="round" d="M3 6.5h18v3a2.5 2.5 0 0 0 0 5v3H3v-3a2.5 2.5 0 0 0 0-5v-3Z"/><path strokeLinecap="round" strokeLinejoin="round" d="m12 9 .9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2L9.1 11.1l2-.3L12 9Z"/></svg> : <svg viewBox="0 0 24 24" fill="none" className="h-7 w-7" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="9"/><path strokeLinecap="round" d="m9 9 6 6m0-6-6 6"/></svg>}
                  </span>
                  <div><p className={`font-display text-lg font-semibold leading-snug ${tone.text} sm:text-xl lg:text-[1.3rem]`}>{stage.outcome}</p>
                  <p className="mt-1 text-xs leading-5 text-white/60 sm:text-sm">{stage.alternative}</p></div>
                </div>
                <div data-testid="cancellation-stage-amount" className="mt-4 rounded-2xl border border-white/[.08] bg-black/20 p-3.5 sm:p-4" aria-label={`Return amount for ${stage.range}`}>
                  <div className="mb-3 flex items-center justify-between gap-2 text-xs">
                    <span className="text-white/65">Rental value returned</span>
                    <span className="font-semibold tabular-nums text-white">{Math.max(stage.cashPercent, stage.creditPercent)}%</span>
                  </div>
                  <div role="progressbar" aria-label={`Rental value returned under ${stage.range}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(stage.cashPercent, stage.creditPercent)} aria-valuetext={`${Math.max(stage.cashPercent, stage.creditPercent)}% of rental value, by the option shown`} className="h-2.5 overflow-hidden rounded-full bg-black/55 ring-1 ring-inset ring-white/[.1]">
                    <span aria-hidden="true" className="block h-full rounded-full bg-gradient-to-r from-[#ffe2a3] to-[#d8a863] shadow-[0_0_16px_rgba(235,185,102,.35)] transition-[width] duration-500" style={{ width: `${Math.max(stage.cashPercent, stage.creditPercent)}%` }} />
                  </div>
                </div>
              </li>;
            })}
          </ol>
        </div>

        {includeCompanyCancellation && <div className="mt-4 grid gap-5 rounded-[22px] border border-accent-300/35 bg-[linear-gradient(110deg,rgba(211,164,112,.15),rgba(255,255,255,.025)_55%,rgba(211,164,112,.075))] p-4 shadow-[inset_0_1px_rgba(255,227,176,.14)] sm:mt-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:p-5 lg:p-6">
          <div className="flex min-w-0 items-center gap-5">
            <span aria-hidden="true" className="hidden h-16 w-16 shrink-0 items-center justify-center border-r border-[#e6bf80]/35 pr-5 text-[#f2ce94] sm:flex"><svg viewBox="0 0 32 32" fill="none" className="h-10 w-10" stroke="currentColor" strokeWidth="1.5"><path strokeLinejoin="round" d="M16 3 27 7v8c0 7-4.7 11-11 14C9.7 26 5 22 5 15V7L16 3Z"/><path strokeLinecap="round" strokeLinejoin="round" d="m11.5 16 3 3 6-6"/></svg></span>
            <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-accent-300">Separate protection</p>
            <h3 className="mt-1 text-base font-semibold text-white sm:text-lg">{companyCancellationForAnyReason ? "If DB Cinema cancels" : "If equipment is unexpectedly unavailable"}</h3>
            <p className="mt-1 text-xs leading-5 text-white/60 sm:text-sm">{companyCancellationForAnyReason ? "Confirmed rental cancelled before pickup: full refund or 130% account credit. Restrictions below." : "If equipment is unexpectedly unavailable and DB cancels before pickup: full refund or 130% account credit. Restrictions below."}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:min-w-[300px]">
            <div className="rounded-2xl border border-emerald-200/15 bg-emerald-300/[.06] px-3 py-2.5">
              <p className="text-[10px] text-white/55">To your card</p>
              <p className="mt-0.5 text-sm font-semibold text-emerald-100">100% refund</p>
            </div>
            <div className="rounded-2xl border border-accent-300/20 bg-accent-300/[.07] px-3 py-2.5">
              <p className="text-[10px] text-white/55">Account credit</p>
              <p className="mt-0.5 text-sm font-semibold text-accent-200">130%</p>
            </div>
          </div>
        </div>}

        <div className="mt-5 flex flex-col gap-2 border-t border-white/[.09] pt-4 text-xs leading-5 text-white/50 sm:mt-6 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <p>{currentPolicy ? "London time: seven-day window uses first item start; 48-hour cutoff uses scheduled pickup." : "Timing follows the cancellation terms accepted with your rental."} Security and membership fees are separate.</p>
          <p>Restricted or rejected accounts cannot receive 130% credit. Statutory rights apply. Existing rentals keep accepted terms.</p>
        </div>
      </div>
    </section>
  );
}
