import Link from "next/link";
import type { ReactNode } from "react";
import type { DiscoveryOffer } from "@/lib/discovery";
import { formatRate } from "@/lib/pricing";
import { HIRE_CATEGORIES } from "@/lib/hireCategories";
import { publicMarketingListingTitle } from "@/lib/publicMarketingListingTitle";
import { HirePriceRetry } from "./HirePriceRetry";
import { deriveItemType, deriveSpecs } from "../../convex/lib/taxonomy";
import type { CameraHireSpotlightItem } from "../../shared/homeFeaturedListings";
import styles from "./CameraHirePage.module.css";

type Props = {
  description: string;
  tips: readonly string[];
  guide: string;
  rows: { slug: string; title: string }[];
  offers: DiscoveryOffer[];
  priceRetryHref?: string;
  cinemaCollection?: ReactNode;
  nextAfter?: string | null;
  atEnd?: boolean;
};

function Aperture() {
  return <svg className={styles.aperture} viewBox="0 0 200 200" fill="none" aria-hidden="true">
    <circle cx="100" cy="100" r="88" /><circle cx="100" cy="100" r="70" />
    <path d="M100 30 121 64 157 66M160.6 65 141.6 100.7 158 133M160.6 135 120.6 136.7 101 167M100 170 79 136 43 134M39.4 135 58.4 99.3 42 67M39.4 65 79.4 63.3 99 33" />
    <path d="M121 64 141.6 100.7 120.6 136.7 79 136 58.4 99.3 79.4 63.3Z" className={styles.crosshair} />
  </svg>;
}

export function CinemaCollection({ items }: { items: CameraHireSpotlightItem[] }) {
  if (!items.length) return null;
  return <section className={styles.offers} aria-labelledby="cinema-collection">
    <div className={styles.sectionHeading}><h2 id="cinema-collection">Cinema collection</h2></div>
    <ul className={`${styles.offerGrid} ${styles.cinemaGrid}`}>{items.map(({ name, label, photo, slug, bookable }) => <li key={slug}>
      <Link href={`/gear/${slug}`} className={`${styles.offerCard} ${styles.cinemaCard}`}>
        <div className={styles.cardImage}><img src={photo} alt="" loading="lazy" decoding="async" /></div>
        <div className={styles.cinemaCardCopy}>
          <p>{label}</p>
          <h3>{name}</h3>
          <span>{bookable ? "View kit & dates" : "View listing"} <span className={styles.cardArrow} aria-hidden="true">↗︎</span></span>
        </div>
      </Link>
    </li>)}</ul>
  </section>;
}

