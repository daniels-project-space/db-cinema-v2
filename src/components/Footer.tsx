import { REVIEW_PRIZE_GBP } from "../../shared/reviewPrize";
import Link from "next/link";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@cvx/_generated/api";
import { Marquee } from "@/components/Marquee";
import { GafferCall } from "@/components/GafferCall";
import {HIRE_CATEGORIES} from "@/lib/hireCategories";
import { HOURS_LABEL } from "@/lib/site";
import { HolidayHoursNote } from "@/components/HolidayHours";
import { EmailLink } from "@/components/EmailLink";
import { CookieSettingsButton } from "@/components/CookieConsent";

export async function Footer() {
  let cfg: any = {};
  try {
    const c = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
    cfg = await c.query(api.settings.get, {});
  } catch {}

  return (
    <footer className="section-glass mt-24 border-t border-white/5">
      <Marquee
        items={["CAMERAS", "LENSES", "LIGHTING", "AUDIO", "DRONES", "STABILISERS", "MONITORS", "PACKAGES"]}
        speed={42}
        className="border-b border-white/5 py-4"
        itemClassName="font-mono text-[11px] tracking-[0.3em] text-white/25"
      />

      <div className="mx-auto grid max-w-7xl gap-10 px-6 py-14 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <div className="font-poster text-4xl uppercase leading-none sm:text-5xl">
            <span className="text-white">DB</span> <span className="gradient-text sheen">Cinema</span>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
            <span className="hud-label !text-white/45">Booking online now</span>
          </div>
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-white/35">
            Professional cinema gear for hire in London. Cameras, lenses, lighting,
            audio and drones — daily rates, delivered.
          </p>
          {/* NAP — consistent name/address/phone for local SEO */}
          <address className="mt-4 not-italic font-mono text-[11px] leading-relaxed text-white/30">
            <div className="text-white/45">Db Cinema Rentals</div>
            <div>London, United Kingdom</div>
            {cfg.businessPhone && (
              <div>
                <a href={`tel:${String(cfg.businessPhone).replace(/\s/g, "")}`} className="transition-colors hover:text-white">
                  {cfg.businessPhone}
                </a>
              </div>
            )}
            <div>
              <EmailLink className="transition-colors hover:text-white" />
            </div>
            <div>Open {cfg.openingHours ?? HOURS_LABEL}</div>
            <HolidayHoursNote className="mt-1" />
          </address>
          <div className="mt-5">
            <GafferCall label="Talk to Gaffer" />
            <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.14em] text-white/30">Live voice assistant · bookings &amp; gear help</p>
          </div>
        </div>

        <FooterCol
          title="Rent"
          links={[
            ["/gear", "All gear"],
            ...HIRE_CATEGORIES.map(c=>[`/hire/${c.slug}`,`${c.name} London`] as [string,string]),
            ["/membership", "Membership"],
            ["/#reviews", "Reviews"],
            ["/cart", "Your kit"],
          ]}
        />
        <FooterCol
          title="Learn"
          links={[
            ["/guides", "Guides"],
            ["/faq", "FAQ"],
            ["/how-it-works", "How it works"],
            ["/rental-stories", `£${REVIEW_PRIZE_GBP} set-story prize`],
            ["/about", "About us"],
            ["/contact", "Contact us"],
          ]}
        />
        <FooterCol
          title="Legal"
          links={[
            ["/legal/rental-terms", "Rental terms"],
            ["/legal/cancellation", "Cancellation"],
            ["/legal/terms", "Terms & conditions"],
            ["/legal/website-use", "Website use & AI"],
            ["/legal/privacy", "Privacy policy"],
          ]}
        />
      </div>

      <div className="mx-auto flex max-w-7xl flex-col gap-5 border-t border-white/10 px-6 py-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-3xl font-mono text-xs leading-relaxed text-white/60">
          <p>© {new Date().getFullYear()} DB Cinema Rentals. All rights reserved.</p>
          <p className="mt-2">Website content, imagery, branding and original design may not be copied or used to train AI or recreate this website without prior written permission. <Link href="/legal/website-use" className="text-white/80 underline underline-offset-2 hover:text-white">Website use &amp; AI</Link></p>
        </div>
        <span className="flex shrink-0 items-center gap-4 font-mono text-xs text-white/60">
          <span className="hidden sm:inline">51.5072°N 0.1276°W</span>
          <CookieSettingsButton className="transition-colors hover:text-white/50" />
          <Link href="/admin" className="inline-flex min-h-11 items-center rounded-lg border border-white/15 px-4 text-white/80 transition-colors hover:border-white/35 hover:text-white">
            Owner login
          </Link>
        </span>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <div className="hud-label mb-4 !text-accent-400/90">{title}</div>
      <ul className="flex flex-col gap-2.5 text-sm text-white/50">
        {links.map(([href, label]) => (
          <li key={href}>
            <Link href={href} className="arrow-link transition-colors hover:text-white">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
