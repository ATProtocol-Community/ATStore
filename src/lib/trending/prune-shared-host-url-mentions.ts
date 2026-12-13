import type { Database } from "#/db/index.server";

import * as schema from "#/db/schema";
import {
  buildListingMentionIndex,
  extractUrlsFromText,
  isOnSharedListingHost,
  matchPostToListings,
} from "#/lib/trending/mention-matcher";
import { and, eq, inArray } from "drizzle-orm";

/**
 * Listings whose site is an app store page (Steam, Chrome Web Store, Google Play…) used to
 * match any post linking anywhere on that store. Re-match their stored URL mentions with the
 * current matcher and report (or, with `apply`, delete) the ones that no longer match.
 *
 * Bluesky shortens link text in posts, so the full URL comes from the stored match evidence.
 * Callers recompute trending and refresh page snapshots for listings that changed.
 */
export async function pruneSharedHostUrlMentions(
  db: Database,
  options: { apply: boolean },
) {
  const t = schema.storeListings;
  const m = schema.storeListingMentions;
  const rows = await db
    .select({
      id: t.id,
      name: t.name,
      slug: t.slug,
      sourceUrl: t.sourceUrl,
      externalUrl: t.externalUrl,
      productAccountHandle: t.productAccountHandle,
      categorySlugs: t.categorySlugs,
    })
    .from(t);
  const listings = rows.filter(
    (row) =>
      isOnSharedListingHost(row.sourceUrl) ||
      isOnSharedListingHost(row.externalUrl),
  );

  const results: Array<{
    id: string;
    slug: string;
    name: string;
    kept: number;
    dropped: number;
  }> = [];

  for (const listing of listings) {
    const index = buildListingMentionIndex([listing]);
    const mentions = await db
      .select({
        id: m.id,
        postText: m.postText,
        matchEvidence: m.matchEvidence,
      })
      .from(m)
      .where(and(eq(m.storeListingId, listing.id), eq(m.matchType, "url")));

    const stale: Array<string> = [];
    for (const mention of mentions) {
      const evidence = (mention.matchEvidence ?? {}) as Record<string, unknown>;
      const urls = extractUrlsFromText(mention.postText ?? "");
      if (typeof evidence.url === "string") urls.push(evidence.url);
      if (
        typeof evidence.exactUrl === "string" &&
        !evidence.exactUrl.includes(":")
      )
        urls.push(`https://${evidence.exactUrl}`);
      const still = matchPostToListings({
        index,
        text: mention.postText ?? "",
        urls,
        facetHandles: [],
      }).some((hit) => hit.matchType === "url");
      if (!still) stale.push(mention.id);
    }

    if (options.apply) {
      for (let i = 0; i < stale.length; i += 1000) {
        await db.delete(m).where(inArray(m.id, stale.slice(i, i + 1000)));
      }
    }
    if (mentions.length > 0) {
      results.push({
        id: listing.id,
        slug: listing.slug,
        name: listing.name,
        kept: mentions.length - stale.length,
        dropped: stale.length,
      });
    }
  }
  return results;
}
