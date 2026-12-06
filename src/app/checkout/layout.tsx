import type { Metadata } from "next";
import { DeliveryAddressLookupProvider } from "@/components/checkout/DeliveryAddressLookup";

export const metadata: Metadata = {
  robots: { index: false, follow: false, noarchive: true },
};

export default function CheckoutLayout({ children }: { children: React.ReactNode }) {
  return <DeliveryAddressLookupProvider enabled={!!process.env.DBC_OS_PLACES_API_KEY?.trim()}>{children}</DeliveryAddressLookupProvider>;
}
