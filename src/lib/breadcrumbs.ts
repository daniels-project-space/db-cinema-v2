import { HIRE_CATEGORIES } from "./hireCategories";

export type Crumb = { name: string; path: string };

const PAGES: Record<string, string> = {
  "/about": "About",
  "/assemble": "Kit builder",
  "/contact": "Contact",
  "/creators": "Creators Program",
  "/creators/terms": "Creator Program Terms",
  "/faq": "FAQ",
  "/film-fund": "Film Fund",
  "/gear": "Gear",
  "/guides": "Guides",
  "/how-it-works": "How it works",
  "/join": "Join",
  "/membership": "Membership",
  "/rental-stories": "Rental stories",
  "/reviews": "Reviews",
  "/hire/sony-fx3-hire-london": "Sony FX3 hire",
};

const PARENTS: Record<string, Crumb> = {
  "/creators/terms": { name: "Creators Program", path: "/creators" },
  "/hire/sony-fx3-hire-london": { name: "Camera hire", path: "/hire/camera-hire-london" },
};

function sentence(slug: string) {
  const words = slug.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Breadcrumb trail after Home for public non-gear pages; null for the home page, gear listings and private routes. */
export function breadcrumbTrail(pathname: string): Crumb[] | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (PAGES[path]) return [...(PARENTS[path] ? [PARENTS[path]] : []), { name: PAGES[path], path }];
  const [, section, slug, extra] = path.split("/");
  if (!slug || extra) return null;
  if (section === "hire") {
    const category = HIRE_CATEGORIES.find((c) => c.slug === slug);
    return category ? [{ name: category.name, path }] : null;
  }
  if (section === "guides") return [{ name: "Guides", path: "/guides" }, { name: sentence(slug), path }];
  if (section === "legal" && slug !== "data-processing") return [{ name: sentence(slug), path }];
  return null;
}

export function breadcrumbJsonLd(trail: Crumb[], base: string) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [{ name: "Home", path: "" }, ...trail].map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: `${base}${crumb.path}`,
    })),
  };
}
