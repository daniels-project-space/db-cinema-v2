type RentalProductListing = {
  slug: string;
  title: string;
  category: string;
  description?: string | null;
  knowledge?: { summary?: string | null } | null;
  gallery?: string[] | null;
  heroImage?: string | null;
  pricing?: { daily?: number | null } | null;
  bookable: boolean;
};

export function rentalProductJsonLd(listing: RentalProductListing, siteUrl: string) {
  const base = siteUrl.replace(/\/$/, "");
  const url = `${base}/gear/${listing.slug}`;
  const daily = listing.pricing?.daily;
  const hasDailyRate = typeof daily === "number" && Number.isFinite(daily) && daily > 0;
  const titleWithoutQuantity = listing.title.trim().replace(/^\d+\s*[x×]\s*/i, "");
  const brandName = [
    "Sony", "Canon", "Nikon", "Panasonic", "Blackmagic", "RED", "ARRI", "DJI", "Sigma", "Zeiss",
    "Aputure", "Nanlite", "Amaran", "Godox", "Sennheiser", "Rode", "Shure", "SmallHD",
    "Atomos", "Tilta", "Manfrotto", "Sachtler", "Tiffen", "Hollyland", "Tentacle",
  ].find((brand) => new RegExp(`^${brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(titleWithoutQuantity));
  const images = listing.gallery?.length ? listing.gallery : listing.heroImage ? [listing.heroImage] : [];
  const description = listing.description || listing.knowledge?.summary ||
    `Professional ${listing.category.toLowerCase()} for hire in London. Pick your dates and the longer you rent, the better the per-day rate. Delivered across London or collect central.`;

  const product = {
    "@type": "Product",
    name: listing.title,
    category: listing.category,
    description,
    ...(brandName ? { brand: { "@type": "Brand", name: brandName } } : {}),
    // The catalogue slug is the stable merchant-side identifier for this
    // rental listing. Manufacturer GTIN/MPN values are not stored, so never
    // synthesize global identifiers from a title or a third-party product id.
    sku: listing.slug,
    ...(images.length ? { image: images } : {}),
    ...(listing.bookable && hasDailyRate ? {
      offers: {
        "@type": "Offer",
        priceCurrency: "GBP",
        price: daily,
        // Rental stock is finite and date-dependent; this means inventory is
        // limited, not that every requested date is currently available.
        availability: "https://schema.org/LimitedAvailability",
        businessFunction: "http://purl.org/goodrelations/v1#LeaseOut",
        seller: { "@id": `${base}/#organization` },
        priceSpecification: { "@type": "UnitPriceSpecification", price: daily, priceCurrency: "GBP", unitCode: "DAY" },
        url,
      },
    } : {}),
  };

  return {
    "@context": "https://schema.org",
    "@graph": [
      product,
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: base },
          { "@type": "ListItem", position: 2, name: "Gear", item: `${base}/gear` },
          { "@type": "ListItem", position: 3, name: listing.title, item: url },
        ],
      },
    ],
  };
}
