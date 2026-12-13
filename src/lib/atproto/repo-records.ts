import type {
  ComAtprotoRepoDeleteRecord,
  ComAtprotoRepoGetRecord,
  ComAtprotoRepoPutRecord,
} from "@atcute/atproto";
import type { Client } from "@atcute/client";
import type { InferInput } from "@atcute/lexicons/validations";
import type { BlueskyMentionFacet } from "#/lib/atproto/bluesky-facets";
import type { FyiAtstoreListingDetail } from "#/lib/atproto/listing-record";

import { ComAtprotoRepoCreateRecord } from "@atcute/atproto";
import { ok } from "@atcute/client";
import * as TID from "@atcute/tid";
import { COLLECTION, GAMES_NSID, NSID } from "#/lib/atproto/nsids";

type RepoCreateRecordInput = InferInput<
  (typeof ComAtprotoRepoCreateRecord.mainSchema.input)["schema"]
>;
type RepoGetRecordParams = InferInput<
  typeof ComAtprotoRepoGetRecord.mainSchema.params
>;
type RepoPutRecordInput = InferInput<
  (typeof ComAtprotoRepoPutRecord.mainSchema.input)["schema"]
>;
type RepoDeleteRecordInput = InferInput<
  (typeof ComAtprotoRepoDeleteRecord.mainSchema.input)["schema"]
>;

/** Runtime values are validated by the PDS; narrow plain strings to lexicon-branded types. */
function lexCreateRecordInput(args: {
  repo: string;
  collection: string;
  rkey: string;
  record: unknown;
}): RepoCreateRecordInput {
  return args as RepoCreateRecordInput;
}

function lexGetRecordParams(args: {
  repo: string;
  collection: string;
  rkey: string;
}): RepoGetRecordParams {
  return args as RepoGetRecordParams;
}

function lexPutRecordInput(args: {
  repo: string;
  collection: string;
  rkey: string;
  record: Record<string, unknown>;
  swapRecord: string;
}): RepoPutRecordInput {
  return args as RepoPutRecordInput;
}

function lexDeleteRecordInput(args: {
  repo: string;
  collection: string;
  rkey: string;
}): RepoDeleteRecordInput {
  return args as RepoDeleteRecordInput;
}

export type FyiAtstoreProfile = {
  $type: typeof NSID.profile;
  displayName: string;
  description?: string;
  website?: string;
};

export type FyiAtstoreListingFavorite = {
  $type: typeof NSID.listingFavorite;
  subject: string;
  createdAt: string;
};

export type AppBskyFeedPostRecord = {
  $type: "app.bsky.feed.post";
  text: string;
  createdAt: string;
  facets?: Array<BlueskyMentionFacet>;
  embed?: {
    $type: "app.bsky.embed.external";
    external: {
      uri: string;
      title: string;
      description: string;
      thumb?: unknown;
    };
  };
};

/**
 * Create a record, or replace it if one exists. `swapRecord` must be a CID, not a boolean.
 */
async function repoUpsertRecord(
  client: Client,
  input: {
    repo: string;
    collection: string;
    rkey: string;
    record: Record<string, unknown>;
  },
): Promise<{ uri: string }> {
  const existing = await client.get("com.atproto.repo.getRecord", {
    params: lexGetRecordParams({
      repo: input.repo,
      collection: input.collection,
      rkey: input.rkey,
    }),
  });

  if (existing.ok && existing.data?.cid) {
    const res = await ok(
      client.post("com.atproto.repo.putRecord", {
        input: lexPutRecordInput({
          repo: input.repo,
          collection: input.collection,
          rkey: input.rkey,
          record: input.record,
          swapRecord: existing.data.cid,
        }),
      }),
    );
    return { uri: res.uri };
  }

  const res = await ok(
    client.call(ComAtprotoRepoCreateRecord, {
      input: lexCreateRecordInput({
        repo: input.repo,
        collection: input.collection,
        rkey: input.rkey,
        record: input.record,
      }),
    }),
  );
  return { uri: res.uri };
}

export async function putProfileSelfRecord(
  client: Client,
  repo: string,
  record: FyiAtstoreProfile,
): Promise<{ uri: string }> {
  return repoUpsertRecord(client, {
    repo,
    collection: COLLECTION.profile,
    rkey: "self",
    record: { ...record, $type: NSID.profile },
  });
}

/**
 * Create `fyi.atstore.profile` / `self` on the user's repo if it does not exist yet.
 * Used after OAuth when the user has repo write scope.
 */
