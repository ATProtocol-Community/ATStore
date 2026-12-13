import type { StoreListing } from "#/db/schema";
import type { CommunityTarget } from "#/lib/atproto/community-listing-records";
import type {
  FyiAtstoreListingDetail,
  ListingDetailBlobOverrides,
  ListingDetailDbUrls,
  ListingDetailExistingBlobs,
} from "#/lib/atproto/listing-record";

import { Client, ClientResponseError, CredentialManager } from "@atcute/client";
import * as TID from "@atcute/tid";
import {
  blobLikeToBskyCdnUrl,
  getBlobCidString,
} from "#/lib/atproto/blob-cdn-url";
import {
  applyListingWrites,
  collectionForFormat,
  communityAppRecordsEnabled,
  communityTarget,
  communityTargetFromUri,
  currentListingBlobs,
  deleteCommunityRecords,
  prepareCommunityWrites,
  shrinkImage,
  shrinkListingBlobs,
} from "#/lib/atproto/community-listing-records";
import { buildListingDetailRecordWithBlobs } from "#/lib/atproto/listing-record";
import { COLLECTION } from "#/lib/atproto/nsids";
import {
  createListingDetailRecord,
  deleteRecord,
  fetchListingDetailRecord,
  getRepoRecord,
  putListingDetailRecord,
} from "#/lib/atproto/repo-records";
import { isCommunityOnlyListing } from "#/lib/community-listing";

export async function createAtstorePublishClient(): Promise<{
  client: Client;
  repoDid: string;
}> {
  const identifier = process.env.ATSTORE_IDENTIFIER?.trim();
  const password = process.env.ATSTORE_APP_PASSWORD?.trim();
  const service = process.env.ATSTORE_SERVICE?.trim() || "https://bsky.social";
  if (!identifier || !password) {
    throw new Error(
      "Set ATSTORE_IDENTIFIER and ATSTORE_APP_PASSWORD (store account app password) to publish listing records.",
    );
  }
  const manager = new CredentialManager({ service });
  await manager.login({ identifier, password });
  const session = manager.session;
  if (!session?.did) {
    throw new Error("AT Store login failed");
  }
  return { client: new Client({ handler: manager }), repoDid: session.did };
}

let atstoreRepoDidMemo: string | null = null;

/**
 * DID of the AT Store listing publisher (same account as `createAtstorePublishClient`).
 * Set `ATSTORE_REPO_DID` to avoid an extra login when checking claim eligibility.
 */
export async function getAtstoreRepoDid(): Promise<string> {
  const fromEnv = process.env.ATSTORE_REPO_DID?.trim();
  if (fromEnv?.startsWith("did:")) {
    return fromEnv;
  }
  if (atstoreRepoDidMemo) {
    return atstoreRepoDidMemo;
  }
  const { repoDid } = await createAtstorePublishClient();
  atstoreRepoDidMemo = repoDid;
  return repoDid;
}

function mergeListingRow(
  row: StoreListing,
  patch?: Partial<StoreListing>,
): StoreListing {
  if (!patch) return row;
  return { ...row, ...patch };
}

/**
 * Game-only rows mirror a `games.atmosphere.define` record (their `at_uri`); there is no
 * `fyi.atstore.listing.detail` to republish. Edits belong in the developer's define record.
 */
function assertNotGameOnlyListing(row: StoreListing) {
  if (isCommunityOnlyListing(row)) {
    throw new Error(
      "This listing comes from the app's own community.lexicon.app record. Edit it there.",
    );
  }
  if (row.gameDefineAtUri && row.atUri === row.gameDefineAtUri) {
    throw new Error(
      "This game is published from its games.atmosphere.define record (atmosphere.games). Edit it there.",
    );
  }
}

/**
 * Save a listing's `fyi.atstore.listing.detail` and, when `community` is set, its community records
 * in the same commit. Community records never block a save: if they can't be built or written, the
 * listing is saved on its own, as before.
 */
