export function HirePriceRetry({ href }: { href: string }) {
  return <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.035] p-5">
    <p className="text-sm text-white/70">We couldn’t load rental prices. Try again or open a listing below.</p>
    <a href={href} className="btn-primary mt-4 inline-flex min-h-11 items-center px-4">Retry prices</a>
  </div>;
}
