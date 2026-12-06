/** Single source of truth for brand/site facts that used to be scattered
 * as string literals across pages, prompts and metadata. Live business
 * settings (address, phone) still come from Convex `settings`. */
import { BUSINESS_CONTACT_EMAIL } from "../../shared/businessEmail";

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://dbcinemarentals.com";
export const SITE_NAME = "Db Cinema Rentals";
export const AREA = "London, United Kingdom";

/** Public customer contact address. */
export const CONTACT_EMAIL = BUSINESS_CONTACT_EMAIL;

export { HOURS_LABEL, HOURS_SENTENCE, HOURS_WINDOWS, isAllowedReturnTime, RENTAL_TIME_SLOTS as PICKUP_SLOTS } from "../../shared/rentalWindow";

export const BRANDS = [
  "SONY", "CANON", "RED", "BLACKMAGIC", "SIGMA",
  "DZOFILM", "APUTURE", "DJI", "SENNHEISER", "SMALLHD",
];
