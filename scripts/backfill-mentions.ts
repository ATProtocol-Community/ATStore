#!/usr/bin/env node
/**
 * Recover listing mentions for a window the Jetstream watcher missed (Jetstream only replays about
 * a day). Collects candidate posts from two sources:
 *   - microcosm Constellation backlinks for @-mentions of each listing's product account, and
 *   - public Bluesky post search for each listing's hosts and name (Constellation only indexes
 *     exact link targets, so it can't answer "any link on this domain"),
 * runs every post through the normal mention matcher, and inserts the hits (existing rows are left
 * alone). Dry run by default.
 *
 *   pnpm listing:backfill-mentions -- --since 2026-11-29T23:00:00Z --until 2026-12-04T09:00:00Z
 *   pnpm listing:backfill-mentions -- --since … --until … --apply
 */
import "dotenv/config";
import type { FacetSlice } from "#/lib/trending/mention-matcher";

import * as schema from "#/db/schema";
import { refreshListingPageSnapshot } from "#/lib/listing-page-snapshot";
import {
  collectUriFields,
  loadListingMentionIndex,
} from "#/lib/trending/jetstream-ingest";
import {
  excerptText,
  extractUrlsFromText,
  facetLinkUris,
  facetMentionHandles,
  hostnameFromUrl,
  isOnSharedListingHost,
  matchPostToListings,
} from "#/lib/trending/mention-matcher";
import { recomputeListingTrending } from "#/lib/trending/recompute-listing-trending";

const SEARCH_URL = "https://api.bsky.app/xrpc/app.bsky.feed.searchPosts";
const GET_POSTS_URL = "https://api.bsky.app/xrpc/app.bsky.feed.getPosts";
const BACKLINKS_URL =
  "https://constellation.microcosm.blue/xrpc/blue.microcosm.links.getBacklinks";
const MENTION_SOURCE =
  "app.bsky.feed.post:facets[app.bsky.richtext.facet].features[app.bsky.richtext.facet#mention].did";
const USER_AGENT = "atstore-mention-backfill";
const TID_CHARS = "234567abcdefghijklmnopqrstuvwxyz";
/**
 * Unauthenticated search only serves the first page (a cursor gets 403), so a
 * busy term is covered by splitting its window in half whenever a window comes
 * back full, down to this size, within a per-term request budget.
 */
const MIN_WINDOW_MS = 30 * 60 * 1000;
const MAX_REQUESTS_PER_TERM = 64;
const CONCURRENCY = 4;

type SearchPost = {
  uri: string;
  cid: string;
  author: { did: string; handle?: string };
  record: {
    text?: string;
    facets?: Array<unknown>;
    embed?: unknown;
    createdAt?: string;
  };
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Microseconds since epoch encoded in a TID record key, or null for non-TID keys. */
function tidMicros(rkey: string): number | null {
  if (!/^[2-7a-z]{13}$/.test(rkey)) return null;
  let n = 0n;
  for (const c of rkey) n = n * 32n + BigInt(TID_CHARS.indexOf(c));
  return Number(n >> 10n);
}

async function getJson<T>(url: string): Promise<T> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
    if (res.ok) return (await res.json()) as T;
    await sleep(2000 * 3 ** attempt);
  }
  throw new Error(`request failed: ${url}`);
}

/** Post URIs that @-mention `did` within the window, newest first from Constellation. */
async function mentionBacklinks(
  did: string,
  sinceUs: number,
  untilUs: number,
): Promise<Array<string>> {
  const uris: Array<string> = [];
  let cursor: string | undefined;
  for (let page = 0; page < 500; page++) {
    const params = new URLSearchParams({
      subject: did,
      source: MENTION_SOURCE,
      limit: "100",
    });
    if (cursor) params.set("cursor", cursor);
    const data = await getJson<{
      records: Array<{ did: string; collection: string; rkey: string }>;
      cursor?: string;
    }>(`${BACKLINKS_URL}?${params}`);
    let oldest = Number.POSITIVE_INFINITY;
    for (const r of data.records) {
      const t = tidMicros(r.rkey);
      if (t === null) continue;
      oldest = Math.min(oldest, t);
      if (t >= sinceUs && t < untilUs) {
        uris.push(`at://${r.did}/${r.collection}/${r.rkey}`);
      }
    }
    if (!data.cursor || data.records.length === 0 || oldest < sinceUs) break;
    cursor = data.cursor;
  }
  return uris;
}

async function hydratePosts(
  uris: Array<string>,
  into: Map<string, SearchPost>,
) {
  for (let i = 0; i < uris.length; i += 25) {
    const params = new URLSearchParams();
    for (const uri of uris.slice(i, i + 25)) params.append("uris", uri);
    const data = await getJson<{ posts: Array<SearchPost> }>(
      `${GET_POSTS_URL}?${params}`,
    );
    for (const post of data.posts) into.set(post.uri, post);
  }
}

