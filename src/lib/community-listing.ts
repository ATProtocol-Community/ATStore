/**
 * Listings built from an app's own `community.lexicon.app.*` record, with no AT Store record. They
 * are edited wherever that record was published, so they can't be edited, claimed or moved here.
 */
export function isCommunityOnlyListing(listing: {
  atUri: string | null;
}): boolean {
  return listing.atUri?.includes("/community.lexicon.app.") ?? false;
}
