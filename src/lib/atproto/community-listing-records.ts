/**
 * Builds and writes the community-format records for a listing: a `community.lexicon.app.entry` (or
 * the account's `community.lexicon.app.profile`) and the `fyi.atstore.listing.sidecar` holding what
 * that schema can't. Both live in the listing's repo under one record key — that pairing is the
 * only link between them. See `docs/community-lexicon-plan.md`.
 */
import type { ComAtprotoRepoApplyWrites } from "@atcute/atproto";
import type { Client } from "@atcute/client";
import type { Blob as AtprotoBlob } from "@atcute/lexicons/interfaces";
import type { InferInput } from "@atcute/lexicons/validations";
import type {
  CommunityAppFormat,
  CommunityAppImage,
  CommunityAppLink,
  ListingImageAlt,
} from "#/lib/atproto/community-app-record";
import type {
  FyiAtstoreListingDetail,
  ListingDetailExistingBlobs,
  ListingTeamMember,
} from "#/lib/atproto/listing-record";

import { ok } from "@atcute/client";
import { parseAtUriParts } from "#/lib/atproto/at-uri";
import {
  blobLikeToBskyCdnUrl,
  getBlobCidString,
} from "#/lib/atproto/blob-cdn-url";
import { uploadImageBlob } from "#/lib/atproto/blob-upload";
import { graphemeLength } from "#/lib/atproto/bluesky-facets";
import {
  COMMUNITY_APP_LIMITS,
  convertListingToCommunityApp,
  listingLinkTypeForRole,
} from "#/lib/atproto/community-app-record";
import { COLLECTION, COMMUNITY_APP_NSID, NSID } from "#/lib/atproto/nsids";
import { deleteRecord, getRepoRecord } from "#/lib/atproto/repo-records";
import { resolveAtprotoPdsBaseUrl } from "#/lib/atproto/resolve-atproto-pds";

/** Off until the lexicons are published; see the release order in the plan. */
export function communityAppRecordsEnabled(): boolean {
  return process.env.COMMUNITY_APP_RECORDS?.trim() === "1";
}

/** Where a listing's community record goes. Profiles always live at record key `self`. */
export type CommunityTarget = { format: CommunityAppFormat; rkey: string };

const PROFILE_RKEY = "self";

export function communityTarget(
  format: CommunityAppFormat,
  listingRkey: string,
): CommunityTarget {
  return {
    format,
    rkey: format === "app.profile" ? PROFILE_RKEY : listingRkey,
  };
}

export function collectionForFormat(format: CommunityAppFormat) {
  return format === "app.profile"
    ? COMMUNITY_APP_NSID.profile
    : COMMUNITY_APP_NSID.entry;
}

export function communityRecordUri(repo: string, target: CommunityTarget) {
  return `at://${repo}/${collectionForFormat(target.format)}/${target.rkey}`;
}

/** The target a stored `community_at_uri` points at, or null when it is missing or not ours to write. */
export function communityTargetFromUri(
  uri: string | null | undefined,
  repo: string,
): CommunityTarget | null {
  if (!uri) return null;
  let parts: ReturnType<typeof parseAtUriParts>;
  try {
    parts = parseAtUriParts(uri);
  } catch {
    return null;
  }
  if (parts.repo !== repo) return null;
  if (parts.collection === COMMUNITY_APP_NSID.entry) {
    return { format: "app.entry", rkey: parts.rkey };
  }
  if (
    parts.collection === COMMUNITY_APP_NSID.profile &&
    parts.rkey === PROFILE_RKEY
  ) {
    return { format: "app.profile", rkey: PROFILE_RKEY };
  }
  return null;
}

export type FyiAtstoreListingSidecar = {
  $type: typeof NSID.listingSidecar;
  slug: string;
  categorySlug: Array<string>;
  team?: Array<ListingTeamMember>;
  game?: string;
  migratedFromAtUri?: string;
  createdAt: string;
  updatedAt: string;
};

