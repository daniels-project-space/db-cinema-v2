import { approvedChatLink } from "./chatLinkSafety";

function escapeEmailHtml(value: string) {
  return value.replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[ch]!);
}

function emailHref(value: string) {
  const url = approvedChatLink(value);
  if (!url) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  let path: string;
  try { path = decodeURIComponent(url.pathname).replace(/\\/g, "/").replace(/\/{2,}/g, "/"); }
  catch { return null; }
  if (host === "dbcinemarentals.com" && /^\/(?:api|admin)(?:\/|$)/i.test(path)) return null;
  return url.href;
}

// Parse only a small, explicit Markdown subset. Every unrecognized character
// remains escaped text, including HTML supplied by customers or the assistant.
// A sentence may surround a bare URL with brackets. Keep balanced brackets
// that belong to a URL, but leave sentence punctuation outside the link.
function trimEmailBareLink(value: string): string {
  const pairs = [["(", ")"], ["[", "]"], ["{", "}"]] as const;
  const counts = pairs.map(([open, close]) => {
    let opens = 0;
    let closes = 0;
    for (const character of value) {
      if (character === open) opens++;
      if (character === close) closes++;
    }
    return { close, opens, closes };
  });
  let end = value.length;
  while (end > 0) {
    const character = value[end - 1];
    if (/[.,!?;:]/.test(character)) { end--; continue; }
    const pair = counts.find(entry => entry.close === character);
    if (pair && pair.closes > pair.opens) { pair.closes--; end--; continue; }
    break;
  }
  return value.slice(0, end);
}

function emailInline(value: string): string {
  // Scan the destination separately so a valid URL can contain balanced
  // parentheses. A flat Markdown regex stops at the first closing bracket.
  const tokens = /\[([^\]\n]+)\]\(|https?:\/\/[^\s<>"']+|mailto:[^\s<>"']+|\*\*([^*\n]+)\*\*|`([^`\n]+)`/gi;
  let result = "";
  let end = 0;
  let match: RegExpExecArray | null;
  while ((match = tokens.exec(value))) {
    const index = match.index;
    result += escapeEmailHtml(value.slice(end, index));
    let raw = match[0];
    const [, label, bold, code] = match;
    let target: string | undefined;
    if (label !== undefined) {
      const start = tokens.lastIndex;
      let position = start;
      let depth = 1;
      while (position < value.length && !/\s/.test(value[position])) {
        if (value[position] === "(") depth++;
        if (value[position] === ")" && --depth === 0) break;
        position++;
      }
      if (depth !== 0 || position === start) {
        // Keep malformed Markdown as text. Advancing past the scanned span
        // also prevents repeatedly scanning nested, unclosed link openers.
        result += escapeEmailHtml(value.slice(index, position));
        end = position;
        tokens.lastIndex = position;
        continue;
      }
      target = value.slice(start, position);
      raw = value.slice(index, position + 1);
      tokens.lastIndex = position + 1;
    }
    if (bold !== undefined) result += `<strong>${escapeEmailHtml(bold)}</strong>`;
    else if (code !== undefined) result += `<code>${escapeEmailHtml(code)}</code>`;
    else {
      const address = target ?? trimEmailBareLink(raw);
      const trailing = target ? "" : raw.slice(address.length);
      const href = emailHref(address);
      const contact = href && /^https:\/\/(?:www\.)?dbcinemarentals\.com\/contact\/?(?:\?|$)/i.test(href);
      const title = label ?? (contact ? "Open contact form" : address);
      result += href
        ? `<a href="${escapeEmailHtml(href)}" style="${contact ? "display:inline-block;background:#c18c62;color:#17120f;text-decoration:none;font-weight:600;padding:11px 16px;border-radius:8px;border:1px solid #d5a878" : "color:#895123;text-decoration:underline"}">${escapeEmailHtml(title)}</a>`
        : `${escapeEmailHtml(label ?? "Link unavailable")}${label ? " (link unavailable)" : ""}`;
      result += escapeEmailHtml(trailing);
    }
    end = index + raw.length;
  }
  return result + escapeEmailHtml(value.slice(end));
}

function tableCells(line: string) {
  return line.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());
}

export function renderBusinessEmailHtml(text: string) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: string[] = [];
  for (let i = 0; i < lines.length;) {
    if (!lines[i].trim()) { i++; continue; }
    if (lines[i].includes("|") && i + 1 < lines.length && tableCells(lines[i + 1]).every(cell => /^:?-{3,}:?$/.test(cell))) {
      const headers = tableCells(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(tableCells(lines[i++]));
      const cellStyle = 'style="padding:8px 10px;border:1px solid #ded5cb;text-align:left;vertical-align:top"';
      blocks.push(`<table style="border-collapse:collapse;width:100%;margin:12px 0"><thead><tr>${headers.map(h => `<th ${cellStyle}>${emailInline(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr>${Array.from({ length: Math.max(headers.length, row.length) }, (_, n) => `<td ${cellStyle}>${emailInline(row[n] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
      continue;
    }
    if (/^\s*[-*]\s+/.test(lines[i])) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(emailInline(lines[i++].replace(/^\s*[-*]\s+/, "")));
      blocks.push(`<ul style="padding-left:22px;margin:10px 0">${items.map(item => `<li>${item}</li>`).join("")}</ul>`);
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s*[-*]\s+/.test(lines[i])) {
      if (paragraph.length && lines[i].includes("|") && i + 1 < lines.length && tableCells(lines[i + 1]).every(cell => /^:?-{3,}:?$/.test(cell))) break;
      paragraph.push(emailInline(lines[i++]));
    }
    blocks.push(`<p style="margin:0 0 12px">${paragraph.join("<br/>")}</p>`);
  }
  return `<div style="font:15px/1.55 Arial,sans-serif;color:#211b16">${blocks.join("")}</div>`;
}
