"use client";
import { Component, Fragment, useEffect, useRef, type ReactNode } from "react";
import { usePaginatedQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { RentalCalendar } from "@/components/account/RentalCalendar";

class CalendarHistoryBoundary extends Component<{ children: ReactNode }, { failed: boolean; attempt: number }> {
  state = { failed: false, attempt: 0 };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (this.state.failed) return <section aria-label="Rental calendar history" data-testid="admin-calendar-history-error" className="mt-6 max-w-3xl rounded-xl border border-amber-200/20 bg-amber-200/[.05] p-4">
      <p role="status" className="text-sm text-amber-100">Couldn’t load the complete rental history.</p>
      <button type="button" className="mt-2 min-h-11 rounded-lg border border-amber-200/30 px-3 text-xs text-amber-100" onClick={() => this.setState(state => ({ failed: false, attempt: state.attempt + 1 }))}>Retry rental history</button>
    </section>;
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}

type AdminRentalCalendarProps = { token: string; initialMonth?: number; onOpenRental?: (bookingId: string) => void };

export function AdminRentalCalendar(props: AdminRentalCalendarProps) {
  const region = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const calendar = region.current;
    if (!calendar) return;
    calendar.focus({preventScroll:true});
    calendar.scrollIntoView({block:"start"});
  }, [props.initialMonth]);
  return <div ref={region} tabIndex={-1} aria-label="Rental calendar details" className="scroll-mt-24">
    <CalendarHistoryBoundary key={JSON.stringify([props.token,props.initialMonth])}><AdminCalendarHistory {...props} /></CalendarHistoryBoundary>
  </div>;
}

function AdminCalendarHistory({ token, initialMonth, onOpenRental }: AdminRentalCalendarProps) {
  const pages = usePaginatedQuery(api.bookings.adminCalendarPage, { token }, { initialNumItems: 50 });
  useEffect(() => { if (pages.status === "CanLoadMore") pages.loadMore(50); }, [pages.status, pages.loadMore]);
  const complete = pages.status === "Exhausted";
  return <div className="mt-6 max-w-3xl">
    <p className="mb-4 text-xs text-white/45" role="status">{complete ? `${pages.results.length} rental records checked` : `Checking rental history · ${pages.results.length} records loaded…`} · collection and return times shown in London time.</p>
    <RentalCalendar bookings={pages.results} loading={!complete} onOpenRental={onOpenRental} openRentalLabel="Open rental workspace" initialMonth={initialMonth} />
  </div>;
}