async function saveListingRecords(
  client: Client,
  input: {
    repo: string;
    /** Null for a new listing. */
    rkey: string | null;
    detail: FyiAtstoreListingDetail;
    /** Where the community record goes; "app.entry" uses the listing's own record key. */
    community: CommunityTarget | "app.entry" | null;
  },
): Promise<{
  uri: string;
  detail: FyiAtstoreListingDetail;
  communityAtUri: string | null;
}> {
  const { repo, rkey, community } = input;

  if (community) {
    const listingRkey = rkey ?? TID.now();
    const uri = `at://${repo}/${COLLECTION.listingDetail}/${listingRkey}`;
    try {
      const detail = await shrinkListingBlobs(client, repo, input.detail);
      const prepared = await prepareCommunityWrites(client, {
        repo,
        detail,
        target:
          community === "app.entry"
            ? communityTarget("app.entry", listingRkey)
            : community,
      });
      if (!prepared.ok) throw new Error(prepared.reason);
      const exists =
        rkey !== null &&
        (await fetchListingDetailRecord(client, repo, rkey)) !== null;
      await applyListingWrites(client, repo, [
        {
          action: exists ? "update" : "create",
          collection: COLLECTION.listingDetail,
          rkey: listingRkey,
          value: detail as unknown as Record<string, unknown>,
        },
        ...prepared.writes,
      ]);
      return { uri, detail, communityAtUri: prepared.uri };
    } catch (error) {
      // A listing image the PDS lost: `publishOwnedListingDetail` drops it and retries.
      const missingCid = blobNotFoundCid(error);
      if (missingCid && JSON.stringify(input.detail).includes(missingCid)) {
        throw error;
      }
      console.warn(
        `[community-records] saving ${uri} without its community records:`,
        error,
      );
    }
  }

  const { detail } = input;
  const { uri } =
    rkey === null
      ? await createListingDetailRecord(client, repo, detail)
      : await putListingDetailRecord(client, repo, rkey, detail);
  return { uri, detail, communityAtUri: null };
}

/** Create a new listing's records. `community` is null when the account hasn't allowed it. */
export async function createListingRecords(
  client: Client,
  repo: string,
  detail: FyiAtstoreListingDetail,
  community: CommunityTarget | "app.entry" | null,
): Promise<{ uri: string; communityAtUri: string | null }> {
  const { uri, communityAtUri } = await saveListingRecords(client, {
    repo,
    rkey: null,
    detail,
    community,
  });
  return { uri, communityAtUri };
}

/** Delete a listing's records. The `listing.detail` delete is the one that must succeed. */
export async function deleteListingRecords(
  client: Client,
  repo: string,
  listing: { rkey: string; communityAtUri: string | null },
): Promise<void> {
  await deleteRecord(client, repo, COLLECTION.listingDetail, listing.rkey);
  await deleteCommunityRecords(client, repo, listing.communityAtUri);
}

/**
 * Once an owner's account holds a listing, the store must stop publishing one for it. The store's
 * old `listing.detail` stays, because reviews and favorites point at it.
 */
export async function removeStoreCommunityRecords(
  storeDid: string,
  communityAtUri: string | null,
): Promise<void> {
  if (!communityTargetFromUri(communityAtUri, storeDid)) return;
  try {
    const { client, repoDid } = await createAtstorePublishClient();
    await deleteCommunityRecords(client, repoDid, communityAtUri);
  } catch (error) {
    console.warn(
      `[community-records] could not remove the store's copy ${communityAtUri}; the daily check will retry:`,
      error,
    );
  }
}

/** New uploads must fit the community schema's image limit to be shared by both formats. */
export async function prepareListingImages(
  overrides: ListingDetailBlobOverrides | undefined,
): Promise<ListingDetailBlobOverrides | undefined> {
  if (!overrides || !communityAppRecordsEnabled()) return overrides;
  return {
    ...overrides,
    ...(overrides.icon ? { icon: await shrinkImage(overrides.icon) } : {}),
    ...(overrides.heroImage
      ? { heroImage: await shrinkImage(overrides.heroImage) }
      : {}),
    ...(overrides.screenshots
      ? {
          screenshots: await Promise.all(
            overrides.screenshots.map(shrinkImage),
          ),
        }
      : {}),
  };
}

/**
 * The store may only publish listings it hosts. Publishing one that lives in its owner's account
 * would put a second copy in the store's, and Tap ingest would hand the listing back to the store.
 */
