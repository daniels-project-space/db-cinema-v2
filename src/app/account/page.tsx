"use client";
import {AccountCreditReceipts} from "@/components/account/AccountCreditReceipts";
import { REVIEW_PRIZE_GBP } from "../../../shared/reviewPrize";
import { accountAccessDestination, accountResetDestination, accountAccessTarget } from "../../../shared/accountAccess";
import { accountFunnelTarget } from "../../../shared/basketLinks";
import { useAccountFunnelReturn } from "@/lib/postAuthReturn";
import { accountSignInRecoveryCopy } from "@/lib/accountSignInRecoveryCopy";
import { withActionDeadline } from "../../lib/withActionDeadline";
import { renterFacingError } from "../../lib/renterFacingError";
import { ReferralPanel } from "@/components/account/ReferralPanel";
import { EncoreCrest } from "@/components/account/LoyaltyCelebration";

import { Component, Suspense, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  useQuery,
  useMutation,
  useAction,
} from "convex/react";
import { usePaginatedQuery } from "convex-helpers/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { useAccount } from "@/components/account/AccountProvider";
import { GoogleSignIn } from "@/components/account/GoogleSignIn";
import { GearCard } from "@/components/GearCard";
import { AccountFrame, AccountProfilePill } from "@/components/account/AccountFrame";
import { ChatAvatar } from "@/components/rentals/ChatIdentity";
import { RenterChat } from "@/components/RenterChat";
import { MembershipPlanCard } from "@/components/MembershipPlanCard";
import { tierByKey, TIERS } from "@/lib/membership";

import { AccentPicker } from "@/components/AccentPicker";
import { CollectiveProfile } from "@/components/account/CollectiveProfile";
import { CreatorProgramCard } from "@/components/account/CreatorProgramCard";
import { RenterNotificationBell } from "@/components/account/RenterNotificationBell";
import { GuestChatHandoff } from "@/components/account/GuestChatHandoff";
import { RenterOverview } from "@/components/account/RenterOverview";
import { RebookLastKit } from "@/components/account/RebookLastKit";
import { RentalCalendar } from "@/components/account/RentalCalendar";
import { AvatarUpload } from "@/components/account/AvatarUpload";
import { ManagementProfileMenuTrigger, ManagementShell } from "@/components/management/ManagementShell";
import { InvoiceLibrary } from "@/components/management/InvoiceLibrary";
import { ACCOUNT_AUTH_MESSAGES, accountAuthErrorMessage } from "../../../shared/accountAuth";
import { PrivatePortraitPreference } from "@/components/account/PrivatePortraitPreference";
import { useCreditBalance } from "@/components/account/useCreditBalance";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { legalVersionForPolicy, CURRENT_PRIVACY_NOTICE_VERSION } from "../../../shared/legalVersioning";
import { GuestRentalRecovery } from "@/components/account/GuestRentalRecovery";
import { canSwitchRenterConversation } from "@/lib/chatSwitchGuard";
import { chatNotificationSetupTarget } from "@/lib/chatNotificationOffer";
import { SAVED_SHOOT_LISTS_PATH } from "@/lib/siteNavigation";
import { AccountHubTabs, hubFromSearch, type AccountHubTab } from "@/components/account/AccountHubTabs";
import { MyShootKits } from "@/components/plans/SavedShootKits";
import { ProductionBillingFields } from "@/components/checkout/ProductionBillingFields";
import { RenterOnboardingCard } from "@/components/account/RenterOnboardingCard";
import { formatGbp } from "@/lib/pricing";
import { AccountProfileReadRecovery } from "@/components/account/AccountProfileReadRecovery";

export default function AccountPage() {
  const account = useAccount();
  useAccountFunnelReturn(!!account.me);
  if (account.loading)
    return (
      <>
        <SiteHeader />
        <main className="mx-auto max-w-md px-6 py-24 text-center text-white/30">
          {account.profileReadFailed ? <AccountProfileReadRecovery onRetry={account.retryProfileRead} /> : <p role="status">Loading your account…</p>}
        </main>
      </>
    );
  return (
    <>
      {account.me ? <><div id="account-cookie-consent" /><Dashboard /><GuestChatHandoff key={account.token!} token={account.token!} email={account.me.email} /></> : <><SiteHeader /><main className="section-window mx-auto max-w-5xl px-6 py-12"><div id="account-cookie-consent" /><AuthForm /></main></>}
    </>
  );
}

