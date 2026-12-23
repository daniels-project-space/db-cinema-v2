"use client";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { TIERS, MEMBERSHIP_TERMS_VERSION } from "@/lib/membership";
import { useAccount } from "./account/AccountProvider";
import { SubscriptionBenefitSymbol } from "./SubscriptionBenefitSymbol";
type Suggestion = {
  intro: "trial" | "none";
  membershipCreditApplied: number;
  membershipSignupOfferSaving: number;
  tier: string;
  name: string;
  monthlyFee: number;
  monthlyCredit: number;
  rentalSaving: number;
  deliverySaving: number;
  initialFee: number;
  netSaving: number;
  depositWaived: boolean;
};
import type { MembershipSelection } from "../../shared/membershipSelection";
export type { MembershipSelection } from "../../shared/membershipSelection";
const membershipMoney = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const membershipMonthlyMoney = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const goldOrbSparks = [
  [15, 31, 2, 0], [23, 12, 3, 3], [40, 4, 2, 5], [65, 8, 2, 1],
  [78, 20, 4, 4], [91, 28, 2, 2], [96, 53, 2, 6], [84, 69, 3, 1],
  [77, 90, 2, 5], [54, 95, 4, 3], [34, 86, 2, 7], [18, 75, 3, 2],
  [7, 57, 2, 4], [32, 24, 1, 6], [69, 72, 1, 0], [6, 32, 1, 7],
  [9, 17, 1, 2], [28, 6, 1, 5], [53, 9, 2, 2], [73, 4, 1, 3],
  [89, 11, 2, 6], [93, 72, 1, 5], [89, 83, 2, 0], [61, 93, 2, 6],
  [40, 93, 1, 2], [26, 91, 2, 4], [13, 85, 1, 1], [3, 42, 2, 5],
  [10, 52, 2, 1], [15, 63, 1, 5], [21, 80, 2, 0], [25, 28, 2, 4],
  [37, 15, 2, 5], [46, 10, 1, 3], [60, 16, 2, 4], [81, 29, 1, 6],
  [85, 42, 3, 2], [91, 59, 2, 0], [73, 82, 2, 7], [47, 88, 1, 1],
  [5, 23, 1, 4], [16, 16, 2, 7], [21, 37, 1, 2], [39, 11, 1, 6],
  [58, 4, 1, 5], [76, 11, 2, 3], [84, 16, 1, 2], [95, 19, 3, 1],
  [95, 38, 1, 4], [98, 62, 1, 7], [90, 77, 3, 5], [80, 95, 1, 2],
  [70, 88, 2, 3], [58, 89, 1, 7], [47, 98, 1, 4], [33, 95, 2, 6],
  [28, 79, 1, 2], [9, 79, 2, 5], [4, 67, 1, 3], [14, 45, 1, 1],
  [24, 21, 1, 2], [35, 8, 2, 6], [48, 4, 1, 4], [69, 13, 1, 0],
  [80, 8, 2, 3], [92, 23, 1, 5], [97, 44, 2, 7], [96, 68, 1, 2],
  [85, 88, 2, 1], [65, 92, 1, 6], [53, 89, 2, 4], [23, 86, 1, 3],
] as const;

