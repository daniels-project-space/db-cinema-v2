import type { ReactNode } from "react";

const CURRENT_CANCELLATION_VERSIONS = ["2026-11-v21", "2026-11-v22", "2026-11-v23", "2026-11-v24", "2026-11-v25", "2026-11-v26", "2026-11-v27", "2026-11-v28", "2026-11-v29", "2026-11-v30", "2026-11-v31", "2026-11-v32", "2026-11-v33", "2026-11-v34", "2026-12-v35", "2026-12-v36", "2026-12-v37", "2026-12-v38", "2026-12-v39"];

function EditorialStageGlyph({ index }: { index: number }) {
  return (
    <span data-testid="cancellation-stage-icon" className="cancellation-stage-glyph" aria-hidden="true">
      <svg viewBox="0 0 40 40" fill="none" className="h-9 w-9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        {index === 0 ? <>
          <path d="M12 7v5m16-5v5M9 14h22M12 10h16a3 3 0 0 1 3 3v15a3 3 0 0 1-3 3H12a3 3 0 0 1-3-3V13a3 3 0 0 1 3-3Z" />
          <path d="m15 22 3.2 3.2L25.5 18" />
          <path d="M31.5 8.5v4m-2-2h4" strokeWidth="1.1" />
        </> : index === 1 ? <>
          <rect x="7.5" y="10" width="25" height="20" rx="4" />
          <path d="M8 16h24M13 24h7m8-3v6m-3-3h6" />
          <path d="M12 6.5h16" strokeWidth="1.1" />
        </> : <>
          <circle cx="20" cy="22" r="11.5" />
          <path d="M20 15.5v7l4.5 2.5M15.5 5.5h9m-4.5 0v5" />
          <path d="m28.5 10 2.5 2.5" strokeWidth="1.1" />
        </>}
      </svg>
    </span>
  );
}