export function buildListingSidecar(
  detail: FyiAtstoreListingDetail,
): FyiAtstoreListingSidecar {
  return {
    $type: NSID.listingSidecar,
    slug: detail.slug,
    categorySlug: [...detail.categorySlug],
    ...(detail.team?.length ? { team: detail.team } : {}),
    ...(detail.game ? { game: detail.game } : {}),
    ...(detail.migratedFromAtUri
      ? { migratedFromAtUri: detail.migratedFromAtUri }
      : {}),
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
  };
}

type StoredCommunityRecord = Record<string, unknown> & {
  images?: Array<Partial<CommunityAppImage> & Record<string, unknown>>;
  links?: Array<CommunityAppLink>;
};

/**
 * Alt text per image: whatever the existing community record already says about that blob, otherwise
 * a plain default (the schema requires alt text and a listing has nowhere to keep it).
 */
export function listingImageAlt(
  detail: FyiAtstoreListingDetail,
  existing?: StoredCommunityRecord | null,
): ListingImageAlt {
  const altByCid = new Map<string, string>();
  for (const image of existing?.images ?? []) {
    const cid = getBlobCidString(image?.image);
    if (cid && image.alt?.trim()) altByCid.set(cid, image.alt);
  }
  const altFor = (blob: AtprotoBlob | undefined, fallback: string) =>
    altByCid.get(getBlobCidString(blob) ?? "") ?? fallback;

  // Leave room for the suffix inside the 300-character alt text limit.
  const name = detail.name.slice(0, 100);
  return {
    icon: altFor(detail.icon, `${name} icon`),
    heroImage: altFor(detail.heroImage, `${name} banner image`),
    screenshots: (detail.screenshots ?? []).map((blob, i) =>
      altFor(blob, `${name} screenshot ${i + 1}`),
    ),
  };
}

/**
 * The image blobs a converted listing currently shows. They can come from its community record, when
 * it was edited in another app, rather than from `listing.detail`; saving must not undo that.
 */
export function currentListingBlobs(
  row: {
    iconUrl: string | null;
    heroImageUrl: string | null;
    screenshotUrls: Array<string> | null;
  },
  repo: string,
  detailBlobs: ListingDetailExistingBlobs,
  communityRecord: Record<string, unknown>,
): ListingDetailExistingBlobs {
  const images = (communityRecord as StoredCommunityRecord).images ?? [];
  const blobByUrl = new Map<string, AtprotoBlob>();
  for (const image of images) {
    const url = blobLikeToBskyCdnUrl(image?.image, repo);
    if (url) blobByUrl.set(url, image.image as AtprotoBlob);
  }
  for (const blob of detailBlobs.screenshots ?? []) {
    const url = blobLikeToBskyCdnUrl(blob, repo);
    if (url) blobByUrl.set(url, blob);
  }

  const shots = (row.screenshotUrls ?? []).map((url) => blobByUrl.get(url));
  const hasScreenshots = images.some((image) =>
    image?.purpose?.endsWith("#purposeScreenshot"),
  );
  const found = shots.filter((blob) => blob !== undefined);
  const screenshots =
    found.length === shots.length && (found.length > 0 || !hasScreenshots)
      ? found
      : detailBlobs.screenshots;
  return {
    icon: blobByUrl.get(row.iconUrl ?? "") ?? detailBlobs.icon,
    heroImage: blobByUrl.get(row.heroImageUrl ?? "") ?? detailBlobs.heroImage,
    screenshots,
  };
}

/** Drop what the community schema has no room for; `listing.detail` still carries all of it. */
function trimToCommunityLimits(
  detail: FyiAtstoreListingDetail,
): FyiAtstoreListingDetail {
  const { tag, maxTags, maxLinks } = COMMUNITY_APP_LIMITS;
  return {
    ...detail,
    appTags: detail.appTags
      ?.filter(
        (t) =>
          graphemeLength(t) <= tag.maxGraphemes &&
          Buffer.byteLength(t) <= tag.maxBytes,
      )
      .slice(0, maxTags),
    // The website takes the first slot.
    links: detail.links?.slice(0, maxLinks - 1),
  };
}

const LISTING_IMAGE_PURPOSES = new Set(
  ["Icon", "Hero", "Screenshot"].map(
    (p) => `community.lexicon.app.defs#purpose${p}`,
  ),
);
const WEBSITE_ROLE = "community.lexicon.app.defs#linkRoleWebsite";