function assertStoreHosted(row: StoreListing, storeDid: string) {
  const repo = row.repoDid?.trim();
  if (repo && repo !== storeDid) {
    throw new Error(
      "This listing lives in its owner's account, so only they can change it.",
    );
  }
}

/**
 * Publish `fyi.atstore.listing.detail` to the store repo. Postgres is updated by Tap ingest, not here.
 *
 * Returns the new record `uri` plus the CDN URLs for the resulting `icon` / `heroImage` blobs so
 * callers that need to update Postgres immediately (without waiting on Tap) can do so.
 */
export async function publishDirectoryListingDetail(
  row: StoreListing,
  patch?: Partial<StoreListing>,
  blobOverrides?: ListingDetailBlobOverrides,
): Promise<{
  uri: string;
  iconUrl: string | null;
  heroImageUrl: string | null;
}> {
  assertNotGameOnlyListing(row);
  const { client, repoDid } = await createAtstorePublishClient();
  assertStoreHosted(row, repoDid);
  const merged = mergeListingRow(row, patch);
  const { record } = await buildListingDetailRecordWithBlobs(
    client,
    merged,
    await prepareListingImages(blobOverrides),
  );
  record.updatedAt = new Date().toISOString();

  const { uri, detail } = await saveListingRecords(client, {
    repo: repoDid,
    rkey: row.rkey && row.atUri ? row.rkey : null,
    detail: record,
    community:
      communityAppRecordsEnabled() && !row.communityRemovedAt
        ? "app.entry"
        : null,
  });
  return {
    uri,
    iconUrl: blobLikeToBskyCdnUrl(detail.icon, repoDid),
    heroImageUrl: blobLikeToBskyCdnUrl(detail.heroImage, repoDid),
  };
}

/**
 * Put `fyi.atstore.listing.detail` on the **owner** repo (after claim). Postgres should be updated
 * by the caller so the site reflects changes without waiting for Tap.
 */
export async function publishOwnedListingDetail(
  client: Client,
  ownerRepoDid: string,
  row: StoreListing,
  patch?: Partial<StoreListing>,
  blobOverrides?: ListingDetailBlobOverrides,
  /** Set when the owner's session may write community records. */
  options?: { community?: boolean },
): Promise<{ uri: string; dbUrls: ListingDetailDbUrls }> {
  assertNotGameOnlyListing(row);
  const repo = row.repoDid?.trim();
  if (repo !== ownerRepoDid) {
    throw new Error("You can only update listings stored in your repository.");
  }
  const rk = row.rkey?.trim();
  if (!rk) {
    throw new Error("Listing has no record key; cannot update in place.");
  }
  const merged = mergeListingRow(row, patch);
  const migrated = row.migratedFromAtUri?.trim();

  /**
   * Reuse the prior record's blob refs for any slot the caller didn't override. Without this,
   * every text/links edit re-downloads icon + hero + screenshots from the CDN and re-uploads them
   * as fresh blobs to the owner's PDS — slow and pollutes the repo with orphan blobs.
   */
  let existingBlobs: ListingDetailExistingBlobs | undefined;
  try {
    const prior = await fetchListingDetailRecord(client, ownerRepoDid, rk);
    if (prior) {
      existingBlobs = {
        icon: prior.value.icon,
        heroImage: prior.value.heroImage,
        screenshots: prior.value.screenshots,
      };
    }
  } catch (error) {
    console.warn(
      `[publishOwnedListingDetail] unable to fetch prior record (${ownerRepoDid}/${rk}); falling back to re-upload from CDN`,
      error,
    );
  }

  const target = communityTargetFromUri(row.communityAtUri, ownerRepoDid);
  let communityRemoved = row.communityRemovedAt != null;
  if (target) {
    try {
      const [communityRecord, sidecar] = await Promise.all(
        [collectionForFormat(target.format), COLLECTION.listingSidecar].map(
          (collection) =>
            getRepoRecord(client, ownerRepoDid, collection, target.rkey),
        ),
      );
      if (communityRecord && existingBlobs) {
        existingBlobs = currentListingBlobs(
          row,
          ownerRepoDid,
          existingBlobs,
          communityRecord.value,
        );
      }
      // Deleted by the owner, and Tap hasn't told us yet.
      if (!communityRecord || !sidecar) communityRemoved = true;
    } catch (error) {
      console.warn(
        `[publishOwnedListingDetail] unable to fetch community records for ${ownerRepoDid}/${rk}`,
        error,
      );
    }
  }

  /**
   * The prior record can reference blobs the PDS no longer has — e.g. after an account migration
   * that didn't carry every blob over. `putRecord` then fails with `BlobNotFound`, which would
   * block every edit. Drop the missing ref and rebuild; that slot falls back to the CDN URL (or
   * is omitted / placeholdered when that's gone too). One retry per blob slot at most.
   */
  const maxAttempts = 1 + 2 + 4;
  const images = await prepareListingImages(blobOverrides);
  const community =
    options?.community && !communityRemoved ? (target ?? "app.entry") : null;
  for (let attempt = 1; ; attempt++) {
    const { record, dbUrls } = await buildListingDetailRecordWithBlobs(
      client,
      merged,
      images,
      migrated?.startsWith("at://")
        ? { migratedFromAtUri: migrated }
        : undefined,
      existingBlobs,
    );
    record.updatedAt = new Date().toISOString();
    let saved: Awaited<ReturnType<typeof saveListingRecords>>;
    try {
      saved = await saveListingRecords(client, {
        repo: ownerRepoDid,
        rkey: rk,
        detail: record,
        community,
      });
    } catch (error) {
      const missingCid = blobNotFoundCid(error);
      const pruned =
        missingCid && existingBlobs
          ? withoutBlob(existingBlobs, missingCid)
          : undefined;
      if (!pruned || attempt >= maxAttempts) throw error;
      console.warn(
        `[publishOwnedListingDetail] ${ownerRepoDid}/${rk} references missing blob ${missingCid}; republishing without it`,
      );
      existingBlobs = pruned;
      continue;
    }
    return {
      uri: saved.uri,
      dbUrls: ownedListingDbUrls(saved.detail, ownerRepoDid, dbUrls),
    };
  }
}