export function CancellationPolicyQuickGuide({
  includeCompanyCancellation = true,
  version = "2026-11-v18",
  presentation = "panel",
  termsLink,
}: {
  includeCompanyCancellation?: boolean;
  version?: string;
  presentation?: "panel" | "editorial";
  termsLink?: ReactNode;
}) {
  const editorial = presentation === "editorial";
  const currentPolicy = CURRENT_CANCELLATION_VERSIONS.includes(version);
  const inclusiveSevenDayBoundary = version === "2026-11-v23" || version === "2026-11-v24" || version === "2026-11-v25" || version === "2026-11-v26" || version === "2026-11-v27" || version === "2026-11-v28" || version === "2026-11-v29" || version === "2026-11-v30" || version === "2026-11-v31" || version === "2026-11-v32" || version === "2026-11-v33" || version === "2026-11-v34" || version === "2026-12-v35" || version === "2026-12-v36" || version === "2026-12-v37" || version === "2026-12-v38" || version === "2026-12-v39";
  const lessThan48HourBoundary = version === "2026-11-v28" || version === "2026-11-v29" || version === "2026-11-v33";
  const companyCancellationForAnyReason = version === "2026-11-v24" || version === "2026-11-v25" || version === "2026-11-v26" || version === "2026-11-v27" || version === "2026-11-v28" || version === "2026-11-v29" || version === "2026-11-v30" || version === "2026-11-v31" || version === "2026-11-v32" || version === "2026-11-v33" || version === "2026-11-v34" || version === "2026-12-v35" || version === "2026-12-v36" || version === "2026-12-v37" || version === "2026-12-v38" || version === "2026-12-v39";
  const companyCancellationLabel = companyCancellationForAnyReason ? "DB Cinema cancels before pickup" : "equipment is unexpectedly unavailable and DB Cinema cancels before pickup";
  const cancellationStages = currentPolicy
    ? [
        {
          range: inclusiveSevenDayBoundary ? "7+ days before the first item starts" : "More than 7 days before the first item starts",
          timing: "The seven-day window uses London calendar days",
          editorialWindow: "Window 01",
          editorialOutcome: "Full refund or 100% account credit",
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
          editorialWindow: "Window 02",
          editorialOutcome: "100% account credit · no cash refund",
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
          editorialWindow: "Window 03",
          editorialOutcome: "No rental refund or account credit",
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
          editorialWindow: "Window 01",
          editorialOutcome: "Full rental refund",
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
          editorialWindow: "Window 02",
          editorialOutcome: "Account credit",
          outcome: "Account credit",
          alternative: "100% of the remaining rental value · valid 365 days",
          cashPercent: 0,
          creditPercent: 100,
          choice: "Credit only",
          tone: "sky",
        },
      ];

  return (
    <section aria-labelledby="cancellation-quick-guide-title" data-policy-presentation={presentation} className="cancel-policy-quick-guide relative isolate mx-auto my-10 max-w-7xl scroll-mt-24 overflow-hidden rounded-[30px] border border-accent-300/20 bg-[radial-gradient(ellipse_at_0%_0%,rgba(198,153,105,0.11),transparent_52%),linear-gradient(145deg,rgba(255,255,255,0.045),rgba(255,255,255,0.012))] shadow-[0_24px_80px_rgba(0,0,0,0.28)]">
      {!editorial && <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-28 -z-10 h-80 w-80 rounded-full bg-accent-300/[.07] blur-3xl" />}
      <div data-policy-content className="relative p-4 sm:p-7 lg:p-9">
        {editorial ? <header data-policy-heading className="policy-summary-heading">
          <span aria-hidden="true" className="policy-summary-icon">
            <svg viewBox="0 0 48 48" fill="none" className="h-9 w-9" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 7v6m20-6v6M9 17h30M13 11h22a4 4 0 0 1 4 4v21a4 4 0 0 1-4 4H13a4 4 0 0 1-4-4V15a4 4 0 0 1 4-4Z" />
              <path d="m17 27 4.5 4.5L31 22" />
            </svg>
          </span>
          <span aria-hidden="true" className="policy-summary-divider" />
          <div className="min-w-0">
            <p className="policy-summary-eyebrow">Cancellation &amp; refunds</p>
            <h1 id="cancellation-quick-guide-title" className="policy-summary-title">If plans change</h1>
            {termsLink}
          </div>
        </header> : <header className="flex flex-col gap-4 border-b border-white/[.08] pb-5 sm:flex-row sm:items-center sm:justify-between sm:pb-8">
          <div className="flex min-w-0 items-center gap-4">
            <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-accent-300/25 bg-accent-300/[.09] text-accent-200 shadow-[inset_0_1px_rgba(255,255,255,.14)] sm:h-14 sm:w-14">
              <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6 sm:h-7 sm:w-7" stroke="currentColor" strokeWidth="1.45"><path strokeLinecap="round" strokeLinejoin="round" d="M7 3.75v2.5m10-2.5v2.5M4.75 9h14.5M6.5 5.75h11A2.25 2.25 0 0 1 19.75 8v10A2.25 2.25 0 0 1 17.5 20.25h-11A2.25 2.25 0 0 1 4.25 18V8A2.25 2.25 0 0 1 6.5 5.75Z"/><path strokeLinecap="round" strokeLinejoin="round" d="m9 14 2 2 4-4"/></svg>
            </span>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#f2ce94] sm:text-sm">Cancellation &amp; refunds</p>
              <h2 id="cancellation-quick-guide-title" className="mt-1 font-sans text-base font-semibold leading-tight text-white sm:text-xl">If plans change</h2>
              <p className="mt-1 text-sm leading-5 text-white/60 sm:text-base">Your accepted rental terms set the options below.</p>
            </div>
          </div>
          <span className="ml-16 inline-flex w-fit items-center gap-2 rounded-full border border-white/10 bg-white/[.035] px-3 py-2 text-[11px] font-medium text-white/65 sm:ml-0 sm:text-xs">
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4 text-accent-200"><path d="M5 7.5V6a5 5 0 0 1 10 0v1.5m-11 0h12v9H4v-9Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/><path d="M10 10.25v3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg>
            Based on accepted terms
          </span>
        </header>}

    <div data-policy-summary-layout={editorial && currentPolicy ? "current" : undefined} className="relative mt-6 sm:mt-8">
          <div aria-hidden="true" className={`relative mb-4 hidden items-center lg:grid lg:gap-4 ${cancellationStages.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
            <span className="cancel-policy-timeline-rule absolute top-1/2 h-px -translate-y-1/2 bg-[#746e68]/75" style={{left:`${50/cancellationStages.length}%`,right:`${50/cancellationStages.length}%`}} />
            {cancellationStages.map((stage, index) => <span key={stage.range} data-policy-tone={stage.tone} className="cancel-policy-timeline-marker relative mx-auto grid size-6 place-items-center rounded-full border border-[#f4f0e9]/70 bg-[#111213] text-[10px] font-semibold leading-none text-[#f4f0e9]" aria-hidden="true">{index + 1}</span>)}
          </div>
          <ol aria-label="Cancellation options in order of time before the rental" className={`grid gap-3 lg:gap-x-4 lg:gap-y-0 ${cancellationStages.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
            {cancellationStages.map((stage, index) => {
              const returnedPercent = Math.max(stage.cashPercent, stage.creditPercent);
              const tone = stage.tone === "emerald"
                ? { border: "border-emerald-200/20", wash: "from-emerald-300/[.09]", text: "text-emerald-100", soft: "text-emerald-200/75", badge: "border-emerald-200/20 bg-emerald-300/[.08]", fill: "bg-emerald-300 shadow-[0_0_15px_rgba(110,231,183,.38)]", icon: "border-emerald-200/20 bg-emerald-300/[.08] text-emerald-200" }
                : stage.tone === "sky"
                  ? { border: "border-sky-200/20", wash: "from-sky-300/[.09]", text: "text-sky-100", soft: "text-sky-200/75", badge: "border-sky-200/20 bg-sky-300/[.08]", fill: "bg-sky-300 shadow-[0_0_15px_rgba(125,211,252,.38)]", icon: "border-sky-200/20 bg-sky-300/[.08] text-sky-200" }
                  : { border: "border-rose-200/20", wash: "from-rose-300/[.08]", text: "text-rose-100", soft: "text-rose-200/75", badge: "border-rose-200/20 bg-rose-300/[.08]", fill: "bg-rose-300 shadow-[0_0_15px_rgba(253,164,175,.35)]", icon: "border-rose-200/20 bg-rose-300/[.08] text-rose-200" };
              return <li key={stage.range} data-policy-tone={stage.tone} className={`relative flex min-w-0 flex-col rounded-[22px] border bg-gradient-to-br to-white/[.018] p-4 text-left shadow-[inset_0_1px_rgba(255,255,255,.045)] sm:p-5 lg:p-6 ${editorial ? "lg:grid" : "lg:row-span-5 lg:grid lg:grid-rows-subgrid lg:pb-7"} ${tone.border} ${tone.wash}`}>
                {!editorial && <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col items-start">
                    <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl border ${tone.icon}`}>
                      {index === 2
                        ? <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="13" r="7.25"/><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4l2.6 1.6M9 2.75h6m-3 0v2.5"/></svg>
                        : <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d="M7 3.75v2.5m10-2.5v2.5M4.75 9h14.5M6.5 5.75h11A2.25 2.25 0 0 1 19.75 8v10A2.25 2.25 0 0 1 17.5 20.25h-11A2.25 2.25 0 0 1 4.25 18V8A2.25 2.25 0 0 1 6.5 5.75Z"/>{index === 0 && <path strokeLinecap="round" strokeLinejoin="round" d="m9 14 2 2 4-4"/>}{index === 1 && <path strokeLinecap="round" strokeLinejoin="round" d="m9 13 2 2 4-4"/>}</svg>}
                    </span>
                    <span data-testid="cancellation-stage-window-label" className="mt-0.5 text-[10px] font-semibold uppercase tracking-[.2em] text-white sm:text-sm">Window {String(index + 1).padStart(2, "0")}</span>
                  </div>
                  <span data-testid="cancellation-stage-choice" className={`mt-1 shrink-0 rounded-full border px-3 py-1.5 text-[10px] font-semibold leading-none ${tone.badge} ${tone.soft}`}>{stage.choice}</span>
                </div>}
                {editorial && <>
                  <div className="cancellation-stage-heading">
                    <EditorialStageGlyph index={index} />
                    {currentPolicy && <span className="cancellation-stage-choice">{stage.choice}</span>}
                  </div>
                  <span data-testid="cancellation-stage-window-label" className="cancellation-stage-window-label">{currentPolicy ? stage.editorialWindow : `Window ${String(index + 1).padStart(2, "0")}`}</span>
                </>}
                <h3 data-testid="cancellation-stage-range" className={`${editorial ? "mt-2 font-display sm:text-xl lg:text-[1.45rem]" : "mt-1 font-sans text-lg"} min-w-0 text-lg font-semibold leading-snug text-white`}>{stage.range}</h3>
                <p data-testid="cancellation-stage-timing" className={editorial ? "mt-1 min-h-10 text-xs leading-5 text-white/55 sm:text-sm" : "mt-1 min-h-10 text-sm leading-6 tracking-[-.02em] text-white/70 sm:text-[15px]"}>{stage.timing}</p>
                <div data-testid="cancellation-stage-amount" className={`cancellation-return-meter mt-4 rounded-2xl border border-white/[.08] bg-black/20 p-3.5 pb-2 sm:p-4 sm:pb-2 ${editorial ? "mt-3 min-h-[6.6rem]" : ""}`} aria-label={`Return amount for ${stage.range}`}>
                  <div className="mb-3 flex items-center justify-between gap-2 text-xs">
                    <span className="text-white/65">Rental value returned</span>
                    <span className="font-semibold tabular-nums text-white">{returnedPercent}%</span>
                  </div>
                  <div role="progressbar" data-progress-state={returnedPercent === 0 ? "zero" : "positive"} aria-label={`Rental value returned under ${stage.range}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={returnedPercent} aria-valuetext={`${returnedPercent}% of rental value, by the option shown`} className="h-2.5 overflow-hidden rounded-full bg-black/55 ring-1 ring-inset ring-white/[.1]">
                    <span aria-hidden="true" className={`block h-full rounded-full transition-[width] duration-500 ${tone.fill}`} style={{ width: `${returnedPercent}%` }} />
                  </div>
                  {!(editorial && currentPolicy) && <p data-testid="cancellation-stage-choice-note" className={`${editorial ? "mt-1.5 text-sm leading-5 text-white/85" : "mt-2 text-base leading-6 text-white"}`}>{stage.choice === "Choose one" ? "Choose one option; refund and credit do not stack." : stage.choice}</p>}
                </div>
                <div data-testid="cancellation-stage-outcome" className={`${editorial ? "mt-3 lg:min-h-[3.55rem]" : "mt-2"} min-w-0 ${editorial && currentPolicy ? "cancellation-stage-summary-outcome" : ""} ${editorial ? "" : "text-white"}`}>
                  {editorial && currentPolicy ? <><p className="font-display text-base font-semibold leading-snug text-white sm:text-lg">{stage.outcome}</p><p className="cancellation-stage-alternative">{stage.alternative}</p></> : <>
                    <p className={`${editorial ? "font-display text-lg leading-snug sm:text-xl lg:text-[1.2rem]" : "font-sans text-base leading-5"} font-semibold ${editorial ? tone.text : "text-white"}`}>{stage.outcome}</p>
                    <p className={`${editorial ? "mt-1 text-xs leading-5 sm:text-sm text-white/60" : "mt-0 text-base leading-6 text-white"}`}>{stage.alternative}</p>
                  </>}
                </div>
              </li>;
            })}
          </ol>

        {includeCompanyCancellation && <div data-policy-company data-policy-company-summary={editorial && currentPolicy ? "current" : undefined} className="mt-4 grid gap-5 rounded-[22px] border border-accent-300/35 bg-[linear-gradient(110deg,rgba(211,164,112,.15),rgba(255,255,255,.025)_55%,rgba(211,164,112,.075))] p-4 shadow-[inset_0_1px_rgba(255,227,176,.14)] sm:mt-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:p-6 lg:p-6">
          {editorial && <span className="company-policy-glyph" aria-hidden="true">
            <svg viewBox="0 0 48 48" fill="none" className="h-10 w-10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M24 5.5 39 11v11.2c0 9.2-6 15.6-15 20.3-9-4.7-15-11.1-15-20.3V11l15-5.5Z" />
              <path d="m16.5 23.8 5 5 10-10.2" />
              <path d="M6 15.5 2.8 17m7-7L8 6.5" strokeWidth="1.2" />
            </svg>
          </span>}
          <div className={`min-w-0 ${editorial ? "company-policy-copy" : "flex items-center"}`}>
            <div className="min-w-0">
              {editorial && currentPolicy && <p className="company-policy-kicker">Separate protection</p>}
              {!editorial && <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-accent-300 sm:text-xs">Separate protection</p>}
              {editorial && !currentPolicy && <p className="company-policy-kicker">{"If " + companyCancellationLabel}</p>}
              <h3 className="mt-1 text-base font-semibold text-white sm:text-base">{editorial && currentPolicy ? companyCancellationForAnyReason ? "If DB Cinema cancels before pickup" : "If equipment is unexpectedly unavailable and DB Cinema cancels before pickup" : editorial ? "Choose a full refund or eligible 130% account credit" : companyCancellationForAnyReason ? "If DB Cinema cancels" : "If equipment is unexpectedly unavailable"}</h3>
              {editorial && currentPolicy && <p className="company-policy-description">Confirmed rental cancelled before pickup: full refund or eligible 130% account credit.</p>}
              {!editorial && <p className="mt-1 text-base leading-6 text-white">{companyCancellationForAnyReason ? "Confirmed rental cancelled before pickup: full refund or eligible 130% account credit." : "If equipment is unexpectedly unavailable and DB cancels before pickup: full refund or eligible 130% account credit."}</p>}
            </div>
          </div>
          {editorial && currentPolicy && <div data-testid="company-cancellation-meter" className="company-cancellation-meter" aria-label="Rental value returned if DB Cinema cancels">
            <div className="company-cancellation-meter-label"><span>Rental value returned</span><strong>100%</strong></div>
            <div role="progressbar" aria-label="Rental value returned if DB Cinema cancels" aria-valuemin={0} aria-valuemax={100} aria-valuenow={100} aria-valuetext="100% rental refund"><span /></div>
          </div>}
          {editorial && currentPolicy ? <div data-testid="company-cancellation-outcome" className="company-cancellation-outcome">Full refund or 130% account credit</div> :
          <div className={`grid grid-cols-2 gap-2 sm:min-w-[300px] ${editorial ? "company-policy-options" : ""}`}>
            <div className="rounded-2xl border border-emerald-200/15 bg-emerald-300/[.06] px-3 py-2.5">
              <p className="text-[10px] text-white/55">To your card</p>
              <p className="mt-0.5 text-sm font-semibold text-emerald-100">100% refund</p>
            </div>
            {editorial && <span className="company-policy-or">OR</span>}
            <div className="rounded-2xl border border-accent-300/20 bg-accent-300/[.07] px-3 py-2.5">
              <p className="text-[10px] text-white/55">Account credit</p>
              <p className="mt-0.5 text-sm font-semibold text-accent-200">{editorial ? "130% account credit" : "130%"}</p>
            </div>
          </div>}
        </div>}
        </div>

        <div className="mt-5 flex flex-col gap-2 border-t border-white/[.09] pt-4 text-xs leading-5 text-white/50 sm:mt-6 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          {editorial && currentPolicy ? <p>Restricted or rejected accounts are not eligible for 130% credit. Timing uses London time and your accepted rental terms.</p> : <>
            <p>{currentPolicy ? "London time: seven-day window uses first item start; 48-hour cutoff uses scheduled pickup." : "Timing follows the cancellation terms accepted with your rental."}{!editorial && " Security and membership fees are separate."}</p>
            <p>Restricted or rejected accounts cannot receive 130% credit. Statutory rights apply. Existing rentals keep accepted terms.</p>
          </>}
        </div>
      </div>
    </section>
  );
}
