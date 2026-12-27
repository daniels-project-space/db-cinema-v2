import { IconArrowRight } from "@/components/icons";
import Link from "next/link";
import { formatGbp } from "@/lib/pricing";
import { CheckoutStepGlyph } from "@/components/checkout/CheckoutStepGlyph";
import { CHECKOUT_AGREEMENT_GROUPS, checkoutAgreementBundleHref } from "@/lib/checkoutAgreementBundles";
import styles from "@/app/checkout/checkout.module.css";

export function AgreementBundleLink({ group, documents }: { group: (typeof CHECKOUT_AGREEMENT_GROUPS)[number]; documents: readonly { kind: string; version: string }[] }) {
  const href = checkoutAgreementBundleHref(group.id, documents);
  if (!href) return null;
  return <a className={styles.agreementBundleLink} aria-label={`${group.title} (opens in a new tab)`} data-testid="checkout-agreement-bundle-link" data-agreement-group={group.id} href={href} target="_blank" rel="noopener noreferrer">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6M9 16h6"/></svg>
    <span data-testid="checkout-agreement-title" className={styles.agreementBundleLabel}>{group.title}</span>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 4h7v7M20 4l-9 9"/><path d="M19 14v5H5V5h5"/></svg>
  </a>;
}

export function DetailsIcon({ kind }: { kind: "email" | "name" | "phone" | "address" | "postcode" }) {
  return <svg className={styles.detailsIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "email" ? <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></> : kind === "name" ? <><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.5-4 3-6 7-6s6.5 2 7 6"/></> : kind === "phone" ? <path d="M5 3h3l2 5-2 1.5a14 14 0 0 0 6.5 6.5l1.5-2 5 2v3a2 2 0 0 1-2 2C10.2 20.5 3.5 13.8 3 5a2 2 0 0 1 2-2Z"/> : kind === "address" ? <><path d="m3 11 9-8 9 8M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></> : <><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2"/></>}
  </svg>;
}

export function StepCard({
  n,
  title,
  sub,
  done,
  children,
  open,
  onContinue,
  onBack,
  backHref,
  guidance,
  pending,
  headingAction,
  delay = 0,
}: {
  n: string;
  title: string;
  sub?: string;
  done?: boolean;
  children: React.ReactNode;
  open: boolean;
  onContinue?: () => void;
  onBack?: () => void;
  backHref?: string;
  guidance?: string[];
  pending?: string;
  headingAction?: React.ReactNode;
  delay?: number;
}) {
  return (
    <section
      hidden={!open}
      aria-labelledby={`checkout-step-heading-${n}`}
      className={`${styles.stepCard} ${styles.stepEnter} ${n === "01" ? styles.stepDetails : ""} relative min-w-0`}
      data-step={n}
      style={{ animationDelay: `${delay}ms` }}
    >
      <header className="relative flex w-full items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 id={`checkout-step-heading-${n}`} data-testid={`checkout-step-heading-${n}`} tabIndex={-1} className={`${styles.stepTitle} ${styles.stepHeading}`}>{title}</h2>
          {open && sub && <p className={`${styles.stepSubtitle} mt-1 text-xs leading-relaxed`}>{sub}</p>}
        </div>
        {headingAction ?? <CheckoutHelpButton />}
        <CheckoutStepGlyph step={n} active={open} />
      </header>
      <div id={`checkout-step-${n}`} className="mt-2" hidden={!open}>
        {children}
        {!done && pending && <p id={`checkout-step-pending-${n}`} role="status" className="mt-4 text-xs leading-relaxed text-white/65">{pending}</p>}
        {!done && !!guidance?.length && <p id={`checkout-step-guidance-${n}`} role="status" className="mt-4 text-xs leading-relaxed text-amber-100/80">To continue, add: {guidance.join(", ")}.</p>}
        {(onBack || backHref || onContinue) && <div className={`${styles.stepActions} mt-3 gap-3 ${n === "03" ? "hidden lg:flex" : "flex"}`}>{backHref && <Link href={backHref} data-testid={`checkout-step-back-${n}`} className={`${styles.backButton} inline-flex items-center justify-center px-4 py-3`}>Back to basket</Link>}{onBack && <button type="button" onClick={onBack} data-testid={`checkout-step-back-${n}`} className={`${styles.backButton} px-5 py-3`}>{n === "03" ? "Back to fulfilment" : "Back to details"}</button>}{onContinue && <button type="button" data-testid={`checkout-step-continue-${n}`} aria-label={`Continue to ${n === "02" ? "agreements" : "fulfilment"}`} disabled={!done} aria-describedby={!done ? [pending && `checkout-step-pending-${n}`, guidance?.length && `checkout-step-guidance-${n}`].filter(Boolean).join(" ") || undefined : undefined} onClick={onContinue} className={`${styles.continueButton} flex min-w-0 flex-1 items-center justify-center gap-2 py-3`}><span data-testid={`checkout-step-continue-full-${n}`} className={styles.stepContinueFull}>{n === "02" ? "Continue to agreements" : "Continue to fulfilment"}</span><span data-testid={`checkout-step-continue-compact-${n}`} className={styles.stepContinueCompact} aria-hidden="true">Continue</span> <IconArrowRight className="h-4 w-4" /></button>}</div>}
      </div>
    </section>
  );
}

export function CheckoutHelpButton() {
  return <button type="button" aria-label="Open Gaffer help" aria-haspopup="dialog" data-testid="checkout-gaffer-help"
    onClick={(event) => window.dispatchEvent(new CustomEvent("dbc:open-gaffer-chat", { detail: { returnFocus: event.currentTarget } }))}
    className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-white/[.035] px-2.5 text-xs font-medium text-amber-100/90 transition-colors hover:border-amber-200/35 hover:bg-amber-200/[.07] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-5a7.5 7.5 0 1 1 17-4.5Z"/><path d="M8 11h8M8 14h5"/></svg>
    <span>Help</span>
  </button>;
}

export function CancellationProtectionLink({ version }: { version: string }) {
  return (
    <Link href={`/legal/cancellation?version=${encodeURIComponent(version)}`} target="_blank" rel="noopener noreferrer">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3 5 6v5c0 4 2.8 7.7 7 10 4.2-2.3 7-6 7-10V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>
      </svg>
      <span>Cancellation protection</span><strong>Free</strong>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
    </Link>
  );
}

export function Row({ label, value, muted, saving }: { label: string; value: number; muted?: boolean; saving?: boolean }) {
  return (
    <div data-secondary-charge={muted ? "true" : undefined} className={`grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 ${saving ? "text-emerald-300" : muted ? "text-[11px] text-white/40" : "text-white/60"}`}>
      <span className="[overflow-wrap:anywhere]">{label}</span>
      <span className="whitespace-nowrap text-right font-mono">{saving && value < 0 ? `−${formatGbp(-value)}` : formatGbp(value)}</span>
    </div>
  );
}
