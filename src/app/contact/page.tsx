"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import Link from "next/link";
import { useAccount } from "@/components/account/AccountProvider";
import { SiteHeader } from "@/components/SiteHeader";
import { PageHero } from "@/components/PageHero";
import { IconCheck, IconClock, IconPin, IconSend } from "@/components/icons";
import { HOURS_WINDOWS } from "@/lib/site";
import { HolidayHoursNote } from "@/components/HolidayHours";
import { EmailLink } from "@/components/EmailLink";
import { AskGaffer } from "@/components/gaffer/AskGaffer";
import { CONTACT_TEAM_DISCLOSURE_LABEL, ContactGafferHero } from "@/components/gaffer/ContactGafferHero";
import { trackGenerateLead } from "@/lib/analytics";
import { trackMetaLead } from "@/lib/metaPixel";
import { legalVersionForPolicy, CURRENT_PRIVACY_NOTICE_VERSION } from "../../../shared/legalVersioning";
import { createClientRequestId } from "@/lib/clientRequestId";
import { ChatErrorBoundary } from "@/components/rentals/ChatErrorBoundary";
import { BUSINESS_CONTACT_EMAIL } from "../../../shared/businessEmail";
import { renterFacingError } from "@/lib/renterFacingError";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { accountAuthErrorMessage } from "../../../shared/accountAuth";

function contactFingerprint(accountId: string | null, name: string, email: string, message: string) {
  return accountId
    ? JSON.stringify(["account", accountId, message.trim()])
    : JSON.stringify(["guest", name.trim(), email.trim().toLowerCase(), message.trim()]);
}

