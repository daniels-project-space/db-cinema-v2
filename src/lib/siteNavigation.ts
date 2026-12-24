export type SiteNavigationItem = { href: string; label: string; external?: boolean };

export const SAVED_SHOOT_LISTS_PATH = "/plan?view=saved";

export const RENTER_PROFILE_DESTINATIONS = [
  { key: "messages", href: "/account#chat", label: "Messages" },
  { key: "account", href: "/account", label: "My account & bookings" },
  { key: "how-it-works", href: "/how-it-works", label: "How it works" },
  { key: "collective", href: "/join", label: "✦ Join the Creative Collective" },
] as const;

/** Public destinations shared by the website header and authenticated renter navigation. */
export const SITE_NAVIGATION: readonly SiteNavigationItem[] = [
  { href: "/gear", label: "Gear" },
  { href: "/#reviews", label: "Reviews" },
  { href: "/membership", label: "Subscriptions" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/guides", label: "Guides" },
  { href: "/about", label: "About" },
  { href: "/join", label: "Join the Collective" },
  { href: "/contact", label: "Contact" },
];
