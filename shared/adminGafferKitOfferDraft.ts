/** Parses an admin request such as "Build a wedding kit link: 2x Sony FX3, 1x DJI RS 4 Pro from 2027-01-10 to 2027-01-12". */
export type AdminGafferKitOfferRequest = { label: string | null; items: { search: string; qty: number }[]; startDate: string | null; endDate: string | null };

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", sept: "09", oct: "10", nov: "11", dec: "12" };

function isoDate(raw: string): string | null {
  const text = raw.trim().toLowerCase();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) return text;
  const human = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\s+(\d{4})$/.exec(text);
  if (!human) return null;
  const month = MONTHS[human[2].slice(0, human[2] === "sept" ? 4 : 3)];
  return month ? `${human[3]}-${month}-${human[1].padStart(2, "0")}` : null;
}

export function parseAdminGafferKitOffer(question: string): AdminGafferKitOfferRequest | null {
  const match = /^(?:please\s+)?(?:build|draft|make|create|prepare)\s+(?:an?\s+)?(?:(.{1,40}?)\s+)?(?:kit|package|offer|bundle)\s+(?:offer\s+)?link\b\s*(?:for|with|:)?\s*([\s\S]+)$/i.exec(question.trim());
  if (!match) return null;
  let rest = match[2].trim();
  let startDate: string | null = null, endDate: string | null = null;
  const range = /\s+(?:from|for)\s+(.+?)\s+(?:to|until|-|–)\s+(.+?)\s*[.!]?$/i.exec(rest);
  if (range) {
    startDate = isoDate(range[1]); endDate = isoDate(range[2]);
    if (!startDate || !endDate) return null;
    rest = rest.slice(0, range.index);
  }
  const items = rest.split(/\s*(?:,|;|\+|\band\b)\s*/i).map((part) => part.trim()).filter(Boolean).map((part) => {
    const qty = /^(\d{1,2})\s*(?:x|×)\s*/i.exec(part) ?? /\s+(?:x|×)\s*(\d{1,2})$/i.exec(part);
    const search = part.replace(/^(\d{1,2})\s*(?:x|×)\s*/i, "").replace(/\s+(?:x|×)\s*(\d{1,2})$/i, "").trim();
    return { search, qty: qty ? Number(qty[1]) : 1 };
  }).filter((item) => item.search.length >= 2);
  if (!items.length || items.length > 20) return null;
  const label = match[1]?.replace(/^(?:a|an|the)\s+/i, "").trim() || null;
  return { label, items, startDate, endDate };
}
