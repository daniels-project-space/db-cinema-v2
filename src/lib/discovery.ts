import "server-only";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { api } from "@cvx/_generated/api";
import { publicContentQuery } from "@/lib/publicContentClient";
import { displayListingTitle } from "../../shared/verifiedRentalCopy";

export type DiscoveryListing={slug:string;title:string;category:string;image:string|null;lastModified:number};
export type DiscoveryOffer={slug:string;title:string;category:string;image:string|null;daily:number|null;minimumRentalDays:number;included?:string[];needsConfirmation?:boolean;optionalAvailable?:boolean;lensMount?:string|null};
// One shared, cached index supports categories, catalogue links and the sitemap.
// The live rental calendar remains authoritative for any selected dates.
const cachedDiscoveryListings=unstable_cache(async(_revision:string):Promise<DiscoveryListing[]>=>{
 const rows:DiscoveryListing[]=[];let cursor:string|null=null;
 for(let pageNumber=0;pageNumber<100;pageNumber++){
  const result:{page:DiscoveryListing[];isDone:boolean;continueCursor:string}=await publicContentQuery(api.catalog.discovery,{paginationOpts:{numItems:200,cursor}});
  rows.push(...result.page);
  if(result.isDone)return rows;
  cursor=result.continueCursor;
 }
 throw Error("Catalogue discovery exceeded its bounded pagination budget");
},["public-catalogue-discovery-v2",process.env.NEXT_PUBLIC_CONVEX_URL!],{revalidate:3600,tags:["catalogue-discovery"]});
export const publicCatalogRevision=cache(()=>publicContentQuery(api.catalog.publicRevision,{}));
export const discoveryListings=cache(async():Promise<DiscoveryListing[]>=>{
 const rows=await cachedDiscoveryListings(await publicCatalogRevision());
 return rows.map(row=>({...row,title:displayListingTitle(row.title)}));
});

// Deduplicate metadata + page reads within one server render.
export const publicListing=cache((slug:string)=>publicContentQuery(api.catalog.getListingBySlug,{slug}));
export const discoveryOffers=cache((slugs:string[]):Promise<DiscoveryOffer[]>=>publicContentQuery(api.catalog.discoveryOffers,{slugs}));
export const discoveryCameraPage=cache((after?:string)=>publicContentQuery(api.catalog.discoveryCameraPage,{...(after?{after}:{})}));