/** Everything `convertListingToCommunityApp` can set. Anything else in a record isn't ours. */
const LISTING_OWNED_FIELDS = new Set([
  "name",
  "description",
  "longDescription",
  "images",
  "tags",
  "links",
  "profileDid",
  "createdAt",
  "updatedAt",
]);

/**
 * Update an existing community record without losing what a listing can't express: whole fields
 * (`platforms`, `status`, `lexicons`…), images with other purposes, and links with roles AT Store
 * has no type for (a web manifest, F-Droid).
 */
export function mergeCommunityRecord(
  existing: StoredCommunityRecord | null | undefined,
  next: Record<string, unknown> & {
    images?: Array<CommunityAppImage>;
    links: Array<CommunityAppLink>;
    createdAt: string;
  },
): Record<string, unknown> {
  if (!existing) return next;

  const kept = Object.fromEntries(
    Object.entries(existing).filter(([key]) => !LISTING_OWNED_FIELDS.has(key)),
  );
  const foreignImages = (existing.images ?? []).filter(
    (image) => !LISTING_IMAGE_PURPOSES.has(image?.purpose ?? ""),
  );
  const uris = new Set(next.links.map((link) => link.uri));
  const foreignLinks = (existing.links ?? []).filter(
    (link) =>
      link?.role !== undefined &&
      link.role !== WEBSITE_ROLE &&
      listingLinkTypeForRole(link.role) === undefined &&
      !uris.has(link.uri),
  );

  const images = [...(next.images ?? []), ...foreignImages].slice(
    0,
    COMMUNITY_APP_LIMITS.maxImages,
  );
  return {
    ...kept,
    ...next,
    ...(images.length > 0 ? { images } : {}),
    links: [...next.links, ...foreignLinks].slice(
      0,
      COMMUNITY_APP_LIMITS.maxLinks,
    ),
    createdAt:
      typeof existing.createdAt === "string"
        ? existing.createdAt
        : next.createdAt,
  };
}

export type ListingWrite = {
  action: "create" | "update";
  collection: string;
  rkey: string;
  value: Record<string, unknown>;
};

export type PreparedCommunityWrites =
  | { ok: true; uri: string; writes: Array<ListingWrite> }
  | { ok: false; reason: string };

/**
 * The community record and sidecar writes for a listing. `keepExisting` leaves a community record
 * that is already there alone and only adds the sidecar.
 */
export async function prepareCommunityWrites(
  client: Client,
  input: {
    repo: string;
    detail: FyiAtstoreListingDetail;
    target: CommunityTarget;
    keepExisting?: boolean;
  },
): Promise<PreparedCommunityWrites> {
  const { repo, detail, target } = input;
  const collection = collectionForFormat(target.format);
  const [existing, existingSidecar] = await Promise.all([
    getRepoRecord(client, repo, collection, target.rkey),
    getRepoRecord(client, repo, COLLECTION.listingSidecar, target.rkey),
  ]);

  const writes: Array<ListingWrite> = [];
  if (!(input.keepExisting && existing)) {
    const stored = existing?.value as StoredCommunityRecord | undefined;
    const converted = convertListingToCommunityApp(
      trimToCommunityLimits(detail),
      target.format,
      { imageAlt: listingImageAlt(detail, stored) },
    );
    if (!converted.ok) {
      return {
        ok: false,
        reason: converted.problems.map((p) => p.message).join(" "),
      };
    }
    writes.push({
      action: existing ? "update" : "create",
      collection,
      rkey: target.rkey,
      value: mergeCommunityRecord(stored, converted.record),
    });
  }
  writes.push({
    action: existingSidecar ? "update" : "create",
    collection: COLLECTION.listingSidecar,
    rkey: target.rkey,
    value: buildListingSidecar(detail),
  });
  return { ok: true, uri: communityRecordUri(repo, target), writes };
}

type ApplyWritesInput = InferInput<
  (typeof ComAtprotoRepoApplyWrites.mainSchema.input)["schema"]
