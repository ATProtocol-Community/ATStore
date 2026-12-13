#!/usr/bin/env node
/**
 * Tap consumer: WebSocket to your Tap deployment. Ingests `fyi.atstore.listing.detail`
 * into `store_listings`, `fyi.atstore.listing.review` into `store_listing_reviews`,
 * `fyi.atstore.listing.reviewReply` into `store_listing_review_replies`,
 * `fyi.atstore.listing.favorite` into `store_listing_favorites`,
 * `site.standard.publication` into `product_site_publications`,
 * `site.standard.document` into `product_site_documents`,
 * `com.germnetwork.declaration` into `product_germ_declarations`,
 * the five `fund.at.*` collections into the matching `fund_*` tables (read-only mirror
 * of at.fund records — see `lib/atproto/tap-fund-*-sync.ts`),
 * `fyi.atstore.listing.sidecar` and `community.lexicon.app.entry` / `.profile` onto existing
 * `store_listings` rows (see `tap-community-sync.ts`),
 * `games.atmosphere.define` into `store_listings` (`listing_type = 'game'`) and
 * `games.atmosphere.fave` into `store_listing_favorites` (atmosphere.games — see `tap-game-sync.ts`).
 * Logs identity events; other record collections are skipped except `fyi.atstore.profile` (quiet).
 * Which repos and records appear is configured on the Tap *server* (indigo `cmd/tap`): set
 * `TAP_COLLECTION_FILTERS` to include `fyi.atstore.listing.detail`, `fyi.atstore.listing.review`,
 * `fyi.atstore.listing.reviewReply`, `fyi.atstore.listing.favorite`,
 * `site.standard.publication`, `site.standard.document`, `com.germnetwork.declaration`,
 * `fund.at.actor.declaration`, `fund.at.funding.contribute`, `fund.at.funding.channel`,
 * `fund.at.funding.plan`, `fund.at.graph.dependency`, `games.atmosphere.define`, `games.atmosphere.fave`
 * (or `fyi.atstore.*` plus standard.site, `com.germnetwork.*`, `fund.at.*`, and `games.atmosphere.*`).
 * If the server only filters `listing.detail`,
 * review / reply / favorite creates never reach
 * this WebSocket — you will see no `[record]` lines for those records. This client has no per-DID allowlist.
 *
 * Env:
 *   TAP_URL=http://127.0.0.1:2480   # Railway Tap: use https://…railway.app (no :2480); normalized at startup
 *   TAP_ADMIN_PASSWORD=          # if Tap admin API is protected
 *   DATABASE_URL=…               # required; ingest writes to Postgres on every listing event
 *   TAP_TRUSTED_DIDS=did:plc:... # publishers whose listings get verification_status=verified
 *   TAP_VERBOSE=1                # log ignored fyi.atstore.* collections, extra record fields
 */
import "dotenv/config";
import type { IdentityEvent, RecordEvent } from "@atproto/tap";
import type { z } from "zod";

import { SimpleIndexer, Tap } from "@atproto/tap";
import { tryParseGameDefineRecord } from "#/lib/atproto/game-define-record";
import {
  removeCommunityRecordFromTap,
  tryParseCommunityAppRecord,
  tryParseListingSidecarRecord,
  upsertCommunityAppFromTap,
  upsertListingSidecarFromTap,
} from "#/lib/atproto/tap-community-sync";
import {
  deleteListingFavoriteFromTap,
  tryParseListingFavoriteRecord,
  upsertListingFavoriteFromTap,
} from "#/lib/atproto/tap-favorite-sync";
import {
  deleteFundActorDeclarationFromTap,
  tryParseFundActorDeclarationRecord,
  upsertFundActorDeclarationFromTap,
} from "#/lib/atproto/tap-fund-actor-declaration-sync";
import {
  deleteFundFundingChannelFromTap,
  tryParseFundFundingChannelRecord,
  upsertFundFundingChannelFromTap,
} from "#/lib/atproto/tap-fund-funding-channel-sync";
import {
  deleteFundFundingContributeFromTap,
  tryParseFundFundingContributeRecord,
  upsertFundFundingContributeFromTap,
} from "#/lib/atproto/tap-fund-funding-contribute-sync";
import {
  deleteFundFundingPlanFromTap,
  tryParseFundFundingPlanRecord,
  upsertFundFundingPlanFromTap,
} from "#/lib/atproto/tap-fund-funding-plan-sync";
import {
  deleteFundGraphDependencyFromTap,
  tryParseFundGraphDependencyRecord,
  upsertFundGraphDependencyFromTap,
} from "#/lib/atproto/tap-fund-graph-dependency-sync";
import {
  deleteGameFaveFromTap,
  removeGameListingFromTap,
  tryParseGameFaveRecord,
  upsertGameFaveFromTap,
  upsertGameListingFromTap,
} from "#/lib/atproto/tap-game-sync";
import {
  deleteGermDeclarationFromTap,
  tryParseGermDeclarationRecord,
  upsertGermDeclarationFromTap,
} from "#/lib/atproto/tap-germ-declaration-sync";
import {
  markListingRemovedFromTap,
  tryParseListingDetailRecord,
  upsertDirectoryListingFromTap,
} from "#/lib/atproto/tap-listing-sync";
import {
  normalizeTapUrlForRailway,
  probeTapHealth,
} from "#/lib/atproto/tap-railway-url";
import {
  deleteListingReviewReplyFromTap,
  tryParseListingReviewReplyRecord,
  upsertListingReviewReplyFromTap,
} from "#/lib/atproto/tap-review-reply-sync";
import {
  deleteListingReviewFromTap,
  tryParseListingReviewRecord,
  upsertListingReviewFromTap,
} from "#/lib/atproto/tap-review-sync";
import {
  deleteStandardDocumentFromTap,
  tryParseStandardDocumentRecord,
  upsertStandardDocumentFromTap,
} from "#/lib/atproto/tap-standard-document-sync";
import {
  deleteStandardPublicationFromTap,
  tryParseStandardPublicationRecord,
  upsertStandardPublicationFromTap,
} from "#/lib/atproto/tap-standard-publication-sync";
import { spawn } from "node:child_process";

