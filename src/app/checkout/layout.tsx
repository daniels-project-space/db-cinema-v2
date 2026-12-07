import type { Metadata } from "next";
import { DeliveryAddressLookupProvider } from "@/components/checkout/DeliveryAddressLookup";

export const metadata: Metadata = {
  robots: { index: false, follow: false, noarchive: true },
};

export default function CheckoutLayout({ children }: { children: React.ReactNode }) {
  const addressLookupEnabled = Boolean(process.env.DBC_OS_PLACES_API_KEY?.trim() || process.env.DBC_ADDRESSCONNECT_API_KEY?.trim());
  return <DeliveryAddressLookupProvider enabled={addressLookupEnabled}>{children}</DeliveryAddressLookupProvider>;
}