function AuthForm() {
  const account = useAccount();
  const requestSignIn = useAction(api.accountAccess.requestSignIn);
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const accountPolicy = useQuery(api.settings.get, mode === "signup" ? {} : "skip");
  const termsVersion = accountPolicy ? legalVersionForPolicy(accountPolicy) : null;
  const [linkSent, setLinkSent] = useState(false);
  const [signInDelivery, setSignInDelivery] = useState<"queued" | "unavailable">("queued");
  const [existingAccountEmail, setExistingAccountEmail] = useState("");
  const [existingAccountLinkSent, setExistingAccountLinkSent] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [termsAndPrivacyAcknowledged, setTermsAndPrivacyAcknowledged] = useState(false);
  const [acceptedTermsVersion, setAcceptedTermsVersion] = useState<string | null>(null);
  const [termsNeedReacknowledgement, setTermsNeedReacknowledgement] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signInLinkPending = useRef(false);
  const emailField = useRef<HTMLInputElement>(null);
  const currentSignInView = useRef({ mode, existingAccountEmail });
  currentSignInView.current = { mode, existingAccountEmail };
  const [resetHref, setResetHref] = useState("/account/setup?purpose=reset");
  useEffect(() => {
    setResetHref(accountResetDestination(window.location.search, window.location.hash));
  }, []);
  useEffect(() => {
    if (accountFunnelTarget(window.location.search).mode === "signup") setMode("signup");
  }, []);
  const termsConsentCurrent = mode !== "signup" || (!!termsVersion && termsAndPrivacyAcknowledged && acceptedTermsVersion === termsVersion);

  function requireCurrentTermsAcknowledgement() {
    setTermsAndPrivacyAcknowledged(false);
    setAcceptedTermsVersion(null);
    setTermsNeedReacknowledgement(true);
    setErr(ACCOUNT_AUTH_MESSAGES.SIGNUP_TERMS_UPDATED);
  }

  useEffect(() => {
    if (mode === "signup" && acceptedTermsVersion && termsVersion && acceptedTermsVersion !== termsVersion) {
      setTermsAndPrivacyAcknowledged(false);
      setAcceptedTermsVersion(null);
      setTermsNeedReacknowledgement(true);
      setErr(ACCOUNT_AUTH_MESSAGES.SIGNUP_TERMS_UPDATED);
    }
  }, [mode, acceptedTermsVersion, termsVersion]);

  function authReturn() {
    const { next, bookingId } = accountAccessTarget(window.location.search, window.location.hash);
    return { next, bookingId: bookingId as Id<"bookings"> | undefined };
  }

  async function sendSignInLink(targetEmail: string, fromSignup: boolean) {
    if (busy || signInLinkPending.current) return;
    signInLinkPending.current = true;
    const view = currentSignInView.current;
    const isCurrent = () => {
      const current = currentSignInView.current;
      return current.mode === view.mode &&
        (fromSignup ? current.existingAccountEmail : emailField.current?.value.trim()) === targetEmail;
    };
    setBusy(true);
    setErr(null);
    if (!fromSignup) setLinkSent(false);
    try {
      const result = await withActionDeadline(requestSignIn({ email: targetEmail, ...authReturn() }), "Sign-in link request timed out");
      if (!isCurrent()) return;
      setSignInDelivery(result.delivery);
      if (fromSignup) setExistingAccountLinkSent(true);
      else setLinkSent(true);
    } catch {
      if (isCurrent()) setErr("We couldn’t confirm the email request. Check your inbox and spam folder before requesting another link.");
    } finally {
      signInLinkPending.current = false;
      setBusy(false);
    }
  }

  function sendLinkFromEmailField() {
    const field = emailField.current;
    if (!field || busy || signInLinkPending.current) return;
    setLinkSent(false);
    if (!field.checkValidity()) {
      setErr("Enter your rental email address to get a sign-in link.");
      field.focus();
      return;
    }
    const targetEmail = field.value.trim();
    setEmail(targetEmail);
    void sendSignInLink(targetEmail, false);
  }

  async function go(values: FormData) {
    // Password managers can fill the DOM without dispatching React onChange.
    // Authenticate the values the renter sees, rather than stale component state.
    const submittedEmail = String(values.get("email") ?? "").trim();
    const submittedPassword = String(values.get("password") ?? "");
    const submittedName = String(values.get("name") ?? "").trim();
    const acceptedLegalTerms = values.get("termsAndPrivacyAcknowledged") === "on";
    setEmail(submittedEmail);
    setPassword(submittedPassword);
    setBusy(true);
    setErr(null);
    setExistingAccountEmail("");
    setExistingAccountLinkSent(false);
    try {
      if (mode === "signup") {
        if (!acceptedLegalTerms || !termsVersion || acceptedTermsVersion !== termsVersion) {
          if (acceptedTermsVersion && termsVersion && acceptedTermsVersion !== termsVersion) requireCurrentTermsAcknowledgement();
          else setErr(!termsVersion ? "The current terms are still loading. Please try again." : "Please agree to the Terms and Conditions and read the Privacy Notice.");
          return;
        }
        const target = authReturn();
        await account.signUp(submittedEmail, submittedPassword, submittedName || undefined, target.next, target.bookingId, { termsVersion, privacyNoticeVersion: CURRENT_PRIVACY_NOTICE_VERSION });
        setLinkSent(true);
        // Signup mail is sent by a background action, so the browser cannot
        // know whether delivery completed. Keep a direct, safe recovery path
        // visible if the confirmation email never arrives.
        setExistingAccountEmail(submittedEmail);
        setExistingAccountLinkSent(false);
      }
      else await account.signIn(submittedEmail, submittedPassword);
    } catch (e: unknown) {
      const errorCode = e && typeof e === "object" && "data" in e ? (e as any).data?.code : undefined;
      if (mode === "signup" && errorCode === "SIGNUP_TERMS_UPDATED") requireCurrentTermsAcknowledgement();
      if (mode === "signup" && errorCode === "ACCOUNT_EXISTS") setExistingAccountEmail(submittedEmail);
      setErr(accountAuthErrorMessage(e, mode === "signup"
        ? "We couldn't create your account right now. Please try again."
        : "We couldn't sign you in right now. Please try again or request an email sign-in link."));
    } finally {
      setBusy(false);
    }
  }

  function handleGoogleError(message: string, code?: string) {
    setErr(message);
    if (mode === "signup" && code === "SIGNUP_TERMS_UPDATED") requireCurrentTermsAcknowledgement();
  }

  return (
    <div className="page-in mx-auto max-w-sm">
      <div className="hud-label !text-accent-400/90">Your rental workspace</div>
      <h1 className="mt-3 font-display text-3xl font-bold text-white sm:text-4xl">
        {mode === "signup" ? "Create" : "Sign"}{" "}
        <span className="serif-accent gradient-text text-[1.06em]">
          {mode === "signup" ? "account" : "in"}
        </span>
      </h1>
      <p className="mt-2 text-sm text-white/40">
        {mode === "signup" ? "Already have one? " : "New here? "}
        <button
          onClick={() => { setMode(mode === "signup" ? "signin" : "signup"); setTermsAndPrivacyAcknowledged(false); setAcceptedTermsVersion(null); setTermsNeedReacknowledgement(false); setErr(null); setLinkSent(false); setExistingAccountEmail(""); setExistingAccountLinkSent(false); }}
          className="text-accent-400 underline-offset-2 hover:underline"
        >
          {mode === "signup" ? "Sign in" : "Create one"}
        </button>
      </p>
      {mode === "signup" && <details data-testid="account-verification-retention" className="group mt-4 rounded-2xl border border-accent-400/15 bg-white/[0.025] px-3.5 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-white/75 [&::-webkit-details-marker]:hidden">
          <span>Verification &amp; file retention</span>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-accent-300/20 bg-accent-300/5 px-2 py-1 text-[10px] uppercase tracking-[0.12em] text-accent-200/80">90 days <span aria-hidden="true" className="transition-transform group-open:rotate-180">⌄</span></span>
        </summary>
        <div className="mt-2 space-y-2 border-t border-white/10 pt-2 text-xs leading-relaxed text-white/60">
          <p>Didit approval lasts 90 days if your details stay current. Files stay during rentals and for 90 days after rental closure.</p>
          <p>Open cases extend retention to 90 days after closure. Restrictions do not extend it.</p>
        </div>
      </details>}
      <form className="mt-6 flex flex-col gap-3" onSubmit={e => { e.preventDefault(); if (!busy) void go(new FormData(e.currentTarget)); }}>
        {mode === "signup" && (
          <label className="text-xs font-medium text-white/75" style={{ display: "grid", gap: 6 }}>
            <span>Name</span>
          <input
            aria-label="Name"
            name="name"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name"
            className="input"
          />
          </label>
        )}
        <label className="text-xs font-medium text-white/75" style={{ display: "grid", gap: 6 }}>
          <span>Email</span>
        <input
          ref={emailField}
          value={email}
          placeholder="Email"
          type="email"
          aria-label="Email"
          name="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          required
          className="input"
          onChange={event => {
            const value = event.target.value;
            setEmail(value);
            if (mode === "signin") setLinkSent(false);
            if (value.trim().toLowerCase() !== existingAccountEmail.trim().toLowerCase()) {
              setExistingAccountEmail("");
              setExistingAccountLinkSent(false);
              setErr(null);
            }
          }}
        />
        </label>
        <label className="text-xs font-medium text-white/75" style={{ display: "grid", gap: 6 }}>
          <span>Password</span>
        <input
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={mode === "signup" ? "Password (8+ chars)" : "Password"}
          type="password"
          aria-label="Password"
          name="password"
          minLength={mode === "signup" ? 8 : undefined}
          maxLength={256}
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
          required
          className="input"
        />
        </label>
        {mode === "signup" && <label className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.025] px-3 py-3 text-xs leading-5 text-white/65">
          <input name="termsAndPrivacyAcknowledged" type="checkbox" checked={termsAndPrivacyAcknowledged && acceptedTermsVersion === termsVersion} onChange={e => { const checked=e.target.checked; setTermsAndPrivacyAcknowledged(checked); setAcceptedTermsVersion(checked ? termsVersion : null); if (checked) { setTermsNeedReacknowledgement(false); setErr(null); } }} disabled={!termsVersion} required className="mt-1 h-4 w-4 shrink-0 accent-[#c49a6c]" />
          <span>I agree to the current <Link href={termsVersion ? `/legal/terms?version=${encodeURIComponent(termsVersion)}` : "/legal/terms"} target="_blank" rel="noreferrer" className="text-accent-300 underline underline-offset-2">Terms and Conditions</Link> and acknowledge the <Link href="/legal/privacy" target="_blank" rel="noreferrer" className="text-accent-300 underline underline-offset-2">Privacy Notice</Link>.</span>
        </label>}
        {mode === "signup" && termsNeedReacknowledgement && <p role="status" data-testid="signup-terms-reacknowledgement" className="rounded-lg border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs text-amber-100/80">Review the updated Terms and Privacy Notice, then tick the box again.</p>}
        {err && (
          <div role="alert" className="rounded-lg border border-rec-500/20 bg-rec-500/10 px-3 py-2 text-xs text-red-300">
            {err}
          </div>
        )}
        {mode === "signup" && existingAccountEmail.trim().toLowerCase() === email.trim().toLowerCase() && existingAccountEmail && (
          existingAccountLinkSent ? (
            <p role="status" data-testid="existing-account-signin-link-sent" className="rounded-lg border border-accent-300/15 bg-accent-300/5 px-3 py-2 text-xs leading-relaxed text-accent-200">
              {accountSignInRecoveryCopy(signInDelivery)}
            </p>
          ) : (
            <button
              type="button"
              data-testid="send-existing-account-signin-link"
              className="btn-secondary py-3"
              disabled={busy || !existingAccountEmail.trim()}
              onClick={() => void sendSignInLink(existingAccountEmail, true)}
            >
              Email me a sign-in link
            </button>
          )
        )}
        <button type="submit" disabled={busy || (mode === "signup" && !termsConsentCurrent)} className="btn-primary py-3">
          {busy ? "…" : mode === "signup" ? "Create account" : "Sign in"}
        </button>
        {mode === "signup" && linkSent && <p role="status" className="text-xs text-accent-300">Check your email to confirm account creation. If it doesn’t arrive, request a private sign-in link below. Private rentals stay locked until then.</p>}
        <GoogleSignIn onError={handleGoogleError} requireTermsAcceptance={mode === "signup"} termsAcceptance={mode === "signup" && termsConsentCurrent ? { termsVersion: termsVersion!, privacyNoticeVersion: CURRENT_PRIVACY_NOTICE_VERSION } : null} />
        {mode === "signin" && <>
          <Link href={resetHref} className="text-sm text-accent-300 hover:underline">Forgot password?</Link>
          <div className="mt-2 border-t border-white/10 pt-4 text-xs text-white/50">Booked without a password? Sign in with your rental email.</div>
          <button type="button" className="btn-secondary py-3" disabled={busy} onClick={sendLinkFromEmailField}>Email me a sign-in link</button>
          {linkSent && <p role="status" className="text-xs text-accent-300">{accountSignInRecoveryCopy(signInDelivery)} <Link href="/contact" className="underline underline-offset-2">Contact the team</Link>.</p>}
        </>}
      </form>
    </div>
  );
}

