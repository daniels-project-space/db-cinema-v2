const INTERNAL_ROUTE_DIAGNOSTIC = /\b(?:customer-provided\s+(?:path|endpoint)|admin\s+route|api\s+route|wrong\s+(?:stripe\s+)?route|other\s+site)\b/i;
const UNAVAILABLE_LINK_LINE = /^link\s+unavailable\s*[.!]?$/i;
const INTERNAL_ROUTE_LINK = /^\[(?:admin\s+route|api\s+route|wrong\s+(?:stripe\s+)?route)\]\s*\(/i;

function normalizedDiagnosticLine(line: string) {
  return String(line ?? "")
    // Gaffer sometimes emits diagnostics as a list, quote, or inline code.
    // Normalize those presentation markers before matching the private labels.
    .replace(/^\s*(?:(?:[-*+•]|\d+[.)]|>)\s*)+/, "")
    .replace(/[`*_~]/g, "")
    .trim();
}

export function isInternalRouteDiagnosticLine(line: string): boolean {
  const normalized = normalizedDiagnosticLine(line);
  return INTERNAL_ROUTE_DIAGNOSTIC.test(normalized) ||
    UNAVAILABLE_LINK_LINE.test(normalized) ||
    INTERNAL_ROUTE_LINK.test(normalized);
}

export function hasInternalRouteDiagnostics(text: string): boolean {
  return String(text ?? "").split(/\r?\n/).some(isInternalRouteDiagnosticLine);
}

export function stripInternalRouteDiagnostics(text: string): string {
  return String(text ?? "")
    .split(/\r?\n/)
    .filter(line => !isInternalRouteDiagnosticLine(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