import type { Database } from "../src/db/index.server";

import { COLLECTION, NSID } from "../src/lib/atproto/nsids";

function parseDidList(raw: string | undefined): Array<string> {
  if (!raw?.trim()) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function isVerbose() {
  const v = process.env.TAP_VERBOSE?.trim().toLowerCase();
  return v === "1" || v === "true" || process.env.DEBUG === "tap";
}

/** Prefer structuredClone so Uint8Array blob refs survive; JSON loses bytes (see blob-cdn-url numeric recovery). */
function cloneRecordForIngest(
  raw: NonNullable<RecordEvent["record"]>,
): Record<string, unknown> {
  if (typeof structuredClone === "function") {
    try {
      const cloned = structuredClone(raw);
      return cloned as Record<string, unknown>;
    } catch {
      /* fall through */
    }
  }
  // structuredClone can throw on exotic values; JSON is the historical fallback.
  // eslint-disable-next-line unicorn/prefer-structured-clone -- last-resort deep clone when structuredClone is unavailable or throws
  return JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
}

function formatRecordLog(evt: RecordEvent) {
  const uri = `at://${evt.did}/${evt.collection}/${evt.rkey}`;
  const revShort = evt.rev.length > 12 ? `${evt.rev.slice(0, 12)}…` : evt.rev;
  const base = `#${evt.id} ${evt.action} ${uri} rev=${revShort}`;
  if (evt.action === "delete") {
    return base;
  }
  return `${base} live=${evt.live}`;
}

/**
 * Per-collection plumbing for the five `fund.at.*` collections we mirror. All five share the
 * same shape: clone → parse → upsert (or delete on tombstone). Adding a new fund collection
 * means a single registry entry below; the dispatch loop handles cloning, first-event log,
 * parser failure logging, and error wrapping uniformly.
 */
type FundParseResult<T> =
  | { ok: true; record: T }
  | { ok: false; reason: string; stage: string; zodError?: z.ZodError };

type FundCollectionHandler<T> = {
  /** NSID on the wire (`COLLECTION.fund...`). */
  collection: string;
  /** Short tag for log lines (e.g. `fund.actor.declaration`). */
  label: string;
  parse: (body: Record<string, unknown> | undefined) => FundParseResult<T>;
  upsert: (input: {
    db: Database;
    did: string;
    rkey: string;
    record: T;
    recordSource?: Record<string, unknown>;
  }) => Promise<void>;
  del: (input: {
    db: Database;
    did: string;
    rkey: string;
    rev: string;
  }) => Promise<void>;
};

/** Build a registry entry; the cast widens `T` to `unknown` so dispatch can hold them in one array. */
function fundHandler<T>(
  h: FundCollectionHandler<T>,
): FundCollectionHandler<unknown> {
  return h as unknown as FundCollectionHandler<unknown>;
}

async function dispatchFundRecord(
  db: Database,
  evt: RecordEvent,
  h: FundCollectionHandler<unknown>,
  firstEventSeen: Set<string>,
): Promise<void> {
  if (evt.action === "delete") {
    await h.del({ db, did: evt.did, rkey: evt.rkey, rev: evt.rev });
    return;
  }
  if (!firstEventSeen.has(h.collection)) {
    firstEventSeen.add(h.collection);
    console.log(
      `[tap] first ${h.collection} event — ensure Tap relays ${h.collection}`,
    );
  }
  const raw = evt.record;
  const body = raw === undefined ? undefined : cloneRecordForIngest(raw);
  if (body === undefined) {
    console.warn(
      `[tap] ${h.label} missing record body rkey=${evt.rkey} did=${evt.did}`,
    );
    return;
  }
  const parseResult = h.parse(body);
  if (!parseResult.ok) {
    console.warn(
      `[tap] skip ${h.label} rkey=${evt.rkey} did=${evt.did} stage=${parseResult.stage}: ${parseResult.reason}`,
    );
    if (parseResult.stage === "zod" && parseResult.zodError) {
      console.warn("[tap] zod field errors:", parseResult.zodError.flatten());
    }
    return;
  }
  try {
    await h.upsert({
      db,
      did: evt.did,
      rkey: evt.rkey,
      record: parseResult.record,
      recordSource: body,
    });
  } catch (error) {
    console.error(
      `[tap] ${h.label} upsert failed rkey=${evt.rkey} did=${evt.did}`,
      error,
    );
    throw error;
  }
}

async function main() {
  if (!process.env.DATABASE_URL?.trim()) {
    console.error(
      "[tap] DATABASE_URL is required — this consumer persists listing events to Postgres.",
    );
    process.exit(1);
  }

  const rawTapUrl = process.env.TAP_URL?.trim() || "http://127.0.0.1:2480";
  const url = normalizeTapUrlForRailway(rawTapUrl);
  const adminPassword = process.env.TAP_ADMIN_PASSWORD?.trim();
  const trusted = new Set(parseDidList(process.env.TAP_TRUSTED_DIDS));

  await probeTapHealth(url, adminPassword);

  let dbCache: Database | undefined;
  async function getDb(): Promise<Database> {
    if (dbCache === undefined) {
      const mod = await import("../src/db/index.server");
      dbCache = mod.db;
    }
    return dbCache;
  }

  const tap = new Tap(url, adminPassword ? { adminPassword } : {});
  const ingestCollections = new Set<string>([
    COLLECTION.listingDetail,
    COLLECTION.listingSidecar,
    COLLECTION.communityAppEntry,
    COLLECTION.communityAppProfile,
    COLLECTION.listingReview,
    COLLECTION.listingReviewReply,
    COLLECTION.listingFavorite,
    COLLECTION.standardPublication,
    COLLECTION.standardDocument,
    COLLECTION.germnetworkDeclaration,
    COLLECTION.fundActorDeclaration,
    COLLECTION.fundFundingContribute,
    COLLECTION.fundFundingChannel,
    COLLECTION.fundFundingPlan,
    COLLECTION.fundGraphDependency,
    COLLECTION.gameDefine,
    COLLECTION.gameFave,
  ]);
  let firstListingDetailEvent = true;
  let firstListingReviewEvent = true;
  let firstListingReviewReplyEvent = true;
  let firstListingFavoriteEvent = true;
  let firstStandardPublicationEvent = true;
  let firstStandardDocumentEvent = true;
  let firstGermnetworkDeclarationEvent = true;

  /** Registry of `fund.at.*` collection handlers — see `dispatchFundRecord`. */
  const fundHandlers: ReadonlyArray<FundCollectionHandler<unknown>> = [
    fundHandler({
      collection: COLLECTION.fundActorDeclaration,
      label: "fund.actor.declaration",
      parse: tryParseFundActorDeclarationRecord,
      upsert: upsertFundActorDeclarationFromTap,
      del: deleteFundActorDeclarationFromTap,
    }),
    fundHandler({
      collection: COLLECTION.fundFundingContribute,
      label: "fund.funding.contribute",
      parse: tryParseFundFundingContributeRecord,
      upsert: upsertFundFundingContributeFromTap,
      del: deleteFundFundingContributeFromTap,
    }),
    fundHandler({
      collection: COLLECTION.fundFundingChannel,
      label: "fund.funding.channel",
      parse: tryParseFundFundingChannelRecord,
      upsert: upsertFundFundingChannelFromTap,
      del: deleteFundFundingChannelFromTap,
    }),
    fundHandler({
      collection: COLLECTION.fundFundingPlan,
      label: "fund.funding.plan",
      parse: tryParseFundFundingPlanRecord,
      upsert: upsertFundFundingPlanFromTap,
      del: deleteFundFundingPlanFromTap,
    }),
    fundHandler({
      collection: COLLECTION.fundGraphDependency,
      label: "fund.graph.dependency",
      parse: tryParseFundGraphDependencyRecord,
      upsert: upsertFundGraphDependencyFromTap,
      del: deleteFundGraphDependencyFromTap,
    }),
  ];
  /** Community-format records of listings — same shape as the fund handlers, so same dispatch. */
  const communityHandlers: ReadonlyArray<FundCollectionHandler<unknown>> = [
    fundHandler({
      collection: COLLECTION.listingSidecar,
      label: "listing.sidecar",
      parse: tryParseListingSidecarRecord,
      upsert: upsertListingSidecarFromTap,
      del: ({ db, did, rkey, rev }) =>
        removeCommunityRecordFromTap({
          db,
          did,
          collection: COLLECTION.listingSidecar,
          rkey,
          rev,
        }),
    }),
    ...[COLLECTION.communityAppEntry, COLLECTION.communityAppProfile].map(
      (collection) =>
        fundHandler({
          collection,
          label: collection,
          parse: tryParseCommunityAppRecord,
          upsert: ({ db, did, rkey, record }) =>
            upsertCommunityAppFromTap({ db, did, collection, rkey, record }),
          del: ({ db, did, rkey, rev }) =>
            removeCommunityRecordFromTap({ db, did, collection, rkey, rev }),
        }),
    ),
  ];
  const fundHandlerByCollection = new Map(
    [...fundHandlers, ...communityHandlers].map((h) => [h.collection, h]),
  );
  const fundFirstEventSeen = new Set<string>();

  const indexer = new SimpleIndexer();

  indexer.identity(async (evt: IdentityEvent) => {
    console.log(
      `[identity] ${evt.did} handle=${evt.handle} status=${evt.status} active=${evt.isActive}`,
    );
  });

  indexer.record(async (evt: RecordEvent) => {
    console.log(`[record] ${formatRecordLog(evt)}`);

    if (evt.collection === NSID.profile) {
      return;
    }

    if (!ingestCollections.has(evt.collection)) {
      if (evt.collection.startsWith("fyi.atstore.")) {
        console.warn(
          `[tap] unexpected fyi.atstore collection (ingest ${[...ingestCollections].join(", ")}): ${evt.collection} rkey=${evt.rkey} did=${evt.did}`,
        );
      } else if (evt.collection.startsWith("site.standard.")) {
        console.warn(
          `[tap] unexpected site.standard collection (ingest ${[...ingestCollections].join(", ")}): ${evt.collection} rkey=${evt.rkey} did=${evt.did}`,
        );
      } else if (evt.collection.startsWith("com.germnetwork.")) {
        console.warn(
          `[tap] unexpected com.germnetwork collection (ingest ${[...ingestCollections].join(", ")}): ${evt.collection} rkey=${evt.rkey} did=${evt.did}`,
        );
      } else if (evt.collection.startsWith("fund.at.")) {
        console.warn(
          `[tap] unexpected fund.at collection (ingest ${[...ingestCollections].join(", ")}): ${evt.collection} rkey=${evt.rkey} did=${evt.did}`,
        );
      } else if (isVerbose()) {
        console.log(
          `[tap] skip collection=${evt.collection} (ingest only ${[...ingestCollections].join(", ")})`,
        );
      }
      return;
    }

    const db = await getDb();

    if (evt.collection === COLLECTION.listingReview) {
      if (evt.action !== "delete" && !evt.live) {
        console.log(
          `[tap] listing.review backfill/non-live event (still ingesting) live=false rkey=${evt.rkey} did=${evt.did}`,
        );
      }

      if (evt.action === "delete") {
        console.log(
          `[tap] delete store_listing_reviews match author_did=${evt.did} rkey=${evt.rkey}`,
        );
        await deleteListingReviewFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
        });
        console.log(`[tap] review delete applied rkey=${evt.rkey}`);
        return;
      }

      if (firstListingReviewEvent) {
        firstListingReviewEvent = false;
        console.log(
          `[tap] first listing.review event — ensure Tap relays ${COLLECTION.listingReview}`,
        );
      }

      const raw = evt.record;
      const body = raw === undefined ? undefined : cloneRecordForIngest(raw);
      if (raw !== undefined && isVerbose()) {
        const mode =
          typeof structuredClone === "function" ? "structuredClone" : "JSON";
        console.log(`[tap] record clone mode=${mode}`);
      }
      if (body === undefined) {
        console.warn(
          `[tap] listing.review missing record body rkey=${evt.rkey} did=${evt.did} action=${evt.action}`,
        );
        return;
      }
      const parseResult = tryParseListingReviewRecord(body);
      if (!parseResult.ok) {
        console.warn(
          `[tap] skip listing.review rkey=${evt.rkey} did=${evt.did} stage=${parseResult.stage}: ${parseResult.reason}`,
        );
        if (parseResult.stage === "zod" && parseResult.zodError) {
          console.warn(
            "[tap] zod field errors:",
            parseResult.zodError.flatten(),
          );
        }
        return;
      }

      console.log(
        `[tap] upsert store_listing_reviews subject=${parseResult.record.subject} did=${evt.did} rkey=${evt.rkey}`,
      );
      try {
        await upsertListingReviewFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
          record: parseResult.record,
        });
        console.log(`[tap] review upsert ok rkey=${evt.rkey}`);
      } catch (error) {
        console.error(
          `[tap] review upsert failed rkey=${evt.rkey} did=${evt.did}`,
          error,
        );
        throw error;
      }
      return;
    }

    if (evt.collection === COLLECTION.listingReviewReply) {
      if (evt.action !== "delete" && !evt.live) {
        console.log(
          `[tap] listing.reviewReply backfill/non-live event (still ingesting) live=false rkey=${evt.rkey} did=${evt.did}`,
        );
      }

      if (evt.action === "delete") {
        console.log(
          `[tap] delete store_listing_review_replies match author_did=${evt.did} rkey=${evt.rkey}`,
        );
        await deleteListingReviewReplyFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
        });
        console.log(`[tap] reviewReply delete applied rkey=${evt.rkey}`);
        return;
      }

      if (firstListingReviewReplyEvent) {
        firstListingReviewReplyEvent = false;
        console.log(
          `[tap] first listing.reviewReply event — ensure Tap relays ${COLLECTION.listingReviewReply}`,
        );
      }

      const raw = evt.record;
      const body = raw === undefined ? undefined : cloneRecordForIngest(raw);
      if (raw !== undefined && isVerbose()) {
        const mode =
          typeof structuredClone === "function" ? "structuredClone" : "JSON";
        console.log(`[tap] record clone mode=${mode}`);
      }
      if (body === undefined) {
        console.warn(
          `[tap] listing.reviewReply missing record body rkey=${evt.rkey} did=${evt.did} action=${evt.action}`,
        );
        return;
      }
      const parseResult = tryParseListingReviewReplyRecord(body);
      if (!parseResult.ok) {
        console.warn(
          `[tap] skip listing.reviewReply rkey=${evt.rkey} did=${evt.did} stage=${parseResult.stage}: ${parseResult.reason}`,
        );
        if (parseResult.stage === "zod" && parseResult.zodError) {
          console.warn(
            "[tap] zod field errors:",
            parseResult.zodError.flatten(),
          );
        }
        return;
      }

      console.log(
        `[tap] upsert store_listing_review_replies subject=${parseResult.record.subject} did=${evt.did} rkey=${evt.rkey}`,
      );
      try {
        await upsertListingReviewReplyFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
          record: parseResult.record,
        });
        console.log(`[tap] reviewReply upsert ok rkey=${evt.rkey}`);
      } catch (error) {
        console.error(
          `[tap] reviewReply upsert failed rkey=${evt.rkey} did=${evt.did}`,
          error,
        );
        throw error;
      }
      return;
    }

    if (evt.collection === COLLECTION.listingFavorite) {
      if (evt.action !== "delete" && !evt.live) {
        console.log(
          `[tap] listing.favorite backfill/non-live event (still ingesting) live=false rkey=${evt.rkey} did=${evt.did}`,
        );
      }

      if (evt.action === "delete") {
        console.log(
          `[tap] delete store_listing_favorites match author_did=${evt.did} rkey=${evt.rkey}`,
        );
        await deleteListingFavoriteFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
        });
        console.log(`[tap] favorite delete applied rkey=${evt.rkey}`);
        return;
      }

      if (firstListingFavoriteEvent) {
        firstListingFavoriteEvent = false;
        console.log(
          `[tap] first listing.favorite event — ensure Tap relays ${COLLECTION.listingFavorite}`,
        );
      }

      const raw = evt.record;
      const body = raw === undefined ? undefined : cloneRecordForIngest(raw);
      if (raw !== undefined && isVerbose()) {
        const mode =
          typeof structuredClone === "function" ? "structuredClone" : "JSON";
        console.log(`[tap] record clone mode=${mode}`);
      }
      if (body === undefined) {
        console.warn(
          `[tap] listing.favorite missing record body rkey=${evt.rkey} did=${evt.did} action=${evt.action}`,
        );
        return;
      }
      const parseResult = tryParseListingFavoriteRecord(body);
      if (!parseResult.ok) {
        console.warn(
          `[tap] skip listing.favorite rkey=${evt.rkey} did=${evt.did} stage=${parseResult.stage}: ${parseResult.reason}`,
        );
        if (parseResult.stage === "zod" && parseResult.zodError) {
          console.warn(
            "[tap] zod field errors:",
            parseResult.zodError.flatten(),
          );
        }
        return;
      }

      console.log(
        `[tap] upsert store_listing_favorites subject=${parseResult.record.subject} did=${evt.did} rkey=${evt.rkey}`,
      );
      try {
        await upsertListingFavoriteFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
          record: parseResult.record,
        });
        console.log(`[tap] favorite upsert ok rkey=${evt.rkey}`);
      } catch (error) {
        console.error(
          `[tap] favorite upsert failed rkey=${evt.rkey} did=${evt.did}`,
          error,
        );
        throw error;
      }
      return;
    }

    if (evt.collection === COLLECTION.standardPublication) {
      if (evt.action !== "delete" && !evt.live) {
        console.log(
          `[tap] standard.publication backfill/non-live event (still ingesting) live=false rkey=${evt.rkey} did=${evt.did}`,
        );
      }

      if (evt.action === "delete") {
        console.log(
          `[tap] delete product_site_publications match repo_did=${evt.did} rkey=${evt.rkey}`,
        );
        await deleteStandardPublicationFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
        });
        return;
      }

      if (firstStandardPublicationEvent) {
        firstStandardPublicationEvent = false;
        console.log(
          `[tap] first site.standard.publication event — ensure Tap relays ${COLLECTION.standardPublication}`,
        );
      }

      const raw = evt.record;
      const body = raw === undefined ? undefined : cloneRecordForIngest(raw);
      if (body === undefined) {
        console.warn(
          `[tap] standard.publication missing record body rkey=${evt.rkey} did=${evt.did}`,
        );
        return;
      }
      const parseResult = tryParseStandardPublicationRecord(body);
      if (!parseResult.ok) {
        console.warn(
          `[tap] skip standard.publication rkey=${evt.rkey} did=${evt.did} stage=${parseResult.stage}: ${parseResult.reason}`,
        );
        if (parseResult.stage === "zod" && parseResult.zodError) {
          console.warn(
            "[tap] zod field errors:",
            parseResult.zodError.flatten(),
          );
        }
        return;
      }

      try {
        await upsertStandardPublicationFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
          record: parseResult.record,
          recordSource: body,
        });
      } catch (error) {
        console.error(
          `[tap] standard.publication upsert failed rkey=${evt.rkey} did=${evt.did}`,
          error,
        );
        throw error;
      }
      return;
    }

    if (evt.collection === COLLECTION.standardDocument) {
      if (evt.action !== "delete" && !evt.live) {
        console.log(
          `[tap] standard.document backfill/non-live event (still ingesting) live=false rkey=${evt.rkey} did=${evt.did}`,
        );
      }

      if (evt.action === "delete") {
        console.log(
          `[tap] delete product_site_documents match repo_did=${evt.did} rkey=${evt.rkey}`,
        );
        await deleteStandardDocumentFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
        });
        return;
      }

      if (firstStandardDocumentEvent) {
        firstStandardDocumentEvent = false;
        console.log(
          `[tap] first site.standard.document event — ensure Tap relays ${COLLECTION.standardDocument}`,
        );
      }

      const raw = evt.record;
      const body = raw === undefined ? undefined : cloneRecordForIngest(raw);
      if (body === undefined) {
        console.warn(
          `[tap] standard.document missing record body rkey=${evt.rkey} did=${evt.did}`,
        );
        return;
      }
      const parseResult = tryParseStandardDocumentRecord(body);
      if (!parseResult.ok) {
        console.warn(
          `[tap] skip standard.document rkey=${evt.rkey} did=${evt.did} stage=${parseResult.stage}: ${parseResult.reason}`,
        );
        if (parseResult.stage === "zod" && parseResult.zodError) {
          console.warn(
            "[tap] zod field errors:",
            parseResult.zodError.flatten(),
          );
        }
        return;
      }

      try {
        await upsertStandardDocumentFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
          record: parseResult.record,
          recordSource: body,
        });
      } catch (error) {
        console.error(
          `[tap] standard.document upsert failed rkey=${evt.rkey} did=${evt.did}`,
          error,
        );
        throw error;
      }
      return;
    }

    if (evt.collection === COLLECTION.germnetworkDeclaration) {
      if (evt.action !== "delete" && !evt.live) {
        console.log(
          `[tap] germnetwork.declaration backfill/non-live event (still ingesting) live=false rkey=${evt.rkey} did=${evt.did}`,
        );
      }

      if (evt.action === "delete") {
        console.log(
          `[tap] delete product_germ_declarations match repo_did=${evt.did} rkey=${evt.rkey}`,
        );
        await deleteGermDeclarationFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
        });
        return;
      }

      if (firstGermnetworkDeclarationEvent) {
        firstGermnetworkDeclarationEvent = false;
        console.log(
          `[tap] first com.germnetwork.declaration event — ensure Tap relays ${COLLECTION.germnetworkDeclaration}`,
        );
      }

      const raw = evt.record;
      const body = raw === undefined ? undefined : cloneRecordForIngest(raw);
      if (body === undefined) {
        console.warn(
          `[tap] germnetwork.declaration missing record body rkey=${evt.rkey} did=${evt.did}`,
        );
        return;
      }
      const parseResult = tryParseGermDeclarationRecord(body);
      if (!parseResult.ok) {
        console.warn(
          `[tap] skip germnetwork.declaration rkey=${evt.rkey} did=${evt.did} stage=${parseResult.stage}: ${parseResult.reason}`,
        );
        return;
      }

      try {
        await upsertGermDeclarationFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
          recordSource: body,
        });
      } catch (error) {
        console.error(
          `[tap] germnetwork.declaration upsert failed rkey=${evt.rkey} did=${evt.did}`,
          error,
        );
        throw error;
      }
      return;
    }

    const fundHandlerForCollection = fundHandlerByCollection.get(
      evt.collection,
    );
    if (fundHandlerForCollection) {
      await dispatchFundRecord(
        db,
        evt,
        fundHandlerForCollection,
        fundFirstEventSeen,
      );
      return;
    }

    if (evt.collection === COLLECTION.gameDefine) {
      if (evt.action === "delete") {
        await removeGameListingFromTap({ db, did: evt.did, rkey: evt.rkey });
        return;
      }
      const body =
        evt.record === undefined ? undefined : cloneRecordForIngest(evt.record);
      const parseResult = tryParseGameDefineRecord(body);
      if (!parseResult.ok) {
        console.warn(
          `[tap] skip game.define rkey=${evt.rkey} did=${evt.did} stage=${parseResult.stage}: ${parseResult.reason}`,
        );
        return;
      }
      try {
        await upsertGameListingFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
          record: parseResult.record,
          trustedPublisher: trusted.has(evt.did),
        });
      } catch (error) {
        console.error(
          `[tap] game.define upsert failed rkey=${evt.rkey} did=${evt.did}`,
          error,
        );
        throw error;
      }
      return;
    }

    if (evt.collection === COLLECTION.gameFave) {
      if (evt.action === "delete") {
        await deleteGameFaveFromTap({ db, did: evt.did, rkey: evt.rkey });
        return;
      }
      const body =
        evt.record === undefined ? undefined : cloneRecordForIngest(evt.record);
      const parseResult = tryParseGameFaveRecord(body);
      if (!parseResult.ok) {
        console.warn(
          `[tap] skip game.fave rkey=${evt.rkey} did=${evt.did}: ${parseResult.reason}`,
        );
        return;
      }
      try {
        await upsertGameFaveFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
          record: parseResult.record,
        });
      } catch (error) {
        console.error(
          `[tap] game.fave upsert failed rkey=${evt.rkey} did=${evt.did}`,
          error,
        );
        throw error;
      }
      return;
    }

    if (evt.collection === COLLECTION.listingDetail) {
      if (evt.action !== "delete" && !evt.live) {
        console.log(
          `[tap] listing.detail backfill/non-live event (still ingesting) live=false rkey=${evt.rkey} did=${evt.did}`,
        );
      }

      if (evt.action === "delete") {
        console.log(
          `[tap] delete store_listings match repo_did=${evt.did} rkey=${evt.rkey}`,
        );
        await markListingRemovedFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
          trustedPublisher: trusted.has(evt.did),
        });
        console.log(`[tap] delete applied rkey=${evt.rkey}`);
        return;
      }

      if (firstListingDetailEvent) {
        firstListingDetailEvent = false;
        console.log(
          `[tap] first listing.detail event — if you see none after publishing, check Tap is configured to relay that repo and collection ${COLLECTION.listingDetail}`,
        );
      }

      const raw = evt.record;
      const body = raw === undefined ? undefined : cloneRecordForIngest(raw);
      if (raw !== undefined && isVerbose()) {
        const mode =
          typeof structuredClone === "function" ? "structuredClone" : "JSON";
        console.log(`[tap] record clone mode=${mode}`);
      }
      if (body === undefined) {
        console.warn(
          `[tap] listing.detail missing record body rkey=${evt.rkey} did=${evt.did} action=${evt.action}`,
        );
        return;
      }
      const parseResult = tryParseListingDetailRecord(body);
      if (!parseResult.ok) {
        console.warn(
          `[tap] skip listing.detail rkey=${evt.rkey} did=${evt.did} stage=${parseResult.stage}: ${parseResult.reason}`,
        );
        if (parseResult.stage === "zod" && parseResult.zodError) {
          console.warn(
            "[tap] zod field errors:",
            parseResult.zodError.flatten(),
          );
        }
        if (parseResult.blobSummary) {
          console.warn(
            `[tap] blob detail (${parseResult.blobField ?? "?"}): ${parseResult.blobSummary}`,
          );
        }
        console.warn(
          `[tap] payload top-level keys: ${Object.keys(body).join(", ") || "(empty)"}`,
        );
        if (body.$type !== undefined) {
          console.warn(`[tap] record $type: ${String(body.$type)}`);
        }
        if (isVerbose()) {
          try {
            const snapshot = JSON.stringify(body);
            console.warn(
              `[tap] full record JSON (${snapshot.length} chars): ${snapshot.slice(0, 8000)}${snapshot.length > 8000 ? "…" : ""}`,
            );
          } catch {
            console.warn("[tap] full record: <could not JSON.stringify>");
          }
        }
        return;
      }

      const parsed = parseResult.record;
      const verifiedLabel = trusted.has(evt.did) ? "verified" : "unverified";
      console.log(
        `[tap] upsert store_listings slug=${parsed.slug} did=${evt.did} rkey=${evt.rkey} ${verifiedLabel}`,
      );
      try {
        await upsertDirectoryListingFromTap({
          db,
          did: evt.did,
          rkey: evt.rkey,
          record: parsed,
          trustedPublisher: trusted.has(evt.did),
        });
        console.log(`[tap] upsert ok slug=${parsed.slug} rkey=${evt.rkey}`);
      } catch (error) {
        console.error(
          `[tap] upsert failed slug=${parsed.slug} rkey=${evt.rkey} did=${evt.did}`,
          error,
        );
        throw error;
      }
    }
  });

  indexer.error((err: Error) => {
    console.error("[tap] error", err);
  });

  const channel = tap.channel(indexer, {
    onReconnectError: (error: unknown, n: number, initialSetup: boolean) => {
      console.error(
        `[tap] WebSocket reconnect error (attempt ${n}, initialSetup=${initialSetup})`,
        error,
      );
    },
  });

  const shutdown = async () => {
    console.log("[tap] shutting down…");
    await channel.destroy();
    const { dbClient } = await import("../src/db/index.server");
    await dbClient.end({ timeout: 5 });
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  scheduleDailyCommunityJobs();

  console.log(
    `[tap] config: url=${url} ingestCollections=${[...ingestCollections].join(", ")} trustedPublishers=${trusted.size} verbose=${isVerbose()}`,
  );
  console.log(
    `[tap] hint: Tap server TAP_COLLECTION_FILTERS must include listing.review + listing.favorite + site.standard.* + com.germnetwork.declaration + fund.at.* (or fyi.atstore.* and Standard.site / Germ / at.fund collections) or those events never arrive here`,
  );
  console.log(
    `[tap] WebSocket channel starting (blocking) — you should see [record] lines as repos update…`,
  );
  await channel.start();
}

