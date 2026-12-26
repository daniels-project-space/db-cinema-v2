// Shared, client-safe constants for the Creative Collective onboarding.

/** Roles a professional can apply as — values match the operator role icons. */
export const COLLECTIVE_ROLES: { value: string; label: string }[] = [
  { value: "cinematographer", label: "Cinematographer" },
  { value: "dop", label: "Director of Photography" },
  { value: "videographer", label: "Videographer" },
  { value: "editor", label: "Editor" },
  { value: "music-composer", label: "Film Composer" },
  { value: "drone-operator", label: "Drone Operator" },
  { value: "sound-operator", label: "Sound Operator" },
];

/** Revenue split for gear providers. */
export const GEAR_SPLIT = { dbc: 60, provider: 40 } as const;

/** Professional economics. Client pays the pro's rate + markup; we take a
 * commission from the pro's side; gear is half-price for booked shoots. */
export const CLIENT_MARKUP = 0.2; // +20% on the client side
export const CREATIVE_COMMISSION = 0.15; // 15% from the creative's side
export const GEAR_MEMBER_DISCOUNT = 0.5; // 50% off gear for booked shoots

/** Client-facing day rate = the pro's quote + our markup. */
export const clientRate = (n: number) => Math.round(n * (1 + CLIENT_MARKUP));
/** What the pro keeps after our commission. */
export const creativeNet = (n: number) => Math.round(n * (1 - CREATIVE_COMMISSION));

/** Where the agreed "terms of renting" live (link target in onboarding). */
export const RENTAL_TERMS_HREF = "/legal/terms";

/**
 * Market benchmarks per role (the rate a PRO lists — their own quote, before our
 * markup). `avg` = what others typically list; `rec` = the sweet spot that wins
 * the most bookings (a touch under average). Drives the onboarding pricing coach.
 */
export type RoleBenchmark = { avgDay: number; recDay: number; avgHr: number; recHr: number };
export const ROLE_BENCHMARKS: Record<string, RoleBenchmark> = {
  cinematographer: { avgDay: 470, recDay: 420, avgHr: 62, recHr: 55 },
  dop: { avgDay: 630, recDay: 560, avgHr: 88, recHr: 78 },
  videographer: { avgDay: 320, recDay: 280, avgHr: 45, recHr: 40 },
  editor: { avgDay: 270, recDay: 240, avgHr: 38, recHr: 33 },
  "music-composer": { avgDay: 400, recDay: 350, avgHr: 50, recHr: 45 },
  "drone-operator": { avgDay: 530, recDay: 470, avgHr: 78, recHr: 68 },
  "sound-operator": { avgDay: 360, recDay: 320, avgHr: 50, recHr: 45 },
};
export const benchmarkFor = (role: string): RoleBenchmark =>
  ROLE_BENCHMARKS[role] ?? { avgDay: 350, recDay: 310, avgHr: 50, recHr: 44 };

/**
 * Plain-English summary of the gear-provider agreement, shown during onboarding.
 * A formal agreement is issued and signed before any item is listed.
 * (Not legal advice; the binding contract is the signed document.)
 */
export const GEAR_PROVIDER_TERMS: { h: string; p: string }[] = [
  {
    h: `Revenue share — ${GEAR_SPLIT.provider}% to you`,
    p: `For every confirmed rental of your item, you receive ${GEAR_SPLIT.provider}% of the net rental revenue and Db Cinema retains ${GEAR_SPLIT.dbc}%. Our share covers listing, marketing, booking, customer support, handling, payment processing and insurance administration.`,
  },
  {
    h: "Ownership stays with you",
    p: "You remain the legal owner of your equipment at all times. Listing with us is a custody-and-rental arrangement, not a sale or transfer of title.",
  },
  {
    h: "You authorise us to act on your behalf",
    p: "By listing, you appoint Db Cinema to manage and rent out your items on your behalf, and to take temporary custody (a temporary transfer of possession) of them for the duration of each booking and handover. You confirm you own the items and can provide a purchase or booking receipt as proof of ownership on request.",
  },
  {
    h: "Get your gear back any time*",
    p: "You can withdraw an item whenever you like.* *You must wait until there are no active or upcoming rentals booked on that item — then we agree a handover window and you collect, and later return, the item yourself.",
  },
  {
    h: "Custody during the leasing period",
    p: "Db Cinema manages handover, condition checks and return. Renter security is not comprehensive insurance. This third-party owner programme is not expressly underwritten under the current quotation, which declared £0 cross-hire exposure. Before an item is hired, its replacement value, hire period, insurance arrangements and any compensation commitment need separate written review. Personally owned equipment leased to the company is separately declared to its insurer. Listing does not establish automatic cover or guaranteed claim payment.",
  },
  {
    h: "Condition, maintenance & valuation",
    p: "Items must be fully working, clean and complete with their standard accessories. We agree a documented replacement value per item up front for underwriting review and reasonable valuation; it does not alone establish insurance cover or guaranteed compensation.",
  },
  {
    h: "Paid out monthly",
    p: "Your earnings are tracked per booking and paid out monthly to your nominated bank account, with a clear statement of the rentals included.",
  },
];

/**
 * Professional membership terms — read & agreed in onboarding.
 */
export const PROFESSIONAL_TERMS: { h: string; p: string }[] = [
  {
    h: "How pricing & pay works",
    p: `You set your own rate. Clients are charged your rate + ${Math.round(CLIENT_MARKUP * 100)}% (our booking fee). We take ${Math.round(CREATIVE_COMMISSION * 100)}% commission from your side, so you keep ${Math.round((1 - CREATIVE_COMMISSION) * 100)}% of your quoted rate — paid out monthly.`,
  },
  {
    h: "We bring you the leads",
    p: "We market the roster and bring paying clients to you. In return, work introduced by Db Cinema is booked, contracted and paid through us — not taken off-platform.",
  },
  {
    h: "We handle the contracts & the money",
    p: "We handle the contract and terms on both ends — yours and the client's — and we hold the client's money securely until the job is done, so you always get paid.",
  },
  {
    h: `${Math.round(GEAR_MEMBER_DISCOUNT * 100)}% off all our gear`,
    p: "For any shoot booked through us, rent any camera, lens, light or rig from our catalogue at half price for the hire period.",
  },
  {
    h: "Verified & reliable",
    p: "Crew are vetted and ID-verified — clients trust the Db Cinema verified badge. You agree to show up, on time, and deliver to a professional standard.",
  },
];

/** Pitch bullets used on the professional onboarding choice + final step. */
export const PROFESSIONAL_PERKS: { icon: "star" | "send" | "camera" | "shield" | "lock"; h: string; p: string }[] = [
  { icon: "star", h: "Free Pro membership", p: "Our £49/mo Pro membership, on us — member weekend deals, 30% off eligible delivery, priority availability and more, for as long as you're on the roster." },
  { icon: "send", h: "We bring in the leads", p: "We market the roster and match you with paying clients directly." },
  { icon: "camera", h: "50% off all our gear", p: "Rent any camera, lens, light or rig at half price for shoots booked through us." },
  { icon: "shield", h: "Contracts handled both ends", p: "We handle the contract and terms for you and the client." },
  { icon: "lock", h: "We hold the client's money", p: "Funds are held securely until the job's done — you always get paid, monthly." },
];