>;

/** Save every record in one commit, so a listing is never left half converted. */
export async function applyListingWrites(
  client: Client,
  repo: string,
  writes: Array<ListingWrite>,
): Promise<void> {
  await ok(
    client.post("com.atproto.repo.applyWrites", {
      input: {
        repo,
        writes: writes.map(({ action, collection, rkey, value }) => ({
          $type: `com.atproto.repo.applyWrites#${action}`,
          collection,
          rkey,
          value,
        })),
      } as unknown as ApplyWritesInput,
    }),
  );
}

/**
 * Remove a listing's community records. An account's own profile stays — other directories use it —
 * so only its sidecar goes. Both are separate from the listing's main record, so a failure here is
 * logged rather than failing the delete or move that triggered it.
 */
export async function deleteCommunityRecords(
  client: Client,
  repo: string,
  communityAtUri: string | null | undefined,
): Promise<void> {
  const target = communityTargetFromUri(communityAtUri, repo);
  if (!target) return;
  const collections =
    target.format === "app.profile"
      ? [COLLECTION.listingSidecar]
      : [COLLECTION.listingSidecar, COLLECTION.communityAppEntry];
  for (const collection of collections) {
    try {
      await deleteRecord(client, repo, collection, target.rkey);
    } catch (error) {
      console.warn(
        `[community-records] could not delete at://${repo}/${collection}/${target.rkey}:`,
        error,
      );
    }
  }
}

const { maxImageBytes: MAX_IMAGE_BYTES } = COMMUNITY_APP_LIMITS;

/** Re-encode an image to fit the community schema's 2 MB limit. Smaller images come back as they are. */
export async function shrinkImage(image: {
  bytes: Uint8Array;
  mimeType: string;
}): Promise<{ bytes: Uint8Array; mimeType: string }> {
  if (image.bytes.byteLength <= MAX_IMAGE_BYTES) return image;
  const { default: sharp } = await import("sharp");
  const animated = image.mimeType === "image/gif";
  for (const width of [2400, 1800, 1200, 800]) {
    const out = await sharp(image.bytes, { animated })
      .rotate()
      .resize({ width, height: width, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 84 })
      .toBuffer();
    if (out.byteLength <= MAX_IMAGE_BYTES) {
      return { bytes: new Uint8Array(out), mimeType: "image/webp" };
    }
  }
  throw new Error("The image can't be made small enough.");
}

async function fetchBlobBytes(repo: string, cid: string): Promise<Uint8Array> {
  const pds = await resolveAtprotoPdsBaseUrl(repo);
  if (!pds) throw new Error(`No PDS found for ${repo}`);
  const url = new URL("/xrpc/com.atproto.sync.getBlob", `${pds}/`);
  url.searchParams.set("did", repo);
  url.searchParams.set("cid", cid);
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`getBlob ${cid} failed: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * Replace a listing's images over the community limit with smaller copies, so both formats share
 * one set of blobs. Returns the same object when nothing had to change.
 */
export async function shrinkListingBlobs(
  client: Client,
  repo: string,
  detail: FyiAtstoreListingDetail,
): Promise<FyiAtstoreListingDetail> {
  let changed = false;
  const fit = async (blob: AtprotoBlob): Promise<AtprotoBlob> => {
    if (!(blob.size > MAX_IMAGE_BYTES)) return blob;
    const cid = getBlobCidString(blob);
    if (!cid) return blob;
    const shrunk = await shrinkImage({
      bytes: await fetchBlobBytes(repo, cid),
      mimeType: blob.mimeType,
    });
    changed = true;
    return uploadImageBlob(client, shrunk.bytes, shrunk.mimeType);
  };

  const icon = await fit(detail.icon);
  const heroImage = detail.heroImage && (await fit(detail.heroImage));
  const screenshots: Array<AtprotoBlob> = [];
  for (const blob of detail.screenshots ?? []) {
    screenshots.push(await fit(blob));
  }
  if (!changed) return detail;
  return {
    ...detail,
    icon,
    ...(heroImage ? { heroImage } : {}),
    ...(detail.screenshots ? { screenshots } : {}),
  };
}
