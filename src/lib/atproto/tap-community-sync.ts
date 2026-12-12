/**
 * Tap ingest for the community-format records of listings we already have:
 *
 * - `fyi.atstore.listing.sidecar` marks a listing as converted (`community_at_uri`). It is the
 *   owner's opt-in: a community profile or entry without one never changes a listing.
 * - `community.lexicon.app.entry` / `.profile` edits — including ones made outside AT Store — are
 *   applied to the listing they belong to.
 *
 * - A community record with no AT Store listing (no sidecar, and no listing for the same app) goes
 *   into the admin approval queue as a new listing. Its page is built from that record and edited
 *   wherever it was published, like a game-only listing from atmosphere.games.
 */
import type { Database } from "#/db/index.server";
import type { StoreListing } from "#/db/schema";
import type { ListingLink } from "#/lib/atproto/listing-record";

import * as TID from "@atcute/tid";
import * as schema from "#/db/schema";
import { normalizeAppTags } from "#/lib/app-tags";
import { blobLikeToBskyCdnUrl } from "#/lib/atproto/blob-cdn-url";
import { listingLinkTypeForRole } from "#/lib/atproto/community-app-record";
import { comparableUrl } from "#/lib/atproto/community-backfill";
import {
  communityRecordUri,
  communityTarget,
} from "#/lib/atproto/community-listing-records";
import {
  normalizeListingLinks,
  normalizeListingTeam,
} from "#/lib/atproto/listing-record";
import { priorAtUrisKeepingCommunityUri } from "#/lib/atproto/listing-subject";
import { COLLECTION, COMMUNITY_APP_NSID, NSID } from "#/lib/atproto/nsids";
import { resolveAtprotoPdsBaseUrl } from "#/lib/atproto/resolve-atproto-pds";
import {
  isSourceUrlUniqueViolation,
  recordTimestamp,
} from "#/lib/atproto/tap-listing-sync";
import { fetchBlueskyPublicProfileFields } from "#/lib/bluesky-public-profile";
import { isCommunityOnlyListing } from "#/lib/community-listing";
import {
  RESERVED_STORE_LISTING_SLUGS,
  slugifyDirectoryListingName,
} from "#/lib/directory-listing-slugs";
import { refreshListingPageSnapshot } from "#/lib/listing-page-snapshot";
import { syncListingWebApp } from "#/lib/listing-web-app-sync";
import { and, eq, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

const DEFS = "community.lexicon.app.defs";

const communityAppSchema = z.object({
  name: z.string().trim().min(1).max(640),
  description: z.string().optional(),
  longDescription: z.string().optional(),
  images: z
    .array(
      z.object({
        purpose: z.string().optional(),
        image: z.unknown(),
        uri: z.string().optional(),
      }),
    )
    .optional(),
  tags: z.array(z.string()).optional(),
  links: z
    .array(
      z.object({
        uri: z.string().min(1),
        label: z.string().optional(),
        role: z.string().optional(),
      }),
    )
    .min(1),
  profileDid: z.string().optional(),
  updatedAt: z.string().optional(),
});

const sidecarSchema = z.object({
  slug: z.string().trim().min(1),
  categorySlug: z.array(z.string().trim().min(1)).min(1),
  team: z
    .array(z.object({ did: z.string(), role: z.string().optional() }))
    .optional(),
  updatedAt: z.string(),
});

type CommunityApp = z.infer<typeof communityAppSchema>;
type Sidecar = z.infer<typeof sidecarSchema>;

type ParseResult<T> =
  | { ok: true; record: T }
  | { ok: false; reason: string; stage: string; zodError?: z.ZodError };

function parseWith<T>(
  parser: z.ZodType<T>,
  body: Record<string, unknown> | undefined,
): ParseResult<T> {
  const parsed = parser.safeParse(body);
  return parsed.success
    ? { ok: true, record: parsed.data }
    : {
        ok: false,
        reason: parsed.error.message,
        stage: "zod",
        zodError: parsed.error,
      };
}

export function tryParseCommunityAppRecord(
  body: Record<string, unknown> | undefined,
): ParseResult<CommunityApp> {
  return parseWith(communityAppSchema, body);
}

export function tryParseListingSidecarRecord(
  body: Record<string, unknown> | undefined,
): ParseResult<Sidecar> {
  return parseWith(sidecarSchema, body);
}

function httpUrl(uri: string): string | undefined {
  try {
    const { protocol } = new URL(uri);
    return protocol === "https:" || protocol === "http:" ? uri : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Columns a community record sets on its listing. Images it links to by URL instead of uploading
 * are ignored, keeping what the listing has: we only serve images from the account's own repo.
 */
export function communityAppToListingFields(
  record: CommunityApp,
  did: string,
  row: Pick<StoreListing, "categorySlugs">,
): Partial<StoreListing> {
  const [website, ...rest] = record.links;
  const externalUrl = website ? httpUrl(website.uri) : undefined;
  const links = normalizeListingLinks(
    rest.flatMap((link): Array<ListingLink> => {
      if (link.role === `${DEFS}#linkRoleWebManifest`) return [];
      return [
        {
          type: listingLinkTypeForRole(link.role) ?? "other",
          url: link.uri,
          ...(link.label
            ? { label: link.label }
            : link.role === `${DEFS}#linkRoleFDroid`
              ? { label: "F-Droid" }
              : {}),
        },
      ];
    }),
  );

  /** Uploaded image URLs for a purpose, or undefined when any of them is only a link. */
  const imagesFor = (purpose: string): Array<string> | undefined => {
    const matching = (record.images ?? []).filter(
      (image) => image.purpose === `${DEFS}#purpose${purpose}`,
    );
    const urls = matching.flatMap((image) => {
      const url = blobLikeToBskyCdnUrl(image.image, did);
      return url ? [url] : [];
    });
    return urls.length === matching.length ? urls : undefined;
  };
  const [icon] = imagesFor("Icon") ?? [];
  const heroes = imagesFor("Hero");
  const screenshots = imagesFor("Screenshot");

  return {
    name: record.name,
    ...(record.description?.trim()
      ? { tagline: record.description.trim() }
      : {}),
    fullDescription: record.longDescription?.trim() || null,
    ...(externalUrl ? { externalUrl, sourceUrl: externalUrl } : {}),
    links,
    ...(icon ? { iconUrl: icon } : {}),
    ...(heroes ? { heroImageUrl: heroes[0] ?? null } : {}),
    ...(screenshots ? { screenshotUrls: screenshots.slice(0, 4) } : {}),
    // Only app listings carry tags.
    ...(row.categorySlugs.some((slug) => slug.startsWith("apps/"))
      ? { appTags: normalizeAppTags(record.tags ?? []) }
      : {}),
  };
}

async function refreshSnapshot(db: Database, id: string) {
  try {
    await refreshListingPageSnapshot(db, id);
  } catch (error) {
    console.warn(
      `[tap-community] page snapshot refresh failed id=${id}`,
      error,
    );
  }
}

type ListingIdentity = {
  sourceUrl: string | null;
  externalUrl: string | null;
  repoDid: string | null;
  productAccountDid: string | null;
};

/**
 * An existing listing for the app a community record describes: the same website, or for a
 * profile (where the account is the app) a listing from or about that account.
 */
export function findListingForCommunityApp<T extends ListingIdentity>(
  rows: ReadonlyArray<T>,
  app: { did: string; isProfile: boolean; url: string },
): T | undefined {
  const url = comparableUrl(app.url);
  return rows.find(
    (row) =>
      (url !== null &&
        (comparableUrl(row.externalUrl) === url ||
          comparableUrl(row.sourceUrl) === url)) ||
      (app.isProfile &&
        (row.repoDid === app.did || row.productAccountDid === app.did)),
  );
}

/** Whether AT Store wrote this record: ours always have a sidecar under the same key. */
async function hasSidecar(
  did: string,
  rkey: string,
): Promise<boolean | "unknown"> {
  try {
    const pds = await resolveAtprotoPdsBaseUrl(did);
    if (!pds) return "unknown";
    const url = new URL("/xrpc/com.atproto.repo.getRecord", `${pds}/`);
    url.searchParams.set("repo", did);
    url.searchParams.set("collection", COLLECTION.listingSidecar);
    url.searchParams.set("rkey", rkey);
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (res.ok) return true;
    return res.status === 400 || res.status === 404 ? false : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * A free slug for a new app listing. It also names the listing's `apps/<slug>` category, so it
 * can't be a segment other listings already use, or one of the reserved `/products/*` routes.
 */
async function uniqueListingSlug(db: Database, name: string): Promise<string> {
  const base = slugifyDirectoryListingName(name);
  const t = schema.storeListings;
  const isTaken = async (slug: string) => {
    if (RESERVED_STORE_LISTING_SLUGS.has(slug)) return true;
    const segment = `apps/${slug}`;
    const [row] = await db
      .select({ id: t.id })
      .from(t)
      .where(
        sql`${t.slug} = ${slug} OR EXISTS (SELECT 1 FROM unnest(${t.categorySlugs}) AS c WHERE c = ${segment} OR c LIKE ${`${segment}/%`})`,
      )
      .limit(1);
    return row !== undefined;
  };
  if (!(await isTaken(base))) return base;
  for (let i = 2; ; i++) {
    if (!(await isTaken(`${base}-${i}`))) return `${base}-${i}`;
  }
}

async function checkWebApp(
  db: Database,
  listing: { id: string; externalUrl: string | null },
) {
  try {
    await syncListingWebApp(db, listing, { onlyIfUrlChanged: true });
  } catch (error) {
    console.warn(
      `[tap-community] web app check failed id=${listing.id}`,
      error,
    );
  }
}

async function productAccountFor(did: string | null) {
  if (!did) return { productAccountDid: null, productAccountHandle: null };
  const profile = await fetchBlueskyPublicProfileFields(did);
  return {
    productAccountDid: did,
    productAccountHandle: profile?.handle ?? null,
  };
}

/** Put a community app AT Store doesn't list yet into the admin approval queue. */
async function queueUnlistedCommunityApp(input: {
  db: Database;
  did: string;
  collection: string;
  rkey: string;
  uri: string;
  record: CommunityApp;
  /** For tests. */
  checkSidecar?: typeof hasSidecar;
}): Promise<void> {
  const { db, did, collection, rkey, uri, record } = input;
  if (did === process.env.ATSTORE_REPO_DID?.trim()) return;
  const [dismissed] = await db
    .select({ atUri: schema.communityAppDismissals.atUri })
    .from(schema.communityAppDismissals)
    .where(eq(schema.communityAppDismissals.atUri, uri))
    .limit(1);
  if (dismissed) {
    console.log(`[tap-community] not queueing ${uri} — its owner removed it`);
    return;
  }
  const isProfile = collection === COMMUNITY_APP_NSID.profile;
  const fields = communityAppToListingFields(record, did, {
    categorySlugs: ["apps/"],
  });
  if (!fields.externalUrl) {
    console.log(`[tap-community] not queueing ${uri} — no website link`);
    return;
  }

  const sidecar = await (input.checkSidecar ?? hasSidecar)(did, rkey);
  if (sidecar !== false) {
    if (sidecar === "unknown") {
      console.warn(
        `[tap-community] not queueing ${uri} yet — couldn't read its repo`,
      );
    }
    return;
  }

  const t = schema.storeListings;
  const rows = await db
    .select({
      slug: t.slug,
      sourceUrl: t.sourceUrl,
      externalUrl: t.externalUrl,
      repoDid: t.repoDid,
      productAccountDid: t.productAccountDid,
    })
    .from(t);
  const match = findListingForCommunityApp(rows, {
    did,
    isProfile,
    url: fields.externalUrl,
  });
  if (match) {
    console.log(
      `[tap-community] not queueing ${uri} — it's listing ${match.slug}`,
    );
    return;
  }

  const { productAccountDid, productAccountHandle } = await productAccountFor(
    isProfile ? did : record.profileDid?.trim() || null,
  );
  const slug = await uniqueListingSlug(db, record.name);
  const [inserted] = await db
    .insert(t)
    .values({
      ...fields,
      name: record.name,
      slug,
      sourceUrl: fields.externalUrl,
      externalUrl: fields.externalUrl,
      categorySlugs: [`apps/${slug}`],
      atUri: uri,
      communityAtUri: uri,
      repoDid: did,
      rkey,
      sourceAccountDid: did,
      verificationStatus:
        process.env.LOCAL_VERIFY_ALL_TAP_LISTINGS === "1"
          ? "verified"
          : "unverified",
      productAccountDid,
      productAccountHandle,
      listingType: "app",
      sourceUpdatedAt: recordTimestamp(record.updatedAt),
      updatedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning({ id: t.id });
  if (!inserted) {
    console.warn(`[tap-community] not queueing ${uri} — slug or website taken`);
    return;
  }
  console.log(`[tap-community] queued ${uri} as ${slug} for approval`);
  await checkWebApp(db, { id: inserted.id, externalUrl: fields.externalUrl });
  await refreshSnapshot(db, inserted.id);
}

/** Apply an entry or profile to its listing, when it is newer than what the listing shows. */
export async function upsertCommunityAppFromTap(input: {
  db: Database;
  did: string;
  collection: string;
  rkey: string;
  record: CommunityApp;
  /** For tests. */
  checkSidecar?: typeof hasSidecar;
}): Promise<void> {
  const { db, did, record } = input;
  const uri = `at://${did}/${input.collection}/${input.rkey}`;
  const t = schema.storeListings;
  const [row] = await db
    .select({
      id: t.id,
      atUri: t.atUri,
      verificationStatus: t.verificationStatus,
      categorySlugs: t.categorySlugs,
      sourceUpdatedAt: t.sourceUpdatedAt,
      productAccountDid: t.productAccountDid,
      externalUrl: t.externalUrl,
    })
    .from(t)
    .where(and(eq(t.communityAtUri, uri), eq(t.repoDid, did)))
    .limit(1);
  if (!row) {
    await queueUnlistedCommunityApp({ ...input, uri });
    return;
  }

  const updatedAt = recordTimestamp(record.updatedAt);
  if (row.sourceUpdatedAt && updatedAt <= row.sourceUpdatedAt) return;

  const communityOnly = isCommunityOnlyListing(row);
  const fields = communityAppToListingFields(record, did, row);
  // An entry about an app names the app's account; follow it when the developer changes it.
  const nextProductDid =
    communityOnly && input.collection === COMMUNITY_APP_NSID.entry
      ? record.profileDid?.trim() || null
      : row.productAccountDid;
  const productAccount =
    nextProductDid === row.productAccountDid
      ? {}
      : await productAccountFor(nextProductDid);

  try {
    await db
      .update(t)
      .set({
        ...fields,
        ...productAccount,
        sourceUpdatedAt: updatedAt,
        // A rejected app that changes its record goes back in the queue, like a resubmission.
        ...(row.atUri === uri && row.verificationStatus === "rejected"
          ? { verificationStatus: "unverified" }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(t.id, row.id));
  } catch (error) {
    if (isSourceUrlUniqueViolation(error)) {
      console.warn(
        `[tap-community] skip ${uri} — another listing already owns its website URL`,
      );
      return;
    }
    throw error;
  }
  console.log(`[tap-community] applied ${uri}`);
  if (communityOnly && row.verificationStatus !== "rejected") {
    await checkWebApp(db, {
      id: row.id,
      externalUrl: fields.externalUrl ?? row.externalUrl,
    });
  }
  await refreshSnapshot(db, row.id);
}

/** Mark the listing a sidecar belongs to as converted, and apply its categories and team. */
export async function upsertListingSidecarFromTap(input: {
  db: Database;
  did: string;
  rkey: string;
  record: Sidecar;
}): Promise<void> {
  const { db, did, rkey, record } = input;
  const t = schema.storeListings;
  const target = communityTarget(
    rkey === "self" ? "app.profile" : "app.entry",
    rkey,
  );
  // An entry's sidecar has the listing's own key; a profile's is `self`, so go by slug.
  const [row] = await db
    .select({
      id: t.id,
      sourceUpdatedAt: t.sourceUpdatedAt,
      communityRemovedAt: t.communityRemovedAt,
    })
    .from(t)
    .where(
      and(
        eq(t.repoDid, did),
        target.format === "app.entry"
          ? eq(t.rkey, rkey)
          : eq(t.slug, record.slug),
      ),
    )
    .limit(1);
  if (!row) {
    console.log(
      `[tap-community] no listing for sidecar at://${did}/${NSID.listingSidecar}/${rkey} slug=${record.slug}`,
    );
    return;
  }

  const updatedAt = recordTimestamp(record.updatedAt);
  // Deleting only the entry or profile leaves this sidecar behind; that isn't opting back in.
  if (row.communityRemovedAt && updatedAt <= row.communityRemovedAt) return;
  const isNewer = !row.sourceUpdatedAt || updatedAt > row.sourceUpdatedAt;
  const uri = communityRecordUri(did, target);
  // A profile's sidecar can be pointed at another of the account's listings; only one can hold it.
  await db
    .update(t)
    .set({
      priorAtUris: priorAtUrisKeepingCommunityUri(t),
      communityAtUri: null,
    })
    .where(and(eq(t.communityAtUri, uri), ne(t.id, row.id)));
  await db
    .update(t)
    .set({
      communityAtUri: uri,
      communityRemovedAt: null,
      ...(isNewer
        ? {
            categorySlugs: record.categorySlug,
            team: normalizeListingTeam(record.team ?? null),
            updatedAt: new Date(),
          }
        : {}),
    })
    .where(eq(t.id, row.id));
  if (isNewer) await refreshSnapshot(db, row.id);
}

/** When a commit was made, from its `rev`. */
function commitTime(rev: string): Date {
  try {
    return recordTimestamp(
      new Date(TID.parse(rev).timestamp / 1000).toISOString(),
    );
  } catch {
    return new Date();
  }
}

/**
 * A deleted community record or sidecar: the listing goes back to `listing.detail` only, and stays
 * that way until its owner asks otherwise. Our own deletes don't land here, because they come after
 * the listing is gone or has moved to another account.
 */
export async function removeCommunityRecordFromTap(input: {
  db: Database;
  did: string;
  collection: string;
  rkey: string;
  rev: string;
}): Promise<void> {
  const { db, did, collection, rkey, rev } = input;
  const t = schema.storeListings;

  // A listing built from this record goes with it. Rejected ones stay, so the rejection sticks.
  const [communityOnly] = await db
    .select({ id: t.id, verificationStatus: t.verificationStatus })
    .from(t)
    .where(
      and(eq(t.repoDid, did), eq(t.atUri, `at://${did}/${collection}/${rkey}`)),
    )
    .limit(1);
  if (communityOnly) {
    if (communityOnly.verificationStatus !== "rejected") {
      await db.delete(t).where(eq(t.id, communityOnly.id));
      console.log(`[tap-community] removed listing ${communityOnly.id}`);
    }
    return;
  }
  const uris =
    collection === COLLECTION.listingSidecar
      ? (["app.entry", "app.profile"] as const).map((format) =>
          communityRecordUri(did, { format, rkey }),
        )
      : [`at://${did}/${collection}/${rkey}`];
  await db
    .update(t)
    .set({
      priorAtUris: priorAtUrisKeepingCommunityUri(t),
      communityAtUri: null,
      communityRemovedAt: commitTime(rev),
    })
    .where(
      and(
        eq(t.repoDid, did),
        or(...uris.map((uri) => eq(t.communityAtUri, uri))),
      ),
    );
}