function ownedListingDbUrls(
  record: FyiAtstoreListingDetail,
  ownerRepoDid: string,
  dbUrls: ListingDetailDbUrls,
): ListingDetailDbUrls {
  const recordIconUrl = blobLikeToBskyCdnUrl(record.icon, ownerRepoDid);
  const recordHeroImageUrl = blobLikeToBskyCdnUrl(
    record.heroImage,
    ownerRepoDid,
  );
  const recordScreenshotUrls = (record.screenshots ?? []).flatMap((blob) => {
    const url = blobLikeToBskyCdnUrl(blob, ownerRepoDid);
    return url ? [url] : [];
  });
  return {
    ...dbUrls,
    iconUrl: recordIconUrl ?? dbUrls.iconUrl,
    heroImageUrl: recordHeroImageUrl ?? dbUrls.heroImageUrl,
    screenshotUrls:
      recordScreenshotUrls.length > 0
        ? recordScreenshotUrls
        : dbUrls.screenshotUrls,
  };
}

/** CID from a PDS `BlobNotFound` error (`Could not find blob: <cid>`), else null. */
function blobNotFoundCid(error: unknown): string | null {
  if (
    !(error instanceof ClientResponseError) ||
    error.error !== "BlobNotFound"
  ) {
    return null;
  }
  return error.description?.match(/\b(baf[a-z2-7]+)\b/)?.[1] ?? null;
}

/** `existing` minus any slot pointing at `cid`, or null when nothing referenced it. */
function withoutBlob(
  existing: ListingDetailExistingBlobs,
  cid: string,
): ListingDetailExistingBlobs | null {
  const icon =
    getBlobCidString(existing.icon) === cid ? undefined : existing.icon;
  const heroImage =
    getBlobCidString(existing.heroImage) === cid
      ? undefined
      : existing.heroImage;
  const screenshots = existing.screenshots?.filter(
    (blob) => getBlobCidString(blob) !== cid,
  );
  const changed =
    icon !== existing.icon ||
    heroImage !== existing.heroImage ||
    screenshots?.length !== existing.screenshots?.length;
  return changed ? { icon, heroImage, screenshots } : null;
}
