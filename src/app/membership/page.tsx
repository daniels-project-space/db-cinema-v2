"use client";

import { useCheckoutStatus, CheckoutPauseNotice } from "@/components/cart/CheckoutStatus";
import { useState, useRef } from "react";
import { MembershipHero } from "@/components/MembershipHero";
import { MembershipPlanCard } from "@/components/MembershipPlanCard";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { SiteHeader } from "@/components/SiteHeader";
import { useAccount } from "@/components/account/AccountProvider";
import { TIERS, BENEFITS, MEMBERSHIP_TERMS_VERSION, type IntroOffer } from "@/lib/membership";
import { Reveal } from "@/components/Reveal";
import { Tilt } from "@/components/Tilt";
import Link from "next/link";
import { IconCheck } from "@/components/icons";

export default function MembershipPage() {
  const account = useAccount();
  const checkout = useCheckoutStatus("membership");
  const start = useAction(api.checkout.startMembership);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [intro, setIntro] = useState<IntroOffer>("trial");
  const [accepted, setAccepted] = useState(false);
  const request = useRef<Record<string, string>>({});

  const current = account.me?.membershipActive ? account.me.membershipTier : null;

  async function subscribe(key: string) {
    if (!checkout.enabled) return;
    if (!account.token) {
      window.location.href = "/account";
      return;
    }
    setBusy(key);
    setErr(null);
    const offer = account.me?.membershipIntroUsed ? "none" : intro;
    const requestKey = `${key}:${offer}`;
    try {
      if (!accepted) throw Error("Please accept the membership terms.");
      request.current[requestKey] ??= crypto.randomUUID();
      const { url } = await start({ token: account.token, tier: key, origin: window.location.origin, intro: offer, termsVersion: MEMBERSHIP_TERMS_VERSION, requestId: request.current[requestKey] });
      window.location.href = url;
    } catch (e: any) {
      if (e?.data?.code === "MEMBERSHIP_CHECKOUT_EXPIRED") delete request.current[requestKey];
      setErr(e?.data?.message ?? e?.message ?? "Couldn't start checkout");
      setBusy(null);
    }
  }

  return (
    <>
      <SiteHeader />
      <main className="section-window membership-page mx-auto max-w-5xl px-6 py-14">
        <MembershipHero />
      {!checkout.enabled && <div className="membership-checkout-notice mx-auto max-w-5xl px-6"><CheckoutPauseNotice loading={checkout.loading} retry={checkout.retry}/></div>}
        <section className="membership-steps mx-auto mt-6 max-w-2xl rounded-2xl border border-white/10 p-5" aria-label="How membership works">
          <h2 className="font-display text-lg text-white">Membership, in three steps</h2>
          <ol className="mt-4 grid gap-2.5 text-sm leading-5 text-white/65">
            <li className="flex gap-3 rounded-xl border border-white/[.07] bg-white/[.02] p-3">
              <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-accent-300/25 bg-accent-300/[.08] font-mono text-xs text-accent-200">1</span>
              <span><strong className="text-white/90">Pay monthly.</strong> Paid months add plan credit; it stacks and lasts one year.</span>
            </li>
            <li className="flex gap-3 rounded-xl border border-white/[.07] bg-white/[.02] p-3">
              <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-accent-300/25 bg-accent-300/[.08] font-mono text-xs text-accent-200">2</span>
              <span><strong className="text-white/90">One rental saving.</strong> Pro/Studio weekend deals and Encore don’t stack; checkout applies the larger eligible saving. Paid-month credit is separate.</span>
            </li>
            <li className="flex gap-3 rounded-xl border border-white/[.07] bg-white/[.02] p-3">
              <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-accent-300/25 bg-accent-300/[.08] font-mono text-xs text-accent-200">3</span>
              <span><strong className="text-white/90">See the full price.</strong> Checkout shows security terms before payment; rental verification still applies.</span>
            </li>
          </ol>
          <details className="mt-4 border-t border-white/10 pt-3 text-xs leading-6 text-white/55">
            <summary className="cursor-pointer text-white/80">Joining with a rental: thresholds and first-booking details</summary>
            <p className="mt-2">Starter is available from £100 of rental and delivery charges before VAT; Pro from £200; Studio from £300. Any separately payable rental-security amount does not count towards these thresholds. A paid plan added in rental checkout includes a one-time joining credit: £5 for Starter or £10 for Pro and Studio.</p>
            <p className="mt-2">Earned and refund credit can pay remaining eligible rental and delivery charges after a saving. Credit cannot pay membership fees or separately payable rental security.</p>
            <p className="mt-2">Your first paid month’s credit can pay the remaining rental charge after savings. Membership does not itself waive rental-security terms or authorise future rental claims; those are shown in the final quote and accepted rental agreement. Other rental perks begin after your first clean completed rental and while your paid membership is active.</p>
          </details>
        </section>
        {!current && <section className="membership-welcome mx-auto mt-8 max-w-2xl" aria-label="Choose your welcome offer">
          {!account.me?.membershipIntroUsed && <><p className="mb-3 text-center text-sm text-white/60">Choose your first chapter</p><div className="grid gap-3 sm:grid-cols-2">
            {[{ key: "trial" as const, title: "Your first week, on us", summary: "7 days free, then monthly renewal.", detail: "£0 membership fee for 7 days, then your plan renews monthly. No paid monthly credit is issued during the free week. Rental verification and the security terms in each accepted rental agreement still apply." }, { key: "none" as const, title: "Start with your next shoot", summary: "Pay today; use the first month’s credit on a rental.", detail: "Pay the first month today. Add it in your rental checkout to use the first month’s credit on that rental. Any unused credit stays on your account after payment." }].map(o => <div className="membership-offer-choice" key={o.key}>
              <button onClick={() => setIntro(o.key)} aria-pressed={intro === o.key} className={`w-full rounded-2xl border p-4 text-left transition ${intro === o.key ? "border-accent-300/50 bg-accent-300/[.07] shadow-[0_0_35px_#acd17c0b]" : "border-white/10 bg-white/[.02]"}`}>
                <span className="block text-sm font-medium text-white">{o.title}</span>
                <span className="membership-offer-summary mt-2 block text-xs leading-relaxed text-white/60">{o.summary}</span>
                <span className="membership-offer-long mt-2 block text-xs leading-relaxed text-white/45">{o.detail}</span>
              </button>
            </div>)}
          </div><details className="membership-offer-details"><summary>Full offer details</summary><p><strong>Your first week, on us.</strong> £0 membership fee for 7 days, then your plan renews monthly. No paid monthly credit is issued during the free week. Rental verification and the security terms in each accepted rental agreement still apply.</p><p><strong>Start with your next shoot.</strong> Pay the first month today. Add it in your rental checkout to use the first month’s credit on that rental. Any unused credit stays on your account after payment.</p></details></>}
          <label className="mt-5 flex items-start justify-center gap-2 text-xs text-white/55"><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} className="mt-0.5 accent-[#acd17c]"/><span>I agree to the <Link href={`/legal/membership?version=${MEMBERSHIP_TERMS_VERSION}`} className="text-accent-300 underline">membership terms</Link>, monthly renewal and selected welcome offer. Cancel in account settings.</span></label>
        </section>}
        <div id="membership-plans" className="membership-plans mt-8 scroll-mt-28 grid grid-cols-1 gap-5">
          {TIERS.map((t, i) => {
            const isCurrent = current === t.key;
            const featured = t.key === "pro";
            return (
              <Reveal key={t.key} delay={i * 80} className={i === 2 ? "membership-plan-last" : ""}>
                <Tilt max={featured ? 5 : 4} className="h-full">
                  <MembershipPlanCard tier={t} onSelect={() => subscribe(t.key)} disabled={!checkout.enabled || !!current || busy !== null || !accepted} label={isCurrent ? "Your subscription" : checkout.loading ? "Checking checkout…" : checkout.retry ? "Checkout status unavailable" : !checkout.enabled ? "Checkout temporarily paused" : busy === t.key ? "…" : `Subscribe to ${t.name}`} />
                </Tilt>
              </Reveal>
            );
          })}
        </div>
        {err && <div className="membership-error mt-4 text-center text-sm text-red-300">{err}</div>}

        {/* benefit comparison chart */}
        <Reveal className="membership-benefits mt-16">
          <div className="membership-benefit-wrap">
            <h2 className="font-display text-2xl font-bold text-white">
              What&apos;s <span className="serif-accent gradient-text text-[1.06em]">included</span>
            </h2>
            <p className="membership-benefit-hint" aria-hidden="true">↔ <span>Swipe to compare tiers</span></p>
            <div className="membership-benefit-scroll overflow-x-auto" role="region" aria-label="Membership tier comparison" tabIndex={0}>
            <table className="mt-5 w-full min-w-[520px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-white/10">
                  <th className="py-3 text-left font-medium text-white/40">Benefit</th>
                  {TIERS.map((t) => (
                    <th key={t.key} className="px-3 py-3 text-center font-display font-semibold text-white/85">
                      {t.name}
                      <div className="font-mono text-[11px] font-normal text-white/35">£{t.monthlyGbp}/mo</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {BENEFITS.map((b) => (
                  <tr key={b.label} className="border-b border-white/5 transition-colors hover:bg-white/[0.02]">
                    <td className="py-3 text-white/60">{b.label}</td>
                    {TIERS.map((t) => {
                      const v = b.get(t);
                      return (
                        <td key={t.key} className="px-3 py-3 text-center">
                          {v === true ? (
                            <IconCheck className="mx-auto h-4 w-4 text-emerald-400" />
                          ) : v === false ? (
                            <span className="text-white/15">—</span>
                          ) : (
                            <span className="font-mono font-medium text-white/85">{v}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </Reveal>

        <div className="membership-film-fund mt-12 rounded-3xl border border-white/10 bg-white/[.02] p-6 text-center"><p className="font-mono text-[10px] uppercase tracking-[.2em] text-white/40">DB Cinema Film Fund · coming soon</p><h2 className="mt-2 font-display text-2xl text-white">Your story deserves a set.</h2><p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-white/50">Two judged rounds a year. Seven days of gear for the selected project, two for the runner-up. Pro and Studio include application entry; Starter entry is £15; nonmembers pay £30, once per project. No purchases or applications are open yet.</p><Link href="/film-fund" className="mt-4 inline-block text-sm text-accent-300">Meet the Film Fund →</Link></div>
        {current && <p className="membership-current mt-6 text-center text-sm text-white/60">Your membership is active. <Link href="/account?tab=membership" className="text-accent-300 underline">Manage or cancel in account settings</Link>.</p>}

        <p className="membership-renewal-note mt-8 text-center font-mono text-[11px] uppercase tracking-[0.15em] text-white/30">
          Monthly renewal · cancel before renewal in account settings · credit is not cash
        </p>
      </main>
    </>
  );
}