export default function ContactPage() {
  const submit = useMutation(api.contact.submit);
  const sendToAccountChat = useMutation(api.chat.send);
  const { token, me, signUp, loading: accountLoading } = useAccount();
  const [creating, setCreating] = useState(false);
  // Gaffer stays the hero; the team form is tucked in a disclosure, collapsed by default.
  const [teamOpen, setTeamOpen] = useState(false);
  useEffect(() => {
    if (window.location.hash === "#contact-team" || window.location.hash === "#contact-form") setTeamOpen(true);
  }, []);
  const accountPolicy = useQuery(api.settings.get, creating ? {} : "skip");
  const termsVersion = accountPolicy ? legalVersionForPolicy(accountPolicy) : null;
  const [acceptedTermsVersion, setAcceptedTermsVersion] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirmationSent, setConfirmationSent] = useState(false);
  const [signupUncertain, setSignupUncertain] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [message, setMessage] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [hp, setHp] = useState(""); // honeypot
  const contactAttempt = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const sendingContact = useRef(false);
  const deliveredContact = useRef(false);
  const senderAccountId = me && token ? me._id : null;
  const fingerprint = contactFingerprint(senderAccountId, name, email, message);
  const currentContact = useRef(fingerprint);
  currentContact.current = fingerprint;
  const contactDispatch = useRef(0);
  const signupPending = useRef(false);
  const signupAttempt = useRef(0);

  const termsAndPrivacyAcknowledged = !!termsVersion && acceptedTermsVersion === termsVersion;

  useEffect(() => () => { contactDispatch.current++; signupAttempt.current++; }, []);

  useEffect(() => {
    if (!accountLoading && !nameTouched) setName(me?.name ?? "");
  }, [accountLoading, me?.name, nameTouched]);

  useEffect(() => {
    if (!accountLoading && !emailTouched) setEmail(me?.email ?? "");
  }, [accountLoading, me?.email, emailTouched]);

  const valid = name.trim() && /\S+@\S+\.\S+/.test(email) && message.trim().length > 4;

  function updateContactDraft(next: string) {
    if (currentContact.current !== next) setErr(null);
    currentContact.current = next;
  }

  async function send() {
    if (!valid || accountLoading || sendingContact.current || deliveredContact.current) return;
    sendingContact.current = true;
    const dispatch = ++contactDispatch.current;
    const stillCurrent = () => dispatch === contactDispatch.current && fingerprint === currentContact.current;
    setBusy(true);
    setErr(null);
    try {
      let attempt = contactAttempt.current;
      if (!attempt || attempt.fingerprint !== fingerprint) {
        attempt = { fingerprint, requestId: createClientRequestId() };
        contactAttempt.current = attempt;
      }
      const requestId = attempt.requestId;
      const sendMessage = async () => {
        if (senderAccountId && token) {
          const result = await sendToAccountChat({ token, text: message, requestId });
          if (!result?.messageId) throw new Error("We couldn't confirm your message was received. Please use the email option below.");
          return;
        }
        const result = await submit({ name, email, message, hp, requestId });
        if (!result?.id) throw new Error("We couldn't confirm your message was received. Please use the email option below.");
      };
      const request = sendMessage();
      void request.then(() => {
        if (!stillCurrent() || deliveredContact.current) return;
        deliveredContact.current = true;
        setErr(null);
        setSent(true);
        trackGenerateLead({ form_name: "enquiry", form_id: "contact" });
        trackMetaLead("contact");
      }, () => {});
      await withActionDeadline(request, "We haven't received confirmation yet. Retry to check the same message.");
    } catch (e) {
      if (stillCurrent() && !deliveredContact.current) {
        setErr(renterFacingError(e, "We couldn't confirm it was received. You can retry the same message."));
      }
    } finally {
      sendingContact.current = false;
      setBusy(false);
    }
  }

  async function createSupportAccount(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (signupPending.current || password.length < 8 || password.length > 256 || !termsVersion || !termsAndPrivacyAcknowledged) return;
    signupPending.current = true;
    const attempt = ++signupAttempt.current;
    setBusy(true);
    setErr(null);
    try {
      const request = signUp(email, password, name, "chat", undefined, {
        termsVersion, privacyNoticeVersion: CURRENT_PRIVACY_NOTICE_VERSION,
      });
      void request.then(() => {
        if (signupAttempt.current !== attempt) return;
        setErr(null);
        setPassword("");
        setSignupUncertain(false);
        setConfirmationSent(true);
      }, () => {});
      await withActionDeadline(request, "Account setup confirmation timed out");
    } catch (error) {
      if (signupAttempt.current !== attempt) return;
      const code = error && typeof error === "object" && "data" in error
        ? (error.data as { code?: string } | undefined)?.code : undefined;
      const needsTerms = code === "SIGNUP_TERMS_UPDATED" || code === "SIGNUP_TERMS_REQUIRED";
      if (needsTerms || code === "SIGNUP_INVALID_INPUT" || code === "ACCOUNT_EMAIL_CHECK_PENDING") {
        signupPending.current = false;
        if (needsTerms) setAcceptedTermsVersion(null);
        setErr(accountAuthErrorMessage(error, "Check your details and try again."));
      } else {
        setPassword("");
        setSignupUncertain(true);
      }
    } finally {
      if (signupAttempt.current === attempt) setBusy(false);
    }
  }

  return (
    <>
      <SiteHeader />
      <main className="section-window mx-auto max-w-4xl px-6 py-14">
        <PageHero
          eyebrow="Get in touch"
          lead="Contact"
          accent="us"
          sub="Questions about gear, availability or delivery? Gaffer can help with live stock, rental quotes and your booking."
        />

        <div className="mt-8"><ChatErrorBoundary fallbackHref={`mailto:${BUSINESS_CONTACT_EMAIL}`} fallbackLabel="Email support"><ContactGafferHero /></ChatErrorBoundary></div>

        <section id="contact-team" className="mt-8 rounded-2xl border border-white/10 bg-white/[0.02]">
          <h2 className="m-0">
            <button
              type="button"
              id="contact-team-toggle"
              aria-expanded={teamOpen}
              aria-controls="contact-team-panel"
              onClick={() => setTeamOpen(open => !open)}
              className="flex w-full items-center justify-between gap-4 rounded-2xl px-5 py-4 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300/70"
            >
              <span className="font-display text-base font-semibold text-white/90">{CONTACT_TEAM_DISCLOSURE_LABEL}</span>
              <span aria-hidden="true" className={`text-xl leading-none text-accent-300 transition-transform duration-300 motion-reduce:transition-none ${teamOpen ? "rotate-45" : ""}`}>+</span>
            </button>
          </h2>
          <div
            id="contact-team-panel"
            role="region"
            aria-labelledby="contact-team-toggle"
            inert={!teamOpen}
            className={`grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${teamOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
          >
          <div className="min-h-0 overflow-hidden">
        <div className="grid gap-8 px-5 pb-5 pt-1 md:grid-cols-[1fr_260px]">
          <div>
            {sent ? (
              <div className="spot gradient-border card-in rounded-2xl p-8 text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
                  <IconCheck className="h-6 w-6" />
                </span>
                <p className="mt-4 font-display text-lg font-semibold text-white/90">Message received</p>
                <p className="mt-2 text-sm leading-relaxed text-white/60">{me ? "Your message is in account support. Gaffer will try to help first; the team can follow up in this chat." : `Your enquiry is in the support inbox. Gaffer will try to answer ${email} first; if it cannot, the team can follow up.`}</p>
                {me ? <Link href="/account?conversation=general#chat" className="btn-primary mt-6 py-3">Continue in your Gaffer chat →</Link> : !creating ? <button type="button" className="btn-primary mt-6 py-3" onClick={() => { setAcceptedTermsVersion(null); setCreating(true); }}>Create an account &amp; start a Gaffer chat</button> : confirmationSent || signupUncertain ? <div className="mt-6 space-y-3 rounded-xl border border-accent-300/20 bg-accent-500/10 p-4 text-sm text-white/75">
                  <p role="status">{confirmationSent
                    ? <>Check {email} for your confirmation link. Open it to finish setting up your account.</>
                    : <>Your message was received. We couldn’t confirm account setup. Check {email} and your spam folder for a confirmation link.</>}</p>
                  <Link className="block text-accent-300 underline underline-offset-2" href="/account?conversation=general#chat">Sign in or request an email link →</Link>
                </div> : <form className="mt-6 space-y-3 text-left" onSubmit={createSupportAccount}>
                  <p className="text-sm text-white/65">{name} · {email}</p>
                  <label htmlFor="contact-account-password" className="hud-label block">Choose a password</label>
                  <input id="contact-account-password" type="password" autoComplete="new-password" minLength={8} maxLength={256} placeholder="8 to 256 characters" required value={password} onChange={event => setPassword(event.target.value)} readOnly={busy} className="input w-full" />
                  <label className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.025] px-3 py-3 text-xs leading-5 text-white/65">
                    <input type="checkbox" checked={termsAndPrivacyAcknowledged} onChange={event => setAcceptedTermsVersion(event.target.checked ? termsVersion : null)} disabled={busy || !termsVersion} required className="mt-1 h-4 w-4 shrink-0 accent-[#c49a6c]" />
                    <span>I agree to the current <Link href={termsVersion ? `/legal/terms?version=${encodeURIComponent(termsVersion)}` : "/legal/terms"} target="_blank" rel="noreferrer" className="text-accent-300 underline underline-offset-2">Terms and Conditions</Link> and acknowledge the <Link href="/legal/privacy" target="_blank" rel="noreferrer" className="text-accent-300 underline underline-offset-2">Privacy Notice</Link>.</span>
                  </label>
                  <button type="submit" className="btn-primary w-full py-3" disabled={busy || password.length < 8 || password.length > 256 || !termsAndPrivacyAcknowledged || !termsVersion}>{busy ? "Creating…" : "Save password & create account"}</button>
                  <p className="text-xs leading-relaxed text-white/45">Confirm your email to keep your conversation private. Your name and email are already filled in.</p>
                  <Link className="block text-sm text-accent-300" href="/account?conversation=general#chat">Already have an account? Sign in →</Link>
                </form>}
                {err && <p role="alert" className="mt-3 text-sm text-rose-300">{err}</p>}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div>
                  <label className="hud-label mb-1.5 block" htmlFor="c-name">Your name</label>
                  <input id="c-name" value={name} onChange={(e) => {
                    updateContactDraft(contactFingerprint(senderAccountId, e.target.value, email, message));
                    setNameTouched(true);
                    setName(e.target.value);
                  }} placeholder="Your full name" autoComplete="name" className="input w-full" readOnly={busy} />
                </div>
                <div>
                  <label className="hud-label mb-1.5 block" htmlFor="c-email">Email</label>
                  <input id="c-email" value={email} onChange={(e) => {
                    updateContactDraft(contactFingerprint(senderAccountId, name, e.target.value, message));
                    setEmailTouched(true);
                    setEmail(e.target.value);
                  }} placeholder="you@email.com" type="email" autoComplete="email" className="input w-full" readOnly={busy} />
                </div>
                <div>
                  <label className="hud-label mb-1.5 block" htmlFor="c-msg">Message</label>
                  <textarea id="c-msg" value={message} onChange={(e) => {
                    updateContactDraft(contactFingerprint(senderAccountId, name, email, e.target.value));
                    setMessage(e.target.value);
                  }} placeholder="How can we help?" rows={5} maxLength={2000} className="input w-full" readOnly={busy} />
                </div>
                <input
                  type="text"
                  name="company"
                  value={hp}
                  onChange={(e) => setHp(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  style={{ position: "absolute", left: "-9999px", width: 1, height: 1, opacity: 0 }}
                />
                <button onClick={send} disabled={!valid || busy || accountLoading} className="btn-primary mt-1 py-3">
                  {busy ? "Sending…" : err ? "Retry message" : "Send message"}
                </button>
                {err && <p role="alert" className="text-sm text-rose-300">{err} <EmailLink className="ml-2 underline underline-offset-2" label="Email support instead" /></p>}
              </div>
            )}
          </div>

          <aside className="flex h-fit flex-col gap-3">
            <div className="spot rounded-2xl p-5">
              <div className="flex items-center gap-2.5">
                <IconSend className="h-4 w-4 text-accent-400" />
                <span className="hud-label !text-white/60">Email</span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-white/60">
                <EmailLink className="break-all transition-colors hover:text-white" />
                <br />
                <span className="text-white/35">we reply within a day</span>
              </p>
            </div>
            <div className="spot rounded-2xl p-5">
              <div className="flex items-center gap-2.5">
                <IconClock className="h-4 w-4 text-accent-400" />
                <span className="hud-label !text-white/60">Hours</span>
              </div>
              <p className="mt-2 font-mono text-sm leading-relaxed text-white/60">
                {HOURS_WINDOWS.map((w) => (
                  <span key={w.opens}>
                    {w.opens}–{w.closes}
                    <br />
                  </span>
                ))}
                <span className="text-white/35">every day</span>
              </p>
              <HolidayHoursNote className="mt-2" />
            </div>
            <div className="spot rounded-2xl p-5">
              <div className="flex items-center gap-2.5">
                <IconPin className="h-4 w-4 text-accent-400" />
                <span className="hud-label !text-white/60">In-person collection</span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-white/60">
                Trafalgar Square, London
                <span className="mt-2 block text-white/45">We share the exact meeting point after payment, verification and booking confirmation.</span>
                <span className="mt-2 block text-white/35">Ask Gaffer to check delivery for your address and dates.</span>
              </p>
            </div>
          </aside>
        </div>
          </div>
          </div>
        </section>
        <ChatErrorBoundary fallbackHref={`mailto:${BUSINESS_CONTACT_EMAIL}`} fallbackLabel="Email support">
          <AskGaffer
            className="mt-10"
            title="Don't fancy typing it out?"
            blurb="Ask Gaffer instead. It can answer most things on the spot, and takes your details across to us if it can't."
          />
        </ChatErrorBoundary>
      </main>
    </>
  );
}
