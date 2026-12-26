/**
 * DCW-45 Creators Program — pure, dependency-free rules shared by Convex,
 * the public UI, tests and the offline Instagram persistence checker.
 */

export const CREATOR_TERMS_VERSION = "creator-program-2026-12-v1";
export const CREATOR_POSTS_REQUIRED = 5;
export const CREATOR_DISCOUNT_PERCENT = 20;
export const STUDENT_CREATOR_DISCOUNT_PERCENT = 30;
export const CREATOR_AFFILIATE_PERCENT = 10;
export const CREATOR_AFFILIATE_MAX_USES = 10;
export const CREATOR_AFFILIATE_LIMIT_MESSAGE = "This creator code has reached its 10-use limit";
export const CREATOR_SELF_USE_MESSAGE = "You can't use your own creator code.";
export const CREATOR_MENTION = "@dbcinemarentals";
export const CREATOR_MENTION_ALT = "@dbcinemarentalslondon";
export const CREATOR_BRAND_NAME = "DB Cinema Rentals";

const LONDON_MONTH_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
});

/** YYYY-MM in Europe/London. */
export function londonMonthKey(ms: number = Date.now()): string {
  const parts = LONDON_MONTH_FORMAT.formatToParts(new Date(ms));
  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  return `${year}-${month}`;
}

function shiftMonth(month: string, delta: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) throw new Error(`Invalid month key: ${month}`);
  const index = Number(match[1]) * 12 + (Number(match[2]) - 1) + delta;
  const year = Math.floor(index / 12);
  const monthIndex = index - year * 12 + 1;
  return `${String(year).padStart(4, "0")}-${String(monthIndex).padStart(2, "0")}`;
}

export function nextMonthKey(month: string): string {
  return shiftMonth(month, 1);
}

export function previousMonthKey(month: string): string {
  return shiftMonth(month, -1);
}

/** Instagram handle or profile URL -> lowercase handle, or null when invalid. */
export function normalizeInstagramHandle(raw: string | null | undefined): string | null {
  let value = (raw ?? "").trim();
  if (!value) return null;
  if (/instagram\.com/i.test(value)) {
    try {
      const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
      if (!/(^|\.)instagram\.com$/i.test(url.hostname.toLowerCase())) return null;
      const first = url.pathname.split("/").filter(Boolean)[0] ?? "";
      if (!first || ["p", "reel", "reels", "explore", "accounts", "stories", "tv", "direct"].includes(first.toLowerCase())) return null;
      value = first;
    } catch {
      return null;
    }
  }
  value = value.replace(/^@+/, "").trim();
  if (!/^[A-Za-z0-9._]{1,30}$/.test(value)) return null;
  return value.toLowerCase();
}

const POST_HOSTS = new Set(["instagram.com", "tiktok.com", "youtube.com", "youtu.be"]);

/** Allowed social post URL -> canonical https URL without query/hash/trailing slash. */
export function normalizePostUrl(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol)) return null;
  if (url.username || url.password) return null;
  let host = url.hostname.toLowerCase();
  if (host.startsWith("www.") || host.startsWith("m.")) host = host.slice(host.indexOf(".") + 1);
  if (host === "music.youtube.com") host = "youtube.com";
  if (!POST_HOSTS.has(host)) return null;
  const path = url.pathname.replace(/\/+$/, "");
  if (!path || path === "/") return null;
  return `https://${host}${path}`;
}

/** Deterministic affiliate code, usable as a ?ref= promo code (lowercase stored). */
export function affiliateCodeForHandle(rawHandle: string | null | undefined): string {
  const handle = normalizeInstagramHandle(rawHandle) ?? (rawHandle ?? "").toLowerCase();
  const slug = handle
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `creator-${slug || "member"}`;
}

/**
 * Post-specific takedown phrases only. A bare "isn't available" appears in
 * unrelated page copy (cookie banners, other posts) and would false-positive.
 */
const TAKEN_DOWN_MARKERS = [
  "sorry, this page isn't available",
  "sorry, this page isn’t available",
  "this content isn't available",
  "this content isn’t available",
  "this post is unavailable",
  "this post isn’t available",
  "video unavailable",
  "this video has been removed",
  "this video isn't available anymore",
  "couldn't find this account",
  "couldn’t find this account",
  "the link you followed may be broken",
  "page not found",
];

export type PostAvailability = "live" | "taken_down" | "unknown";

