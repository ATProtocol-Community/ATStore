/**
 * Decides which of the store's listings get community records, and which of the records it already
 * published have to go. Kept free of I/O so the rule that matters — never publish for an owner who
 * moved their listing — can be tested. See `docs/community-lexicon-plan.md`.
 */

/** A listing the database says the store hosts. */
export type StoreHostedListing = {
  slug: string;
  atUri: string;
  externalUrl: string | null;
  productAccountDid: string | null;
};

/** A public `fyi.atstore.listing.detail` in any account but the store's. */
export type OtherAccountListing = {
  uri: string;
  did: string;
  slug: string | null;
  externalUrl: string | null;
  migratedFromAtUri: string | null;
};

export type BackfillDecision =
  | { action: "publish" }
  /** Its owner moved it to their own account. */
  | { action: "moved"; to: string }
  /** Could be someone's copy of this listing. Anyone can list any URL, so a person decides. */
  | { action: "review"; reason: string };

/** A URL reduced to what identifies an app, so `https://www.x.com/` and `http://x.com` match. */
export function comparableUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    return `${host}${parsed.pathname.replace(/\/+$/, "")}${parsed.search}`;
  } catch {
    return null;
  }
}

export function decideBackfill(
  listing: StoreHostedListing,
  others: ReadonlyArray<OtherAccountListing>,
  /** Accounts whose records couldn't be read, so we can't tell whether they moved it. */
  unreadableDids: ReadonlySet<string>,
): BackfillDecision {
  const moved = others.find((o) => o.migratedFromAtUri === listing.atUri);
  if (moved) return { action: "moved", to: moved.uri };

  const url = comparableUrl(listing.externalUrl);
  const match = others.find(
    (o) =>
      o.slug === listing.slug ||
      (url !== null && comparableUrl(o.externalUrl) === url),
  );
  if (match) {
    const shared = match.slug === listing.slug ? "slug" : "website";
    return { action: "review", reason: `${match.uri} has the same ${shared}` };
  }
  if (
    listing.productAccountDid &&
    unreadableDids.has(listing.productAccountDid)
  ) {
    return {
      action: "review",
      reason: `couldn't read the records of its account ${listing.productAccountDid}`,
    };
  }
  return { action: "publish" };
}

/** The database's listing that a record in the store's account belongs, or belonged, to. */
export type ListingForStoreEntry = {
  slug: string;
  repoDid: string | null;
  verificationStatus: string;
};

export type CleanupDecision =
  | { action: "keep" }
  | { action: "delete"; reason: string }
  | { action: "review"; reason: string };

/**
 * Whether the store should still publish a community record. Only a verified move in the database
 * deletes one: anyone can publish a record that says it migrated from ours.
 */
export function decideCleanup(
  storeDid: string,
  detailUri: string,
  listing: ListingForStoreEntry | null,
  others: ReadonlyArray<OtherAccountListing>,
): CleanupDecision {
  if (!listing) {
    return { action: "review", reason: "no listing uses it" };
  }
  if (listing.repoDid !== storeDid) {
    return listing.verificationStatus === "verified"
      ? { action: "delete", reason: `${listing.slug} is at ${listing.repoDid}` }
      : {
          action: "review",
          reason: `${listing.slug} is at ${listing.repoDid}, not yet approved`,
        };
  }
  const moved = others.find((o) => o.migratedFromAtUri === detailUri);
  return moved
    ? { action: "review", reason: `${moved.uri} says it migrated from it` }
    : { action: "keep" };
}
