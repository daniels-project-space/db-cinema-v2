"use client";

import type { ReactNode } from "react";
import { EmailLink } from "@/components/EmailLink";
import { approvedStripeCheckoutUrl, isChatVerificationUrl } from "@/lib/chatLinks";
import { isInternalRouteDiagnosticLine } from "../../../shared/chatMessageDiagnostics";

export type FormattedChatLink = {
  href: string;
  label: string;
  kind: "action" | "email" | "inline";
  ariaLabel?: string;
  subject?: string;
  openInNewTab?: boolean;
};

export type FormattedChatLinkResolver = (
  rawUrl: string,
  suppliedLabel: string | undefined,
  isMarkdownLink: boolean,
) => FormattedChatLink | null;

const LINK_RE = /\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:|javascript:|\/(?!\/)|\/\/)(?:[^\s()]|\([^()\s]*\))+)\)|(https?:\/\/[^\s<>"']+|mailto:[^\s<>"']+|javascript:[^\s<>"']+|(?<![\w.])\/(?!\/)[^\s<>"']+|\/\/[^\s<>"']+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi;
const HEADING_RE = /^\s{0,3}(#{1,3})\s+(.+?)\s*#*\s*$/;
const LIST_ITEM_RE = /^([ \t]*)(?:[-*•]\s+|(\d+)[.)]\s+)(.*)$/;
const GBP_AMOUNT = "£(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{2})?";
const QUOTE_TOTAL_RE = new RegExp(`^\\*\\*(Kit total|Rental total):\\s*(${GBP_AMOUNT})\\*\\*$`, "i");
const QUOTE_DELIVERY_RE = new RegExp(`^Delivery is (${GBP_AMOUNT})\\.$`, "i");
const QUOTE_LIST_PRICE_RE = new RegExp(`^(.+)\\s+[–—]\\s+(${GBP_AMOUNT})$`);

function chatListItem(line: string | undefined) {
  const match = line?.match(LIST_ITEM_RE);
  return match ? {
    indent: match[1].replace(/\t/g, "    ").length,
    number: match[2] === undefined ? undefined : Number(match[2]),
    text: match[3],
  } : null;
}

// Split only table delimiters outside inline code, preserving escaped pipes.
function chatTableCells(line: string | undefined): string[] | null {
  if (!line || !line.includes("|")) return null;
  const cells: string[] = [];
  let cell = "", code = false;
  const source = line.trim();
  for (let i = 0; i < source.length; i++) {
    const character = source[i];
    if (character === "\\" && source[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (character === "`") {
      code = !code;
      cell += character;
    } else if (character === "|" && !code) {
      cells.push(cell.trim());
      cell = "";
    } else cell += character;
  }
  cells.push(cell.trim());
  if (source.startsWith("|")) cells.shift();
  if (source.endsWith("|") && cells.at(-1) === "") cells.pop();
  return cells.length >= 2 && cells.length <= 6 ? cells : null;
}

function chatTableHeader(lines: string[], index: number) {
  const headings = chatTableCells(lines[index]);
  const separators = chatTableCells(lines[index + 1]);
  if (!headings || !separators || headings.length !== separators.length ||
      headings.some(heading => !heading) || !separators.every(cell => /^:?-{3,}:?$/.test(cell))) return null;
  return headings;
}

function isStandaloneActionLine(text: string) {
  const links = new RegExp(LINK_RE.source, LINK_RE.flags);
  if (!links.test(text)) return false;
  return text.replace(new RegExp(LINK_RE.source, LINK_RE.flags), " ")
    .replace(/\b(?:or|and)\b/gi, "")
    .replace(/[\s,;]+/g, "") === "";
}

function trimBareLinkPunctuation(value: string) {
  let end = value.length;
  while (end > 0) {
    const character = value[end - 1];
    if (/[.,!?;:]/.test(character)) {
      end -= 1;
      continue;
    }
    const openingBracket = character === ")" ? "(" : character === "]" ? "[" : character === "}" ? "{" : null;
    if (openingBracket) {
      const current = value.slice(0, end);
      const opens = [...current].filter((item) => item === openingBracket).length;
      const closes = [...current].filter((item) => item === character).length;
      if (closes > opens) {
        end -= 1;
        continue;
      }
    }
    break;
  }
  return value.slice(0, end);
}

export function withoutReplacedVerificationActions(text: string): string {
  return text.split("\n").map(line => {
    const standalone = isStandaloneActionLine(line.replace(/[.!?]+\s*$/g, ""));
    const remaining = line.replace(new RegExp(LINK_RE.source, LINK_RE.flags), (match, label, destination, bare) => {
      const url = label === undefined ? trimBareLinkPunctuation(bare) : destination;
      if (!isChatVerificationUrl(url)) return match;
      if (standalone) return "";
      return label ?? bare.slice(url.length);
    });
    return remaining !== line && standalone && !remaining.replace(/\b(?:or|and)\b|[\s,;.!?]+/gi, "") ? "" : remaining;
  }).join("\n").trim();
}

function linkDedupeKey(href: string) {
  try {
    const url = new URL(href, "https://dbcinemarentals.com");
    if (url.protocol === "mailto:") return `${url.protocol}${url.pathname.toLowerCase()}${url.search}`;
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
    const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
    if (hostname === "dbcinemarentals.com" && pathname === "/contact") return "https://dbcinemarentals.com/contact";
    return `${url.protocol}//${hostname}${pathname}${url.search}${url.hash}`;
  } catch {
    return href;
  }
}

function actionLinkLabel(link: FormattedChatLink) {
  try {
    const url = new URL(link.href, "https://dbcinemarentals.com");
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    if (url.protocol === "mailto:") return "Email the team";
    if (hostname === "dbcinemarentals.com" && pathname === "/contact") return "Open contact form";
    if (hostname === "checkout.stripe.com") return "Open secure payment";
    if (hostname === "verify.didit.me" || hostname === "verification.didit.me") return "Continue verification";
    if (hostname === "maps.google.com" || hostname === "google.com" && /^\/maps(?:\/|$)/.test(pathname)) return "Open map";
  } catch {
    return "Open approved link";
  }

  const label = link.label.replace(/\s+/g, " ").trim();
  return label.length <= 48 ? label : `${label.slice(0, 47).trimEnd()}…`;
}

function hasSecurePaymentAction(text: string, resolveLink?: FormattedChatLinkResolver) {
  if (!resolveLink) return false;
  const links = new RegExp(LINK_RE.source, LINK_RE.flags);
  // Match the rendering pass: URLs in inline code are examples, not actions.
  const linkSource = text.replace(/`[^`\n]+`/g, span => " ".repeat(span.length));
  let match: RegExpExecArray | null;
  while ((match = links.exec(linkSource))) {
    const markdown = match[1] !== undefined;
    const rawUrl = markdown ? match[2] : trimBareLinkPunctuation(match[3]);
    const resolved = resolveLink(rawUrl, match[1]?.trim(), markdown);
    if (!resolved) continue;
    if (resolved.kind === "action" && approvedStripeCheckoutUrl(resolved.href)) return true;
  }
  return false;
}

function isGenericCheckoutAction(href: string) {
  try {
    const url = new URL(href, "https://dbcinemarentals.com");
    return url.hostname.toLowerCase().replace(/^www\./, "") === "dbcinemarentals.com" &&
      (url.pathname === "/checkout" || url.pathname === "/cart" || url.pathname.startsWith("/cart/quote/"));
  } catch { return false; }
}

function isContactFormAction(href: string) {
  try {
    const url = new URL(href, "https://dbcinemarentals.com");
    return url.protocol === "https:" &&
      url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "") === "dbcinemarentals.com" &&
      (url.pathname.replace(/\/+$/, "") || "/") === "/contact";
  } catch { return false; }
}

function ActionGlyph({ href }: { href: string }) {
  let kind: "verify" | "payment" | "message" | "terms" | "gear" | "map" | "link" = "link";
  try {
    const url = new URL(href, "https://dbcinemarentals.com");
    const host = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
    if (url.hostname === "verify.didit.me" || url.hostname === "verification.didit.me") kind = "verify";
    else if (url.hostname === "checkout.stripe.com") kind = "payment";
    else if (host === "maps.google.com" || host === "google.com" && /^\/maps(?:\/|$)/.test(url.pathname)) kind = "map";
    else if (host === "dbcinemarentals.com") {
      if (/^\/contact\/?$/.test(url.pathname)) kind = "message";
      else if (url.pathname.startsWith("/legal/")) kind = "terms";
      else if (/^\/gear(?:\/|$)/.test(url.pathname)) kind = "gear";
    }
  } catch { kind = "link"; }
  const artwork = {
    verify: <><path d="M12 3 5 6v5c0 4 2.5 7.4 7 10 4.5-2.6 7-6 7-10V6l-7-3Z"/><path d="m9 12 2 2 4-4"/></>,
    payment: <><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18M7 15h3"/></>,
    message: <path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-4 3v-3H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/>,
    terms: <><path d="M6 3.5h8l4 4v13H6zM14 3.5V8h4M9 12h6m-6 4h6"/><path d="m4 8-1 1 1 1"/></>,
    gear: <><path d="M4 8h4l2-3h4l2 3h4v11H4z"/><circle cx="12" cy="13" r="3"/><path d="M18 10h.01"/></>,
    map: <><path d="M19 10c0 5-7 11-7 11s-7-6-7-11a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2.25"/></>,
    link: <path d="M9 15 15 9M8 11l-2 2a3 3 0 0 0 4 4l2-2M16 13l2-2a3 3 0 0 0-4-4l-2 2"/>,
  };
  return <span aria-hidden="true" data-chat-action-glyph={kind} className="chat-action-glyph grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-current/20 bg-black/[.07] text-current max-[480px]:in-[li]:hidden">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
      {artwork[kind]}
    </svg>
  </span>;
}

function inlineNodes(
  text: string,
  keyPrefix: string,
  resolveLink?: FormattedChatLinkResolver,
  linkMode: "resolved" | "literal" = "resolved",
  actionClassName = "",
  inlineClassName = "",
  seenLinks = new Set<string>(),
  standaloneAction = false,
  suppressUnapprovedActionTargets = false,
  suppressGenericCheckout = false,
  suppressActionKeys = new Set<string>(),
  onRejectedStandaloneLink?: () => void,
): ReactNode[] {
  const output: ReactNode[] = [];
  let cursor = 0;
  let rejectedStandaloneLink = false;
  let match: RegExpExecArray | null;
  const links = new RegExp(LINK_RE.source, LINK_RE.flags);

  const addFormattedText = (value: string, key: string) => value.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\*(?!\s)[^*\n]*[^\s*]\*)/g).forEach((part, index) => {
    output.push(/^`[^`\n]+`$/.test(part)
      ? <code key={`${key}-code-${index}`} className="rounded border border-white/10 bg-black/20 px-1 py-0.5 font-mono text-[.9em] text-[#eed3a5] [overflow-wrap:anywhere]">{part.slice(1, -1)}</code>
      : part.startsWith("**") && part.endsWith("**")
      ? <strong key={`${key}-bold-${index}`} className="font-semibold text-white">{part.slice(2, -2)}</strong>
      : /^\*(?!\s)[^*\n]*[^\s*]\*$/.test(part)
        ? <em key={`${key}-em-${index}`}>{part.slice(1, -1)}</em>
      : part);
  });

  // Preserve offsets while preventing literal code from becoming a link or
  // an action. Only the original text is rendered.
  const linkSource = text.replace(/`[^`\n]+`/g, span => " ".repeat(span.length));
  while ((match = links.exec(linkSource))) {
    const at = match.index;
    if (at > cursor) addFormattedText(text.slice(cursor, at), `${keyPrefix}-${cursor}`);
    if (linkMode === "literal") {
      output.push(match[0]);
      cursor = at + match[0].length;
      continue;
    }
    const isMarkdownLink = match[1] !== undefined;
    const suppliedLabel = match[1]?.trim();
    const matchedUrl = match[2] ?? match[3];
    const rawUrl = isMarkdownLink ? matchedUrl : trimBareLinkPunctuation(matchedUrl);
    const punctuation = isMarkdownLink ? "" : matchedUrl.slice(rawUrl.length);
    if (!isMarkdownLink && (/^\/(?:\d+(?:\.\d+)?|hours?|days?|weeks?|months?)(?:\/(?:persons?|people|items?))?$/i.test(rawUrl) && /\d(?:[\d,.]*\d)?\s+$/.test(text.slice(0, at)) || /^\/\d+(?:\.\d+)?$/.test(rawUrl) && /(?:^|\s)f\s+$/i.test(text.slice(0, at)))) {
      addFormattedText(matchedUrl, `${keyPrefix}-${at}-rate`);
      cursor = at + match[0].length;
      continue;
    }
    const isBareEmailAddress = !isMarkdownLink && /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(rawUrl);
    const link = resolveLink?.(rawUrl, suppliedLabel, isMarkdownLink);

    if (link?.kind === "action" && suppressActionKeys.has(linkDedupeKey(link.href))) {
      // Some legacy payment messages contain a text link as well as a
      // structured payment button. Keep surrounding copy, but render that
      // exact action only once. Other links in the message remain available.
      if (isMarkdownLink && suppliedLabel && !standaloneAction) {
        addFormattedText(suppliedLabel, `${keyPrefix}-${at}-structured-action`);
      } else if (!standaloneAction) {
        addFormattedText(actionLinkLabel(link), `${keyPrefix}-${at}-structured-action`);
      }
      if (punctuation && !standaloneAction) output.push(punctuation);
      cursor = at + match[0].length;
      continue;
    }

    if (link && suppressGenericCheckout && standaloneAction && isGenericCheckoutAction(link.href)) {
      cursor = at + match[0].length;
      continue;
    }

    if (!link) {
      const untrustedLabel = suppliedLabel?.trim() ?? "";
      const unresolvedTarget = /^(?:https?:\/\/|mailto:|javascript:|\/\/|\/)/i.test(rawUrl) || rawUrl.includes("@") && !isBareEmailAddress;
      if (unresolvedTarget) {
        const labelLooksLikeTarget = /^(?:https?:\/\/|mailto:|\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,})/i.test(untrustedLabel);
        const safeLabel = untrustedLabel.slice(0, 72);
        const unavailableLabel = isMarkdownLink && safeLabel && !labelLooksLikeTarget ? `${safeLabel} · unavailable` : "Link unavailable";
        if (suppressUnapprovedActionTargets) {
          // Keep a human-readable label in surrounding prose, but never render
          // the internal link-rejection diagnostic as chat copy.
          if (!standaloneAction && isMarkdownLink && safeLabel && !labelLooksLikeTarget) {
            addFormattedText(safeLabel, `${keyPrefix}-${at}-untrusted-label`);
          }
          if (standaloneAction) {
            rejectedStandaloneLink = true;
            onRejectedStandaloneLink?.();
          }
        } else {
          output.push(<span key={`${keyPrefix}-${at}-unavailable`} aria-label={unavailableLabel} className="font-medium text-white/55">{unavailableLabel}</span>);
        }
        if (punctuation && !standaloneAction) output.push(punctuation);
      } else {
        addFormattedText(isMarkdownLink ? suppliedLabel ?? matchedUrl : matchedUrl, `${keyPrefix}-${at}-plain`);
      }
    } else if (seenLinks.has(linkDedupeKey(link.href))) {
      const previous = output[output.length - 1];
      const contextualAction = link.kind === "action" && !standaloneAction && typeof previous === "string" && /\S/.test(previous) && !/\s+(?:or|and)(?:\s+(?:use|click|open|visit|follow))?\s*$/i.test(previous);
      if (((link.kind === "inline" || link.kind === "email") && !standaloneAction) || contextualAction) {
        addFormattedText(suppliedLabel ?? (isBareEmailAddress && link.href.toLowerCase().startsWith("mailto:") ? link.href.slice(7).split("?")[0] : isBareEmailAddress ? rawUrl : link.label), `${keyPrefix}-${at}-duplicate`);
        if (punctuation && !standaloneAction) output.push(punctuation);
      } else {
        const lastIndex = output.length - 1;
        if (typeof previous === "string") {
          const withoutJoiner = previous.replace(/\s+(?:or|and)(?:\s+(?:use|click|open|visit|follow))?\s*$/i, "");
          if (withoutJoiner) output[lastIndex] = withoutJoiner;
          else output.pop();
        }
      }
    } else {
      seenLinks.add(linkDedupeKey(link.href));
      const inlineAction = link.kind === "action" && !standaloneAction && !isContactFormAction(link.href);
      const className = link.kind === "inline" || link.kind === "email" || inlineAction ? inlineClassName : standaloneAction
        ? approvedStripeCheckoutUrl(link.href)
          ? "my-1 inline-flex min-h-12 w-full min-w-0 max-w-full items-center justify-between gap-2 rounded-xl border border-[#f4d699] bg-gradient-to-r from-[#f5d68f] to-[#c99b5e] px-3 py-2 text-left text-xs font-semibold text-[#20160b] shadow-[inset_0_1px_rgba(255,255,255,.4),0_8px_24px_-14px_rgba(215,163,91,.8)] transition-colors motion-reduce:transition-none hover:from-[#ffe2a4] hover:to-[#ddb679] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f3d499]"
          : "my-1 inline-flex min-h-12 w-full min-w-0 max-w-full items-center justify-between gap-2 rounded-xl border border-white/15 bg-gradient-to-r from-[#342e27] via-[#252627] to-[#1d1e20] px-3 py-2 text-left text-xs font-medium text-[#f5dfbd] shadow-[inset_0_1px_rgba(255,255,255,.1),0_8px_24px_-18px_rgba(0,0,0,.9)] backdrop-blur-xl transition-colors motion-reduce:transition-none hover:border-[#d6b17d]/55 hover:from-[#403729] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f3d499]"
        : actionClassName;
      const label = inlineAction && suppliedLabel ? link.label : link.kind === "action" ? actionLinkLabel(link) : link.label;
      if (link.kind === "email") {
        const previous = output[output.length - 1];
        if (typeof previous === "string" && /^email\b/i.test(label)) {
          output[output.length - 1] = previous.replace(/\bemail\s+$/i, "");
        }
        output.push(<EmailLink
          key={`${keyPrefix}-${at}-email`}
          label={label}
          ariaLabel={link.ariaLabel}
          subject={link.subject}
          className={className}
        />);
      } else {
        output.push(<a
          key={`${keyPrefix}-${at}-link`}
          href={link.href}
          {...(link.openInNewTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          aria-label={link.kind === "action" ? `${label}${link.openInNewTab ? " (opens in a new tab)" : ""}` : link.ariaLabel}
          className={className}
        >
          {link.kind === "action" && !inlineAction && <ActionGlyph href={link.href} />}
          <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{label}</span>
          {link.kind === "action" && !inlineAction && <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0"><path d="M5 15 15 5M7 5h8v8" /></svg>}
        </a>);
      }
      if (punctuation && !standaloneAction) output.push(punctuation);
    }
    cursor = at + match[0].length;
  }

  if (cursor < text.length) addFormattedText(text.slice(cursor), `${keyPrefix}-${cursor}`);
  if (rejectedStandaloneLink && output.every(node => typeof node === "string" && !node.replace(/\b(?:and|or)\b|[\s,;]/gi, ""))) return [];
  return output;
}

export function FormattedChatMessage({
  text,
  resolveLink,
  tone = "rental",
  linkMode = "resolved",
  suppressInternalRouteDiagnostics = true,
  suppressActionUrls = [],
  showLinkRecovery = true,
  quoteSummary = tone === "gaffer",
}: {
  text: string;
  resolveLink?: FormattedChatLinkResolver;
  tone?: "gaffer" | "rental";
  linkMode?: "resolved" | "literal";
  suppressInternalRouteDiagnostics?: boolean;
  suppressActionUrls?: string[];
  showLinkRecovery?: boolean;
  quoteSummary?: boolean;
}) {
  const actionClassName = tone === "gaffer"
    ? "my-1 inline-flex min-h-12 min-w-0 max-w-full items-center gap-2 whitespace-normal rounded-xl border border-[#d6b17d]/35 bg-gradient-to-r from-[#d5a66a]/20 via-[#bd8a54]/10 to-[#171615]/20 px-3 py-2 text-left text-xs font-semibold text-[#f5dfbd] no-underline shadow-[inset_0_1px_rgba(255,255,255,.08),0_8px_24px_-16px_rgba(224,170,104,.8)] transition-colors motion-reduce:transition-none hover:border-[#f1cf99]/70 hover:from-[#d5a66a]/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f3d499]"
    : "my-1 inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 whitespace-normal rounded-xl border border-[#d6b17d]/35 bg-gradient-to-r from-[#d5a66a]/15 to-[#171615]/20 px-3 py-2 align-middle text-left text-xs font-semibold leading-tight text-[#f5dfbd] shadow-[inset_0_1px_0_rgba(255,255,255,.08)] transition-colors motion-reduce:transition-none hover:border-[#f1cf99]/70 hover:from-[#d5a66a]/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f3d499]";
  const inlineClassName = "break-words font-medium text-accent-300 underline decoration-accent-400/40 underline-offset-2 [overflow-wrap:anywhere] transition-colors hover:text-accent-200 hover:decoration-accent-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-200/70";
  const suppressUnapprovedActionTargets = true;
  const suppressGenericCheckout = hasSecurePaymentAction(text, resolveLink);
  const suppressActionKeys = new Set(suppressActionUrls.map(linkDedupeKey));
  let removedInternalDiagnostics = false;
  let rejectedStandaloneLink = false;
  const recordRejectedStandaloneLink = () => { rejectedStandaloneLink = true; };
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter(line => {
    if (!suppressInternalRouteDiagnostics) return true;
    if (isInternalRouteDiagnosticLine(line)) {
      removedInternalDiagnostics = true;
      return false;
    }
    if (/^\s*[.,!?;:…]+\s*$/.test(line) && removedInternalDiagnostics) return false;
    return true;
  });
  const blocks: ReactNode[] = [];
  const seenLinks = new Set<string>();
  let index = 0;

  function nextListItem() {
    let line = index;
    while (line < lines.length && !lines[line].trim()) line += 1;
    const item = chatListItem(lines[line]);
    return item ? { item, line } : null;
  }

  function renderList(first: NonNullable<ReturnType<typeof chatListItem>>, depth = 0): ReactNode {
    const start = index;
    const ordered = first.number !== undefined;
    const items: ReactNode[] = [];
    let item = first;
    while (true) {
      const line = index++;
      const price = quoteList && depth === 0 && !ordered ? item.text.trim().match(QUOTE_LIST_PRICE_RE) : null;
      const listCopy = price?.[1] ?? item.text;
      const nodes = inlineNodes(listCopy, `item-${line}`, resolveLink, linkMode, actionClassName, inlineClassName, seenLinks, isStandaloneActionLine(listCopy.trim()), suppressUnapprovedActionTargets, suppressGenericCheckout, suppressActionKeys, recordRejectedStandaloneLink);
      const children: ReactNode[] = [];
      let next = nextListItem();
      while (next && next.item.indent > first.indent) {
        index = next.line;
        const child = renderList(next.item, depth + 1);
        if (child) children.push(child);
        next = nextListItem();
      }
      if (children.length || nodes.some((node) => typeof node !== "string" || node.trim().length > 0)) {
        items.push(<li key={`item-${line}`} value={item.number} className={depth === 0 ? "min-w-0 border-b border-white/[.07] py-2 pl-0.5 last:border-0 [overflow-wrap:anywhere]" : "min-w-0 py-1 [overflow-wrap:anywhere]"}>
          {price ? <div className="chat-quote-price-row"><span>{nodes}</span><strong><span className="sr-only"> — </span>{price[2]}</strong></div> : nodes}
          {children}
        </li>);
      }
      if (!next || next.item.indent !== first.indent || (next.item.number !== undefined) !== ordered) break;
      index = next.line;
      item = next.item;
    }
    if (!items.length) return null;
    const List = ordered ? "ol" : "ul";
    const spacing = depth === 0
      ? quoteList && !ordered ? "chat-quote-price-list" : "rounded-xl border border-white/10 bg-black/15 py-1 pl-8 pr-3"
      : depth <= 2 ? "mt-1 pl-5" : "mt-1 list-inside";
    return <List key={`list-${start}`} className={`${ordered ? "list-decimal" : "list-disc"} ${spacing} marker:text-[#e1b97f]`}>{items}</List>;
  }

  let quoteList = false;
  let precedingQuoteSummary = false;
  let quoteSummaryIndex = -1;
  const canShowQuote = quoteSummary && linkMode === "resolved";
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const tableHeadings = chatTableHeader(lines, index);
    if (tableHeadings) {
      const start = index;
      const alignments = chatTableCells(lines[index + 1])!.map(separator =>
        separator.endsWith(":") ? separator.startsWith(":") ? "center" : "right" : "left");
      const rows: string[][] = [];
      let end = index + 2;
      while (end < lines.length && rows.length < 30) {
        const cells = chatTableCells(lines[end]);
        if (!cells || cells.length !== tableHeadings.length) break;
        rows.push(cells);
        end++;
      }
      if (rows.length) {
        const cellNodes = (value: string, key: string) => inlineNodes(value, key, resolveLink, linkMode,
          actionClassName, inlineClassName, seenLinks, isStandaloneActionLine(value), suppressUnapprovedActionTargets,
          suppressGenericCheckout, suppressActionKeys, recordRejectedStandaloneLink);
        blocks.push(<div key={`table-${start}`} className="chat-comparison-frame min-w-0 max-w-full rounded-xl border border-white/10 bg-black/15 p-2">
          <table role="table" className="chat-comparison-table w-full table-fixed border-collapse text-left text-sm">
            <thead role="rowgroup" className="chat-comparison-head"><tr role="row">
              {tableHeadings.map((heading, column) => <th key={column} scope="col" style={{ textAlign: alignments[column] as "left" | "center" | "right" }} className="px-2 py-2 align-top text-xs font-semibold text-[#e7c999] [overflow-wrap:anywhere]">{heading.replace(/\*\*/g, "")}</th>)}
            </tr></thead>
            <tbody role="rowgroup">
              {rows.map((row, rowIndex) => <tr role="row" key={rowIndex}>
                {row.map((cell, column) => <td role="cell" key={column} style={{ textAlign: alignments[column] as "left" | "center" | "right" }} className="px-2 py-2 align-middle text-white/85 [overflow-wrap:anywhere]">
                  <span aria-hidden="true" className="chat-comparison-label mb-0.5 text-[11px] font-semibold text-[#e7c999]">{tableHeadings[column].replace(/\*\*/g, "")}</span>
                  {cellNodes(cell, `table-${start}-${rowIndex}-${column}`)}
                </td>)}
              </tr>)}
            </tbody>
          </table>
        </div>);
        index = end;
        quoteList = false;
        precedingQuoteSummary = false;
        quoteSummaryIndex = -1;
        continue;
      }
    }

    const heading = line.match(HEADING_RE);
    if (heading) {
      quoteList = precedingQuoteSummary && /^Kit:?$/i.test(heading[2].trim());
      precedingQuoteSummary = false;
      const level = heading[1].length;
      const Heading = level === 1 ? "h3" : level === 2 ? "h4" : "h5";
      blocks.push(<Heading key={`heading-${index}`} className="my-1 min-w-0 max-w-full font-semibold text-white [overflow-wrap:anywhere]">{inlineNodes(heading[2], `heading-${index}`, resolveLink, linkMode, actionClassName, inlineClassName, seenLinks, false, false, suppressGenericCheckout, suppressActionKeys)}</Heading>);
      index += 1;
      continue;
    }

    const listItem = chatListItem(line);
    if (listItem) {
      const list = renderList(listItem);
      if (list && quoteList && listItem.number === undefined && quoteSummaryIndex >= 0) {
        const quoteParts = blocks.splice(quoteSummaryIndex);
        blocks.push(<div key={`quote-details-${quoteSummaryIndex}`} className="chat-quote-card">{quoteParts}{list}</div>);
      } else if (list) blocks.push(list);
      quoteList = false;
      precedingQuoteSummary = false;
      quoteSummaryIndex = -1;
      continue;
    }

    const paragraph: { text: string; line: number }[] = [];
    while (index < lines.length && lines[index].trim()) {
      if (chatListItem(lines[index])) break;
      if (HEADING_RE.test(lines[index])) break;
      if (paragraph.length && chatTableHeader(lines, index)) break;
      if (paragraph.length && canShowQuote && QUOTE_TOTAL_RE.test(lines[index].trim())) break;
      paragraph.push({ text: lines[index], line: index });
      index += 1;
    }
    if (!paragraph.length) continue;
    const renderedParagraph = paragraph.map((part) => ({
      ...part,
      quoteTotal: canShowQuote ? part.text.trim().match(QUOTE_TOTAL_RE) : null,
      nodes: inlineNodes(part.text, `paragraph-${part.line}`, resolveLink, linkMode, actionClassName, inlineClassName, seenLinks, isStandaloneActionLine(part.text.trim()), suppressUnapprovedActionTargets, suppressGenericCheckout, suppressActionKeys, recordRejectedStandaloneLink),
    })).filter((part) => part.nodes.some((node) => typeof node !== "string" || node.trim().length > 0));
    if (!renderedParagraph.length) continue;
    const [opening, following] = renderedParagraph;
    const delivery = opening.quoteTotal ? following?.text.trim().match(QUOTE_DELIVERY_RE) : null;
    const otherLines = opening.quoteTotal ? renderedParagraph.slice(delivery ? 2 : 1) : renderedParagraph;
    if (opening.quoteTotal) {
      quoteSummaryIndex = blocks.length;
      blocks.push(<section key={`quote-${opening.line}`} data-testid="chat-quote-summary" aria-label="Quote summary" className="chat-quote-summary">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs font-medium text-[#ecdcc4]"><span>{opening.quoteTotal[1]}<span className="sr-only">: </span></span><strong className="whitespace-nowrap text-lg leading-tight font-semibold tracking-tight text-[#ffdfaa] tabular-nums">{opening.quoteTotal[2]}</strong></p>
        {delivery && <p className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 border-t border-white/10 pt-2 text-xs text-white/75"><span>Delivery<span className="sr-only"> is </span></span><strong className="font-medium tabular-nums">{delivery[1]}<span className="sr-only">.</span></strong></p>}
      </section>);
    }
    if (otherLines.length) blocks.push(<p key={`paragraph-${paragraph[0].line}`} className="m-0 min-w-0 max-w-full leading-relaxed [overflow-wrap:anywhere]">
      {otherLines.map((part, partIndex) => <span key={`line-${part.line}`}>
        {partIndex > 0 && <br />}
        {part.nodes}
      </span>)}
    </p>);
    const kitLabel = otherLines.length === 1 && /^Kit:$/i.test(otherLines[0].text.trim());
    quoteList = kitLabel && Boolean(opening.quoteTotal || precedingQuoteSummary);
    precedingQuoteSummary = Boolean(opening.quoteTotal && otherLines.length === 0);
  }

  const recovery = showLinkRecovery && (removedInternalDiagnostics || rejectedStandaloneLink) && blocks.length === 0
    ? <div data-testid="chat-link-recovery" className="min-w-0 max-w-full space-y-2 [overflow-wrap:anywhere]">
        <p className="m-0 leading-relaxed">I couldn’t open that link. Tell me what you need here.</p>
        <a href="/contact" aria-label="Open contact form" className={actionClassName}><ActionGlyph href="/contact" /><span className="min-w-0 flex-1">Open contact form</span></a>
      </div>
    : null;
  return <div className="min-w-0 max-w-full space-y-2 break-words [overflow-wrap:anywhere]">{blocks.length ? blocks : recovery}</div>;
}
