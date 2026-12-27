/** The root layout appends this to every page title. */
export const TITLE_SUFFIX = " | DB Cinema";
export const MAX_TITLE_LENGTH = 60;
const HIRE_LONDON = " Hire London";

/** Shorten a title to `room` characters: at its first separator when that fits, else at a word boundary. */
export function fitTitle(title: string, room: number) {
  const clean = title.replace(/\s+/g, " ").trim();
  if (clean.length <= room) return clean;
  const head = clean.split(/: | \(| [|—–] /)[0].trim();
  if (head.length <= room && head.length >= room / 3) return head;
  const cut = clean.slice(0, room + 1);
  const space = cut.lastIndexOf(" ");
  return cut.slice(0, space > room / 2 ? space : room).replace(/[\s,;:|/(&+–—-]+$/, "");
}

type GearSeo = { title: { absolute: string }; description: string };

/** Approved copy for listings with search history, keyed by the listing number at the end of the slug. */
const GEAR_SEO: Record<string, GearSeo> = {
  "966791": {
    title: { absolute: "Sony 90mm f/2.8 Macro Lens Hire London | DB Cinema" },
    description: "Hire the Sony 90mm f/2.8 Macro lens in London. Check mount, included accessories and daily rates, then book collection 09:00–22:00 or local delivery.",
  },
};

export function gearSeo(slug: string, listingTitle: string): { title: string | { absolute: string }; description: string } {
  const override = GEAR_SEO[slug.match(/-(\d+)$/)?.[1] ?? ""];
  if (override) return override;
  const name = fitTitle(listingTitle, MAX_TITLE_LENGTH - TITLE_SUFFIX.length - HIRE_LONDON.length);
  return {
    title: `${name}${HIRE_LONDON}`,
    description: `Rent ${listingTitle} in London. Check dates and current rental rates; collection and local delivery options are shown during booking.`,
  };
}

export function absoluteTitle(title: string | { absolute: string }) {
  return typeof title === "string" ? `${title}${TITLE_SUFFIX}` : title.absolute;
}
