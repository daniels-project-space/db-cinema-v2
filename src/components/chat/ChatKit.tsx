"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { BotAvatarBadge, type BotMood } from "./BotAvatar";
import { approvedChatLink, isChatVerificationUrl, resolveRentalChatLink } from "@/lib/chatLinks";
import { FormattedChatMessage, withoutReplacedVerificationActions, type FormattedChatLinkResolver } from "./FormattedChatMessage";

/** Contact details become clear actions even when the model accidentally emits a
 * bare URL or address instead of Markdown. Other web links must be Markdown links. */
const CONTACT_ROUTE_RE = /https:\/\/(?:www\.)?dbcinemarentals\.com\.?\/contact\/?(?=$|[?#\s<>()]|[.,!;](?:$|[\s<>()]))(?:[?#][^\s<>()]*)?/i;

export function hasChatContactAction(text: string): boolean {
  return CONTACT_ROUTE_RE.test(text) || (text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []).some(address => !!approvedChatLink(`mailto:${address}`));
}

const resolveGafferLink: FormattedChatLinkResolver = (rawUrl, suppliedLabel, isMarkdownLink) => {
  const isBareEmail = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(rawUrl.trim());
  const url = approvedChatLink(isBareEmail ? `mailto:${rawUrl.trim()}` : rawUrl);
  if (!url || !resolveRentalChatLink(rawUrl, suppliedLabel)) return null;
  const safeHostname = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  const isEmail = url.protocol === "mailto:";
  const hostname = safeHostname;
  const pathname = url.pathname.replace(/\/$/, "");
  const isContact = hostname === "dbcinemarentals.com" && pathname === "/contact";
  const isFirstParty = hostname === "dbcinemarentals.com";
  const isStripe = hostname === "checkout.stripe.com";
  const isDidit = hostname === "verify.didit.me" || hostname === "verification.didit.me";
  const isMaps = hostname === "maps.google.com" || hostname === "google.com" && /^\/maps(?:\/|$)/.test(pathname);
  const href = isContact ? "/contact" : isFirstParty && !url.pathname.startsWith("//") ? `${url.pathname}${url.search}${url.hash}` : url.toString();
  const label = suppliedLabel?.trim().slice(0, 72) || (isEmail ? "Email the team" : isContact ? "Open contact form" : isStripe ? "Open secure payment" : isDidit ? "Continue verification" : isMaps ? "Open map" : isFirstParty ? "Open DB Cinema page" : "Open approved link");
  const openInNewTab = !isEmail && !isFirstParty;
  return {
    href,
    label,
    kind: isEmail ? "email" : "action",
    ariaLabel: openInNewTab ? `Open ${label} in a new tab` : label,
    subject: isEmail ? url.searchParams.get("subject") ?? undefined : undefined,
    openInNewTab,
  };
};

const resolveGafferLinkWithoutVerification: FormattedChatLinkResolver = (rawUrl, suppliedLabel, isMarkdownLink) => {
  if (isChatVerificationUrl(rawUrl)) return null;
  return resolveGafferLink(rawUrl, suppliedLabel, isMarkdownLink);
};

/** Hold a half-written `[label](url)` back rather than typing raw markdown out one
 * character at a time — it reveals as a finished link the moment the `)` lands. */
export function trimPartialLink(s: string): string {
  const open = s.lastIndexOf("[");
  if (open === -1) return s;
  const tail = s.slice(open);
  if (tail.includes("\n")) return s;
  const closeLabel = tail.indexOf("]");
  if (closeLabel !== -1 && tail[closeLabel + 1] !== "(") return s;
  if (closeLabel !== -1 && tail.slice(closeLabel + 2).includes(")")) return s;
  return s.slice(0, open);
}

/** Typewriter stream with blinking caret. */
export function Stream({ text, speed = 2, onComplete, resolveLink = resolveGafferLink, showLinkRecovery = true }: { text: string; speed?: number; onComplete?: () => void; resolveLink?: FormattedChatLinkResolver; showLinkRecovery?: boolean }) {
  const [n, setN] = useState(0);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  useEffect(() => {
    setN(0);
    if (!text) { onCompleteRef.current?.(); return; }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setN(text.length);
      onCompleteRef.current?.();
      return;
    }
    let i = 0;
    const id = setInterval(() => {
      i += speed;
      setN(i);
      if (i >= text.length) {
        clearInterval(id);
        onCompleteRef.current?.();
      }
    }, 16);
    return () => clearInterval(id);
  }, [text, speed]);
  const live = n < text.length;
  return (
    <>
      <FormattedChatMessage text={live ? trimPartialLink(text.slice(0, n)) : text} resolveLink={resolveLink} tone="gaffer" suppressInternalRouteDiagnostics showLinkRecovery={showLinkRecovery} />
      {live && <span aria-hidden="true" data-testid="gaffer-typing-caret" className="ml-0.5 inline-block h-3.5 w-[7px] animate-pulse rounded-[1px] bg-accent-400/80 align-middle" />}
    </>
  );
}

/** Chat bubble — assistant gets the Gaffer avatar beside a glass bubble,
 * user gets an accent gradient bubble on the right. */
export function ChatBubble({
  role,
  text,
  stream = false,
  mood = "idle",
  children,
  onStreamComplete,
  hideVerificationActions = false,
  senderName,
  continuesSender = false,
  sentAt,
}: {
  role: "user" | "assistant";
  text?: string;
  stream?: boolean;
  mood?: BotMood;
  children?: ReactNode;
  onStreamComplete?: () => void;
  hideVerificationActions?: boolean;
  senderName?: string;
  continuesSender?: boolean;
  sentAt?: { iso: string; label: string };
}) {
  const mine = role === "user";
  const timestamp = sentAt && <time dateTime={sentAt.iso} data-testid="gaffer-bubble-time" aria-label={`${sentAt.label} London time`} className="mt-1 block text-right text-[10px] leading-snug text-white/75">{sentAt.label}</time>;
  if (mine)
    return (
      <div className="msg-right flex justify-end">
        <div className="min-w-0 max-w-[85%] break-words [overflow-wrap:anywhere] rounded-2xl rounded-br-md bg-gradient-to-br from-accent-500 to-accent-600 px-4 py-2.5 text-sm leading-relaxed text-white shadow-[0_6px_20px_-8px_color-mix(in_srgb,var(--color-accent-500)_70%,transparent)]">
          {text != null ? <FormattedChatMessage text={text} tone="gaffer" linkMode="literal" suppressInternalRouteDiagnostics={false} /> : null}
          {timestamp}
        </div>
      </div>
    );
  const resolveLink = hideVerificationActions ? resolveGafferLinkWithoutVerification : resolveGafferLink;
  const displayText = hideVerificationActions && text !== undefined ? withoutReplacedVerificationActions(text) : text;
  if (hideVerificationActions && !displayText && !children) return stream
    ? <Stream text="" onComplete={onStreamComplete} resolveLink={resolveLink} showLinkRecovery={false} />
    : null;
  return (
    <div className="msg-left min-w-0">
      <div className="w-full min-w-0 max-w-[34rem] [overflow-wrap:anywhere]">
        {continuesSender ? <span className="sr-only">{senderName ?? "Gaffer"}</span> :
          <div data-testid="gaffer-bubble-sender" className="mb-2.5 flex min-h-8 items-center gap-2.5">{!senderName && <BotAvatarBadge mood={mood} size={30} />}<div className="min-w-0 leading-tight"><span className="block text-sm font-semibold text-white">{senderName ?? "Gaffer"}</span>{!senderName && <span className="block text-[11px] text-white/60">Rental assistant</span>}</div></div>}
        <div className="whitespace-pre-wrap rounded-[22px] rounded-tl-md border border-[#d9c7ab]/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(155,105,55,.16),transparent_50%),linear-gradient(145deg,#2b2d30,#191a1d_55%,#1e1c1b)] px-4 py-4 text-sm leading-relaxed text-white/90 shadow-[inset_0_1px_rgba(255,255,255,.1),0_16px_42px_rgba(0,0,0,.24)] sm:px-5 sm:py-5">
          {displayText != null ? (stream
            ? <Stream text={displayText} onComplete={onStreamComplete} resolveLink={resolveLink} showLinkRecovery={!hideVerificationActions} />
            : <FormattedChatMessage text={displayText} resolveLink={resolveLink} tone="gaffer" suppressInternalRouteDiagnostics showLinkRecovery={!hideVerificationActions} />) : null}
          {children}
          {timestamp}
        </div>
      </div>
    </div>
  );
}

const THINKING = ["sizing up the shot…", "checking the shelves…", "matching mounts…", "running the numbers…"];

/** Animated typing indicator with rotating status line. */
export function TypingIndicator({ label }: { label?: string }) {
  const [i, setI] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduceMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (label || reduceMotion) return;
    const t = setInterval(() => setI((x) => (x + 1) % THINKING.length), 1800);
    return () => clearInterval(t);
  }, [label, reduceMotion]);
  return (
    <div data-testid="gaffer-typing-indicator" className="msg-left flex min-w-0 items-end gap-2.5" role="status">
      <span className="sr-only">{label ?? "Gaffer is preparing a reply"}</span>
      <BotAvatarBadge mood="thinking" size={30} className="mb-0.5" />
      <div aria-hidden="true" className="flex min-w-0 items-center gap-3 rounded-2xl rounded-bl-md border border-white/15 bg-[radial-gradient(ellipse_at_100%_100%,rgba(186,133,76,.12),transparent_55%),linear-gradient(145deg,rgba(43,44,48,.96),rgba(23,24,27,.97))] px-4 py-3 shadow-[inset_0_1px_rgba(255,255,255,.08),0_12px_28px_rgba(0,0,0,.2)] backdrop-blur-xl">
        <span className="flex shrink-0 items-center gap-1">
          <span className="typing-dot" />
          <span className="typing-dot" />
          <span className="typing-dot" />
        </span>
        <span className="min-w-0 break-words text-xs font-medium leading-relaxed text-white/70">
          {label ?? THINKING[i]}
        </span>
      </div>
    </div>
  );
}

/** Quick-reply chips, staggered in. */
export function Chips({
  opts,
  onPick,
  className = "",
  compactMobile = false,
}: {
  opts: string[];
  onPick: (v: string) => void;
  className?: string;
  compactMobile?: boolean;
}) {
  return (
    <div
      className={`flex flex-wrap gap-1.5 ${compactMobile ? "max-[640px]:flex-nowrap max-[640px]:overflow-x-auto max-[640px]:overscroll-x-contain max-[640px]:touch-pan-x max-[640px]:pb-1" : ""} ${className}`}
      role={compactMobile ? "group" : undefined}
      aria-label={compactMobile ? "Suggested replies. Swipe or scroll horizontally for more." : undefined}
    >
      {opts.map((s, i) => (
        <button
          key={s}
          onClick={() => onPick(s)}
          className={`chip-in inline-flex min-h-11 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-white/70 transition-all hover:border-accent-400/50 hover:bg-accent-500/10 hover:text-white sm:min-h-9 ${compactMobile ? "max-[640px]:shrink-0 max-[640px]:whitespace-nowrap" : ""}`}
          style={{ animationDelay: `${i * 55}ms` }}
        >
          {s}
        </button>
      ))}
    </div>
  );
}
