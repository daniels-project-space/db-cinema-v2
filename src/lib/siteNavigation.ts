export type SiteNavigationItem = { href: string; label: string; external?: boolean };

export const SAVED_SHOOT_LISTS_PATH = "/plan?view=saved";

/** Public destinations shared by the website header and authenticated renter navigation. */
export const SITE_NAVIGATION: readonly SiteNavigationItem[] = [
  { href: "/gear", label: "Gear" },
  { href: "/membership", label: "Subscriptions" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/guides", label: "Guides" },
  { href: "/about", label: "About" },
  { href: "/join", label: "Join the Collective" },
  { href: "/contact", label: "Contact" },
];