function ChatAlertSetupNavigation({ onNavigate }: { onNavigate: RefObject<(() => void) | null> }) {
  // Next can change the query on an already-open chat without a hashchange or popstate.
  const search = useSearchParams()?.toString();
  useEffect(() => {
    if (new URLSearchParams(search).get("chatAlerts") === "setup") onNavigate.current?.();
  }, [search, onNavigate]);
  return null;
}

function Dashboard() {
  const account = useAccount();
  const me = account.me!;
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const bookingId = params.get("rental");
    if (params.get("next") === "verification" && bookingId)
      window.location.replace(accountAccessDestination(bookingId, "verification"));
  }, []);
  const [creditReadRefresh, setCreditReadRefresh] = useState<{ token: string; at: number } | null>(null);
  const creditRefreshAt = creditReadRefresh?.token === account.token ? creditReadRefresh?.at : undefined;
  const creditBalance = useCreditBalance(account.token ?? null, creditRefreshAt);
  const creditReadTimedOut = useChatReadTimeout(account.token && creditBalance === undefined
    ? JSON.stringify([account.token, creditRefreshAt])
    : null);
  const creditUnavailable = creditBalance?.status === "unavailable" || creditReadTimedOut;
  const [tab, setTab] = useState<"rentals" | "calendar" | "invoices" | "chat" | "profile">("rentals");
  const activeTab = useRef(tab);
  activeTab.current = tab;
  const lastSafeAccountUrl = useRef<string | null>(null);
  const openChatAlertSetupFromLocation = useRef<(() => void) | null>(null);
  function navigateToTab(nextTab: typeof tab, section: typeof tab | "credits" | "credit-history" = nextTab) {
    if (activeTab.current === "chat" && nextTab !== "chat" && !canSwitchRenterConversation()) return false;
    activeTab.current = nextTab;
    setTab(nextTab);
    if (window.location.hash !== `#${section}`) window.location.hash = section;
    return true;
  }
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [tab]);
  const unreadMessages =
    useQuery(
      api.rentalChat.unreadTotals,
      account.token ? { token: account.token } : "skip",
    ) ?? 0;
  const availableCredit = creditBalance?.status === "available" && creditBalance.accountId === String(me._id)
    ? formatGbp(creditBalance.available)
    : null;
  const availableCreditLabel = availableCredit ?? "£—";
  const creditShortcutLabel = creditUnavailable
    ? "Account credit unavailable"
    : availableCredit !== null
      ? `Account credit ${availableCredit} available`
      : "Account credit loading";
  const encoreCompleted = me.loyaltyCompleted;
  const encoreMilestones = encoreCompleted === null ? 0 : Math.min(3, Math.max(0, encoreCompleted));
  const encoreAssigned = me.loyaltyAdminAssigned === true;
  const encoreHistoricalLevel = Math.min(3, Math.max(0, Number(me.loyaltyHistoricalLevel) || 0));
  const encoreTierLevel = Math.max(encoreMilestones, encoreHistoricalLevel);
  const encoreTierName = encoreAssigned
    ? me.loyaltyLevel > 0 && me.loyaltyLevel <= 3
      ? `Encore ${["", "I", "II", "III"][me.loyaltyLevel]} · assigned`
      : "Assigned access"
    : encoreCompleted === null || encoreTierLevel === 0
      ? "Building your Encore"
      : `Encore ${["", "I", "II", "III"][encoreTierLevel]}`;
  const encoreProgressLabel = encoreCompleted === null
    ? "Progress unavailable"
    : `${encoreMilestones} / 3 reviewed rentals`;
  const encoreBenefitLabel = encoreAssigned
    ? `Assigned · ${me.loyaltyPercent}% off`
    : encoreHistoricalLevel > encoreMilestones
      ? `Retained · ${me.loyaltyPercent}% off`
    : encoreCompleted === null
      ? "Encore status needs a check"
      : `${me.loyaltyPercent}% off rentals`;
  const encoreNextStep = encoreAssigned
    ? "Assigned access and review-earned progress are tracked separately."
    : encoreCompleted === null
      ? "We’ll show your next tier when rental history is ready."
      : encoreCompleted >= 3
        ? "Top tier reached · no subscription needed."
        : encoreHistoricalLevel > encoreMilestones
          ? encoreHistoricalLevel >= 3
            ? "Your earlier Encore III stays active. You’re already at the top tier."
            : `Your earlier Encore ${["", "I", "II", "III"][encoreHistoricalLevel]} stays active. Honest reviews build the next level.`
      : `Next clean rental + honest review earns ${[2, 4, 10][encoreMilestones]}% off. Every star counts; no subscription needed.`;
  const [name, setName] = useState(me.name ?? "");
  const [phone, setPhone] = useState(me.phone ?? "");
  const [address, setAddress] = useState(me.address ?? "");
  const [marketing, setMarketing] = useState(me.marketingEmails);
  const lastProfile = useRef({ id: String(me._id), name: me.name ?? "", phone: me.phone ?? "", address: me.address ?? "", marketing: me.marketingEmails });
  const [saved, setSaved] = useState(false);
  const profileRevision = useRef(0);
  const profileSaveRequest = useRef(0);
  const profileSaveBusy = useRef(false);
  const [saving, setSaving] = useState(false),
    [saveError, setSaveError] = useState<string | null>(null);
  const [chatFocus, setChatFocus] = useState<{ bookingId: string | null; revision: number }>({ bookingId: null, revision: 0 });
  function focusChat(bookingId: string | null) {
    setChatFocus(previous => ({ bookingId, revision: previous.revision + 1 }));
  }
  const [notificationTargets, setNotificationTargets] = useState<string[]>([]);
  const [notificationSwitchBlocked, setNotificationSwitchBlocked] = useState(false);
  const [notificationReadAttempt, setNotificationReadAttempt] = useState(0);
  const notificationTargetsRef = useRef<string[]>([]);
  const notificationTarget = notificationTargets[0];
  const notificationReadTarget = notificationTarget && notificationTarget !== "general" ? notificationTarget : null;
  const { data: notificationRental, failed: notificationReadFailed } = useOptionalConvexQuery(api.rentalChat.getConversation,
    account.token && notificationReadTarget
      ? { token: account.token, bookingId: notificationReadTarget, ...(notificationReadAttempt ? { conversationReadAttempt: notificationReadAttempt } : {}) }
      : "skip");
  const notificationReadTimedOut = useChatReadTimeout(account.token && notificationReadTarget &&
    notificationRental === undefined && !notificationReadFailed
      ? JSON.stringify([account.token, notificationReadTarget, notificationReadAttempt])
      : null);
  const notificationUnavailable = notificationReadFailed || notificationReadTimedOut;
  const notificationChecking = !!notificationReadTarget && notificationRental === undefined && !notificationUnavailable;

  useEffect(() => {
    notificationTargetsRef.current = [];
    setNotificationTargets([]);
    setNotificationSwitchBlocked(false);
    setNotificationReadAttempt(0);
  }, [me._id]);

  function removeNotificationTarget() {
    setNotificationSwitchBlocked(false);
    setNotificationReadAttempt(0);
    const remaining = notificationTargetsRef.current.slice(1);
    notificationTargetsRef.current = remaining;
    setNotificationTargets(remaining);
  }

  function openRentalChat(bookingId?: string | null) {
    if (!canSwitchRenterConversation()) return false;
    const url = new URL(window.location.href);
    const alreadyInMessages = url.hash.toLowerCase() === "#chat";
    url.searchParams.delete("rental");
    url.searchParams.delete("conversation");
    if (bookingId === "general") url.searchParams.set("conversation", "general");
    else if (bookingId) url.searchParams.set("rental", bookingId);
    url.hash = "chat";
    if (alreadyInMessages) window.history.replaceState(window.history.state, "", url);
    else window.history.pushState(window.history.state, "", url);
    focusChat(bookingId ?? null);
    navigateToTab("chat");
    lastSafeAccountUrl.current = window.location.href;
    return true;
  }

  function openNotificationChat() {
    if (!notificationTarget || (notificationTarget !== "general" && !notificationRental)) return;
    const unsaved = { blocked: false };
    window.dispatchEvent(new CustomEvent("dbc:check-unsaved-chat", { detail: unsaved }));
    if (unsaved.blocked || !openRentalChat(notificationTarget)) {
      setNotificationSwitchBlocked(true);
      return;
    }
    removeNotificationTarget();
  }

  useEffect(() => {
    const previous = lastProfile.current;
    const next = { id: String(me._id), name: me.name ?? "", phone: me.phone ?? "", address: me.address ?? "", marketing: me.marketingEmails };
    const changedAccount = previous.id !== next.id;
    if (changedAccount) {
      profileRevision.current += 1;
      profileSaveRequest.current += 1;
      profileSaveBusy.current = false;
      setSaved(false);
      setSaving(false);
      setSaveError(null);
    }
    setName(current => changedAccount || current === previous.name ? next.name : current);
    setPhone(current => changedAccount || current === previous.phone ? next.phone : current);
    setAddress(current => changedAccount || current === previous.address ? next.address : current);
    setMarketing(current => changedAccount || current === previous.marketing ? next.marketing : current);
    lastProfile.current = next;
  }, [me._id, me.name, me.phone, me.address, me.marketingEmails]);

  // Gaffer sends people here with /account#chat when it says "I'll pick this up
  // in your chat" — the chat is a tab, so the hash has to select it or they land
  // on Rentals wondering where the conversation went.
  function focusAccountSection(hash: string, id: string, focusSelector: string, isActive: () => boolean = () => true) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!isActive() || window.location.hash.toLowerCase() !== hash) return;
      const target = document.getElementById(id);
      if (!target) return;
      if (target instanceof HTMLDetailsElement) target.open = true;
      target.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      target.querySelector<HTMLElement>(focusSelector)?.focus({ preventScroll: true });
    }));
  }
  useEffect(() => {
    const openCredit = () => openCreditSection("credits");
    let active = true;
    function openSection(tab: "rentals" | "profile", hash: string, id: string, focusSelector: string) {
      setTab(tab);
      focusAccountSection(hash, id, focusSelector, () => active);
    }
    const openFromLocation = () => {
      const currentUrl = new URL(window.location.href);
      if (currentUrl.href === lastSafeAccountUrl.current) return;
      const setupTarget = chatNotificationSetupTarget(currentUrl);
      const section=currentUrl.hash.slice(1).toLowerCase();
      if (activeTab.current === "chat" && lastSafeAccountUrl.current && !canSwitchRenterConversation()) {
        window.history.replaceState(setupTarget ? null : window.history.state, "", lastSafeAccountUrl.current);
        return;
      }
      if (setupTarget) {
        currentUrl.searchParams.delete("chatAlerts");
        // Let Next preserve its history metadata and update the observed query for repeat setup links.
        window.history.replaceState(null, "", currentUrl);
        lastSafeAccountUrl.current = currentUrl.href;
        setTab("chat");
        focusChat(setupTarget);
        window.dispatchEvent(new Event("dbc:open-renter-notifications"));
        return;
      }
      lastSafeAccountUrl.current = currentUrl.href;
      if (section === "credits" || section === "credit-history") {
        setTab(section === "credits" ? "rentals" : "invoices");
        focusCreditSection(section);
      }
      if (section === "favorites" || section === "favourites") openSection("rentals", `#${section}`, "favorites", "h2");
      if (section === "membership" || section === "security") openSection("profile", `#${section}`, `profile-${section}`, "summary");
      else if(section==="plans")window.location.replace(SAVED_SHOOT_LISTS_PATH);
      else if (!section) setTab("rentals");
      else if (["rentals", "calendar", "invoices", "chat", "profile"].includes(section)) setTab(section as typeof tab);
      if (window.location.hash.replace("#", "").toLowerCase() === "chat") {
        setTab("chat");
        const rental = new URLSearchParams(window.location.search).get(
          "rental",
        );
        focusChat(rental || (new URLSearchParams(window.location.search).get("conversation")==="general" ? "general" : null));
      }
    };
    openChatAlertSetupFromLocation.current = () => {
      if (chatNotificationSetupTarget(new URL(window.location.href))) openFromLocation();
    };
    const currentUrl = new URL(window.location.href);
    const legacyTab = currentUrl.searchParams.get("tab");
    if (legacyTab === "membership" || legacyTab === "security") {
      currentUrl.searchParams.delete("tab");
      if (!currentUrl.hash) currentUrl.hash = legacyTab;
      window.history.replaceState(window.history.state, "", currentUrl);
    }
    const hub = hubFromSearch(window.location.search);
    if (hub === "kits") setTab("profile");
    else if (hub === "messages") setTab("chat");
    else if (hub === "bookings") setTab("rentals");
    openFromLocation();
    const openChat = (event: Event) => {
      const id = (event as CustomEvent<{ bookingId?: string }>).detail?.bookingId;
      openRentalChat(id);
    };
    const fromPush = (event: MessageEvent) => {
      if (!navigator.serviceWorker?.controller || event.source !== navigator.serviceWorker.controller || !["dbc:open-renter-conversation", "dbc:queue-renter-conversation"].includes(event.data?.type) || typeof event.data.url !== "string") return;
      try {
        const url = new URL(event.data.url, window.location.origin);
        const rental = url.searchParams.get("rental"), general = url.searchParams.get("conversation");
        if (url.origin !== window.location.origin || url.username || url.password || url.pathname !== "/account" || url.hash !== "#chat" ||
          [...url.searchParams.keys()].some(key => !["rental", "conversation", "tab", "adjustSlot", "addons"].includes(key)) || url.searchParams.getAll("rental").length > 1 || url.searchParams.getAll("conversation").length > 1 ||
          rental !== null && (!/^[a-zA-Z0-9_-]{1,128}$/.test(rental) || general !== null) || general !== null && general !== "general") return;
        const target = rental ?? (general === "general" ? "general" : null);
        if (!target) return;
        const queued = notificationTargetsRef.current;
        if (!queued.includes(target) && queued.length >= 20) return;
        if (!queued.includes(target)) {
          notificationTargetsRef.current = [...queued, target];
          setNotificationTargets(notificationTargetsRef.current);
        }
        event.ports?.[0]?.postMessage({ queued: true });
      } catch { return; }
    };
    window.addEventListener("dbc:open-account-credit",openCredit);
    window.addEventListener("hashchange", openFromLocation);
    window.addEventListener("popstate", openFromLocation);
    window.addEventListener("dbc:open-rental-chat", openChat);
    navigator.serviceWorker?.addEventListener("message", fromPush);
    return () => {
      active = false;
      openChatAlertSetupFromLocation.current = null;
      lastSafeAccountUrl.current = null;
      window.removeEventListener("dbc:open-account-credit", openCredit);
      window.removeEventListener("hashchange", openFromLocation);
      window.removeEventListener("popstate", openFromLocation);
      window.removeEventListener("dbc:open-rental-chat", openChat);
      navigator.serviceWorker?.removeEventListener("message", fromPush);
    };
  }, []);

  async function save() {
    if (profileSaveBusy.current) return;
    profileSaveBusy.current = true;
    const revision = profileRevision.current;
    const request = ++profileSaveRequest.current;
    setSaving(true);
    setSaved(false);
    setSaveError(null);
    try {
      const write = account.updateProfile({
        name,
        phone,
        address,
        marketingEmails: marketing,
        expectedRevision: me.profileWriteRevision ?? 0,
        expected: { name: me.name ?? "", phone: me.phone ?? "", address: me.address ?? "", marketingEmails: me.marketingEmails },
      });
      void write.then(() => {
        if (profileSaveRequest.current === request && profileRevision.current === revision) {
          setSaveError(null);
          setSaved(true);
        }
      }, () => {});
      await withActionDeadline(write, "We couldn’t confirm your changes yet. Your draft is still here.");
    } catch (error) {
      if (profileSaveRequest.current === request && profileRevision.current === revision) {
        setSaveError(renterFacingError(error, "Couldn’t save your profile. Review your details and try again."));
      }
    } finally {
      if (profileSaveRequest.current === request) {
        profileSaveBusy.current = false;
        setSaving(false);
      }
    }
  }

  function profileEdited() {
    profileRevision.current += 1;
    setSaved(false);
    setSaveError(null);
  }

  function openCreditSection(section: "credits" | "credit-history") {
    const alreadyAtSection = window.location.hash === `#${section}`;
    if (navigateToTab(section === "credits" ? "rentals" : "invoices", section) && alreadyAtSection) focusCreditSection(section);
  }

  function focusCreditSection(section: "credits" | "credit-history") {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (window.location.hash.toLowerCase() !== `#${section}`) return;
      const target = document.getElementById(section);
      if (!target) return;
      target.scrollIntoView({ block: section === "credits" ? "center" : "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      target.focus({ preventScroll: true });
    }));
  }

  return (
    <ManagementShell role="renter" name={me.name || "My account"} email={me.email} avatarUrl={me.avatarUrl} title={{ rentals: "My rentals", calendar: "Rental calendar", invoices: "Invoices", chat: "Messages", profile: "Profile" }[tab]} active={tab} screenOverride={tab === "rentals" ? "rentals" : undefined} breadcrumb={<><button type="button" onClick={()=>navigateToTab("rentals")}>Account</button><i aria-hidden="true">/</i><strong aria-current="page">{{rentals:"Rentals",calendar:"Calendar",invoices:"Invoices",chat:"Messages",profile:"Profile"}[tab]}</strong></>}
      nav={[{ key: "rentals", label: "My rentals", icon: "rentals" }, { key: "calendar", label: "Calendar", icon: "calendar" }, { key: "chat", label: "Messages", icon: "messages", badge: unreadMessages }, { key: "invoices", label: "Invoices", icon: "documents" }, { key: "profile", label: "Profile", icon: "people" }]}
      onNavigate={key => { if (key === "chat") openRentalChat(); else navigateToTab(key as typeof tab); }} actions={<div className="flex items-center gap-1" data-testid="account-top-actions">
        <Link href="/gear" aria-label="Browse gear" title="Browse gear" className="grid h-9 w-9 place-items-center rounded-full border border-white/10 bg-white/[.04] text-white/65 transition hover:border-amber-100/30 hover:text-amber-100"><svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 7h18v13H3zM6 7l2-4h8l2 4M7 20V9m10 11V9M9 13h6"/></svg></Link>
        <a href="/account#credits" onClick={event => { event.preventDefault(); openCreditSection("credits"); }} aria-label={creditShortcutLabel} title={`Account credit · ${availableCreditLabel}`} data-testid="account-credit-shortcut" className="grid h-9 min-w-9 place-items-center rounded-full border border-amber-100/20 bg-amber-100/[.06] px-1.5 text-[9px] font-semibold tabular-nums text-amber-100 transition hover:border-amber-100/40 hover:bg-amber-100/[.12]">{availableCreditLabel}</a>
        <RenterNotificationBell token={account.token!} accountId={String(me._id)} chatOpen={tab === "chat"}/>
      </div>} profileMenuActions={<button type="button" data-testid="account-menu-signout" onClick={() => account.signOut()}><svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M10 4H5v16h5M14 8l4 4-4 4M8 12h10"/></svg>Sign out</button>}>
      <Suspense fallback={null}><ChatAlertSetupNavigation onNavigate={openChatAlertSetupFromLocation}/></Suspense>
      <AccountHubTabs active={tab === "chat" ? "messages" : tab === "profile" ? "kits" : "bookings"} onChange={(next: AccountHubTab) => {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", next);
        window.history.replaceState(window.history.state, "", url);
        navigateToTab(next === "messages" ? "chat" : next === "kits" ? "profile" : "rentals");
      }} />
      <RenterOnboardingCard />
      {notificationTarget && <section role="status" aria-label="New chat notification" style={{ flex: "none" }} className="px-2 pt-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-100/20 bg-neutral-900/90 px-3 py-1.5 text-sm text-white/80">
          <p className="min-w-0 flex-1" style={{ flexBasis: "8rem" }}>{notificationUnavailable ? "We couldn’t check this chat."
            : notificationChecking ? "Checking this chat…"
            : notificationReadTarget && notificationRental === null ? "This chat isn’t available to this account." : "New chat update"}</p>
          <div className="flex shrink-0 gap-1">
            <button type="button" aria-disabled={!!notificationReadTarget && !notificationRental && !notificationUnavailable} className="min-h-11 rounded-xl border border-amber-100/30 px-3 aria-disabled:opacity-40" onClick={() => {
              if (notificationUnavailable) setNotificationReadAttempt(attempt => attempt + 1);
              else openNotificationChat();
            }}>{notificationUnavailable ? "Try again" : "Open chat"}</button>
            <button type="button" className="min-h-11 rounded-xl px-3" onClick={removeNotificationTarget}>Dismiss</button>
          </div>
          {notificationSwitchBlocked && <p className="basis-full text-amber-100">Finish or clear your current draft and attachments before switching chats.</p>}
        </div>
      </section>}
      {/* Profile identity and account details. */}
      {tab === "profile" && <AccountProfilePill tier={me.membershipActive ? me.membershipTier : null}>
        <ManagementProfileMenuTrigger verified={Boolean(me.idVerified)}>
          <AccountFrame tier={me.membershipActive ? me.membershipTier : null}>
            <ChatAvatar sender="renter" photo={me.avatarUrl} name={me.name || me.email} className={`!h-12 !w-12 ${me.idVerified ? "!border !border-white/80" : ""}`} />
          </AccountFrame>
          {me.idVerified && <span role="img" aria-label="Identity verified" data-testid="account-verification-badge" className="absolute bottom-1 right-0 z-10 grid h-4 w-4 place-items-center rounded-full border border-neutral-950 bg-white text-neutral-950 shadow-[0_1px_5px_#0009]">
            <svg aria-hidden="true" viewBox="0 0 16 16" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m3.5 8.2 2.8 2.7 6.2-6" /></svg>
          </span>}
        </ManagementProfileMenuTrigger>
        <div className="min-w-0 flex-1">
          <div className="hud-label !text-accent-400/90">
            Your rental workspace
          </div>
          <h1 className="font-display text-xl font-bold text-white [overflow-wrap:anywhere] sm:text-2xl">
            {me.name || "My account"}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-white/45">
            <span className="min-w-0 [overflow-wrap:anywhere]">{me.email}</span>
            {me.membershipActive && me.membershipTier && (
              <span className="rounded-full bg-accent-500/15 px-2 py-0.5 font-medium text-accent-300">
                {tierByKey(me.membershipTier)?.name ?? me.membershipTier} member
              </span>
            )}
          </p>
        </div>
      </AccountProfilePill>}

      {tab === "calendar" && <RentalHistory key={JSON.stringify([account.token, tab])} token={account.token!} mode={tab}>
        {(bookings, loading) => <div className="mt-6 max-w-3xl"><RentalCalendar bookings={bookings} loading={loading} onOpenRental={openRentalChat} /></div>}
      </RentalHistory>}
      {tab === "invoices" && <>
        <RentalHistory key={JSON.stringify([account.token, tab])} token={account.token!} mode={tab}>
          {bookings => <InvoiceLibrary rentals={bookings} token={account.token!} />}
        </RentalHistory>
        <div id="credit-history" tabIndex={-1} aria-label="Credit history and expiry" className="scroll-mt-32 focus:outline-none"><AccountCreditReceipts token={account.token!}/></div>
      </>}

      {/* Renter overview: equipment, calendar and conversations first. */}
      {tab === "rentals" && <>
        <GuestRentalRecovery token={account.token!} />
        <section className="mt-5 grid items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Account benefits" data-testid="renter-benefit-tiles">
          <article id="credits" tabIndex={-1} aria-labelledby="account-credit-heading" aria-describedby="account-credit-balance" className="group relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[radial-gradient(ellipse_at_100%_0%,rgba(210,174,132,.12),transparent_58%),linear-gradient(145deg,rgba(255,255,255,.055),rgba(18,20,20,.96)_68%)] p-3 transition hover:border-amber-100/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" data-testid="account-credit-tile">
            <span className="pointer-events-none absolute -right-5 -top-8 h-24 w-24 rounded-full border border-amber-100/10" aria-hidden="true" />
            <div className="flex items-center gap-2 text-amber-100/65">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h4"/></svg>
              <p id="account-credit-heading" className="text-[11px] font-medium uppercase tracking-[.15em]">Account credit</p>
            </div>
            <p className="mt-3 break-words font-display text-3xl leading-none tabular-nums text-white" id="account-credit-balance" data-testid="account-credit-balance" aria-live="polite">{creditUnavailable ? "Unavailable" : availableCredit ?? "Loading…"}</p>
            {creditUnavailable && <button type="button" className="mt-2 min-h-11 w-fit rounded-lg border border-amber-100/25 px-3 py-2 text-xs font-medium text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={() => {
              if (!account.token) return;
              setCreditReadRefresh({ token: account.token, at: Math.max(Date.now(), (creditRefreshAt ?? 0) + 1) });
              document.getElementById("credits")?.focus({ preventScroll: true });
            }}>Retry balance</button>}
            <p data-testid="account-credit-summary" className="mt-2 text-xs leading-4 text-white/55">Earned and refund credit can pay the eligible balance after savings. Check each credit’s expiry.</p>
            <a href="/account#credit-history" onClick={event => { event.preventDefault(); openCreditSection("credit-history"); }} className="mt-auto inline-flex min-h-8 items-end pt-3 text-xs text-amber-100/75 underline decoration-amber-100/25 underline-offset-4">History &amp; expiry <span aria-hidden="true" className="ml-1">↗</span></a>
          </article>
          <article className="group relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-amber-100/15 bg-[radial-gradient(ellipse_at_100%_0%,rgba(235,199,158,.13),transparent_58%),linear-gradient(145deg,rgba(235,199,158,.06),rgba(18,20,20,.96)_68%)] p-3 transition hover:border-amber-100/30" aria-label={`Encore: ${encoreTierName}, ${encoreProgressLabel}, ${encoreBenefitLabel}`} data-testid="account-encore-tile">
            <div className="flex items-center gap-2 text-amber-100/70"><EncoreCrest level={Math.max(1,me.loyaltyLevel)} className="h-7 w-7 shrink-0 text-amber-100/80"/><div><p className="text-[11px] font-medium uppercase tracking-[.15em]">Encore</p><p className="mt-0.5 text-[10px] text-white/55">{encoreTierName}</p></div><span className="ml-auto rounded-full border border-amber-100/15 bg-amber-100/[.06] px-2 py-1 text-[10px] font-medium text-amber-50">{me.loyaltyPercent}% off</span></div>
            <p data-testid="account-encore-progress" className="mt-3 font-display text-lg leading-tight text-white">{encoreProgressLabel}</p>
            <div className="mt-3 grid grid-cols-3 gap-1.5" aria-hidden="true">
              {[0, 1, 2].map(step => <span key={step} className={`h-1.5 rounded-full ${step < encoreMilestones ? "bg-gradient-to-r from-amber-100/90 to-amber-300/70 shadow-[0_0_10px_rgba(235,199,158,.18)]" : "bg-white/10"}`} />)}
            </div>
            <p data-testid="account-encore-summary" className="mt-2 text-xs leading-5 text-white/55">{encoreNextStep}</p>
            <span className="sr-only">Each separate clean, completed rental counts after you submit an honest review. Every star rating counts equally; no subscription is needed.</span>
          </article>
          {account.token&&<div className="min-w-0 sm:col-span-2 lg:col-span-1"><ReferralPanel token={account.token}/></div>}
        </section>
        <a href="#favorites" data-testid="renter-favourites-shortcut" aria-label="Jump to saved favourites" onClick={event => {
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && window.location.hash.toLowerCase() === "#favorites") {
            event.preventDefault();
            focusAccountSection("#favorites", "favorites", "h2");
          }
        }} className="mb-1 mt-3 inline-flex min-h-9 items-center gap-2 self-start rounded-full border border-white/10 bg-white/[.035] px-3 text-xs text-white/65 transition hover:border-amber-100/25 hover:bg-white/[.06] hover:text-amber-100">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M20.8 4.8a5.5 5.5 0 0 0-7.8 0L12 5.9l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.4a5.5 5.5 0 0 0 0-7.8Z" /></svg>
          Saved favourites
        </a>
        <RentalHistory key={JSON.stringify([account.token, tab])} token={account.token!} mode={tab}>
          {(bookings, loading) => <><RebookLastKit bookings={bookings} /><RenterOverview bookings={bookings} token={account.token!}
            historyLoading={loading} unreadMessages={unreadMessages}
            onOpenChat={openRentalChat}
            onOpenCalendar={()=>navigateToTab("calendar")}/></>}
        </RentalHistory>
        <Favourites />
        <Link href="/rental-stories" className="mt-5 inline-flex items-center gap-2 text-xs text-amber-200/80">Your set story could win £{REVIEW_PRIZE_GBP} · enter &amp; track →</Link>
      </>}

      {/* CHAT */}
      {tab === "chat" && (
        <div className="mt-6" id="renter-chat">
          <RenterChat focusBookingId={chatFocus.bookingId} focusRevision={chatFocus.revision} />
        </div>
      )}

      {/* PROFILE & SETTINGS */}
      {tab === "profile" && (
        <div className="tab-in mt-6 space-y-6">
          <MyShootKits />
          <ProductionBillingFields />
          <RenterOnboardingCard compact />
          <div className="grid gap-3 lg:grid-cols-2" data-testid="profile-membership-security">
            <details id="profile-membership" className="group rounded-2xl border border-white/10 bg-[#141414] p-5" data-testid="profile-membership-settings">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm text-white/80"><span><strong className="block font-medium">Membership</strong><span className="mt-1 block text-xs text-white/45">{me.membershipActive ? "Billing, credit and benefits" : "Explore plans and benefits"}</span></span><span className="text-accent-200 transition group-open:rotate-45" aria-hidden="true">＋</span></summary>
              <div className="mt-5"><Membership /><p className="mt-4 text-xs text-white/45">Pro and Studio weekend deals apply automatically to eligible website rentals.</p></div>
            </details>

            <details id="profile-security" className="group rounded-2xl border border-white/10 bg-[#141414] p-5" data-testid="profile-security-settings">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm text-white/80"><span><strong className="block font-medium">Security &amp; privacy</strong><span className="mt-1 block text-xs text-white/45">Password, account access and private photo settings</span></span><span className="text-accent-200 transition group-open:rotate-45" aria-hidden="true">＋</span></summary>
              <div className="mt-5 space-y-4"><AccountSecurity />{account.token && <PrivatePortraitPreference key={account.token} token={account.token} />}</div>
            </details>
          </div>

          <form
            aria-label="Profile details"
            className="rounded-3xl border border-white/[0.07] bg-[#141414] p-4 sm:p-6"
            onSubmit={(event) => {
              event.preventDefault();
              if (!saving) void save();
            }}
          >
            <div className="mt-4">
              <AvatarUpload />
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="grid min-w-0 gap-1.5 text-xs font-medium text-white/60">Name
              <input
                aria-label="Name"
                autoComplete="name"
                value={name}
                onChange={(e) => { profileEdited(); setName(e.target.value); }}
                placeholder="Name"
                className="input min-w-0 w-full"
              />
              </label>
              <label className="grid min-w-0 gap-1.5 text-xs font-medium text-white/60">Phone
              <input
                aria-label="Phone"
                type="tel"
                autoComplete="tel"
                value={phone}
                onChange={(e) => { profileEdited(); setPhone(e.target.value); }}
                placeholder="Phone"
                className="input min-w-0 w-full"
              />
              </label>
              <label className="grid min-w-0 gap-1.5 text-xs font-medium text-white/60 sm:col-span-2">Default delivery address
              <textarea
                aria-label="Default delivery address"
                autoComplete="street-address"
                value={address}
                onChange={(e) => { profileEdited(); setAddress(e.target.value); }}
                placeholder="Default delivery address"
                rows={3}
                className="input min-h-28 min-w-0 w-full resize-y sm:min-h-24"
              />
              </label>
            </div>
            <label className="mt-3 flex flex-wrap items-center gap-2 text-sm text-white/60">
              <input
                type="checkbox"
                checked={marketing}
                onChange={(e) => { profileEdited(); setMarketing(e.target.checked); }}
                className="accent-accent-500"
              />
              Email me offers and promotions

            </label>
            <p className="mt-2 text-xs text-white/45">Rental reminders are automatic; promotional emails are separate.</p>
            {saveError && (
              <p role="alert" className="mt-3 text-xs text-rose-300">
                {saveError}
              </p>
            )}
            <button
              type="submit"
              aria-disabled={saving}
              className="btn-primary mt-4 min-h-11 w-full px-6 py-2.5 text-sm aria-disabled:cursor-wait aria-disabled:opacity-70 sm:w-fit"
            >
              {saving ? "Saving…" : saved ? "Saved" : "Save changes"}
            </button>
            <span className="sr-only" role="status">{saving ? "Saving profile" : saved ? "Profile saved" : ""}</span>
          </form>

          <section className="rounded-3xl border border-white/[0.07] bg-[#141414] p-6">
            <h2 className="font-display font-semibold text-white/80">
              Appearance
            </h2>
            <p className="mt-1 text-xs text-white/40">
              Pick your accent colour — the whole site follows, on this device.
            </p>
            <div className="mt-4">
              <AccentPicker />
            </div>
          </section>

          <CollectiveProfile />
          <CreatorProgramCard />
        </div>
      )}
    </ManagementShell>
  );
}

