"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { persistGuestHandoff } from "@/components/account/GuestChatHandoff";
import { createClientRequestId } from "@/lib/clientRequestId";
import { legalVersionForPolicy, CURRENT_PRIVACY_NOTICE_VERSION } from "../../../shared/legalVersioning";
import { accountAuthErrorMessage } from "../../../shared/accountAuth";
import {
  DETAILS_CARD_FILE_TYPES, validateDetailsCard, validateSignupCard, type GuestMessage,
} from "../../../shared/unifiedConversation";

const field = "mt-1 block min-h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white placeholder:text-white/30 outline-none transition focus:border-amber-200/60 focus:bg-black/40 focus:ring-2 focus:ring-amber-200/15";
const labelText = "text-[11px] font-semibold uppercase tracking-[.12em] text-white/50";
const primary = "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 text-sm font-semibold text-[#21170e] shadow-[0_8px_24px_rgba(201,148,82,.25)] transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50";
const ghost = "inline-flex min-h-11 items-center justify-center rounded-xl border border-white/10 px-4 text-xs font-semibold text-white/65 transition hover:bg-white/[.06] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100";

function CardShell({ testId, eyebrow, title, icon, onClose, children }: { testId: string; eyebrow: string; title: string; icon: ReactNode; onClose: () => void; children: ReactNode }) {
  const headingId = useId();
  return <section data-testid={testId} aria-labelledby={headingId} className="relative ml-0 min-w-0 overflow-hidden rounded-[22px] border border-amber-100/20 bg-[radial-gradient(ellipse_at_0%_0%,rgba(255,206,128,.13),transparent_55%),linear-gradient(160deg,rgba(40,38,36,.97),rgba(18,18,20,.99))] p-4 text-sm text-white/80 shadow-[inset_0_1px_rgba(255,255,255,.08),0_16px_40px_rgba(0,0,0,.35)] sm:ml-10">
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-amber-200/60 to-transparent" />
    <div className="flex items-start gap-3">
      <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-amber-100/25 bg-amber-100/[.08] text-amber-100">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-semibold uppercase tracking-[.18em] text-amber-100/60">{eyebrow}</p>
        <h3 id={headingId} className="mt-0.5 text-base font-semibold leading-snug text-white">{title}</h3>
      </div>
      <button type="button" onClick={onClose} aria-label="Close card" className="-mr-1 -mt-1 grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white/50 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">
        <svg viewBox="0 0 16 16" aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="m4 4 8 8M12 4l-8 8" /></svg>
      </button>
    </div>
    <div className="mt-3">{children}</div>
  </section>;
}

function FieldError({ text }: { text?: string }) {
  return text ? <span role="alert" className="mt-1 block text-xs text-rose-200">{text}</span> : null;
}

const IconId = <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5" /><circle cx="9" cy="11" r="2.2" /><path d="M5.8 16c.6-1.6 1.8-2.4 3.2-2.4s2.6.8 3.2 2.4M14.5 10h4M14.5 13h3" /></svg>;
const IconSave = <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4 3v-3.3A2.5 2.5 0 0 1 4 13.5z" /><path d="m9 10 2 2 4-4" /></svg>;
const IconCheck = <svg viewBox="0 0 16 16" aria-hidden="true" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m3.5 8.5 3 3 6-7" /></svg>;

/** Two quick actions above the composer that open the in-chat cards. */
export function ChatCardShortcuts({ signedIn, active, onOpen }: { signedIn: boolean; active: "details" | "signup" | null; onOpen: (card: "details" | "signup") => void }) {
  const pill = "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100";
  return <div data-testid="chat-card-shortcuts" className="mb-2 flex flex-wrap gap-1.5">
    {signedIn
      ? <button type="button" aria-pressed={active === "details"} onClick={() => onOpen("details")} className={`${pill} ${active === "details" ? "border-amber-200/50 bg-amber-100/[.14] text-amber-50" : "border-white/10 bg-white/[.04] text-white/70 hover:border-amber-100/30 hover:text-amber-50"}`}>Share details &amp; photos</button>
      : <button type="button" aria-pressed={active === "signup"} onClick={() => onOpen("signup")} className={`${pill} ${active === "signup" ? "border-amber-200/50 bg-amber-100/[.14] text-amber-50" : "border-white/10 bg-white/[.04] text-white/70 hover:border-amber-100/30 hover:text-amber-50"}`}>Save this chat · free account</button>}
  </div>;
}

type UploadState = { file: File; preview: string | null } | null;

