"use client";

import { Component, Fragment, type ReactNode } from "react";
import { EmailLink } from "@/components/EmailLink";
import { BUSINESS_CONTACT_EMAIL } from "../../../shared/businessEmail";

type ChatErrorBoundaryProps = { children: ReactNode; fallbackHref?: string; fallbackLabel?: string };
type ChatErrorBoundaryState = { hasError: boolean; retryKey: number };

export class ChatErrorBoundary extends Component<ChatErrorBoundaryProps, ChatErrorBoundaryState> {
  state: ChatErrorBoundaryState = { hasError: false, retryKey: 0 };

  static getDerivedStateFromError(): Partial<ChatErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.error("[customer-chat] failed to render", error);
  }

  retry = () => this.setState(state => ({ hasError: false, retryKey: state.retryKey + 1 }));

  render() {
    if (this.state.hasError) {
      return (
        <section role="alert" data-testid="chat-load-error" className="relative flex min-h-56 min-w-0 flex-col items-center justify-center gap-3 overflow-hidden rounded-[24px] border border-white/15 bg-[radial-gradient(ellipse_at_50%_0%,rgba(225,185,130,.12),transparent_50%),linear-gradient(145deg,rgba(43,43,46,.97),rgba(20,21,24,.98))] px-4 py-7 text-center shadow-[inset_0_1px_0_rgba(255,255,255,.1),0_16px_40px_rgba(0,0,0,.25)] backdrop-blur-xl sm:px-6 sm:py-9">
          <span aria-hidden="true" className="grid h-12 w-12 place-items-center rounded-2xl border border-amber-100/25 bg-amber-100/[.08] text-amber-100 shadow-[0_0_24px_rgba(222,179,123,.12)]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" /></svg></span>
          <div><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-amber-100/55">Chat unavailable</p><p className="mt-1 text-base font-semibold text-white/90">This conversation didn’t load.</p></div>
          <button type="button" data-testid="chat-load-retry" onClick={this.retry} className="inline-flex min-h-11 max-w-full items-center justify-center rounded-xl border border-amber-100/20 bg-gradient-to-br from-[#f0cd96] to-[#be8d5c] px-5 py-2.5 text-sm font-semibold text-[#21170e] shadow-[0_8px_24px_#d3aa7c24] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
            Retry chat
          </button>
          {this.props.fallbackHref === `mailto:${BUSINESS_CONTACT_EMAIL}` ? (
            <span data-testid="chat-contact-fallback"><EmailLink label={`${this.props.fallbackLabel ?? "Contact support"} ↗`} className="inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[.035] px-4 text-xs font-medium text-white/70 transition hover:border-white/20 hover:bg-white/[.07] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" /></span>
          ) : (
            <a data-testid="chat-contact-fallback" href={this.props.fallbackHref ?? "/contact"} className="inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[.035] px-4 text-xs font-medium text-white/70 transition hover:border-white/20 hover:bg-white/[.07] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
              {this.props.fallbackLabel ?? "Contact support"} <span aria-hidden="true">↗</span>
            </a>
          )}
        </section>
      );
    }
    return <Fragment key={this.state.retryKey}>{this.props.children}</Fragment>;
  }
}