export function CameraHirePage({ description, tips, guide, rows, offers, priceRetryHref, cinemaCollection, nextAfter, atEnd }: Props) {
  const cameraTitle = (title: string) => publicMarketingListingTitle(title, "Camera kit");
  // Keep the full catalogue title for search and detail pages; use the clean
  // public marketing name for camera classification and compact card copy.
  const cameras = offers.flatMap(offer => {
    const listingName = cameraTitle(offer.title);
    if (deriveItemType(listingName) !== "camera-body") return [];
    return [{ offer, actionCamera: deriveSpecs(listingName, "camera-body").batteryType === "action" }];
  });
  cameras.sort((a, b) => Number(!!b.offer.image) - Number(!!a.offer.image) || Number(a.actionCamera) - Number(b.actionCamera));
  const featured = cameras.slice(0, 6).map(({ offer }) => offer);
  const sparseGridClass = featured.length === 1 ? styles.offerGridOne : featured.length === 2 ? styles.offerGridTwo : "";
  const hero = featured[0]?.image ? featured[0] : undefined;
  const heroArt = <>
    <div className={styles.artGrid} aria-hidden="true" />
    {hero?.image && <img className={styles.heroImage} src={hero.image} alt="" fetchPriority="high" />}
    {hero?.image && <div className={styles.heroViewfinder} aria-hidden="true">
      <i /><i /><i /><i />
    </div>}
    <div className={styles.orbit} aria-hidden="true"><Aperture /></div>
  </>;
  return <main className={styles.page}>
    <div className={styles.shell}>
      <nav className={styles.breadcrumb} aria-label="Breadcrumb"><Link href="/">Home</Link><span aria-hidden="true">/</span><Link href="/gear">Gear</Link><span aria-hidden="true">/</span><span aria-current="page">Camera hire</span></nav>
      <header className={styles.hero}>
        <div className={styles.heroCopy}>
          <div className={styles.eyebrow}><span /> LONDON EQUIPMENT RENTAL</div>
          <h1>Camera hire <em>London.</em></h1>
          <p>{description}</p>
          <div className={styles.actions}><Link className={styles.primary} href="/gear?cat=Cameras">Browse camera kits <span aria-hidden="true">↗︎</span></Link><Link className={styles.secondary} href="/contact">Ask us <span aria-hidden="true">↗︎</span></Link></div>
        </div>
        {hero ? <Link className={`${styles.art} ${styles.artWithImage} ${styles.heroKit}`} href={`/gear/${hero.slug}`} aria-label={`View ${cameraTitle(hero.title)} and check dates`}>
          {heroArt}
          <div className={styles.heroKitCaption}>
            <div className={styles.heroKitName}><span>{hero.daily !== null ? `From £${formatRate(hero.daily)}/day` : "Featured camera"}</span><strong>{cameraTitle(hero.title)}</strong></div>
            <span className={styles.heroKitArrow} aria-hidden="true">↗︎</span>
          </div>
        </Link> : <div className={styles.art} aria-hidden="true">{heroArt}</div>}
      </header>
      {cinemaCollection}
      <section className={styles.offers} aria-labelledby="camera-options">
        <div className={styles.sectionHeading}><div><span className={styles.kicker}>CAMERA DEPARTMENT{!priceRetryHref && ` · ${featured.length} FEATURED`}</span><h2 id="camera-options">Camera kits</h2></div><Link href="/gear?cat=Cameras">View all cameras <span aria-hidden="true">↗︎</span></Link></div>
        {priceRetryHref ? <HirePriceRetry href={priceRetryHref} /> : featured.length ? <ul className={`${styles.offerGrid}${sparseGridClass ? ` ${sparseGridClass}` : ""}`} aria-label="Featured camera kits">{featured.map(offer => <li key={offer.slug}><Link href={`/gear/${offer.slug}`} className={`${styles.offerCard}${offer.image ? "" : ` ${styles.noImage}`}`}>
          {offer.image ? <div className={styles.cardImage}><img src={offer.image} alt="" loading="lazy" /></div> : <div className={`${styles.cardImage} ${styles.cardFallback}`} aria-hidden="true"><Aperture /><span>CAMERA KIT</span></div>}
          <h3 title={cameraTitle(offer.title)}>{cameraTitle(offer.title)}</h3><div className={styles.cardBottom}><span>{offer.daily !== null ? <>From <strong>£{formatRate(offer.daily)}</strong> / day{offer.minimumRentalDays > 1 ? ` · ${offer.minimumRentalDays}-day minimum` : ""}</> : "See rental price"}</span><span>View kit <span className={styles.cardArrow} aria-hidden="true">↗︎</span></span></div>
        </Link></li>)}</ul> : <p className={styles.empty}>Browse the <Link href="/gear?cat=Cameras">full camera collection</Link> for more options.</p>}
      </section>
      <section className={styles.guide} aria-labelledby="before-you-book"><div><span className={styles.kicker}>BEFORE YOU BOOK</span><h2 id="before-you-book">Choose the<br/><em>right kit.</em></h2><Link href={`/guides/${guide}`}>Read the camera guide ↗︎</Link></div><ol>{tips.map((tip, index) => <li key={tip}><span>{String(index + 1).padStart(2, "0")}</span><p>{tip}</p><span aria-hidden="true">✳</span></li>)}</ol></section>
      {atEnd ? <div className={styles.directoryEnd}><p>There are no more cameras on this page.</p><Link href="/hire/camera-hire-london">Back to the first page ↗︎</Link></div> : !rows.length && nextAfter ? <div className={styles.directoryEnd}><Link href={`/hire/camera-hire-london?after=${encodeURIComponent(nextAfter)}`}>Continue to more cameras →</Link></div> : <details className={styles.directory}><summary><span><small>THE FULL COLLECTION</small><strong>Explore camera listings</strong></span><span aria-hidden="true">+</span></summary><ul>{rows.map(row => <li key={row.slug}><Link href={`/gear/${row.slug}`}>{cameraTitle(row.title)} <span aria-hidden="true">↗︎</span></Link></li>)}</ul>{nextAfter && <Link className={styles.nextPage} href={`/hire/camera-hire-london?after=${encodeURIComponent(nextAfter)}`}>Next camera listings →</Link>}</details>}
      <nav aria-label="More hire information" className={styles.more}><Link href="/how-it-works">Collection &amp; delivery ↗︎</Link><Link href="/faq">Rental questions ↗︎</Link></nav>
      <nav aria-label="Other hire departments" className={styles.departments}>{HIRE_CATEGORIES.filter(category => category.category !== "Cameras").map(category => <Link key={category.slug} href={`/hire/${category.slug}`}>{category.name} ↗︎</Link>)}</nav>
    </div>
  </main>;
}