async function fetchPage(params: URLSearchParams) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${SEARCH_URL}?${params}`);
    if (res.ok) {
      return (await res.json()) as { posts: Array<SearchPost> };
    }
    // 400: query rejected; 403: not allowed unauthenticated. Neither is transient.
    if (res.status === 400 || res.status === 403) return null;
    await sleep(5000 * 3 ** attempt);
  }
  throw new Error(`search failed for ${params.get("q")}`);
}

async function searchTerm(
  q: string,
  since: string,
  until: string,
  into: Map<string, SearchPost>,
) {
  const windows: Array<[number, number]> = [
    [Date.parse(since), Date.parse(until)],
  ];
  for (let requests = 0; requests < MAX_REQUESTS_PER_TERM; requests++) {
    const window = windows.shift();
    if (!window) return;
    const [start, end] = window;
    const data = await fetchPage(
      new URLSearchParams({
        q,
        since: new Date(start).toISOString(),
        until: new Date(end).toISOString(),
        limit: "100",
        sort: "latest",
      }),
    );
    if (!data) return;
    for (const post of data.posts) into.set(post.uri, post);
    if (data.posts.length >= 100 && end - start > MIN_WINDOW_MS) {
      const middle = Math.floor((start + end) / 2);
      windows.push([start, middle], [middle, end]);
    }
  }
}

async function main() {
  const since = arg("since");
  const until = arg("until");
  if (!process.env.DATABASE_URL?.trim() || !since || !until) {
    console.error("DATABASE_URL, --since and --until are required");
    process.exit(1);
  }
  const apply = process.argv.includes("--apply");
  const { db, dbClient } = await import("#/db/index.server");

  try {
    const index = await loadListingMentionIndex(db, true);

    const posts = new Map<string, SearchPost>();

    const accountRows = await db
      .select({ did: schema.storeListings.productAccountDid })
      .from(schema.storeListings);
    const accountDids = [
      ...new Set(accountRows.flatMap((r) => (r.did ? [r.did] : []))),
    ];
    const sinceUs = Date.parse(since) * 1000;
    const untilUs = Date.parse(until) * 1000;
    const mentionUris = new Set<string>();
    const didQueue = [...accountDids];
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        for (let did = didQueue.shift(); did; did = didQueue.shift()) {
          try {
            for (const uri of await mentionBacklinks(did, sinceUs, untilUs)) {
              mentionUris.add(uri);
            }
          } catch {
            console.log(`constellation failed for ${did}`);
          }
        }
      }),
    );
    console.log(
      `constellation: ${mentionUris.size} posts mentioning ${accountDids.length} accounts`,
    );
    await hydratePosts([...mentionUris], posts);
    console.log(`hydrated ${posts.size} posts`);

    const terms = new Set<string>();
    for (const row of index.listings) {
      for (const url of [row.externalUrl, row.sourceUrl]) {
        const host = url ? hostnameFromUrl(url)?.replace(/^www\./, "") : null;
        if (host && !isOnSharedListingHost(url)) terms.add(host);
      }
      const name = row.name.trim().toLowerCase();
      if (name.length >= 4) terms.add(name.includes(" ") ? `"${name}"` : name);
    }

    const queue = [...terms];
    let done = 0;
    const failed: Array<string> = [];
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        for (let term = queue.shift(); term; term = queue.shift()) {
          try {
            await searchTerm(term, since, until, posts);
          } catch {
            failed.push(term);
          }
          if (++done % 100 === 0) {
            console.log(
              `searched ${done}/${terms.size} terms, ${posts.size} posts`,
            );
          }
        }
      }),
    );
    console.log(`searched ${terms.size} terms, ${posts.size} unique posts`);
    if (failed.length > 0)
      console.log(`failed terms (${failed.length}):`, failed.join(", "));

    const rows: Array<typeof schema.storeListingMentions.$inferInsert> = [];
    for (const post of posts.values()) {
      const text = post.record.text ?? "";
      const facets = post.record.facets as FacetSlice[] | undefined;
      const hits = matchPostToListings({
        index,
        text,
        urls: [
          ...extractUrlsFromText(text),
          ...facetLinkUris(facets),
          ...collectUriFields(post.record.embed),
        ],
        facetHandles: facetMentionHandles(text, facets),
      });
      const createdAt = post.record.createdAt
        ? new Date(post.record.createdAt)
        : null;
      if (
        !createdAt ||
        createdAt < new Date(since) ||
        createdAt >= new Date(until)
      )
        continue;
      for (const hit of hits) {
        rows.push({
          storeListingId: hit.storeListingId,
          source: "search_backfill",
          postUri: post.uri,
          postCid: post.cid,
          authorDid: post.author.did,
          authorHandle: post.author.handle ?? null,
          postText: excerptText(text),
          postCreatedAt: createdAt,
          matchType: hit.matchType,
          matchConfidence: hit.confidence,
          matchEvidence: hit.evidence,
          indexedAt: new Date(),
        });
      }
    }

    const nameById = new Map(index.listings.map((r) => [r.id, r.slug]));
    const perListing = new Map<string, number>();
    for (const row of rows) {
      perListing.set(
        row.storeListingId,
        (perListing.get(row.storeListingId) ?? 0) + 1,
      );
    }
    console.table(
      [...perListing]
        .toSorted((a, b) => b[1] - a[1])
        .slice(0, 40)
        .map(([id, n]) => ({ slug: nameById.get(id), mentions: n })),
    );
    console.log(`${rows.length} mentions across ${perListing.size} listings`);

    if (!apply) {
      console.log("Dry run. Re-run with --apply to insert.");
      return;
    }

    let inserted = 0;
    for (let i = 0; i < rows.length; i += 500) {
      const result = await db
        .insert(schema.storeListingMentions)
        .values(rows.slice(i, i + 500))
        .onConflictDoNothing({
          target: [
            schema.storeListingMentions.storeListingId,
            schema.storeListingMentions.postUri,
          ],
        })
        .returning({ id: schema.storeListingMentions.id });
      inserted += result.length;
    }
    console.log(`inserted ${inserted} new mentions`);

    for (const id of perListing.keys()) {
      await recomputeListingTrending(db, id);
      try {
        await refreshListingPageSnapshot(db, id);
      } catch {
        // Non-fatal.
      }
    }
    console.log(`recomputed trending for ${perListing.size} listings`);
  } finally {
    await dbClient.end({ timeout: 5 });
  }
}

void main();
