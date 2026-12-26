import { fundEntryPence } from "./filmFund";
import { isProPlus, membershipActiveNow, membershipTierFor } from "./membership";

/** Student entry ticket for the Film Fund Challenge (£8). */
export const FILM_FUND_CHALLENGE_STUDENT_PENCE = 800;
export const FILM_FUND_CHALLENGE_RULES_VERSION = "2026-12-film-fund-challenge-v1";

export const FILM_FUND_CHALLENGE_CRITERIA = [
  { id: "original_short_film", label: "Original short film or passion project pitch" },
  { id: "synopsis_creative_letter", label: "Synopsis and creative letter" },
  { id: "crew_roles_credits", label: "Crew roles and credits" },
  { id: "script_moodboard_documents", label: "Script, moodboard and production documents" },
  { id: "pitch_video", label: "One-minute pitch video" },
  { id: "rights_clearances", label: "Rights and clearances confirmed" },
  { id: "profile_photo", label: "Profile photo" },
  { id: "instagram_share", label: "Instagram handle plus repost/share of DB Cinema's challenge post, tag @dbcinemarentals, like and follow on Instagram" },
  { id: "eligibility", label: "Eligibility: active subscription or at least one completed rental" },
  { id: "entry_ticket", label: "Entry ticket: standard, £8 student, or included with Pro/Studio" },
  { id: "rules_acceptance", label: "Acceptance of the Film Fund rules" },
] as const;

export const FILM_FUND_CHALLENGE_CRITERIA_IDS: string[] = FILM_FUND_CHALLENGE_CRITERIA.map((c) => c.id);

export const FILM_FUND_CHALLENGE_STATUSES = [
  "submitted",
  "under_review",
  "shortlisted",
  "approved_online",
  "rejected",
  "info_requested",
] as const;

export type ChallengeReviewStatus = (typeof FILM_FUND_CHALLENGE_STATUSES)[number];

const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" });

/** Submission timeline derived from the round dates. */
export function timelineFor(round: { opensAt: number; deadline: number; announcementAt: number }) {
  return [
    { stage: "Applications Open", detail: `Applications open on ${day(round.opensAt)}.` },
    { stage: "Eligibility & Ticket", detail: `Confirm eligibility and your entry ticket before ${day(round.deadline)}.` },
    { stage: "Review & Shortlist", detail: `The team reviews every complete submission and shortlists after ${day(round.deadline)}.` },
    { stage: "Production / Screening / Winners", detail: `Production support, screening and winners are announced on ${day(round.announcementAt)}.` },
  ];
}