/** Details + photo/document card, saved into the renter's conversation. */
export function DetailsUploadCard({ token, bookingId, defaultName, defaultEmail, onClose }: { token: string; bookingId?: string; defaultName: string; defaultEmail: string; onClose: () => void }) {
  const uploadUrl = useMutation(api.unifiedContact.detailsCardUploadUrl);
  const submit = useMutation(api.unifiedContact.submitDetailsCard);
  const [name, setName] = useState(defaultName);
  const [email, setEmail] = useState(defaultEmail);
  const [phone, setPhone] = useState("");
  const [shootDates, setShootDates] = useState("");
  const [notes, setNotes] = useState("");
  const [upload, setUpload] = useState<UploadState>(null);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [failure, setFailure] = useState("");
  const requestId = useRef(createClientRequestId());
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (upload?.preview) URL.revokeObjectURL(upload.preview); }, [upload]);
  function pick(file: File | undefined) {
    if (!file) return;
    const checked = validateDetailsCard({ name: name || "xx", email: email || "a@b.co", notes: "x", file: { contentType: file.type, size: file.size, name: file.name } });
    if (!checked.ok && checked.errors.file) { setErrors(current => ({ ...current, file: checked.errors.file })); return; }
    setErrors(current => ({ ...current, file: undefined }));
    setUpload({ file, preview: file.type.startsWith("image/") && file.type !== "image/heic" && file.type !== "image/heif" ? URL.createObjectURL(file) : null });
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (status === "saving") return;
    const checked = validateDetailsCard({ name, email, phone, shootDates, notes, file: upload ? { contentType: upload.file.type, size: upload.file.size, name: upload.file.name } : null });
    if (!checked.ok) { setErrors(checked.errors); return; }
    setErrors({}); setFailure(""); setStatus("saving");
    try {
      let storageId: string | undefined;
      if (upload) {
        const { url } = await uploadUrl({ token });
        const response = await fetch(url, { method: "POST", headers: { "Content-Type": upload.file.type }, body: upload.file });
        if (!response.ok) throw new Error("upload");
        storageId = (await response.json()).storageId;
      }
      await submit({ token, requestId: requestId.current, ...(bookingId ? { bookingId: bookingId as any } : {}), name, email, phone, shootDates, notes,
        ...(storageId ? { storageId: storageId as any, fileName: upload?.file.name } : {}) });
      setStatus("saved");
    } catch (error) {
      setStatus("idle");
      const message = (error as { data?: { message?: string } })?.data?.message;
      setFailure(message ?? "We couldn’t save that just now. Check your connection and try again.");
    }
  }
  if (status === "saved") return <CardShell testId="chat-details-card" eyebrow="Saved to your conversation" title="Thanks — we’ve got your details" icon={IconId} onClose={onClose}>
    <p className="flex items-start gap-2 rounded-xl border border-emerald-200/20 bg-emerald-200/[.06] px-3 py-2.5 text-emerald-50/90">{IconCheck}<span>They’re in this chat{upload ? " with your file" : ""}, so the team and Gaffer can see them straight away.</span></p>
    <div className="mt-3 flex"><button type="button" className={ghost} onClick={onClose}>Back to chat</button></div>
  </CardShell>;
  return <CardShell testId="chat-details-card" eyebrow="Quick details" title="Tell us about your shoot" icon={IconId} onClose={onClose}>
    <form onSubmit={save} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <label className="min-w-0"><span className={labelText}>Full name</span><input className={field} value={name} onChange={e => setName(e.target.value)} autoComplete="name" placeholder="Alex Morgan" aria-invalid={!!errors.name} /><FieldError text={errors.name} /></label>
        <label className="min-w-0"><span className={labelText}>Email</span><input className={field} value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="email" inputMode="email" placeholder="you@example.com" aria-invalid={!!errors.email} /><FieldError text={errors.email} /></label>
        </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
        <label className="min-w-0"><span className={labelText}>Phone</span><input className={field} value={phone} onChange={e => setPhone(e.target.value)} type="tel" autoComplete="tel" inputMode="tel" placeholder="07…" aria-invalid={!!errors.phone} /><FieldError text={errors.phone} /></label>
        <label className="min-w-0"><span className={labelText}>Shoot dates</span><input className={field} value={shootDates} onChange={e => setShootDates(e.target.value)} placeholder="e.g. 14–16 Jan" /></label>
      </div>
      <label className="min-w-0"><span className={labelText}>Anything we should know?</span><textarea className={`${field} min-h-[4.5rem] resize-none py-2.5`} value={notes} onChange={e => setNotes(e.target.value)} maxLength={1000} placeholder="What you’re shooting, kit questions, pickup plans…" aria-invalid={!!errors.notes} /><FieldError text={errors.notes} /></label>
      <div>
        <span className={labelText}>Photo or document</span>
        <input ref={fileInput} type="file" className="sr-only" accept={DETAILS_CARD_FILE_TYPES.join(",")} aria-label="Choose a photo or PDF" onChange={e => pick(e.target.files?.[0])} />
        <button type="button" data-testid="chat-details-upload" onClick={() => fileInput.current?.click()} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); pick(e.dataTransfer.files?.[0]); }}
          className="mt-1 flex min-h-[4.5rem] w-full items-center gap-3 rounded-xl border border-dashed border-amber-100/25 bg-amber-100/[.035] px-3 py-2.5 text-left transition hover:border-amber-100/45 hover:bg-amber-100/[.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">
          {upload?.preview
            ? <img src={upload.preview} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover ring-1 ring-white/15" />
            : <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-white/10 bg-black/30 text-amber-100/80"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V5m0 0-4 4m4-4 4 4M5 15v2.5A1.5 1.5 0 0 0 6.5 19h11a1.5 1.5 0 0 0 1.5-1.5V15" /></svg></span>}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-white/85">{upload ? upload.file.name : "Add a photo or document"}</span>
            <span className="block text-xs text-white/45">{upload ? `${(upload.file.size / 1024 / 1024).toFixed(1)} MB · tap to change` : "ID, proof of address or kit photo · up to 8 MB · private to our team"}</span>
          </span>
        </button>
        <FieldError text={errors.file} />
      </div>
      {failure && <p role="alert" className="rounded-xl border border-rose-200/20 bg-rose-200/[.06] px-3 py-2 text-xs text-rose-100">{failure}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={status === "saving"} data-testid="chat-details-submit">{status === "saving" ? "Saving…" : "Save to my conversation"}</button>
        <button type="button" className={ghost} onClick={onClose}>Not now</button>
      </div>
    </form>
  </CardShell>;
}