function Favourites() {
  const account = useAccount();
  const ids = (account.me?.favorites ?? []) as string[];
  const [readAttempt, setReadAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const { data: favs, failed: readFailed } = useOptionalConvexQuery(api.catalog.listingsByIds, ids.length ? { ids, readAttempt } : "skip");
  const readTimedOut = useChatReadTimeout(ids.length > 0 && favs === undefined && !readFailed
    ? JSON.stringify([account.me?._id, ids, readAttempt])
    : null);
  const removeFavorites = useMutation(api.accounts.removeFavorites);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const unavailableIds = favs ? [...new Set(ids.filter(id => !favs.some((listing: any) => String(listing._id) === id)))] : [];
  async function clearUnavailable() {
    if (!account.token || removing || !unavailableIds.length) return;
    setRemoving(true);
    setRemoveError(null);
    try {
      for (let offset = 0; offset < unavailableIds.length; offset += 100) {
        await removeFavorites({ token: account.token, listingIds: unavailableIds.slice(offset, offset + 100) });
      }
    } catch {
      setRemoveError("Could not remove unavailable items. Please try again.");
    } finally {
      setRemoving(false);
    }
  }
  return (
    <section id="favorites" className="mt-8 scroll-mt-32" data-testid="renter-favourites">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 ref={heading} tabIndex={-1} className="font-display font-semibold text-white/80 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-100">Favourites</h2>
        {favs && favs.length > 0 && (
          <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] text-white/45">
            {favs.length}
          </span>
        )}
      </div>
      {ids.length === 0 ? (
        <div className="spot mt-3 rounded-2xl p-6 text-center text-sm text-white/40">
          No favourites yet — tap the{" "}
          <span className="text-accent-400">♥</span> on any gear to save it
          here.{" "}
          <Link href="/gear" className="text-accent-400 hover:underline">
            Browse gear →
          </Link>
        </div>
      ) : readFailed || readTimedOut ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-100/20 bg-amber-100/[.05] p-3 text-sm text-white/75">
          <p role="status">Couldn’t load your favourites. Your saved items are still here.</p>
          <button type="button" className="min-h-11 rounded-lg border border-amber-100/30 px-3 text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" onClick={() => {
            heading.current?.focus({ preventScroll: true });
            setReadAttempt(attempt => attempt + 1);
          }}>Retry favourites</button>
        </div>
      ) : favs === undefined ? (
        <p className="mt-3 text-sm text-white/45" role="status">Loading favourites…</p>
      ) : favs.length === 0 ? (
        <p className="mt-3 text-sm text-white/45"><Link href="/gear" className="text-accent-400 hover:underline">Browse gear →</Link></p>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-4 md:grid-cols-4">
          {favs.map((l: any) => (
            <GearCard key={l._id} listing={l} />
          ))}
        </div>
      )}
      {unavailableIds.length > 0 && <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-white/60">
        <p className="min-w-0 flex-1">{unavailableIds.length} saved {unavailableIds.length === 1 ? "item is" : "items are"} no longer available to view.</p>
        <button type="button" onClick={clearUnavailable} disabled={removing} className="rounded-lg border border-accent-300/40 px-3 py-2 text-accent-200 hover:bg-accent-300/10 disabled:opacity-50">{removing ? "Removing…" : "Remove unavailable items"}</button>
      </div>}
      {removeError && <p role="alert" className="mt-2 text-sm text-rose-300">{removeError}</p>}
    </section>
  );
}