/** Strip @, URL prefixes and case; returns the bare handle. */
export function normalizeInstagramHandle(raw: string) {
  return String(raw ?? "")
    .trim()
    .replace(/^https?:\/\/(?:www\.)?instagram\.com\//i, "")
    .replace(/^@+/, "")
    .replace(/[/?#].*$/, "")
    .trim()
    .toLowerCase();
}

export function validInstagramHandle(raw: string) {
  return /^[a-z0-9._]{1,30}$/.test(normalizeInstagramHandle(raw));
}

const nameTokens = (value: string) =>
  String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

/** Compare legal names, allowing middle names on either side. */
export function namesMatch(a: string, b: string) {
  const left = nameTokens(a);
  const right = nameTokens(b);
  if (!left.length || !right.length) return false;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  const pool = new Set(longer);
  if (!shorter.every((token) => pool.has(token))) return false;
  return shorter[0] === longer[0] && shorter[shorter.length - 1] === longer[longer.length - 1];
}

export type ChallengeApplicationInput = {
  fullName: string;
  email: string;
  projectTitle: string;
  logline: string;
  synopsis: string;
  criteria: string[];
  roleCredits: string;
  portfolioUrl: string;
  instagramHandle: string;
  instagramProofUrl?: string;
  instagramProofImageId?: string;
  profileImageId?: string;
  rulesAccepted: boolean;
};

const httpsUrl = (value: string) => /^https:\/\/\S+\.\S+/i.test(String(value ?? "").trim());

/** Every field is mandatory; returns all problems at once. */
export function challengeApplicationErrors(a: ChallengeApplicationInput): string[] {
  const errors: string[] = [];
  if (String(a.fullName ?? "").trim().length < 2) errors.push("Enter your full legal name.");
  if (!/^\S+@\S+\.\S+$/.test(String(a.email ?? "").trim())) errors.push("Enter a valid email address.");
  if (String(a.projectTitle ?? "").trim().length < 3) errors.push("Enter your project title.");
  if (String(a.logline ?? "").trim().length < 20) errors.push("Add a logline of at least 20 characters.");
  if (String(a.synopsis ?? "").trim().length < 50) errors.push("Add a synopsis of at least 50 characters.");
  const chosen = new Set(Array.isArray(a.criteria) ? a.criteria : []);
  const missing = FILM_FUND_CHALLENGE_CRITERIA_IDS.filter((id) => !chosen.has(id));
  if (missing.length) errors.push("Confirm every submission criterion before continuing.");
  if (String(a.roleCredits ?? "").trim().length < 2) errors.push("List your crew roles and credits.");
  if (!httpsUrl(a.portfolioUrl)) errors.push("Add an HTTPS portfolio or showreel link.");
  if (!validInstagramHandle(a.instagramHandle)) errors.push("Enter a valid Instagram handle.");
  const proofUrl = String(a.instagramProofUrl ?? "").trim();
  if (!a.instagramProofImageId && !(proofUrl && httpsUrl(proofUrl))) errors.push("Add your Instagram repost link or a screenshot.");
  if (!a.profileImageId) errors.push("Upload a profile photo.");
  if (a.rulesAccepted !== true) errors.push("Accept the Film Fund rules.");
  return errors;
}

export type ChallengeTicketQuote = {
  eligible: boolean;
  eligibilityBasis: "subscriber" | "past_renter" | null;
  ticketType: "standard" | "student" | "subscription_included";
  amountPence: number;
  reason: string;
};

/** Server-side ticket quote. Pro/Studio active membership includes the entry. */
export function challengeTicketQuote(input: { account: any; student: boolean; completedRentals: number }): ChallengeTicketQuote {
  const { account, student } = input;
  const completedRentals = Math.max(0, Math.floor(Number(input.completedRentals) || 0));
  const subscriber = membershipActiveNow(account);
  if (isProPlus(membershipTierFor(account), subscriber))
    return { eligible: true, eligibilityBasis: "subscriber", ticketType: "subscription_included", amountPence: 0, reason: "Your Pro/Studio membership includes the Film Fund Challenge entry." };
  const eligible = subscriber || completedRentals >= 1;
  const basis = subscriber ? "subscriber" : completedRentals >= 1 ? "past_renter" : null;
  if (!eligible)
    return { eligible: false, eligibilityBasis: null, ticketType: student ? "student" : "standard", amountPence: student ? FILM_FUND_CHALLENGE_STUDENT_PENCE : fundEntryPence(account), reason: "Film Fund Challenge entry needs an active subscription or at least one completed rental." };
  if (student)
    return { eligible: true, eligibilityBasis: basis, ticketType: "student", amountPence: FILM_FUND_CHALLENGE_STUDENT_PENCE, reason: "Student entry ticket (£8) — upload your student ID for verification." };
  return { eligible: true, eligibilityBasis: basis, ticketType: "standard", amountPence: fundEntryPence(account), reason: "Standard entry ticket." };
}

/** Challenge submissions are open unless the round is closed or past its deadline. "coming_soon" does not block the challenge. */
export function challengeRoundOpen(round: { state?: string; deadline: number } | null | undefined, now = Date.now()) {
  if (!round) return false;
  return round.state !== "closed" && now <= round.deadline;
}

export const FILM_FUND_CHALLENGE_INSTAGRAM_URL = "https://www.instagram.com/dbcinemarentalslondon/";
export const FILM_FUND_CHALLENGE_RENTED_STATUSES = ["confirmed", "active", "returned"] as const;
