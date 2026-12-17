import Image from "next/image";

const profileUrl = "https://hygglo.com/uk/users/dbcinemarentals";

export function HyggloProfileTile({ ratingValue, reviewCountLabel }: { ratingValue: number; reviewCountLabel: string }) {
  return (
    <section aria-labelledby="hygglo-profile-title" data-testid="hygglo-profile-tile" className="section-window px-0 pb-12 sm:px-6 sm:pb-20">
      <div className="mx-auto max-w-6xl">
        <div className="group relative isolate grid overflow-hidden rounded-[2rem] border border-accent-300/25 bg-[#0d0f12] shadow-[0_28px_90px_-48px_rgba(212,172,107,.45)] xl:grid-cols-[1.2fr_.8fr]">
          <Image
            src="/images/home/maintained-cinema-gear-20261028.webp"
            alt=""
            fill
            sizes="(max-width: 640px) 100vw, 1152px"
            className="pointer-events-none object-cover opacity-30 transition duration-700 group-hover:scale-[1.025] group-hover:opacity-40"
          />
          <div aria-hidden="true" className="absolute inset-0 bg-[linear-gradient(100deg,rgba(8,10,12,.97)_0%,rgba(8,10,12,.9)_48%,rgba(8,10,12,.45)_100%)]" />
          <div className="relative z-10 px-5 pt-6 sm:px-11 sm:pt-12 xl:pb-12">
            <div className="inline-flex items-center gap-2 rounded-full border border-accent-300/25 bg-black/35 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[.13em] text-accent-200/80 sm:tracking-[.2em]">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent-300 shadow-[0_0_12px_rgba(212,172,107,.9)]" />
              DB Cinema Rentals × Hygglo
            </div>
            <h2 id="hygglo-profile-title" className="mt-4 max-w-xl font-display text-2xl font-semibold leading-tight text-white sm:mt-5 sm:text-4xl">
              Find your <span className="serif-accent gradient-text">next-shot kit.</span>
            </h2>
            <p className="mt-3 max-w-xl text-sm leading-6 text-white/65 sm:mt-4">
              We also rent through Hygglo. Browse our London gear and read reviews from crews.
            </p>
            <a data-testid="hygglo-profile-link" aria-label="Browse our Hygglo rentals and read renter reviews" href={profileUrl} target="_blank" rel="noopener noreferrer" className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-xl border border-accent-300/35 bg-accent-300/10 px-3 py-2 text-sm font-medium text-accent-100 transition hover:border-accent-200/70 hover:bg-accent-300/20 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-300 sm:mt-7 sm:gap-3 sm:px-5">
              Browse Hygglo
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4 shrink-0 transition-transform duration-300 group-hover:translate-x-1 motion-reduce:transition-none">
                <path d="M6 14 14 6M7 6h7v7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </a>
          </div>
          <div className="relative z-10 grid grid-cols-2 gap-2 self-end p-5 sm:gap-4 sm:p-8">
            <div className="min-w-0 rounded-2xl border border-white/15 bg-black/45 p-3 backdrop-blur-xl sm:p-5">
              <p className="font-poster text-2xl tabular-nums text-white sm:text-4xl">{ratingValue.toFixed(2)}<span className="ml-1 text-base text-white/45">/5</span></p>
              <p className="mt-2 font-mono text-[9px] uppercase tracking-[.18em] text-white/50">Profile rating</p>
            </div>
            <div className="min-w-0 rounded-2xl border border-accent-200/20 bg-black/45 p-3 backdrop-blur-xl sm:p-5">
              <p className="font-poster text-2xl tabular-nums text-accent-200 sm:text-4xl">{reviewCountLabel}</p>
              <p className="mt-2 font-mono text-[9px] uppercase tracking-[.18em] text-white/50">Renter reviews</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
