/** Keep a zoom range together while accepting the common title spellings. */
export function catalogueSearchTokens(text: string): string[] {
  return text.replace(/\b(\d{1,3})\s*[-–—−]\s*(\d{1,3})\s*mm\b/gi, "$1-$2mm")
    .match(/\b\d{1,3}-\d{1,3}mm\b|[a-z0-9]+/g) ?? [];
}
