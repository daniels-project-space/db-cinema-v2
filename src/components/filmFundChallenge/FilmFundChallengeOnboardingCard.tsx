import Link from "next/link";

export function FilmFundChallengeOnboardingCard() {
  return (
    <section className="mt-8 rounded-3xl border border-accent-300/20 bg-white/[.03] p-5" aria-labelledby="challenge-onboard-title">
      <p className="text-[11px] uppercase tracking-[.16em] text-accent-300/80">Film Fund Challenge · open</p>
      <h2 id="challenge-onboard-title" className="mt-2 font-display text-2xl text-white">Start Film Fund Challenge onboarding</h2>
      <p className="mt-2 text-sm text-white/60">For active subscribers and renters who have rented at least once. Confirm every submission criterion, add a profile photo and Instagram proof, and choose a standard ticket, the £8 student ticket, or an entry included with Pro/Studio.</p>
      <p className="mt-2 text-xs text-white/45">Timeline: Applications open → Eligibility and ticket → Review and shortlist → Production, screening and winners.</p>
      <Link href="/film-fund?onboard=challenge#challenge" className="btn-primary mt-4 inline-flex px-4 py-2 text-sm">Start Film Fund Challenge onboarding</Link>
    </section>
  );
}
