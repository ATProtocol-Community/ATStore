#!/usr/bin/env node
/**
 * Publishes `community.lexicon.app.entry` + `fyi.atstore.listing.sidecar` for the listings the
 * store hosts, and removes them for listings whose owner has since moved them to their own account.
 * Safe to repeat. See "Never publish for an owner who moved their listing" in
 * `docs/community-lexicon-plan.md`.
 *
 *   pnpm listing:community-sync                       # say what would change
 *   pnpm listing:community-sync --write
 *   pnpm listing:community-sync --clean-only --write  # daily
 *   pnpm listing:community-sync --include=spark,kich  # publish these after reviewing them
 *
 * Env: `DATABASE_URL`; `ATSTORE_REPO_DID` or the store login; to write, the store login and
 * `COMMUNITY_APP_RECORDS=1`. Optional `COMMUNITY_SYNC_RELAY`.
 */
import "dotenv/config";
import type { Client } from "@atcute/client";
import type {
  ListingForStoreEntry,
  OtherAccountListing,
} from "#/lib/atproto/community-backfill";

import * as schema from "#/db/schema";
import {
  decideBackfill,
  decideCleanup,
} from "#/lib/atproto/community-backfill";
import {
  applyListingWrites,
  communityAppRecordsEnabled,
  communityRecordUri,
  communityTarget,
  deleteCommunityRecords,
  prepareCommunityWrites,
  shrinkListingBlobs,
} from "#/lib/atproto/community-listing-records";
import {
  listReposByCollection,
  paginateListRecords,
  rkeyFromCollectionAtUri,
} from "#/lib/atproto/list-records";
import { COLLECTION } from "#/lib/atproto/nsids";
import {
  createAtstorePublishClient,
  getAtstoreRepoDid,
} from "#/lib/atproto/publish-directory-listing";
import { fetchListingDetailRecord } from "#/lib/atproto/repo-records";
import { resolveAtprotoPdsBaseUrl } from "#/lib/atproto/resolve-atproto-pds";
import { recordTimestamp } from "#/lib/atproto/tap-listing-sync";
import { and, arrayContains, eq, isNotNull, isNull, or } from "drizzle-orm";

import { db, dbClient } from "../src/db/index.server";

const LOG = "[community-sync]";
const t = schema.storeListings;

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Every `listing.detail` outside the store's account, plus the accounts we couldn't read. */
async function readOtherAccounts(storeDid: string): Promise<{
  others: Array<OtherAccountListing>;
  unreadable: Set<string>;
}> {
  const relay =
    process.env.COMMUNITY_SYNC_RELAY?.trim() ||
    "https://relay1.us-east.bsky.network";
  const [fromRelay, fromDb] = await Promise.all([
    listReposByCollection(relay, COLLECTION.listingDetail),
    db.selectDistinct({ did: t.repoDid }).from(t).where(isNotNull(t.repoDid)),
  ]);
  const queue = [
    ...new Set([...fromRelay, ...fromDb.flatMap(({ did }) => did ?? [])]),
  ].filter((did) => did !== storeDid);

  const others: Array<OtherAccountListing> = [];
  const unreadable = new Set<string>();
  async function worker() {
    for (let did = queue.pop(); did; did = queue.pop()) {
      try {
        const pds = await resolveAtprotoPdsBaseUrl(did);
        if (!pds) throw new Error("no PDS");
        for await (const row of paginateListRecords(
          pds,
          did,
          COLLECTION.listingDetail,
        )) {
          const value = (row.value ?? {}) as Record<string, unknown>;
          others.push({
            uri: row.uri,
            did,
            slug: str(value.slug),
            externalUrl: str(value.externalUrl),
            migratedFromAtUri: str(value.migratedFromAtUri),
          });
        }
      } catch {
        unreadable.add(did);
      }
    }
  }
  await Promise.all(Array.from({ length: 10 }, worker));
  return { others, unreadable };
}

async function publishListing(
  client: Client,
  storeDid: string,
  row: { id: string; rkey: string },
): Promise<void> {
  const current = await fetchListingDetailRecord(client, storeDid, row.rkey);
  if (!current) throw new Error("the store no longer has its listing.detail");

  const fitted = await shrinkListingBlobs(client, storeDid, current.value);
  const shrunk = fitted !== current.value;
  const detail = shrunk
    ? { ...fitted, updatedAt: new Date().toISOString() }
    : fitted;
  const prepared = await prepareCommunityWrites(client, {
    repo: storeDid,
    detail,
    target: communityTarget("app.entry", row.rkey),
  });
  if (!prepared.ok) throw new Error(prepared.reason);

  // Its owner may have claimed it while this was running.
  const stillOurs = and(
    eq(t.id, row.id),
    eq(t.repoDid, storeDid),
    eq(t.rkey, row.rkey),
  );
  const [before] = await db.select({ id: t.id }).from(t).where(stillOurs);
  if (!before) throw new Error("its owner just moved it");

  await applyListingWrites(client, storeDid, [
    ...prepared.writes,
    ...(shrunk
      ? [
          {
            action: "update" as const,
            collection: COLLECTION.listingDetail,
            rkey: row.rkey,
            value: detail as unknown as Record<string, unknown>,
          },
        ]
      : []),
  ]);
  const saved = await db
    .update(t)
    .set({
      communityAtUri: prepared.uri,
      communityRemovedAt: null,
      sourceUpdatedAt: recordTimestamp(detail.updatedAt),
    })
    .where(stillOurs)
    .returning({ id: t.id });
  if (saved.length === 0) {
    await deleteCommunityRecords(client, storeDid, prepared.uri);
    throw new Error("its owner just moved it; removed again");
  }
}

