/**
 * Tap ingest for the community-format records of listings we already have:
 *
 * - `fyi.atstore.listing.sidecar` marks a listing as converted (`community_at_uri`). It is the
 *   owner's opt-in: a community profile or entry without one never changes a listing.
 * - `community.lexicon.app.entry` / `.profile` edits — including ones made outside AT Store — are
 *   applied to the listing they belong to.
 *
 * Nothing here creates a listing. `listing.detail` is written alongside and still does that.
 */
import type { Database } from "#/db/index.server";
import type { StoreListing } from "#/db/schema";
import type { ListingLink } from "#/lib/atproto/listing-record";

import * as TID from "@atcute/tid";
import * as schema from "#/db/schema";
import { normalizeAppTags } from "#/lib/app-tags";
import { blobLikeToBskyCdnUrl } from "#/lib/atproto/blob-cdn-url";
import { listingLinkTypeForRole } from "#/lib/atproto/community-app-record";
import {
  communityRecordUri,
  communityTarget,
} from "#/lib/atproto/community-listing-records";
import {
  normalizeListingLinks,
  normalizeListingTeam,
} from "#/lib/atproto/listing-record";
import { COLLECTION, NSID } from "#/lib/atproto/nsids";
import {
  isSourceUrlUniqueViolation,
  recordTimestamp,
} from "#/lib/atproto/tap-listing-sync";
import { refreshListingPageSnapshot } from "#/lib/listing-page-snapshot";
import { and, eq, ne, or } from "drizzle-orm";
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

/** Apply an entry or profile to its listing, when it is newer than what the listing shows. */
export async function upsertCommunityAppFromTap(input: {
  db: Database;
  did: string;
  collection: string;
  rkey: string;
  record: CommunityApp;
}): Promise<void> {
  const { db, did, record } = input;
  const uri = `at://${did}/${input.collection}/${input.rkey}`;
  const t = schema.storeListings;
  const [row] = await db
    .select({
      id: t.id,
      categorySlugs: t.categorySlugs,
      sourceUpdatedAt: t.sourceUpdatedAt,
    })
    .from(t)
    .where(and(eq(t.communityAtUri, uri), eq(t.repoDid, did)))
    .limit(1);
  if (!row) return;

  const updatedAt = recordTimestamp(record.updatedAt);
  if (row.sourceUpdatedAt && updatedAt <= row.sourceUpdatedAt) return;

  try {
    await db
      .update(t)
      .set({
        ...communityAppToListingFields(record, did, row),
        sourceUpdatedAt: updatedAt,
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
    .set({ communityAtUri: null })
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
  const uris =
    collection === COLLECTION.listingSidecar
      ? (["app.entry", "app.profile"] as const).map((format) =>
          communityRecordUri(did, { format, rkey }),
        )
      : [`at://${did}/${collection}/${rkey}`];
  await db
    .update(t)
    .set({ communityAtUri: null, communityRemovedAt: commitTime(rev) })
    .where(
      and(
        eq(t.repoDid, did),
        or(...uris.map((uri) => eq(t.communityAtUri, uri))),
      ),
    );
}
