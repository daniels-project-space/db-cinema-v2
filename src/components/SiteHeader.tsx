"use client";

import {CreditEnergyBar} from "./account/CreditEnergyBar";
import { tierByKey } from "@/lib/membership";
import { AccountFrame } from "./account/AccountFrame";
import { ChatAvatar } from "./rentals/ChatIdentity";
import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useCart } from "@/components/cart/CartProvider";
import { useAccount } from "@/components/account/AccountProvider";
import { IconArrowRight, IconCart, IconMenu, IconUser, IconX } from "@/components/icons";
import { SignatureProductionsOverlay } from "@/components/SignatureProductionsOverlay";
import { FormSevenCoin, FormSevenMobileTrigger, useSpinAndShine } from "@/components/FormSevenBadge";
import { CheckoutResumeControl } from "@/components/CheckoutResumeControl";
import { RENTER_PROFILE_DESTINATIONS, SITE_NAVIGATION, type SiteNavigationItem } from "@/lib/siteNavigation";

// Full set — everything lives here for the mobile sheet (its own scrollable
// region on short screens). The desktop row shows a trimmed subset below;
// Membership / How it works move into the profile dropdown(s) instead.
const NAV: readonly SiteNavigationItem[] = SITE_NAVIGATION;

const DESKTOP_NAV = NAV.filter(
  (n) => n.href !== "/membership" && n.href !== "/how-it-works" && n.href !== "/about" && n.href !== "/join"
);

