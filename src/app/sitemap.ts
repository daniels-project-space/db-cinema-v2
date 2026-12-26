import type {MetadataRoute} from "next";
import {GUIDES} from "@/lib/guides";
import {SITE_URL as BASE} from "@/lib/site";
import {HIRE_CATEGORIES} from "@/lib/hireCategories";
import {discoveryListings} from "@/lib/discovery";
import {sitemapXmlUrl} from "@/lib/sitemapXml";
export const dynamic = "force-static";
export default async function sitemap():Promise<MetadataRoute.Sitemap>{
 if(process.env.NEXT_PUBLIC_SITE_LIVE!=="true")return [];
 const statics=["","/gear","/rental-stories","/membership","/guides","/faq","/how-it-works","/about","/contact","/film-fund","/join","/creators","/assemble","/hire/sony-fx3-hire-london"].map(path=>({url:`${BASE}${path}`}));
 const guides=GUIDES.map(g=>({url:`${BASE}/guides/${g.slug}`}));
 const rows=await discoveryListings();
 const categories=HIRE_CATEGORIES.filter(c=>rows.some(r=>r.category===c.category)).map(c=>({url:`${BASE}/hire/${c.slug}`}));
 // Catalogue discovery exposes copy-review/creation time, not the last material
 // change to the full public listing (for example, price). Omit lastmod until
 // a reliable page-wide modification timestamp is available.
 return [...statics,...guides,...categories,...rows.map(r=>({url:`${BASE}/gear/${r.slug}`,...(r.image?{images:[sitemapXmlUrl(r.image)]}:{})}))];
}
