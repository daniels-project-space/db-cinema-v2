export function AccountProfileReadRecovery({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="status" className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/25 bg-amber-300/[.06] p-4 text-left text-amber-100">
      <div className="min-w-0">
        <p className="text-sm font-semibold">We couldn’t load your account</p>
        <p className="mt-1 text-xs leading-5 text-amber-100/75">Your sign-in is saved. Try loading your account again.</p>
      </div>
      <button type="button" className="min-h-11 rounded-xl border border-amber-200/30 bg-amber-200/[.08] px-4 text-sm font-medium hover:bg-amber-200/[.14] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" onClick={onRetry}>Retry account</button>
    </div>
  );
}