/** One-step account creation inside chat; the guest chat moves across automatically on sign-in. */
export function SignupChatCard({ guestMessages, onClose }: { guestMessages: GuestMessage[]; onClose: () => void }) {
  const { signUp } = useAccount();
  const policy = useQuery(api.settings.get, {});
  const termsVersion = policy ? legalVersionForPolicy(policy) : null;
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [status, setStatus] = useState<"idle" | "saving" | "sent">("idle");
  const [failure, setFailure] = useState("");
  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (status === "saving") return;
    const checked = validateSignupCard({ name, email, password, acceptedTerms: accepted });
    if (!checked.ok) { setErrors(checked.errors); return; }
    if (!termsVersion) { setFailure("Loading the latest terms — try again in a moment."); return; }
    setErrors({}); setFailure(""); setStatus("saving");
    persistGuestHandoff(guestMessages);
    try {
      await signUp(checked.value.email, checked.value.password, checked.value.name, "chat", undefined, { termsVersion, privacyNoticeVersion: CURRENT_PRIVACY_NOTICE_VERSION });
      setPassword("");
      setStatus("sent");
    } catch (error) {
      setStatus("idle");
      setFailure(accountAuthErrorMessage(error, "We couldn’t create your account just now. Try again."));
    }
  }
  if (status === "sent") return <CardShell testId="chat-signup-card" eyebrow="Almost there" title="Check your inbox to confirm" icon={IconSave} onClose={onClose}>
    <p className="leading-relaxed">We’ve sent a confirmation link to <strong className="text-white [overflow-wrap:anywhere]">{email}</strong>. Open it on this device and this chat moves into your account automatically.</p>
  </CardShell>;
  return <CardShell testId="chat-signup-card" eyebrow="Free account · 30 seconds" title="Save this chat and pick it up anywhere" icon={IconSave} onClose={onClose}>
    <ul className="mb-3 grid gap-1.5 text-xs text-white/70">
      {["Every chat and email with us in one place", "Replies by email when you’re away, with a link straight back", "Track rentals, ID checks and invoices"].map(line => <li key={line} className="flex items-start gap-2"><span className="mt-0.5 text-amber-200">{IconCheck}</span>{line}</li>)}
    </ul>
    <form onSubmit={create} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <label className="min-w-0"><span className={labelText}>Name</span><input className={field} value={name} onChange={e => setName(e.target.value)} autoComplete="name" placeholder="Alex Morgan" aria-invalid={!!errors.name} /><FieldError text={errors.name} /></label>
        <label className="min-w-0"><span className={labelText}>Email</span><input className={field} value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="email" inputMode="email" placeholder="you@example.com" aria-invalid={!!errors.email} /><FieldError text={errors.email} /></label>
      </div>
      <label className="min-w-0"><span className={labelText}>Password</span><input className={field} value={password} onChange={e => setPassword(e.target.value)} type="password" autoComplete="new-password" placeholder="At least 8 characters" aria-invalid={!!errors.password} /><FieldError text={errors.password} /></label>
      <label className="flex items-start gap-2.5 text-xs leading-relaxed text-white/65">
        <input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-amber-300" />
        <span>I agree to the <Link href="/legal/terms" className="text-amber-100 underline underline-offset-2">terms</Link> and <Link href="/legal/privacy" className="text-amber-100 underline underline-offset-2">privacy notice</Link>.</span>
      </label>
      <FieldError text={errors.acceptedTerms} />
      {failure && <p role="alert" className="rounded-xl border border-rose-200/20 bg-rose-200/[.06] px-3 py-2 text-xs text-rose-100">{failure}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={primary} disabled={status === "saving"} data-testid="chat-signup-submit">{status === "saving" ? "Creating…" : "Create account & save chat"}</button>
        <Link href="/account?conversation=general#chat" onClick={() => persistGuestHandoff(guestMessages)} className="inline-flex min-h-11 items-center px-2 text-xs font-semibold text-amber-100/85 hover:text-white">I have an account</Link>
      </div>
    </form>
  </CardShell>;
}