async function main() {
  const args = process.argv.slice(2);
  const write = args.includes("--write");
  const cleanOnly = args.includes("--clean-only");
  const include = new Set(
    args
      .filter((arg) => arg.startsWith("--include="))
      .flatMap((arg) => arg.slice("--include=".length).split(",")),
  );
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("DATABASE_URL is required");
  }
  if (write && !cleanOnly && !communityAppRecordsEnabled()) {
    throw new Error("Set COMMUNITY_APP_RECORDS=1 to publish");
  }

  const storeDid = await getAtstoreRepoDid();
  let client: Client | undefined;
  if (write) {
    const login = await createAtstorePublishClient();
    if (login.repoDid !== storeDid) {
      throw new Error(`Logged in as ${login.repoDid}, not the store`);
    }
    client = login.client;
  }
  console.log(`${LOG} store ${storeDid}${write ? "" : " (dry run)"}`);

  const { others, unreadable } = await readOtherAccounts(storeDid);
  console.log(
    `${LOG} ${others.length} listing record(s) in other accounts; ${unreadable.size} account(s) unreadable`,
  );
  for (const did of unreadable) console.log(`${LOG}   unreadable ${did}`);

  const counts = { deleted: 0, published: 0, moved: 0, review: 0, failed: 0 };

  // Remove what the store shouldn't publish any more.
  const pds = await resolveAtprotoPdsBaseUrl(storeDid);
  if (!pds) throw new Error(`no PDS for ${storeDid}`);
  const storeRkeys = new Set<string>();
  for (const collection of [
    COLLECTION.communityAppEntry,
    COLLECTION.listingSidecar,
  ]) {
    for await (const row of paginateListRecords(pds, storeDid, collection)) {
      const rkey = rkeyFromCollectionAtUri(row.uri, collection);
      if (rkey) storeRkeys.add(rkey);
    }
  }
  for (const rkey of storeRkeys) {
    const detailUri = `at://${storeDid}/${COLLECTION.listingDetail}/${rkey}`;
    const matches = await db
      .select({
        atUri: t.atUri,
        slug: t.slug,
        repoDid: t.repoDid,
        verificationStatus: t.verificationStatus,
      })
      .from(t)
      .where(
        or(
          eq(t.atUri, detailUri),
          eq(t.migratedFromAtUri, detailUri),
          arrayContains(t.priorAtUris, [detailUri]),
        ),
      );
    // Anyone can claim to have migrated from this record; the listing that uses it now decides.
    const listing: ListingForStoreEntry | undefined =
      matches.find((match) => match.atUri === detailUri) ?? matches[0];
    const decision = decideCleanup(
      storeDid,
      detailUri,
      listing ?? null,
      others,
    );
    if (decision.action === "keep") continue;
    console.log(`${LOG} ${decision.action} record ${rkey}: ${decision.reason}`);
    if (decision.action === "review") {
      counts.review++;
      continue;
    }
    if (client) {
      await deleteCommunityRecords(
        client,
        storeDid,
        communityRecordUri(storeDid, communityTarget("app.entry", rkey)),
      );
    }
    counts.deleted++;
  }

  if (!cleanOnly) {
    const rows = await db
      .select({
        id: t.id,
        slug: t.slug,
        atUri: t.atUri,
        rkey: t.rkey,
        externalUrl: t.externalUrl,
        productAccountDid: t.productAccountDid,
        communityRemovedAt: t.communityRemovedAt,
      })
      .from(t)
      .where(
        and(
          eq(t.repoDid, storeDid),
          eq(t.verificationStatus, "verified"),
          isNull(t.communityAtUri),
        ),
      )
      .orderBy(t.slug);
    for (const { atUri, rkey, ...row } of rows) {
      // Games published from their own record have no AT Store listing to convert.
      if (!rkey || !atUri?.includes(`/${COLLECTION.listingDetail}/`)) continue;
      if (row.communityRemovedAt && !include.has(row.slug)) {
        counts.review++;
        console.log(
          `${LOG} review ${row.slug}: its record was deleted by hand`,
        );
        continue;
      }
      const decision = decideBackfill({ ...row, atUri }, others, unreadable);
      if (decision.action === "moved") {
        counts.moved++;
        console.log(`${LOG} skip ${row.slug}: moved to ${decision.to}`);
        continue;
      }
      if (decision.action === "review" && !include.has(row.slug)) {
        counts.review++;
        console.log(`${LOG} review ${row.slug}: ${decision.reason}`);
        continue;
      }
      try {
        if (client)
          await publishListing(client, storeDid, { id: row.id, rkey });
        counts.published++;
        console.log(`${LOG} publish ${row.slug}`);
      } catch (error) {
        counts.failed++;
        console.error(`${LOG} failed ${row.slug}:`, error);
      }
    }
  }

  console.log(`${LOG} ${write ? "done" : "would do"}`, counts);
  if (counts.failed > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => dbClient.end({ timeout: 5 }));