export async function ensureProfileSelfRecord(
  client: Client,
  repo: string,
  defaults: Pick<FyiAtstoreProfile, "displayName"> &
    Partial<Pick<FyiAtstoreProfile, "description" | "website">>,
): Promise<{ created: boolean }> {
  const existing = await client.get("com.atproto.repo.getRecord", {
    params: lexGetRecordParams({
      repo,
      collection: COLLECTION.profile,
      rkey: "self",
    }),
  });

  if (existing.ok && existing.data?.cid) {
    return { created: false };
  }

  const rawName = defaults.displayName.trim();
  const displayName = rawName.slice(0, 640) || repo;
  const record: FyiAtstoreProfile = {
    $type: NSID.profile,
    displayName,
  };
  const desc = defaults.description?.trim();
  if (desc) {
    record.description = desc.slice(0, 4000);
  }
  const site = defaults.website?.trim();
  if (site) {
    record.website = site.slice(0, 2048);
  }

  await putProfileSelfRecord(client, repo, record);
  return { created: true };
}

export async function createListingDetailRecord(
  client: Client,
  repo: string,
  record: FyiAtstoreListingDetail,
): Promise<{ uri: string; cid: string }> {
  const res = await ok(
    client.call(ComAtprotoRepoCreateRecord, {
      input: lexCreateRecordInput({
        repo,
        collection: COLLECTION.listingDetail,
        rkey: TID.now(),
        record,
      }),
    }),
  );
  return { uri: res.uri, cid: res.cid };
}

/** Create `app.bsky.feed.post` on the store repo (see `scripts/post-verified-listing-to-bluesky.ts`). */
export async function createBlueskyFeedPostRecord(
  client: Client,
  repo: string,
  record: AppBskyFeedPostRecord,
): Promise<{ uri: string; cid: string }> {
  const res = await ok(
    client.call(ComAtprotoRepoCreateRecord, {
      input: lexCreateRecordInput({
        repo,
        collection: "app.bsky.feed.post",
        rkey: TID.now(),
        record,
      }),
    }),
  );
  return { uri: res.uri, cid: res.cid };
}

export async function createListingReviewRecord(
  client: Client,
  repo: string,
  input: {
    subject: string;
    rating: number;
    createdAt: string;
    text?: string | null;
  },
): Promise<{ uri: string; cid: string }> {
  const record: Record<string, unknown> = {
    $type: NSID.listingReview,
    subject: input.subject,
    rating: input.rating,
    createdAt: input.createdAt,
  };
  const t = input.text?.trim();
  if (t) record.text = t;

  const res = await ok(
    client.call(ComAtprotoRepoCreateRecord, {
      input: lexCreateRecordInput({
        repo,
        collection: COLLECTION.listingReview,
        rkey: TID.now(),
        record,
      }),
    }),
  );
  return { uri: res.uri, cid: res.cid };
}

export async function createListingReviewReplyRecord(
  client: Client,
  repo: string,
  input: {
    subject: string;
    createdAt: string;
    text: string;
  },
): Promise<{ uri: string; cid: string }> {
  const record: Record<string, unknown> = {
    $type: NSID.listingReviewReply,
    subject: input.subject,
    createdAt: input.createdAt,
    text: input.text.trim(),
  };

  const res = await ok(
    client.call(ComAtprotoRepoCreateRecord, {
      input: lexCreateRecordInput({
        repo,
        collection: COLLECTION.listingReviewReply,
        rkey: TID.now(),
        record,
      }),
    }),
  );
  return { uri: res.uri, cid: res.cid };
}

/** Replace an existing `fyi.atstore.listing.reviewReply` (same rkey). */
export async function putListingReviewReplyRecord(
  client: Client,
  repo: string,
  rkey: string,
  input: {
    subject: string;
    createdAt: string;
    text: string;
  },
): Promise<{ uri: string }> {
  const record: Record<string, unknown> = {
    $type: NSID.listingReviewReply,
    subject: input.subject,
    createdAt: input.createdAt,
    text: input.text.trim(),
  };

  return repoUpsertRecord(client, {
    repo,
    collection: COLLECTION.listingReviewReply,
    rkey,
    record,
  });
}