type RentalHistoryProps = {
  token: string;
  mode: "calendar" | "invoices" | "rentals";
  children: (bookings: ReturnType<typeof usePaginatedQuery<typeof api.accounts.myBookingsPage>>["results"] | undefined, loading: boolean) => ReactNode;
};

class RentalHistory extends Component<RentalHistoryProps, { failed: boolean; attempt: number }> {
  state = { failed: false, attempt: 0 };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (this.state.failed) return <RentalHistoryRetry onRetry={() => this.setState(state => ({ failed: false, attempt: state.attempt + 1 }))} />;
    return <RentalHistoryContent key={this.state.attempt} {...this.props} initialAttempt={this.state.attempt} />;
  }
}

function RentalHistoryRetry({ onRetry, stalled = false }: { onRetry: () => void; stalled?: boolean }) {
  return <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-amber-100/20 bg-amber-100/[.04] px-4 py-2 text-sm text-amber-100">
    <p role="status">{stalled ? "Rental history is taking longer than usual." : "Couldn’t load your rental history."}</p>
    <button type="button" className="min-h-11 rounded-lg border border-amber-100/25 px-3 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={onRetry}>Retry rental history</button>
  </div>;
}

function RentalHistoryContent({ token, mode, children, initialAttempt }: RentalHistoryProps & { initialAttempt: number }) {
  const [readAttempt, setReadAttempt] = useState(initialAttempt);
  const pages = usePaginatedQuery(api.accounts.myBookingsPage, { token, ...(readAttempt ? { readAttempt } : {}) }, { initialNumItems: 30 });
  const timedOut = useChatReadTimeout(pages.status === "LoadingFirstPage" || pages.status === "LoadingMore"
    ? JSON.stringify([token, readAttempt, pages.status, pages.results.length])
    : null);
  useEffect(() => {
    if (mode !== "invoices" && pages.status === "CanLoadMore") pages.loadMore(30);
  }, [mode, pages.status, pages.loadMore]);
  return <>
    {timedOut && <RentalHistoryRetry stalled onRetry={() => setReadAttempt(attempt => attempt + 1)} />}
    {children(pages.status === "LoadingFirstPage" ? undefined : pages.results, pages.status !== "Exhausted")}
    {mode === "invoices" && pages.status === "CanLoadMore" && <button type="button" onClick={() => pages.loadMore(30)} className="mt-5 min-h-11 rounded-lg border border-white/15 px-5 py-2 text-xs text-white/70">Load older rentals and documents</button>}
  </>;
}

