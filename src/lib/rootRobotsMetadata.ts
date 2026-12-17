import type { Metadata } from "next";

/**
 * Keep the preview-wide noindex gate, but leave live pages at the robots default.
 * Next injects its own noindex directive for notFound() responses; emitting a
 * root-level index directive alongside it creates conflicting robots tags.
 */
export function rootRobotsMetadata(isLive: boolean): Pick<Metadata, "robots"> {
  return isLive ? {} : { robots: { index: false, follow: false } };
}
