"use client";

import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";

type RestrictedAccountMatch = {
  id: string;
  name: string;
  email: string;
  blockedReason: string;
};

export function PossibleRestrictedIdentityMatch({
  token,
  bookingId,
  onOpenAccount,
}: {
  token: string;
  bookingId: Id<"bookings">;
  onOpenAccount: (accountId: string) => void;
}) {
  const result = useQuery(api.accountAdmin.possibleRestrictedIdentityMatches, {
    token,
    bookingId,
  });

  if (!result?.matches.length) return null;

  return (
    <section
      data-testid="possible-restricted-identity-match"
      aria-label="Restricted identity match"
      className="overflow-hidden rounded-2xl border border-amber-200/20 bg-[linear-gradient(135deg,rgba(103,74,37,0.24),rgba(22,20,18,0.92))] p-3 text-sm shadow-[0_14px_36px_rgba(0,0,0,0.2)]"
    >
      <div className="flex items-start gap-2.5">
        <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-amber-200/20 bg-amber-200/[0.08] text-amber-100">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3.5 19c.5-3 2.5-4.7 5.5-4.7 1.3 0 2.5.3 3.4 1"/><path d="M16 10h5m-2.5-2.5v5"/></svg>
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="min-w-0 flex-1 text-xs font-semibold text-amber-50">Restricted identity match</h3>
          </div>
          <p className="mt-1 text-[11px] leading-4 text-amber-50/65">Didit matched a restricted account. Compare manually; no auto-block.</p>
        </div>
      </div>
      <div className="mt-2 grid gap-1.5">
        {result.matches.map((match: RestrictedAccountMatch) => (
          <article key={match.id} className="flex min-w-0 items-center gap-2 rounded-xl border border-white/[0.08] bg-black/20 px-2.5 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-white/90" title={match.name || "Restricted account"}>{match.name || "Restricted account"}</p>
              <p className="truncate text-[10px] text-white/55" title={match.email}>{match.email}</p>
              {match.blockedReason && <p className="mt-0.5 truncate text-[10px] leading-4 text-white/45" title={`Reason: ${match.blockedReason}`}>Reason: {match.blockedReason}</p>}
            </div>
            <button
              type="button"
              data-testid="open-matched-account-chat"
              aria-label={`Open account chat for ${match.name || match.email}`}
              onClick={() => onOpenAccount(match.id)}
              className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl border border-amber-100/25 bg-amber-100/[0.09] px-2.5 text-[11px] font-medium text-amber-50 transition-colors hover:bg-amber-100/[0.16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"
            >
              Compare account
            </button>
          </article>
        ))}
      </div>
      {result.more && <p className="mt-1.5 text-[10px] text-white/45">More matches · review in Customers.</p>}
    </section>
  );
}

type AccountIdentityMatch = {
  id: string;
  name: string;
  email: string;
  blockedReason: string;
  bookings: Array<{ id: string; title: string; status: string; start: number | null }>;
};

const matchRentalDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric",
});

/** One account query replaces the former per-booking rail query. */
export function PossibleRestrictedIdentityAccountMatches({
  token,
  accountId,
  onOpenAccount,
}: {
  token: string;
  accountId: Id<"accounts">;
  onOpenAccount: (accountId: string) => void;
}) {
  const result = useQuery(api.accountAdmin.possibleRestrictedIdentityMatchesForAccount, { token, accountId });
  if (!result || (!result.matches.length && !result.more)) return null;

  const matches = result.matches as AccountIdentityMatch[];
  const rentalCount = matches.reduce((total, match) => total + match.bookings.length, 0);
  const hasMatch = matches.length > 0;
  return (
    <section
      data-testid="possible-restricted-identity-match"
      aria-label="Restricted identity match"
      className="overflow-hidden rounded-2xl border border-amber-200/20 bg-[linear-gradient(135deg,rgba(103,74,37,0.24),rgba(22,20,18,0.92))] px-3 py-2 text-sm shadow-[0_14px_36px_rgba(0,0,0,0.2)]"
    >
      <div className="flex items-start gap-2.5">
        <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-amber-200/20 bg-amber-200/[0.08] text-amber-100">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3.5 19c.5-3 2.5-4.7 5.5-4.7 1.3 0 2.5.3 3.4 1"/><path d="M16 10h5m-2.5-2.5v5"/></svg>
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <h3 className="min-w-0 flex-1 text-xs font-semibold text-amber-50">{hasMatch ? "Restricted identity match" : "Identity scan incomplete"}</h3>
            <span className="shrink-0 rounded-full border border-amber-200/20 px-2 py-0.5 text-[10px] text-amber-100/80">{hasMatch ? `${rentalCount} rental${rentalCount === 1 ? "" : "s"}` : "More to check"}</span>
          </div>
          <p className="mt-1 text-[11px] leading-4 text-amber-50/65">{hasMatch ? "Didit matched a restricted account. Review only." : "More verified rentals remain beyond the 25-rental check. No match is confirmed."}</p>
        </div>
      </div>
      <div className="mt-1.5 grid gap-1.5">
        {matches.slice(0, 3).map(match => (
          <article key={match.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 rounded-xl border border-white/[0.08] bg-black/20 px-2.5 py-1.5">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="text-xs font-semibold text-white/90">{match.name || "Restricted account"}</p>
              <p className="text-[10px] text-white/55">{match.email}</p>
            </div>
            <button
              type="button"
              data-testid="open-matched-account-chat"
              aria-label={`Compare restricted account ${match.name || match.email}`}
              onClick={() => onOpenAccount(match.id)}
              className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-amber-100/25 bg-amber-100/[0.09] px-2.5 text-[11px] font-medium text-amber-50 transition-colors hover:bg-amber-100/[0.16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"
            >
              Compare
            </button>
            <div className="col-span-2 min-w-0 border-t border-white/[0.08] pt-1 [overflow-wrap:anywhere]">
              {match.blockedReason && <p className="mb-1 text-[10px] leading-4 text-white/55">Reason: {match.blockedReason}</p>}
              {match.bookings.length > 0 && <details className="group">
                <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-md text-[11px] font-medium text-amber-100/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">
                  <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 transition-transform group-open:rotate-90 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m6 3 5 5-5 5"/></svg>
                  {match.bookings.length} linked rental{match.bookings.length === 1 ? "" : "s"}
                </summary>
                <div className="grid gap-1 pb-1">
                  {match.bookings.map(booking => (
                    <p key={booking.id} className="flex flex-wrap justify-between gap-x-2 text-[11px] leading-4" title={booking.status.replaceAll("_", " ")}>
                      <span className="min-w-0 text-amber-50/85">{booking.title}</span>
                      <span className="shrink-0 text-white/55">{booking.start == null ? "Date unavailable" : matchRentalDate.format(booking.start)}</span>
                    </p>
                  ))}
                </div>
              </details>}
            </div>
          </article>
        ))}
      </div>
      {hasMatch && (matches.length > 3 || result.more) && <p className="mt-1.5 text-[10px] text-white/45">Some matches or rentals are beyond this 25-rental check. Review rental history.</p>}
    </section>
  );
}
