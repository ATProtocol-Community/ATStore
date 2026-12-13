import type { SQL } from "drizzle-orm";

import * as schema from "#/db/schema";
import { and, eq, like, or, sql } from "drizzle-orm";

/**
 * `store_listings` rows a review / favorite `subject` AT URI resolves to: the listing's own record
 * (`fyi.atstore.listing.detail` or, for game-only rows, `games.atmosphere.define`), its
 * `community.lexicon.app.*` record, any record it was
 * claimed or transferred from, or — for games — the linked define record and any define record it
 * superseded.
 */
export function storeListingMatchesSubject(subject: string): SQL {
  const t = schema.storeListings;
  return sql`(${eq(t.atUri, subject)} OR ${eq(t.communityAtUri, subject)} OR ${eq(t.migratedFromAtUri, subject)} OR ${subject} = ANY(${t.priorAtUris}) OR ${eq(t.gameDefineAtUri, subject)} OR ${subject} = ANY(${t.gameDefinePriorAtUris}))`;
}

/**
 * Listings that belong to `did`: it is the product account, or it published the community app
 * record the listing is built from (an entry about an app needn't name its product account).
 */
export function storeListingBelongsTo(
  t: typeof schema.storeListings,
  did: string,
): SQL {
  return or(
    eq(t.productAccountDid, did),
    and(
      eq(t.repoDid, did),
      like(t.atUri, `at://${did}/community.lexicon.app.%`),
    ),
  ) as SQL;
}

/**
 * `prior_at_uris` with the listing's current community record added, so reviews and favorites of
 * that record keep attaching after the listing stops pointing at it.
 */
export function priorAtUrisKeepingCommunityUri(
  t: typeof schema.storeListings,
  base: SQL | typeof schema.storeListings.priorAtUris = t.priorAtUris,
): SQL<Array<string>> {
  return sql<
    Array<string>
  >`CASE WHEN ${t.communityAtUri} IS NULL THEN ${base} ELSE array_append(array_remove(${base}, ${t.communityAtUri}), ${t.communityAtUri}) END`;
}