function AccountSecurity() {
  const account = useAccount();
  const changePassword = useAction(api.accounts.changePassword);
  const deleteAccount = useMutation(api.accounts.deleteAccount);
  const [oldp, setOldp] = useState("");
  const [newp, setNewp] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [busy, setBusy] = useState<"password" | "delete" | null>(null);
  const inFlight = useRef(false);
  const tokenRef = useRef(account.token);
  const mounted = useRef(true);
  tokenRef.current = account.token;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  async function changePw() {
    if (inFlight.current || !account.token) return;
    const token = account.token;
    inFlight.current = true;
    setBusy("password");
    setErr(null);
    setMsg(null);
    try {
      await changePassword({
        token,
        oldPassword: oldp,
        newPassword: newp,
      });
      if (!mounted.current || tokenRef.current !== token) return;
      setMsg("Password changed");
      setOldp("");
      setNewp("");
    } catch (e: any) {
      if (mounted.current && tokenRef.current === token) setErr(e?.message ?? "Failed");
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(null);
    }
  }
  async function del() {
    if (inFlight.current || !account.token) return;
    const token = account.token;
    inFlight.current = true;
    setBusy("delete");
    setErr(null);
    try {
      await deleteAccount({ token });
      if (mounted.current && tokenRef.current === token) await account.signOut();
    } catch (e: any) {
      if (mounted.current && tokenRef.current === token) setErr(e?.message ?? "Failed");
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  return (
    <section className="rounded-3xl border border-white/[0.07] bg-[#141414] p-6">
      <h2 className="font-display font-semibold text-white/80">Security</h2>
      <div className="mt-4 flex flex-col gap-3">
        {account.me?.hasPassword && <input
          type="password"
          value={oldp}
          aria-label="Current password"
          autoComplete="current-password"
          disabled={busy !== null}
          onChange={(e) => setOldp(e.target.value)}
          placeholder="Current password"
          className="input"
        />}
        <input
          type="password"
          value={newp}
          aria-label="New password"
          autoComplete="new-password"
          disabled={busy !== null}
          onChange={(e) => setNewp(e.target.value)}
          placeholder="New password (8+ chars)"
          minLength={8}
          maxLength={256}
          className="input"
        />
        {msg && <div className="text-xs text-emerald-300">{msg}</div>}
        {err && <div className="text-xs text-red-300">{err}</div>}
        <button
          onClick={changePw}
          disabled={busy !== null || (account.me?.hasPassword && !oldp) || newp.length < 8 || newp.length > 256}
          className="btn-primary w-fit px-6 py-2.5 text-sm"
        >
          {busy === "password" ? "Saving…" : account.me?.hasPassword ? "Change password" : "Set password"}
        </button>
      </div>
      <div className="mt-6 border-t border-white/5 pt-4">
        {!confirmDel ? (
          <button
            onClick={() => setConfirmDel(true)}
            disabled={busy !== null}
            className="text-xs text-red-300/70 hover:text-red-300"
          >
            Delete my account
          </button>
        ) : (
          <div className="flex items-center gap-3">
            <span className="text-xs text-white/60">
              Delete account permanently?
            </span>
            <button
              onClick={del}
              disabled={busy !== null}
              className="rounded-full bg-red-500/80 px-4 py-1.5 text-xs font-medium text-white hover:bg-red-500"
            >
              {busy === "delete" ? "Deleting…" : "Yes, delete"}
            </button>
            <button
              onClick={() => setConfirmDel(false)}
              disabled={busy !== null}
              className="text-xs text-white/40 hover:text-white"
            >
              cancel
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function Membership() {
  const account = useAccount();
  const portal = useAction(api.checkout.billingPortal);
  const [busy, setBusy] = useState(false);
  const [billingError,setBillingError]=useState("");
  const tokenRef=useRef(account.token),mounted=useRef(true);
  const portalRequest=useRef<symbol|null>(null);
  tokenRef.current=account.token;
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{portalRequest.current=null;setBillingError("");setBusy(false);},[account.token]);
  const tier = account.me?.membershipActive
    ? tierByKey(account.me.membershipTier)
    : null;
  const hasBillingSubscription = account.me?.membershipHasBillingSubscription ?? !!account.me?.membershipBillingTier;

  async function manage() {
    const token=account.token;
    if(!token||portalRequest.current)return;
    const request=Symbol();
    portalRequest.current=request;
    const current=()=>mounted.current&&tokenRef.current===token&&portalRequest.current===request;
    setBusy(true);
    setBillingError("");
    try {
      const { url } = await withActionDeadline(
        portal({token,origin:window.location.origin}),
        "Billing settings did not open in time.",
      );
      if(current())window.location.href = url;
    } catch {
      if(current())setBillingError("We couldn't open billing settings. Please try again or contact the team in chat.");
    } finally {
      if(current()){portalRequest.current=null;setBusy(false);}
    }
  }
  async function join(_tierKey: string) { window.location.href = "/membership"; }

  // ── active member: what they're getting + manage ──
  if (tier) {
    return (
      <section>
        <p className="mb-4 font-mono text-[10px] uppercase tracking-[.16em] text-accent-300">Your {tier.name} membership</p>
        <div className="max-w-md"><MembershipPlanCard tier={tier} compact onSelect={manage} disabled={busy || !!(account.me?.membershipAdminGranted && !hasBillingSubscription)} label={busy ? "Opening settings…" : account.me?.membershipAdminGranted && !hasBillingSubscription ? "Granted by DB Cinema" : "Membership settings / cancel"} /></div>
        {billingError && <p role="alert" className="mt-3 max-w-md rounded-xl border border-amber-200/25 bg-amber-200/5 p-3 text-sm text-amber-100">{billingError}</p>}
        {account.me?.membershipAdminGranted && <p className="mt-3 max-w-md text-xs leading-5 text-white/50">DB Cinema has granted this plan’s access. Monthly credit is issued only for paid subscription invoices; this access grant does not waive or authorise rental-security claims. {hasBillingSubscription ? `Your ${tierByKey(account.me.membershipBillingTier)?.name ?? "linked"} subscription is managed separately.` : "This grant does not start a subscription or monthly charges."}</p>}
        {account.me?.membershipStatus === "trialing" && <p className="mt-3 text-xs text-amber-200">Free week: membership billing only. Rental-security terms are set separately in each accepted rental agreement.</p>}
        {account.me?.membershipCancelAtPeriodEnd && <p className="mt-3 text-xs text-white/45">Cancellation scheduled. Your plan will not renew.</p>}
      </section>
    );
  }

  return (
    <section className="rounded-3xl border border-white/[0.07] bg-[#141414] p-5 sm:p-6">
      <div className="hud-label !text-accent-400/90">Db Cinema Membership</div>
      {hasBillingSubscription && <div className="my-4 max-w-md rounded-xl border border-white/10 p-4"><p className="text-xs leading-5 text-white/60">Your {tierByKey(account.me?.membershipBillingTier)?.name ?? "linked"} subscription billing can still be managed here, even when membership access is inactive.</p><button type="button" onClick={manage} disabled={busy} className="mt-3 text-xs text-accent-200 underline">{busy ? "Opening settings…" : "Manage / cancel paid subscription"}</button></div>}
      {billingError && <p role="alert" className="mt-3 max-w-md rounded-xl border border-amber-200/25 bg-amber-200/5 p-3 text-sm text-amber-100">{billingError}</p>}
      <h2 className="mt-2 font-display text-3xl font-bold text-white">More room for <span className="serif-accent gradient-text">your next story.</span></h2>
      <p className="mt-3 max-w-xl text-sm leading-relaxed text-white/55">Turn your monthly membership into rental credit, with extra credit on top. Keep it for your next shoot or let it build towards something bigger.</p>
      <div className="mt-6 grid items-stretch gap-4 lg:grid-cols-3" data-testid="account-membership-plans">
        {TIERS.map(t => <MembershipPlanCard key={t.key} tier={t} compact onSelect={() => join(t.key)} label={`Explore ${t.name}`} />)}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-white/40">
        <span>Monthly renewal · credits valid for one year · rental-security terms still apply</span>
        <Link href="/membership" className="text-accent-300 hover:underline">
          Compare plans in detail →
        </Link>
      </div>
    </section>
  );
}