export function classifyPostAvailability(input: {
  httpStatus?: number | null;
  finalUrl?: string | null;
  body?: string | null;
}): PostAvailability {
  const status = input.httpStatus ?? undefined;
  if (status === 404 || status === 410) return "taken_down";
  if (status === undefined) return "unknown";
  if (status < 200 || status >= 300) return "unknown";
  const finalUrl = (input.finalUrl ?? "").toLowerCase();
  if (/(\/accounts\/login|\/login(\?|$)|login\?|next=)/.test(finalUrl)) return "unknown";
  const body = (input.body ?? "").toLowerCase();
  if (TAKEN_DOWN_MARKERS.some((marker) => body.includes(marker))) return "taken_down";
  return "live";
}

export type CreatorBenefitState = {
  currentMonth: string;
  previousMonth: string;
  potentialPercent: number;
  activePercent: number;
  activeThisMonth: boolean;
  nextMonthUnlocked: boolean;
  revokedThisMonth: boolean;
  verifiedCountThisMonth: number;
  postsRequired: number;
  statusPill: string;
};

type MonthLike = { month: string; qualifiedAt?: number | null; revokedAt?: number | null; verifiedCount?: number | null };
type ProfileLike = { status?: string | null; studentVerified?: boolean | null } | null | undefined;
type PostLike = { month?: string | null; status?: string | null; takenDownAt?: number | null };

/**
 * Benefit for London month M is active iff the profile is approved, month M-1
 * qualified (qualifiedAt set with >= 5 approved, non-taken-down posts) and
 * month M is not revoked. Never active in the qualifying month itself.
 */
export function creatorBenefitState(input: {
  profile?: ProfileLike;
  months?: MonthLike[];
  now?: number;
  posts?: PostLike[];
  verifiedCountThisMonth?: number;
}): CreatorBenefitState {
  const now = input.now ?? Date.now();
  const currentMonth = londonMonthKey(now);
  const previousMonth = previousMonthKey(currentMonth);
  const months = input.months ?? [];
  const profile = input.profile ?? null;
  const approved = profile?.status === "approved";
  const potentialPercent = profile?.studentVerified === true
    ? STUDENT_CREATOR_DISCOUNT_PERCENT
    : CREATOR_DISCOUNT_PERCENT;

  const currentRow = months.find((row) => row.month === currentMonth);
  const previousRow = months.find((row) => row.month === previousMonth);
  const posts = Array.isArray(input.posts) ? input.posts : null;
  let verifiedCountThisMonth = input.verifiedCountThisMonth;
  if (verifiedCountThisMonth === undefined && posts) {
    verifiedCountThisMonth = posts.filter(
      (post) => post.month === currentMonth && post.status === "approved" && post.takenDownAt == null,
    ).length;
  }
  if (verifiedCountThisMonth === undefined) {
    verifiedCountThisMonth =
      typeof currentRow?.verifiedCount === "number"
        ? currentRow.verifiedCount
        : currentRow?.qualifiedAt
          ? CREATOR_POSTS_REQUIRED
          : 0;
  }

  const prevQualified = !!previousRow?.qualifiedAt;
  const currentRevoked = !!currentRow?.revokedAt;
  const prevRevoked = !!previousRow?.revokedAt && !previousRow?.qualifiedAt;
  const activeThisMonth = approved && prevQualified && !currentRevoked;
  const activePercent = activeThisMonth ? potentialPercent : 0;
  const nextMonthUnlocked = approved && (!!currentRow?.qualifiedAt || verifiedCountThisMonth >= CREATOR_POSTS_REQUIRED);
  const revokedThisMonth = approved && (currentRevoked || prevRevoked);

  let statusPill: string;
  if (!approved) {
    statusPill =
      profile?.status === "suspended"
        ? "Program suspended"
        : profile
          ? "Application under review"
          : "Not enrolled yet";
  } else if (currentRevoked || prevRevoked) {
    statusPill = "Revoked for this month — resets 1st of next month";
  } else if (activeThisMonth) {
    statusPill = `Active this month: ${potentialPercent}% off`;
  } else if (nextMonthUnlocked) {
    statusPill = `Unlocked: ${potentialPercent}% off auto-applies next month`;
  } else {
    const remaining = Math.max(0, CREATOR_POSTS_REQUIRED - verifiedCountThisMonth);
    statusPill = `Complete ${remaining} more post${remaining === 1 ? "" : "s"} this month to unlock ${potentialPercent}% off next month`;
  }

  return {
    currentMonth,
    previousMonth,
    potentialPercent,
    activePercent,
    activeThisMonth,
    nextMonthUnlocked,
    revokedThisMonth,
    verifiedCountThisMonth,
    postsRequired: CREATOR_POSTS_REQUIRED,
    statusPill,
  };
}

