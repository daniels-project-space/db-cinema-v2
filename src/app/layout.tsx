import { GuestChatAutoConvert } from "@/components/account/GuestChatHandoff";
import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { siteFontClassName, siteFontPreloads } from "@/lib/siteFonts";
import "./fonts.css";
import "./globals.css";
import { ConvexClientProvider } from "@/components/ConvexClientProvider";
import { CartProvider } from "@/components/cart/CartProvider";
import { CartDrawer } from "@/components/cart/CartDrawer";
import { CartToast } from "@/components/cart/CartToast";
import { AccountProvider } from "@/components/account/AccountProvider";
import { GafferSessionProvider } from "@/components/gaffer/GafferSession";
import { GafferFocusProvider } from "@/components/gaffer/GafferFocus";
import { MicPermission } from "@/components/gaffer/MicPermission";
import { GafferDock } from "@/components/gaffer/GafferDock";
import { Footer } from "@/components/Footer";
import { AmbientBackground } from "@/components/AmbientBackground";
import { CursorGlow } from "@/components/CursorGlow";
import { SpotlightEffect } from "@/components/SpotlightEffect";
import { ScrollProgress } from "@/components/ScrollProgress";
import { AnalyticsTracker } from "@/components/AnalyticsTracker";
import { GoogleAnalytics } from "@/components/GoogleAnalytics";
import { CookieConsent } from "@/components/CookieConsent";
import { BotBubble } from "@/components/BotBubble";
import { WidgetErrorBoundary } from "@/components/WidgetErrorBoundary";
import { ClientErrorReporter } from "@/components/ClientErrorReporter";
import { FormSevenPrewarm } from "@/components/FormSevenPrewarm";
import { HomeApertureTransitionProvider } from "@/components/HomeApertureTransition";
import { CONTACT_EMAIL, SITE_URL } from "@/lib/site";
import { rootRobotsMetadata } from "@/lib/rootRobotsMetadata";
import { HolidayHoursBanner } from "@/components/HolidayHours";

// Flip NEXT_PUBLIC_SITE_LIVE=true on Vercel at launch → site becomes indexable.
const LIVE = process.env.NEXT_PUBLIC_SITE_LIVE === "true";

export const viewport: Viewport = {
  themeColor: "#0a0a0b",
};

// Site-wide structured data: Organization (brand/logo) + WebSite with a SearchAction so Google
// can surface a sitelinks search box that points straight at the gear catalogue.
const orgJsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: "Db Cinema Rentals",
      url: SITE_URL,
      logo: `${SITE_URL}/db-cinema-logo-512.png`,
      description: "Pro film & cinema gear rental, delivered across London.",
      areaServed: "London, United Kingdom",
      email: CONTACT_EMAIL,
      sameAs: ["https://hygglo.com/uk/users/dbcinemarentals"],
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: "Db Cinema Rentals",
      publisher: { "@id": `${SITE_URL}/#organization` },
      potentialAction: {
        "@type": "SearchAction",
        target: { "@type": "EntryPoint", urlTemplate: `${SITE_URL}/gear?search={search_term_string}` },
        "query-input": "required name=search_term_string",
      },
    },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Camera Hire London | DB Cinema Rentals",
    template: "%s | Db Cinema Rentals",
  },
  description:
    "Hire cinema cameras, lenses, lighting and sound in London. See daily and weekly rates, check your dates and book online with collection or local delivery.",
  keywords: [
    "camera hire London",
    "camera rental London",
    "cinema camera hire London",
    "film equipment hire London",
    "video camera hire London",
    "lens hire London",
    "lighting hire London",
    "drone hire London",
    "audio equipment hire London",
    "Sony FX hire London",
    "RED camera hire London",
    "ARRI camera hire London",
    "Blackmagic camera hire London",
    "production equipment hire London",
    "camera equipment hire near me",
  ],
  applicationName: "Db Cinema Rentals",
  icons: {
    icon: { url: "/db-cinema-aperture-blue.png", type: "image/png", sizes: "512x512" },
    apple: "/db-cinema-aperture-blue.png",
  },
  openGraph: {
    type: "website",
    siteName: "Db Cinema Rentals",
    title: "Camera Hire London — Pro Cinema Cameras, Lenses, Lighting & Drones",
    description:
      "Camera and lens hire across London. Compare the included kit, check your dates and book online for collection or local delivery.",
    locale: "en_GB",
    url: SITE_URL,
  },
  twitter: {
    card: "summary_large_image",
    title: "Camera Hire London — Db Cinema Rentals",
    description: "Cinema camera, lens, lighting & drone hire across London. Daily rates, delivered.",
  },
  ...rootRobotsMetadata(LIVE),
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={siteFontClassName}
    >
      <head>
        {siteFontPreloads.map((href) => (
          <link key={href} rel="preload" href={href} as="font" type="font/woff2" crossOrigin="anonymous" />
        ))}
      </head>
      <body className="font-sans antialiased bg-charcoal-950 text-white/90">
        <a href="#main-content" className="skip-link">Skip to content</a>
        <ClientErrorReporter />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(orgJsonLd) }} />
        {/* apply the saved accent before first paint (no flash) */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var a=localStorage.getItem("dbc-accent");if(a)document.documentElement.dataset.accent=a}catch(e){}`,
          }}
        />
        <AmbientBackground />
        <CursorGlow />
        <SpotlightEffect />
        <ScrollProgress />
        <ConvexClientProvider>
          <AnalyticsTracker />
          <GoogleAnalytics />
          <AccountProvider>
            <CartProvider>
              {/* Outside the session provider on purpose: gear tiles subscribe
                  to focus, and the session context re-renders every second
                  while a call is running. */}
              <GafferFocusProvider>
                {/* Inside Account + Cart (its tools read both) and outside the
                    page tree, so a call survives Gaffer navigating between pages. */}
                <GafferSessionProvider>
                  <HomeApertureTransitionProvider>
                    <div id="main-content" tabIndex={-1} className="relative z-10">
                      <HolidayHoursBanner />
                      {children}
                      <Suspense fallback={null}><Footer /></Suspense>
                    </div>
                  </HomeApertureTransitionProvider>
                  <CartDrawer />
                  <CartToast />
                  <WidgetErrorBoundary name="BotBubble"><BotBubble /></WidgetErrorBoundary>
                  <GuestChatAutoConvert />
                  <WidgetErrorBoundary name="GafferDock"><GafferDock /></WidgetErrorBoundary>
                  <MicPermission />
                  <FormSevenPrewarm />
                </GafferSessionProvider>
              </GafferFocusProvider>
            </CartProvider>
          </AccountProvider>
          <CookieConsent />
        </ConvexClientProvider>
        <div className="film-grain" aria-hidden />
      </body>
    </html>
  );
}
