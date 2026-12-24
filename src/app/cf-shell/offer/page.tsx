import type { Metadata } from "next";
import { MarketingOfferShell } from "@/components/marketing/MarketingOfferShell";

export const dynamic = "force-static";
export const metadata: Metadata = { title: "Rental offer", robots: { index: false, follow: false } };

export default function Page() {
  return <MarketingOfferShell />;
}