export function SiteHeader({ checkoutProgress }: { checkoutProgress?: ReactNode } = {}) {
  const { count, open } = useCart();
  const account = useAccount();
  const me = account.me;
  const messages = useQuery(api.rentalChat.unreadBreakdown, account.token && me ? { token: account.token } : "skip");
  const unread = (messages?.rentals ?? 0) + (messages?.general ?? 0);
  const memberTier = me?.membershipActive ? tierByKey(me.membershipTier) : undefined;

  const messageBadge = unread > 0 ? <span data-testid="account-unread" aria-hidden className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-500 px-1 text-[10px] font-semibold text-white ring-2 ring-[#060608]">{unread > 99 ? "99+" : unread}</span> : null;
  const pathname = usePathname();
  const [menu, setMenu] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const [mobile, setMobile] = useState(false);
  const [compactHeader, setCompactHeader] = useState(false);
  const [menuPortalTarget, setMenuPortalTarget] = useState<HTMLElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const mobileMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [signatureOpen, setSignatureOpen] = useState(false);
  /**
   * Which half of the lockup is under the cursor.
   *
   * Was a single f7Hover boolean set on the whole group, which is why hovering
   * the Db Cinema wordmark also triggered the FORM 7 takeover and blanked the
   * nav. The two sides now announce different things and neither hides the
   * rest of the bar.
   */
  const [hover, setHover] = useState<null | "db" | "f7">(null);
  /**
   * The lockup introduces itself once, on arrival.
   *
   * Nothing on the bar suggests the coin opens into anything, so the words play
   * themselves in a second after landing, hold long enough to be read, and
   * withdraw behind the 7. It drives the same `data-open` attribute the hover
   * does, so it is literally the same animation rather than a second one kept
   * in sync by hand — and hovering during or after it behaves exactly as before.
   */
  const [intro, setIntro] = useState(false);
  /**
   * Separate from `intro` because it has to outlive it.
   *
   * This is what selects the slow timing, and the withdrawal needs it just as
   * much as the entrance — dropping it at the same moment `intro` flips would
   * snap the words away at hover speed after easing them in.
   */
  const [introSlow, setIntroSlow] = useState(false);
  const { spinning, shining } = useSpinAndShine();

  useEffect(() => {
    // An unprompted animation is the first thing this preference is asking us
    // not to do. The hover reveal stays available either way.
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    /**
     * The hold starts once the words have actually arrived, not when they start
     * moving. At this speed the reveal takes ~1.4s and the tail waits another
     * 0.35s behind it, so closing two seconds after the *trigger* would leave
     * barely half a second of stillness to read them in.
     */
    const REVEAL_MS = 800 + 180;
    const HOLD_MS = 2000;
    const timers = [
      setTimeout(() => { setIntroSlow(true); setIntro(true); }, 1000),
      setTimeout(() => setIntro(false), 1000 + REVEAL_MS + HOLD_MS),
      // only once the withdrawal has finished does the timing go back to hover's
      setTimeout(() => setIntroSlow(false), 1000 + REVEAL_MS * 2 + HOLD_MS + 200),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => setMenuPortalTarget(document.body), []);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 48rem)");
    const update = () => setCompactHeader(!desktop.matches);
    update();
    desktop.addEventListener("change", update);
    return () => desktop.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("dbc:mobile-menu-open", { detail: { open: mobile } }));
    return () => {
      // Route-level headers can unmount while navigation is in progress. Clear
      // the global consent state even if the state=false effect never mounts.
      if (mobile) window.dispatchEvent(new CustomEvent("dbc:mobile-menu-open", { detail: { open: false } }));
    };
  }, [mobile]);

  // Close the navigation panels on route changes.
  useEffect(() => {
    setMobile(false);
    setMenu(false);
  }, [pathname]);
  useEffect(() => {
    if (!menu) return;
    const root = accountMenuRef.current;
    if (!root || mobile || compactHeader) {
      setMenu(false);
      return;
    }
    const outsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.contains(event.target)) setMenu(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !root.contains(document.activeElement)) return;
      event.preventDefault();
      setMenu(false);
      accountMenuTriggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", outsidePointer);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outsidePointer);
      document.removeEventListener("keydown", escape);
    };
  }, [menu, mobile, compactHeader]);
  useEffect(() => {
    if (!mobile) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [mobile]);

  const closeMobileMenu = useCallback(() => {
    setMobile(false);
    window.requestAnimationFrame(() => mobileMenuTriggerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!mobile) return;
    const dialog = mobileMenuRef.current;
    if (!dialog) return;
    dialog.scrollTop = 0;

    const focusable = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0);

    dialog.querySelector<HTMLElement>("[data-mobile-menu-close]")?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMobileMenu();
        return;
      }
      if (event.key !== "Tab") return;

      const items = focusable();
      if (!items.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [closeMobileMenu, mobile]);

  const avatar = me?.avatarUrl ?? null;

  const mobileLinks: SiteNavigationItem[] = [
    ...NAV,
    { href: "/account", label: me ? "My account" : "Account" },
  ];

  // Checkout is a focused, three-step flow. Keep the global browsing and
  // account controls out of its header so the current task and progress stay
  // visually clear on both desktop and mobile.
  if (pathname === "/checkout") {
    return (
      <header data-testid="checkout-site-header" className="contents lg:sticky lg:top-0 lg:z-40 lg:block lg:bg-[#060608]">
        <div className="contents lg:mx-auto lg:block lg:w-[90%] lg:max-w-[94rem] lg:px-6">
          <div className="sticky top-0 z-40 flex min-h-11 items-center justify-center border-b border-white/[.08] bg-[#060608] sm:min-h-12 lg:static lg:justify-between lg:bg-transparent">
            <Link href="/" aria-label="DB Cinema Rentals home" data-testid="checkout-brand" className="inline-flex min-h-11 items-center gap-2.5 rounded-lg px-2 text-[#f0c797] transition-colors hover:text-[#ffe0bb] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
              <svg viewBox="0 0 32 28" className="h-6 w-7 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="10" width="19" height="14" rx="2" />
                <path d="M22 14h4l3 3v5h-7M8 10l2.4-6h5.2l2.4 6M18 10l2-5h4l1.5 5" />
                <circle cx="11" cy="17" r="3.5" />
              </svg>
              <span className="font-display text-sm font-semibold tracking-[.02em] sm:text-base">DB Cinema Rentals</span>
            </Link>
            <nav aria-label="Checkout site links" data-testid="checkout-desktop-navigation" className="hidden items-center gap-6 text-xs text-white/65 lg:flex">
              <Link href="/gear" className="min-h-11 inline-flex items-center transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Equipment</Link>
              <Link href="/how-it-works" className="min-h-11 inline-flex items-center transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Hire Guide</Link>
              <span className="inline-flex min-h-11 items-center gap-1.5 text-[#e5c18f]" aria-label="Rental location London">
                <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M16 8.3c0 4.5-6 9-6 9s-6-4.5-6-9a6 6 0 1 1 12 0Z"/><circle cx="10" cy="8" r="2"/></svg>
                London
              </span>
            </nav>
            {/* This stays visually absent on /checkout, but records the active
                basket as resumable so the header can offer “Continue checkout”
                if the renter leaves before payment. */}
            <CheckoutResumeControl />
          </div>
          <div className="contents lg:relative lg:block lg:min-h-12">
            <Link href="/cart" aria-label="Back to basket" className="absolute left-0 top-1 hidden min-h-11 items-center gap-2 text-xs text-white/65 transition-colors hover:text-white/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 lg:inline-flex" data-testid="checkout-breadcrumb-row">
              <span aria-hidden="true">‹</span> Checkout
            </Link>
            {checkoutProgress}
          </div>
        </div>
      </header>
    );
  }

  return (
    <>
      <header
        className={`sticky top-0 z-40 transition-[background-color,border-color,box-shadow] duration-500 ${
          pathname === "/checkout"
            ? "border-b border-white/[0.07] bg-[#060608]"
            : scrolled
            ? "border-b border-white/[0.07] bg-[#060608] shadow-[0_12px_40px_-20px_rgba(0,0,0,0.8)]"
            : "border-b border-transparent bg-transparent"
        }`}
      >
        {/* Past 1536px the bar goes full width and is held off the edges by
            padding alone.
            Capped at the content's own max-w-7xl it stopped dead at 1280px, so
            on a wide monitor the nav sat stranded with ~540px of empty screen
            beside it — not tucked into the corner, not deliberately centred,
            just adrift. Anchoring to the viewport reads as intentional at any
            width; the hover headline fills the middle it opens up. */}
        <div className="relative mx-auto flex max-w-7xl items-center justify-between py-3 pl-3 pr-2 sm:pl-4 sm:pr-3 2xl:max-w-none 2xl:pl-10 2xl:pr-9">
          {/* logo + FORM / SEVEN coin — logo always stays put; hovering the coin fades
              the nav out for a centered takeover headline. Clicking the coin opens
              the partner overlay. */}
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <Link
              href="/"
              onMouseEnter={() => setHover("db")}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover("db")}
              onBlur={() => setHover(null)}
              className="group inline-flex min-h-[44px] items-center gap-1.5 font-display text-xl font-bold tracking-tight sm:text-2xl"
            >
              <span className="text-white">DB</span>
              <span className="gradient-text">CINEMA</span>
              <span className="ml-1 hidden font-mono text-[10px] uppercase tracking-[0.3em] text-white/30 transition-colors group-hover:text-accent-400/70 lg:inline">
                Rentals
              </span>
            </Link>
            <span aria-hidden className="site-collab-separator hidden select-none text-lg font-light text-white/25 lg:inline">
              ×
            </span>
            {/* The coin doesn't sit alone any more: hovering slides it right to
                make room for FORM in front of it, then the collaboration line
                arrives just behind. The whole lockup is the target, so the
                words are clickable rather than only the coin. */}
            <button
              className="f7-lockup max-lg:hidden!"
              data-open={hover === "f7" || intro}
              // Hovering hands control back immediately — a pointer should never
              // wait on the intro's leisurely timing.
              data-intro={introSlow && hover !== "f7" ? "true" : undefined}
              onClick={() => setSignatureOpen(true)}
              onMouseEnter={() => setHover("f7")}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover("f7")}
              onBlur={() => setHover(null)}
              aria-label="FORM / SEVEN — ad agency collaboration, open partner overlay"
            >
              <span className="f7-reveal f7-reveal--lead" aria-hidden>
                <span>FORM</span>
              </span>
              <FormSevenCoin spinning={spinning} shining={shining} />
              <span className="f7-reveal f7-reveal--tail" aria-hidden>
                <span>ad agency collaboration</span>
              </span>
            </button>
          </div>

          {/* What each half of the lockup gets you, said in the middle of the
              bar. Only ever one at a time, and it no longer takes the bar over
              — the nav stays put and stays usable. */}
          <div className="pointer-events-none absolute inset-0 hidden items-center justify-center lg:flex" aria-hidden>
            <span
              className={`absolute serif-accent whitespace-nowrap text-2xl not-italic text-white transition-opacity duration-300 ${
                hover === "db" ? "opacity-100" : "opacity-0"
              }`}
            >
              Book <span className="text-accent-300">gear</span>
            </span>
            <span
              className={`absolute serif-accent whitespace-nowrap text-2xl not-italic text-white transition-opacity duration-300 ${
                hover === "f7" ? "opacity-100" : "opacity-0"
              }`}
            >
              Create <span className="text-accent-300">an ad</span>
            </span>
          </div>

          <nav className="flex shrink-0 items-center gap-2 text-sm sm:gap-2.5">
            {/* sits hard against the account slot rather than drifting toward
                the middle of the bar */}
            <div
              className={`mr-1 hidden items-center gap-4 transition-opacity duration-300 md:flex lg:gap-5 ${hover ? "pointer-events-none opacity-0" : "opacity-100"}`}
              inert={Boolean(hover)}
            >
              {DESKTOP_NAV.map((n) => {
                const active = pathname === n.href || pathname.startsWith(n.href + "/");
                return (
                  <Fragment key={n.href}>
                    <Link
                      href={n.href}
                      className={`nav-link px-1 py-2 text-[15px] font-medium transition-colors ${
                        active ? "active text-white" : "text-white/55 hover:text-white"
                      }`}
                    >
                      {n.label}
                    </Link>
                    {!mobile && !compactHeader && n.href === "/gear" && <CheckoutResumeControl placement="desktop-nav" />}
                  </Fragment>
                );
              })}
            </div>

            {/* fixed-size slot: never reflows the header when auth resolves
                (logged-out button / skeleton / avatar pill all occupy the same box) */}
            {/* Sizes to its contents now. The old fixed 104px reserve existed
                to stop the bar reflowing when auth resolved, but a signed-out
                visitor only has a 36px icon in there — the other ~70px was
                dead air wedged between the nav links and Kit, holding them
                apart. The skeleton below carries the reserve instead, so the
                anti-reflow guarantee survives where it actually applies. */}
            <div ref={accountMenuRef} className="hidden h-9 items-center justify-end md:flex">
              {me ? (
                <div className="relative flex items-center">
                  {account.token&&<CreditEnergyBar key={me._id} token={account.token} accountId={me._id}/>}
                  <button
                    ref={accountMenuTriggerRef}
                    onClick={() => setMenu((m) => !m)}
                    aria-label={unread ? `Account, ${unread} unread messages` : "Account"}
                    aria-expanded={menu}
                    className="relative flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] py-1 pl-1 pr-3 transition hover:border-accent-400/40 hover:bg-white/[0.07]"
                  >
                    {messageBadge}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <AccountFrame tier={memberTier?.key}><ChatAvatar sender="renter" photo={avatar} name={me.name || me.email} className="!h-7 !w-7" /></AccountFrame>
                    <span className="hidden max-w-[90px] truncate text-sm text-white/80 lg:inline" title={me.name || me.email}>
                      {me.name || me.email.split("@")[0]}
                    </span>
                  </button>
                  {menu && (
                    <div className="absolute right-0 top-full mt-2 max-h-[calc(100dvh-96px)] w-60 max-w-[calc(100vw-24px)] overflow-y-auto rounded-2xl border border-white/10 bg-charcoal-900 shadow-2xl shadow-black/60">
                      <div className="flex items-center gap-3 border-b border-white/5 p-4">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <AccountFrame tier={memberTier?.key}><ChatAvatar sender="renter" photo={avatar} name={me.name || me.email} className="!h-10 !w-10" /></AccountFrame>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-white/90">{me.name || "Account"}</div>
                          <div className="truncate text-xs text-white/40">{me.email}</div>
                        </div>
                      </div>
                      {RENTER_PROFILE_DESTINATIONS.map(destination => (
                        <Link
                          key={destination.key}
                          href={destination.href}
                          onClick={() => {
                            setMenu(false);
                            if (destination.key === "messages") window.dispatchEvent(new CustomEvent("dbc:open-rental-chat"));
                          }}
                          className={destination.key === "messages"
                            ? "flex items-center justify-between px-4 py-2.5 text-sm text-white/70 hover:bg-white/5 hover:text-white"
                            : destination.key === "collective"
                              ? "block border-t border-white/5 px-4 py-2.5 text-sm text-accent-300 transition-colors hover:bg-white/5 hover:text-accent-200"
                              : "block px-4 py-2.5 text-sm text-white/70 transition-colors hover:bg-white/5 hover:text-white"}
                        >
                          {destination.label}
                          {destination.key === "messages" && unread > 0 && <span className="rounded-full bg-accent-500 px-2 text-xs text-white">{unread}</span>}
                        </Link>
                      ))}
                      <button
                        onClick={() => {
                          setMenu(false);
                          account.signOut();
                        }}
                        className="block w-full px-4 py-2.5 text-left text-sm text-rec-500 transition-colors hover:bg-white/5"
                      >
                        Sign out
                      </button>
                    </div>
                  )}
                </div>
              ) : account.loading && account.token ? (
                // returning user: hold the pill's footprint while me resolves
                <div
                  className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] py-1 pl-1 pr-3"
                  aria-hidden
                >
                  <span className="h-7 w-7 animate-pulse rounded-full bg-white/10" />
                  <span className="h-3 w-16 animate-pulse rounded bg-white/10" />
                </div>
              ) : (
                <div className="relative flex items-center">
                  <button
                    ref={accountMenuTriggerRef}
                    onClick={() => setMenu((m) => !m)}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-white/60 transition hover:border-accent-400/40 hover:bg-white/[0.07] hover:text-white"
                    aria-label="Account"
                    aria-expanded={menu}
                  >
                    <IconUser className="h-4 w-4" />
                  </button>
                  {menu && (
                    <div className="absolute right-0 top-full mt-2 max-h-[calc(100dvh-96px)] w-52 max-w-[calc(100vw-24px)] overflow-y-auto rounded-2xl border border-white/10 bg-charcoal-900 shadow-2xl shadow-black/60">
                      <Link
                        href="/account"
                        onClick={() => setMenu(false)}
                        className="block px-4 py-2.5 text-sm text-white/70 transition-colors hover:bg-white/5 hover:text-white"
                      >
                        Sign in
                      </Link>
                      <Link
                        href="/account"
                        onClick={() => setMenu(false)}
                        className="block border-t border-white/5 px-4 py-2.5 text-sm text-accent-300 transition-colors hover:bg-white/5 hover:text-accent-200"
                      >
                        Sign up
                      </Link>
                      <Link
                        href="/membership"
                        onClick={() => setMenu(false)}
                        className="block border-t border-white/5 px-4 py-2.5 text-sm text-white/70 transition-colors hover:bg-white/5 hover:text-white"
                      >
                        Subscriptions
                      </Link>
                      <Link
                        href="/how-it-works"
                        onClick={() => setMenu(false)}
                        className="block px-4 py-2.5 text-sm text-white/70 transition-colors hover:bg-white/5 hover:text-white"
                      >
                        How it works
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="relative md:hidden"><Link href={me ? "/account#chat" : "/account"} onClick={() => { if (me) window.dispatchEvent(new CustomEvent("dbc:open-rental-chat")); }} aria-label={unread ? `Account, ${unread} unread messages` : "Account"} className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] md:hidden">
              {me ? <AccountFrame tier={memberTier?.key}><ChatAvatar sender="renter" photo={avatar} name={me.name || me.email} className="!h-7 !w-7" /></AccountFrame> : <IconUser className="h-4 w-4 text-white/70" />}
              {messageBadge}
            </Link>{me&&account.token&&<CreditEnergyBar key={me._id} token={account.token} accountId={me._id} compact/>}</div>

            <button
              onClick={open}
              className="relative flex min-h-11 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-white/80 transition hover:border-accent-400/40 hover:text-white sm:px-4"
              aria-label="Open kit"
            >
              <IconCart className="h-4 w-4" />
              <span className="hidden sm:inline">Kit</span>
              {count > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-500 px-1 font-mono text-xs font-semibold text-white">
                  {count}
                </span>
              )}
            </button>

            {/* Always present, at the far right.
                It used to be md:hidden, so on a desktop the sheet — which holds
                Subscriptions, How it works, About, Join the Collective and the
                FORM 7 collaboration — had no way in at all. Those pages were
                only reachable by shrinking the window. */}
            <button
              ref={mobileMenuTriggerRef}
              onClick={() => setMobile(true)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-white/70 transition hover:border-accent-400/40 hover:bg-white/[0.07] hover:text-white"
              aria-label="Open menu"
              aria-expanded={mobile}
            >
              <IconMenu className="h-5 w-5" />
            </button>
          </nav>
        </div>
        {!mobile && compactHeader && <CheckoutResumeControl placement="mobile-header" />}
      </header>

      {/* mobile menu — full-screen sheet with staggered links */}
      {menuPortalTarget && createPortal(<div
        ref={mobileMenuRef}
        /* No md:hidden here. The button that opens this is visible at every
           width, so hiding the sheet above md meant a desktop click set the
           state and then rendered display:none — the menu appeared to do
           nothing at all. */
        className={`fixed inset-0 z-[90] overflow-y-auto overscroll-contain bg-[#060608] px-5 transition-opacity duration-300 sm:px-8 ${
          mobile ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        style={{
          paddingTop: "calc(env(safe-area-inset-top) + 1rem)",
          paddingBottom: "calc(env(safe-area-inset-bottom) + 2.5rem)",
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mobile-site-menu-title"
        aria-hidden={!mobile}
        inert={!mobile}
        tabIndex={-1}
        data-testid="mobile-site-menu"
      >
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col">
        <div className="sticky top-0 z-10 flex items-center justify-between bg-[#060608] pb-3">
          <span id="mobile-site-menu-title" className="font-display text-lg font-bold">
            <span className="text-white">DB</span> <span className="gradient-text">CINEMA</span>
          </span>
          <button
            data-mobile-menu-close
            onClick={() => closeMobileMenu()}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 text-white/70"
            aria-label="Close menu"
          >
            <IconX className="h-5 w-5" />
          </button>
        </div>

        <nav className="mt-5 grid grid-cols-1 gap-x-10 sm:grid-cols-2">
          {mobileLinks.map((n, i) => {
            const style = mobile ? { animationDelay: `${80 + i * 55}ms` } : undefined;
            const enterClass = mobile ? " mobile-site-menu-link-enter" : "";
            const content = (
              <>
                <span className="font-display text-xl font-semibold text-white/85 transition-colors group-hover:text-white sm:text-2xl">
                  {n.label}
                </span>
                <IconArrowRight className="h-5 w-5 text-white/25 transition-transform group-hover:translate-x-1 group-hover:text-accent-400" />
              </>
            );
            if (n.external) {
              return (
                <a
                  key={n.href + n.label}
                  href={n.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => closeMobileMenu()}
                  className={`group flex min-h-14 items-center justify-between gap-4 border-b border-white/[0.08] py-3${enterClass}`}
                  style={style}
                >
                  {content}
                </a>
              );
            }
            return (
              <Fragment key={n.href + n.label}>
                <Link
                  href={n.href}
                  onClick={() => closeMobileMenu()}
                  className={`group flex min-h-14 items-center justify-between gap-4 border-b border-white/[0.08] py-3${enterClass}`}
                  style={style}
                >
                  {content}
                </Link>
                {mobile && n.href === "/gear" && <CheckoutResumeControl placement="mobile-menu" />}
              </Fragment>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => {
            closeMobileMenu();
            window.dispatchEvent(new CustomEvent("dbc:open-gaffer-chat"));
          }}
          className="group flex min-h-14 items-center justify-between gap-4 border-b border-white/[0.08] py-3 text-left"
        >
          <span className="font-display text-xl font-semibold text-accent-200/90 transition-colors group-hover:text-accent-100 sm:text-2xl">
            Chat with Gaffer
          </span>
          <IconArrowRight className="h-5 w-5 text-accent-300/50 transition-transform group-hover:translate-x-1 group-hover:text-accent-200" />
        </button>

        <FormSevenMobileTrigger
          spinning={spinning}
          shining={shining}
          onOpen={() => {
            closeMobileMenu();
            setSignatureOpen(true);
          }}
        />

        <div className="mt-auto pt-5">
          <span className="hud-label">
            London cinema rental <span className="tick">/</span> open daily
          </span>
        </div>
        </div>
      </div>, menuPortalTarget)}

      <SignatureProductionsOverlay open={signatureOpen} onClose={() => setSignatureOpen(false)} />
    </>
  );
}
