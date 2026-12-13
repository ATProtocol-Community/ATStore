#!/usr/bin/env node
/**
 * Finds every `community.lexicon.app.profile` / `.entry` on the network and runs it through the
 * same code as Tap ingest: updates for converted listings, and apps AT Store doesn't list yet go
 * into the admin approval queue. Also registers those repos with Tap, which otherwise only follows
 * repos with an `fyi.atstore.profile`, so their later edits stream in. Safe to repeat; run daily
 * to pick up apps that started publishing since; Tap Sync runs it every day at 09:00 UTC.
 *
 *   pnpm listing:community-discover
 *
 * Env: `DATABASE_URL`, `ATSTORE_REPO_DID`; optional `TAP_URL` + `TAP_ADMIN_PASSWORD`,
 * `COMMUNITY_SYNC_RELAY`.
 */
import "dotenv/config";
import { Tap } from "@atproto/tap";
import {
  listReposByCollection,
  paginateListRecords,
  rkeyFromCollectionAtUri,
} from "#/lib/atproto/list-records";
import { COMMUNITY_APP_NSID } from "#/lib/atproto/nsids";
import { resolveAtprotoPdsBaseUrl } from "#/lib/atproto/resolve-atproto-pds";
import {
  tryParseCommunityAppRecord,
  upsertCommunityAppFromTap,
} from "#/lib/atproto/tap-community-sync";
import { normalizeTapUrlForRailway } from "#/lib/atproto/tap-railway-url";

import { db, dbClient } from "../src/db/index.server";

const LOG = "[community-discover]";

async function main() {
  if (!process.env.DATABASE_URL?.trim())
    throw new Error("DATABASE_URL is required");
  const relay =
    process.env.COMMUNITY_SYNC_RELAY?.trim() ||
    "https://relay1.us-east.bsky.network";
  const storeDid = process.env.ATSTORE_REPO_DID?.trim();

  const allRepos = new Set<string>();
  let records = 0;
  let failed = 0;
  for (const collection of Object.values(COMMUNITY_APP_NSID)) {
    const repos = await listReposByCollection(relay, collection);
    console.log(`${LOG} ${repos.length} repo(s) publish ${collection}`);
    for (const did of repos) {
      if (did === storeDid) continue;
      allRepos.add(did);
      try {
        const pds = await resolveAtprotoPdsBaseUrl(did);
        if (!pds) throw new Error("no PDS");
        for await (const row of paginateListRecords(pds, did, collection)) {
          const rkey = rkeyFromCollectionAtUri(row.uri, collection);
          const parsed = tryParseCommunityAppRecord(
            row.value as Record<string, unknown>,
          );
          if (!rkey || !parsed.ok) continue;
          records++;
          await upsertCommunityAppFromTap({
            db,
            did,
            collection,
            rkey,
            record: parsed.record,
          });
        }
      } catch (error) {
        failed++;
        console.warn(`${LOG} ${did} ${collection} failed:`, error);
      }
    }
  }
  console.log(`${LOG} ${records} record(s) checked; ${failed} repo(s) failed`);

  const rawTapUrl = process.env.TAP_URL?.trim();
  if (rawTapUrl) {
    const adminPassword = process.env.TAP_ADMIN_PASSWORD?.trim();
    const tap = new Tap(
      normalizeTapUrlForRailway(rawTapUrl),
      adminPassword ? { adminPassword } : {},
    );
    const dids = [...allRepos];
    for (let i = 0; i < dids.length; i += 100) {
      await tap.addRepos(dids.slice(i, i + 100));
    }
    console.log(`${LOG} registered ${dids.length} repo(s) with Tap`);
  }
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(`${LOG} failed`, error);
    process.exitCode = 1;
  })
  .finally(() => dbClient.end({ timeout: 5 }));