function normalizeName(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function namesMatch(studentName: string | null | undefined, accountName: string | null | undefined): boolean {
  const student = normalizeName(studentName);
  const account = normalizeName(accountName);
  if (!student || !account) return false;
  if (student === account || student.includes(account) || account.includes(student)) return true;
  const studentTokens = new Set(student.split(" ").filter((token) => token.length > 1));
  const accountTokens = account.split(" ").filter((token) => token.length > 1);
  return accountTokens.length > 0 && accountTokens.every((token) => studentTokens.has(token));
}

function parseExpiryDate(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(raw);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const uk = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(raw);
  if (uk) return `${uk[3]}-${uk[2].padStart(2, "0")}-${uk[1].padStart(2, "0")}`;
  const parsed = Date.parse(raw);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  return null;
}

export type StudentVerdict = {
  status: "verified" | "rejected" | "needs_admin_review";
  reason: string;
  confidence: number;
  expiryDate?: string;
  institution?: string;
  studentName?: string;
  checkedAt: number;
};

export function decideStudentVerdict(input: {
  isStudentId?: boolean | null;
  studentName?: string | null;
  institution?: string | null;
  expiryDate?: string | null;
  confidence?: number | null;
  accountName?: string | null;
  now?: number;
}): StudentVerdict {
  const now = input.now ?? Date.now();
  const confidence = typeof input.confidence === "number" && Number.isFinite(input.confidence) ? input.confidence : 0;
  const base: StudentVerdict = {
    status: "needs_admin_review",
    reason: "Student ID could not be confirmed automatically.",
    confidence,
    checkedAt: now,
    ...(input.institution ? { institution: input.institution } : {}),
    ...(input.studentName ? { studentName: input.studentName } : {}),
  };
  if (input.isStudentId === false) {
    return confidence >= 0.7
      ? { ...base, status: "rejected", reason: "The uploaded image was not recognised as a student ID." }
      : { ...base, reason: "Student ID needs a quick manual check." };
  }
  if (input.isStudentId !== true) {
    return { ...base, reason: "We couldn't confirm the student ID automatically." };
  }
  const rawExpiry = (input.expiryDate ?? "").trim();
  const expiry = parseExpiryDate(rawExpiry);
  if (rawExpiry && !expiry) {
    return { ...base, reason: "The student ID expiry date needs a manual check." };
  }
  if (expiry) {
    const today = new Date(now).toISOString().slice(0, 10);
    if (expiry < today) {
      return { ...base, status: "rejected", reason: "The student ID has expired.", expiryDate: expiry };
    }
  }
  if (!input.studentName || !input.accountName) {
    return { ...base, reason: "The student ID name could not be compared with your account name." };
  }
  if (!namesMatch(input.studentName, input.accountName)) {
    return { ...base, reason: "The name on the student ID doesn't match your account name.", ...(expiry ? { expiryDate: expiry } : {}) };
  }
  if (confidence < 0.7) {
    return { ...base, reason: "Student ID confidence was too low for automatic verification.", ...(expiry ? { expiryDate: expiry } : {}) };
  }
  return {
    ...base,
    status: "verified",
    reason: "Student ID verified.",
    ...(expiry ? { expiryDate: expiry } : {}),
  };
}

const BRAND_TAG_RE = /(@dbcinemarentals(?:london)?\b|db\s*cinema\s*rentals\b)/i;

function looseHandle(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim().replace(/^@+/, "").replace(/^https?:\/\/(www\.|m\.)?instagram\.com\//i, "").replace(/\/+$/, "");
  if (!raw) return null;
  return raw.toLowerCase().split("/")[0] || null;
}

export type PostVerdict = {
  status: "approved" | "rejected" | "pending_admin";
  reason: string;
};

export type PostAiVerdict = {
  relevant?: boolean | null;
  tagged?: boolean | null;
  matchesCreator?: boolean | null;
  duplicate?: boolean | null;
  credible?: boolean | null;
  confidence?: number | null;
  reason?: string | null;
};

/**
 * Decide a creator post: approved, rejected with a clear actionable reason, or
 * pending_admin for borderline / insufficient evidence (or no AI key).
 */
export function decidePostVerdict(input: {
  creatorHandle?: string | null;
  authorHandle?: string | null;
  caption?: string | null;
  metadataText?: string | null;
  url?: string | null;
  urlFetchable?: boolean | null;
  hasScreenshot?: boolean | null;
  duplicate?: boolean | null;
  aiAvailable?: boolean | null;
  ai?: PostAiVerdict | null;
}): PostVerdict {
  const creatorHandle = looseHandle(input.creatorHandle);
  const authorHandle = looseHandle(input.authorHandle);
  const text = [input.caption, input.metadataText].filter(Boolean).join("\n");
  const ai = input.ai ?? null;
  const aiAvailable = input.aiAvailable !== false && !!ai;
  const confidence = typeof ai?.confidence === "number" ? ai.confidence : 0;

  if (input.duplicate === true || ai?.duplicate === true) {
    return { status: "rejected", reason: "This post or link has already been submitted." };
  }
  if (creatorHandle && authorHandle && creatorHandle !== authorHandle) {
    return {
      status: "rejected",
      reason: `This post is from @${authorHandle}, but your registered creator handle is @${creatorHandle}.`,
    };
  }
  if (aiAvailable && ai) {
    if (ai.tagged === false && confidence >= 0.75) {
      return { status: "rejected", reason: ai.reason || `The post doesn't tag ${CREATOR_MENTION}.` };
    }
    if (ai.relevant === false && !BRAND_TAG_RE.test(text) && confidence >= 0.75) {
      return { status: "rejected", reason: ai.reason || "The post doesn't appear to be related to DB Cinema Rentals." };
    }
    if (ai.matchesCreator === false && creatorHandle && confidence >= 0.75) {
      return { status: "rejected", reason: ai.reason || "The post doesn't match your registered creator handle." };
    }
    if (ai.credible === false && confidence >= 0.75) {
      return { status: "rejected", reason: ai.reason || "The post evidence could not be verified." };
    }
  }

  const hasContentEvidence = !!text.trim() || input.hasScreenshot === true;
  if (!hasContentEvidence && input.urlFetchable === false) {
    return { status: "pending_admin", reason: "We couldn't fetch this post and no screenshot was supplied." };
  }
  if (input.url && input.urlFetchable === false && input.hasScreenshot !== true) {
    return { status: "pending_admin", reason: "We couldn't fetch this post link and no screenshot was supplied." };
  }
  if (input.hasScreenshot === true && !aiAvailable) {
    return { status: "pending_admin", reason: "Screenshot verification is temporarily unavailable; an admin will review it." };
  }

  const brandFromText = BRAND_TAG_RE.test(text);
  const brandFromAi = ai?.tagged === true || ai?.relevant === true;
  if (!brandFromText) {
    if (aiAvailable && ai && (ai.tagged === false || ai.relevant === false || ai.tagged === true || ai.relevant === true)) {
      if (brandFromAi && confidence >= 0.7 && ai.tagged !== false && ai.relevant !== false) {
        return { status: "approved", reason: "Verified by post evidence." };
      }
    }
    if (text.trim() || input.hasScreenshot === true) {
      return {
        status: "rejected",
        reason: `Your post must tag ${CREATOR_MENTION} or mention DB Cinema Rentals.`,
      };
    }
    return { status: "pending_admin", reason: "Not enough evidence to verify this post automatically." };
  }

  if (aiAvailable && ai) {
    if (ai.confidence != null && ai.confidence < 0.6) {
      return { status: "pending_admin", reason: ai.reason || "AI verification was borderline; an admin will review it." };
    }
    if (ai.relevant === false && confidence >= 0.75) {
      return { status: "rejected", reason: ai.reason || "The post doesn't appear to be related to DB Cinema Rentals." };
    }
    if (ai.tagged === false && confidence >= 0.75) {
      return { status: "rejected", reason: ai.reason || `The post doesn't tag ${CREATOR_MENTION}.` };
    }
  }
  if (!aiAvailable && input.hasScreenshot !== true && input.urlFetchable === false) {
    return { status: "pending_admin", reason: "Post could not be fetched for verification." };
  }
  return { status: "approved", reason: "Tag and brand mention verified." };
}