/** UTC hour the daily community jobs run at. */
const COMMUNITY_JOBS_HOUR_UTC = 9;

/** Run a package script as a child process, so a crash in it can't take the consumer down. */
function runPackageScript(args: Array<string>): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn("pnpm", ["-s", ...args], {
      env: process.env,
      stdio: "inherit",
    });
    child.on("error", (error) => {
      console.error(`[tap] could not start pnpm ${args.join(" ")}`, error);
      resolve(null);
    });
    child.on("exit", (code) => resolve(code));
  });
}

/**
 * Once a day: find apps that started publishing community.lexicon.app records (Tap only follows
 * repos with an fyi.atstore.profile, so it never sees them otherwise; discovery queues them and
 * registers their repos with Tap), then remove store records whose owners now publish their own.
 * The cleanup needs the store's login and is skipped without it.
 */
function scheduleDailyCommunityJobs() {
  if (process.env.COMMUNITY_DAILY_JOBS === "0") return;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const discover = await runPackageScript(["listing:community-discover"]);
      console.log(`[tap] daily community discovery exited ${discover}`);
      if (
        process.env.ATSTORE_IDENTIFIER?.trim() &&
        process.env.ATSTORE_APP_PASSWORD?.trim()
      ) {
        const clean = await runPackageScript([
          "listing:community-sync",
          "--clean-only",
          "--write",
        ]);
        console.log(`[tap] daily store record cleanup exited ${clean}`);
      } else {
        console.log(
          "[tap] skipping store record cleanup — ATSTORE_IDENTIFIER / ATSTORE_APP_PASSWORD not set",
        );
      }
    } finally {
      running = false;
    }
  };
  const next = new Date();
  next.setUTCHours(COMMUNITY_JOBS_HOUR_UTC, 0, 0, 0);
  if (next.getTime() <= Date.now()) next.setUTCDate(next.getUTCDate() + 1);
  console.log(
    `[tap] daily community jobs scheduled; next run ${next.toISOString()}`,
  );
  setTimeout(() => {
    void run();
    setInterval(() => void run(), 24 * 60 * 60 * 1000);
  }, next.getTime() - Date.now());
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