export function CheckoutMembership({
  suggestions,
  selected,
  onChange,
  appliedSavings,
  variant = "basket",
  compact: compactLayout = false,
  loading = false,
}: {
  variant?: "basket" | "checkout";
  compact?: boolean;
  loading?: boolean;
  suggestions?: Suggestion[];
  selected: MembershipSelection | null;
  onChange: (s: MembershipSelection | null) => void;
  appliedSavings?: {
    weekendSaving: number;
    rentalSaving: number;
    deliveryReduction: number;
    membershipFee: number;
    membershipCreditApplied: number;
    membershipSignupOfferSaving?: number;
    membershipNetSaving: number;
    membershipOffer?: {
      tier: string;
      netSaving: number;
      state: "join" | "selected" | "current";
    } | null;
    securityWaiverReason?: string;
  };
}) {
  const irisId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const { me } = useAccount(),
    [open, setOpen] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const celebrationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const consentId = useId();
  const card = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const lastCard = useRef<{tier: string; height: number} | null>(null);
  useEffect(
    () => () => {
      if (celebrationTimer.current) clearTimeout(celebrationTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (!selected?.termsAccepted) {
      setCelebrating(false);
      if (celebrationTimer.current) clearTimeout(celebrationTimer.current);
    }
  }, [selected?.termsAccepted, selected]);
  const quotedOffer = appliedSavings?.membershipOffer;
  const current =
      appliedSavings && "membershipOffer" in appliedSavings
        ? quotedOffer?.state === "current"
          ? TIERS.find((t) => t.key === quotedOffer.tier)
          : undefined
        : me?.membershipActive
          ? TIERS.find((t) => t.key === me.membershipTier)
          : undefined,
    chosen = selected ? TIERS.find((t) => t.key === selected.tier) : undefined,
    recommend = suggestions?.find((offer) => offer.netSaving > 0),
    recommendedTier = TIERS.find((t) => t.key === recommend?.tier) ?? TIERS[0],
    tier = chosen ?? current;
  const quotedTier = TIERS.find((t) => t.key === quotedOffer?.tier);
  // Callers fence quotes by the full basket/account request key. A finished
  // quote owns its offer and amount; monthly fees are not a quote identifier.
  const appliedNetSaving = appliedSavings
    ? appliedSavings.membershipNetSaving
    : selected
      ? suggestions?.find((offer) => offer.tier === selected.tier)?.netSaving ?? 0
      : 0;
  const potentialNetSaving = recommend
    ? Math.round(recommend.netSaving * 100) / 100
    : 0;
  const saving = quotedOffer
    ? quotedOffer.netSaving
    : tier
      ? appliedNetSaving
      : potentialNetSaving;
  const pending = loading && !appliedSavings && !recommend && !!lastCard.current;
  const showMembershipCard =
    pending || !!selected || saving > 0 || (!!current && !appliedSavings);
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open && !removeOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const scroll = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current?.focus();
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setRemoveOpen(false);
      }
      if (e.key === "Tab") {
        const nodes = dialog.current?.querySelectorAll<HTMLElement>(
          'button, a[href], input, [tabindex="0"]',
        );
        if (!nodes?.length) return;
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (
          e.shiftKey &&
          (document.activeElement === first ||
            document.activeElement === dialog.current)
        ) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", keys);
    return () => {
      document.body.style.overflow = scroll;
      document.removeEventListener("keydown", keys);
      previous?.focus();
    };
  }, [open, removeOpen]);
  const displayTier = quotedTier ?? tier ?? recommendedTier;
  const monthlyRate = membershipMonthlyMoney.format(displayTier.monthlyGbp);
  const aperture = displayTier.key === "pro" || displayTier.key === "studio";
  const goldArtwork = !aperture;
  useEffect(() => {
    if (loading || !showMembershipCard || !card.current) return;
    if (lastCard.current && lastCard.current.tier !== displayTier.key &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const transition = content.current?.animate(
        [{opacity: 0.3, transform: 'translateY(4px)'}, {opacity: 1, transform: 'translateY(0)'}],
        {duration: 240, easing: 'cubic-bezier(0.16,1,0.3,1)'},
      );
      lastCard.current = {tier: displayTier.key, height: card.current.getBoundingClientRect().height};
      return () => transition?.cancel();
    }
    lastCard.current = {tier: displayTier.key, height: card.current.getBoundingClientRect().height};
  }, [loading, showMembershipCard, displayTier.key]);
  const savingParts = membershipMoney.formatToParts(saving);
  const formattedSaving = savingParts.map(({ value }) => value).join("");
  const wholeSaving = savingParts
    .filter(({ type }) => type === "integer")
    .map(({ value }) => value).join("");
  const savingsHook = saving > 0 ? `Subscribe to save ${formattedSaving}` : null;
  const confirmed = !!selected?.termsAccepted;
  const confirmSelection = () => {
    if (current || confirmed) return;
    onChange({
      tier: selected?.tier ?? displayTier.key,
      intro: "none",
      termsAccepted: true,
      accountTermsAcceptedVersion: selected?.accountTermsAcceptedVersion,
      privacyNoticeAcceptedVersion: selected?.privacyNoticeAcceptedVersion,
    });
    setCelebrating(true);
    if (celebrationTimer.current) clearTimeout(celebrationTimer.current);
    celebrationTimer.current = setTimeout(() => setCelebrating(false), 2200);
  };
  const compact = compactLayout || variant === "checkout";
  const removeSelection = () => {
    if (variant === "checkout") setRemoveOpen(true);
    else onChange(null);
  };
  return (
    <>
    {showMembershipCard && <section
      ref={card}
      data-testid="membership-upsell"
      data-membership-design={aperture ? "aperture" : "gold"}
      data-membership-placement={variant}
      aria-busy={pending || undefined}
      style={pending ? {minHeight: lastCard.current?.height} : undefined}
      data-membership-compact={compact || undefined}
      aria-label="Subscription for your rental"
      data-membership-selected={confirmed || undefined}
      data-membership-celebrating={celebrating || undefined}
      className="membership-pitch relative my-3"
    >
      {!current && !pending && (
        <button
          type="button"
          data-testid={!selected ? "add-membership" : "confirm-membership-card"}
          className="membership-card-select absolute inset-0 z-[1] rounded-2xl"
          aria-label={
            confirmed
              ? `${displayTier.name} subscription selected`
              : saving > 0
                ? savingsHook!
                : `Confirm ${displayTier.name} subscription at ${monthlyRate} per month`
          }
          aria-pressed={confirmed}
          aria-describedby={consentId}
          onClick={confirmSelection}
        />
      )}
      {aperture && <div className="membership-pitch-art" aria-hidden="true">
        <span className="membership-iris-glint" />
        <svg className="membership-iris-blades" viewBox="0 0 800 533" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
          <defs>
            <radialGradient id={`${irisId}-fade`}>
              <stop offset="68%" stopColor="white" />
              <stop offset="100%" stopColor="white" stopOpacity="0" />
            </radialGradient>
            <mask id={`${irisId}-mask`} maskUnits="userSpaceOnUse" x="410" y="115" width="290" height="290">
              <circle cx="555" cy="260" r="145" fill={`url(#${irisId}-fade)`} />
            </mask>
          </defs>
          <image href="/images/membership-cinema-iris.webp" width="800" height="533" />
          <g mask={`url(#${irisId}-mask)`}>
            <image className="membership-iris-blade-rotation" href="/images/membership-cinema-iris.webp" width="800" height="533" />
          </g>
        </svg>
        <span className="membership-iris-dust" />
      </div>}
      {goldArtwork && !pending && <span className="membership-gold-atmosphere" aria-hidden="true">
        <span className="membership-gold-light-cone" />
        <span className="membership-gold-particle-wake" />
        <span className="membership-gold-dust" />
        <span className="membership-gold-streaks" />
        <span className="membership-gold-bokeh" />
        <span className="membership-gold-starfield" />
        <span className="membership-gold-light-trails" />
        <span className="membership-gold-ember-ribbon" />
        <span className="membership-gold-spark-shower" />
      </span>}
      {celebrating && (
        <div
          className="membership-celebration absolute inset-0 z-[3] overflow-hidden rounded-2xl"
          aria-hidden="true"
          data-testid="membership-celebration"
        >
          <div className="membership-selection-wave" />
          <div className="membership-selection-shimmer" />
          {Array.from({ length: 36 }, (_, i) => {
            const angle = (i * Math.PI * 2) / 36;
            return (
              <i
                key={i}
                className={`membership-confetti ${i % 3 === 0 ? "membership-confetti-star" : ""}`}
                style={
                  {
                    "--confetti-x": `${Math.cos(angle) * (70 + (i % 6) * 16)}px`,
                    "--confetti-y": `${Math.sin(angle) * (100 + (i % 5) * 25) - 45}px`,
                    "--confetti-spin": `${(i % 2 ? 1 : -1) * (160 + i * 19)}deg`,
                    "--confetti-delay": `${(i % 6) * 24}ms`,
                    background: ["#ffe3ad", "#e8c17a", "#fff7e7", "#c9964e"][
                      i % 4
                    ],
                  } as CSSProperties
                }
              />
            );
          })}
        </div>
      )}
      <div ref={content} className="membership-pitch-content pointer-events-none relative z-[2]">
        {pending ? <div role="status" className="py-2">
          <div aria-hidden="true" className="h-8 w-4/5 rounded-lg bg-white/5 motion-safe:animate-pulse" />
          <p className="mt-3 text-[10px] text-white/45">Updating rental savings…</p>
        </div> : <>
          <div className="membership-offer-main">
            {goldArtwork && savingsHook && <>
              <span className="membership-gold-spill" aria-hidden="true" />
              <span className="membership-gold-hero-dust" aria-hidden="true" />
              <span className="membership-gold-near-field" aria-hidden="true" />
              <span className="membership-gold-elliptic-trails" aria-hidden="true" />
            </>}
            <header className="membership-offer-header">
              <p className="membership-tier-kicker">{displayTier.name}{aperture ? " membership" : ""}</p>
              <h2 className="membership-offer-title">
                {current ? "Your membership" : aperture ? "Subscribe & Save" : <>
                  <strong>{monthlyRate}</strong>
                  <span><span className="membership-rate-separator" aria-hidden="true">/</span> <span className="sr-only">per </span>month</span>
                </>}
              </h2>
            </header>
            {savingsHook && <div className="membership-offer-saving" data-wide-amount={wholeSaving.length >= 3 || undefined} data-long-amount={wholeSaving.length >= 5 || undefined}>
              {!aperture && <span className="membership-orb-trail" aria-hidden="true" />}
              {goldArtwork && <span className="membership-orb-particles" aria-hidden="true">
                <span className="membership-orb-constellation" />
                <span className="membership-orb-diffraction" />
                <span className="membership-orb-corona" />
                <span className="membership-orb-satellite" />
                <span className="membership-orb-halo" />
                <span className="membership-orb-lens-scatter" />
                <span className="membership-orb-caustics" />
                <span className="membership-orb-embers" />
                <span className="membership-orb-flare" />
                <span className="membership-orb-ribbons" />
                <span className="membership-orb-comets" />
                <span className="membership-orb-sparkstream" />
                <span className="membership-orb-spark-fan" />
                <span className="membership-orb-filaments" />
                <span className="membership-orb-foreground" />
                <span className="membership-orb-star-glints" />
                <span className="membership-orb-comet-tracks" />
                <span className="membership-orb-spark-orbits" />
                <span className="membership-orb-ejecta">
                  {[8, 24, 41, 53, 65, 88, 103, 117, 134, 151, 168, 189, 205, 228, 240, 262, 278, 299, 316, 339].map((angle, index) => (
                    <span key={angle} style={{
                      "--ember-angle": `${angle}deg`,
                      "--ember-delay": `-${index * 0.63}s`,
                      "--ember-duration": `${5 + index % 4}s`,
                    } as CSSProperties} />
                  ))}
                </span>
                {goldOrbSparks.map(([left, top, size, delay]) => (
                  <i key={`${left}-${top}`} style={{
                    "--spark-left": `${left}%`,
                    "--spark-top": `${top}%`,
                    "--spark-size": `${size}px`,
                    "--spark-delay": `-${delay}s`,
                  } as CSSProperties} />
                ))}
              </span>}
              {!aperture && <span className="membership-saving-label">{current ? "Saved" : "Save"}</span>}
              <strong className="membership-savings-amount"
                data-testid={tier ? "applied-membership-savings" : "potential-membership-savings"}
                aria-label={savingsHook}
              >{savingParts.map(({ type, value }, index) => (
                <span key={index} data-money-part={type}>{value}</span>
              ))}</strong>
              <span className="membership-saving-caption">{aperture ? (confirmed || current ? "rental savings" : "estimated savings") : variant === "basket" ? "on this basket" : "on this rental"}</span>
            </div>}
          </div>
          {!current && <ul data-testid="membership-pitch-benefits" aria-label="Subscription benefits" className="membership-offer-benefits">
            {[
              { glyph: "Credits stack", label: <><strong>{membershipMoney.format(displayTier.monthlyCredit)}</strong><span>{aperture ? " monthly rental credit" : " credit per paid month"}</span></> },
              { glyph: "Delivery", label: displayTier.key === "studio" ? <><strong>One London delivery</strong> included monthly</> : <><strong>{displayTier.deliveryPct}%</strong><span> off future delivery</span></> },
              ...(displayTier.weekend ? [
                { glyph: "Weekend deals", label: <><strong>Weekend deals</strong><span> · save up to £100</span></>, secondary: true },
              ] : []),
              ...(!aperture ? [
                { glyph: "Rental credit", label: "Use credit on gear" },
              ] : []),
              displayTier.filmFund
                ? { glyph: "Film Fund", label: <><strong>Film Fund entry</strong><span> included when open</span></>, secondary: true }
                : { glyph: "Film Fund", label: <><strong>£15</strong><span> Film Fund entry</span></> },
            ].map(({ glyph, label, secondary }, index) => (
              <li key={glyph} className={secondary ? "membership-offer-secondary" : undefined}>
                <SubscriptionBenefitSymbol benefit={glyph} index={index} /><span>{label}</span>
              </li>
            ))}
          </ul>}
          {!current && <div className="membership-offer-footer">
            <label className="membership-offer-join">
              <input
                type="checkbox"
                checked={confirmed}
                aria-describedby={consentId}
                onClick={(e) => {
                  if (variant === "checkout" && confirmed) {
                    e.preventDefault();
                    removeSelection();
                  }
                }}
                onChange={(e) => {
                  if (e.target.checked) confirmSelection();
                  else if (selected && variant !== "checkout") removeSelection();
                }}
                className="membership-offer-checkbox"
              />
              <span className="membership-offer-join-copy">
                <strong>{confirmed ? `${displayTier.name} added` : aperture ? `Add ${displayTier.name} · ${monthlyRate}/month` : "Monthly subscription"}</strong>
                <small id={consentId}>I agree to the terms and {monthlyRate}/month renewal. Cancel in account settings.</small>
              </span>
            </label>
            {!aperture && !confirmed && <span className="membership-offer-cta" aria-hidden="true">Add {displayTier.name} to my rental <span>→</span></span>}
            <div className="membership-offer-links">
              {variant !== "checkout" && <button type="button" data-testid="membership-benefits" onClick={() => setOpen(true)} className="membership-benefits-link">Plan benefits</button>}
              <Link href={`/legal/membership?version=${MEMBERSHIP_TERMS_VERSION}`} target="_blank" className="membership-benefits-link">Subscription terms</Link>
            </div>
          </div>}
          {selected && <div className="membership-offer-selected" role="status">
            <span>{confirmed ? "Monthly terms accepted" : "Confirm the monthly terms"}</span>
            <button type="button" data-testid="remove-membership" onClick={removeSelection}>Remove</button>
          </div>}
          {selected && !current && <p className="membership-next-booking-note">Future perks start on your next rental.{!me && " Membership creates an account. Verify your email to access it."}</p>}
        </>}
      </div>
    </section>}
      {removeOpen && createPortal(
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/75 p-5 backdrop-blur-lg" onClick={() => setRemoveOpen(false)}>
          <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={`${consentId}-remove-title`} aria-describedby={`${consentId}-remove-copy`} data-testid="membership-remove-dialog" onClick={e => e.stopPropagation()} className="w-full max-w-sm rounded-3xl border border-accent-300/25 bg-[#151a17] p-6 shadow-[0_0_70px_#acd17c12]">
            <h2 id={`${consentId}-remove-title`} className="font-display text-3xl text-white">Are you sure?</h2>
            <p id={`${consentId}-remove-copy`} className="mt-3 text-sm leading-6 text-white/65">
              {saving > 0 ? <>If you remove the subscription, you’ll lose <strong className="text-accent-200">{formattedSaving} in savings on this booking</strong> and the other great membership benefits.</> : <>Removing the subscription also removes its credit and future membership benefits.</>}
            </p>
            <div className="mt-5 grid gap-2">
              <button type="button" data-testid="keep-membership" onClick={() => setRemoveOpen(false)} className="btn-primary w-full py-3 text-sm">{saving > 0 ? "Keep my savings" : "Keep my membership"}</button>
              <button type="button" data-testid="confirm-remove-membership" onClick={() => {setRemoveOpen(false);onChange(null);}} className="w-full rounded-xl border border-white/10 py-3 text-xs text-white/55">Remove membership</button>
            </div>
          </div>
        </div>, document.body
      )}
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[150] flex items-center justify-center bg-black/80 p-4 backdrop-blur-xl"
            onClick={() => setOpen(false)}
          >
            <div
              ref={dialog}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label="Subscription benefits"
              className="relative max-h-[85vh] w-full max-w-3xl overflow-auto rounded-3xl border border-accent-300/20 bg-[#151a17] p-6 sm:p-9"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => setOpen(false)}
                className="absolute right-5 top-4 text-sm text-white/55"
                aria-label="Close subscription benefits"
              >
                ✕
              </button>
              <p className="text-[10px] uppercase tracking-[.2em] text-accent-300">
                Monthly subscriptions · keep the momentum
              </p>
              <h2 className="mt-3 font-display text-3xl text-white">
                {savingsHook ?? `${displayTier.name} subscription`}
              </h2>
              <p className="mt-3 text-sm leading-6 text-white/50">
                Your £{displayTier.monthlyGbp} monthly fee becomes £{displayTier.monthlyCredit.toFixed(2)} in rental credit,
                stacking for a year.
              </p>
              <div className="mt-6">
                {[displayTier].map((t) => {
                  return (
                  <div
                    key={t.key}
                    data-testid={`membership-benefit-${t.key}`}
                    className={`rounded-2xl border p-4 ${t.key === recommend?.tier ? "border-accent-300/40 bg-accent-300/[.05]" : "border-white/10"}`}
                  >
                    <p className="text-lg text-white">{t.name}</p>
                    <p className="mt-1 text-[10px] text-white/40">
                      Monthly subscription
                    </p>
                    <p className="mt-2 text-2xl text-accent-200">
                      £{t.monthlyGbp}
                      <span className="text-xs text-white/40"> / month</span>
                    </p>
                    <p className="mt-1 text-xs text-white/70">
                      £{t.monthlyCredit.toFixed(2)} monthly credit
                    </p>
                    <ul className="mt-4 space-y-2 text-[11px] leading-5 text-white/45">
                      {t.perks.slice(2).map((p, index) => (
                        <li key={p} className="flex items-start gap-2">
                          <SubscriptionBenefitSymbol
                            benefit={p}
                            index={index}
                          />
                          <span>{p}</span>
                        </li>
                      ))}
                    </ul>
                    {!current && (
                      <>
                      <p className="mt-4 text-[10px] leading-4 text-white/55">
                        Selecting confirms the <Link href={`/legal/membership?version=${MEMBERSHIP_TERMS_VERSION}`} target="_blank" className="underline">membership terms</Link> and £{t.monthlyGbp}/month renewal. Cancel in account settings.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          confirmSelection();
                          setOpen(false);
                        }}
                        className="btn-ghost mt-4 w-full py-2 text-xs"
                      >
                        {confirmed ? "Membership selected" : "Start my membership now"}
                      </button>
                      </>
                    )}
                  </div>
                );})}
              </div>
              <p className="mt-5 text-xs text-white/40">
                Paid monthly membership. This first rental still requires
                verification and saved-card consent. Cancel renewal in
                account settings.
              </p>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
