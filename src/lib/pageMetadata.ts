import type {Metadata} from 'next';
import {SITE_URL} from './site';
export const DEFAULT_OG_IMAGE={url:'/db-cinema-cover.png',width:1200,height:675,alt:'DB Cinema Rentals film equipment hire in London'};
export function publicPageMetadata(path:string,title:string,description:string):Metadata{
 return {title,description,alternates:{canonical:path},openGraph:{title:`${title} | DB Cinema Rentals`,description,url:`${SITE_URL}${path}`,images:[DEFAULT_OG_IMAGE]},twitter:{card:'summary_large_image',title,description,images:[DEFAULT_OG_IMAGE.url]}};
}