/** Replace an existing `fyi.atstore.listing.favorite` (same rkey). */
export async function putListingFavoriteRecord(
  client: Client,
  repo: string,
  rkey: string,
  input: {
    subject: string;
    createdAt: string;
  },
): Promise<{ uri: string }> {
  const record: FyiAtstoreListingFavorite = {
    $type: NSID.listingFavorite,
    subject: input.subject,
    createdAt: input.createdAt,
  };

  return repoUpsertRecord(client, {
    repo,
    collection: COLLECTION.listingFavorite,
    rkey,
    record: record as Record<string, unknown>,
  });
}

/** Create a `games.atmosphere.fave` (TID key) — how favorites on game listings are stored. */
export async function createGameFaveRecord(
  client: Client,
  repo: string,
  input: { game: string; createdAt: string },
): Promise<{ uri: string; rkey: string }> {
  const rkey = TID.now();
  const res = await ok(
    client.call(ComAtprotoRepoCreateRecord, {
      input: lexCreateRecordInput({
        repo,
        collection: COLLECTION.gameFave,
        rkey,
        record: {
          $type: GAMES_NSID.fave,
          game: input.game,
          createdAt: input.createdAt,
        },
      }),
    }),
  );
  return { uri: res.uri, rkey };
}

export async function hasListingFavoriteRecord(
  client: Client,
  repo: string,
  rkey: string,
): Promise<boolean> {
  const existing = await client.get("com.atproto.repo.getRecord", {
    params: lexGetRecordParams({
      repo,
      collection: COLLECTION.listingFavorite,
      rkey,
    }),
  });
  return existing.ok && existing.data?.cid != null;
}

/** Replace an existing `fyi.atstore.listing.review` (same rkey). */
export async function putListingReviewRecord(
  client: Client,
  repo: string,
  rkey: string,
  input: {
    subject: string;
    rating: number;
    createdAt: string;
    text?: string | null;
  },
): Promise<{ uri: string }> {
  const record: Record<string, unknown> = {
    $type: NSID.listingReview,
    subject: input.subject,
    rating: input.rating,
    createdAt: input.createdAt,
  };
  const t = input.text?.trim();
  if (t) record.text = t;

  return repoUpsertRecord(client, {
    repo,
    collection: COLLECTION.listingReview,
    rkey,
    record,
  });
}

/**
 * Current value of any record, or null when it doesn't exist. Other failures throw: callers use
 * this to choose between creating and updating, and must not mistake an outage for "not there".
 */
export async function getRepoRecord(
  client: Client,
  repo: string,
  collection: string,
  rkey: string,
): Promise<{ value: Record<string, unknown>; cid: string | undefined } | null> {
  const res = await client.get("com.atproto.repo.getRecord", {
    params: lexGetRecordParams({ repo, collection, rkey }),
  });
  if (res.ok) {
    return {
      value: res.data.value as Record<string, unknown>,
      cid: res.data.cid,
    };
  }
  // Some PDSes report a missing record as a generic 400/404 instead of `RecordNotFound`.
  if (res.status === 400 || res.status === 404) return null;
  throw new Error(
    `getRecord ${collection}/${rkey} failed: ${res.status} ${res.data?.error ?? ""}`,
  );
}

/**
 * Fetch the current `fyi.atstore.listing.detail` value (with intact blob refs) so callers can
 * reuse blobs on text-only edits instead of re-downloading + re-uploading them. Returns null when
 * the record doesn't exist or the PDS rejects the lookup.
 */
export async function fetchListingDetailRecord(
  client: Client,
  repo: string,
  rkey: string,
): Promise<{ value: FyiAtstoreListingDetail; cid: string } | null> {
  const existing = await client.get("com.atproto.repo.getRecord", {
    params: lexGetRecordParams({
      repo,
      collection: COLLECTION.listingDetail,
      rkey,
    }),
  });
  if (!existing.ok || !existing.data?.cid || !existing.data.value) {
    return null;
  }
  return {
    value: existing.data.value as unknown as FyiAtstoreListingDetail,
    cid: existing.data.cid,
  };
}

/** Replace an existing `fyi.atstore.listing.detail` (same rkey). */
export async function putListingDetailRecord(
  client: Client,
  repo: string,
  rkey: string,
  record: FyiAtstoreListingDetail,
): Promise<{ uri: string }> {
  return repoUpsertRecord(client, {
    repo,
    collection: COLLECTION.listingDetail,
    rkey,
    record: record as Record<string, unknown>,
  });
}

export async function deleteRecord(
  client: Client,
  repo: string,
  collection: string,
  rkey: string,
): Promise<void> {
  await ok(
    client.post("com.atproto.repo.deleteRecord", {
      input: lexDeleteRecordInput({ repo, collection, rkey }),
    }),
  );
}
