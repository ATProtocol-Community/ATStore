import type { Client } from "@atcute/client";
import type { Database } from "#/db/index.server";
import type { StoreListing } from "#/db/schema";
import type { CommunityTarget } from "#/lib/atproto/community-listing-records";
import type {
  GameDetails,
  ListingType,
} from "#/lib/atproto/game-define-record";
import type {
  FyiAtstoreListingDetail,
  ListingLink,
  ListingTeamMember,
} from "#/lib/atproto/listing-record";
import type { FundingDetail } from "#/lib/atproto/load-funding-summaries";
import type {
  SnapshotTeamMember,
  StoreListingPageSnapshotPayload,
} from "#/lib/listing-page-snapshot.types";
import type { SummaryScopeHumanRow } from "#/lib/oauth-listing-auth-probe";
import type { InstallableWebApp } from "#/lib/web-app-manifest";
import type { AtprotoSessionContext } from "#/middleware/auth";
import type { SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import * as dbSchema from "#/db/schema";
import { sessionAllowsCommunityRecords } from "#/integrations/auth/community-scope";
import { parseAtUriParts } from "#/lib/atproto/at-uri";
import { communityAppRecordsEnabled } from "#/lib/atproto/community-listing-records";
import {
  convertOwnedListings,
  resolveOwnerCommunityTarget,
} from "#/lib/atproto/community-owner-conversion";
import { scheduleFundBackfillForProductDid } from "#/lib/atproto/fund-backfill";
import {
  LISTING_LINK_LABEL_MAX_LENGTH,
  LISTING_LINK_MAX_COUNT,
  LISTING_LINK_URL_MAX_LENGTH,
  LISTING_TEAM_MAX_COUNT,
  LISTING_TEAM_ROLE_MAX_LENGTH,
  buildListingDetailRecordWithBlobs,
  normalizeListingLinks,
  normalizeListingTeam,
} from "#/lib/atproto/listing-record";
import {
  priorAtUrisKeepingCommunityUri,
  storeListingBelongsTo,
} from "#/lib/atproto/listing-subject";
import { loadFundingDetailForDid } from "#/lib/atproto/load-funding-summaries";
import { COLLECTION, GAMES_NSID, NSID } from "#/lib/atproto/nsids";
import {
  createAtstorePublishClient,
  createListingRecords,
  deleteListingRecords,
  getAtstoreRepoDid,
  prepareListingImages,
  publishDirectoryListingDetail,
  publishOwnedListingDetail,
  removeStoreCommunityRecords,
} from "#/lib/atproto/publish-directory-listing";
import {
  createGameFaveRecord,
  createListingReviewRecord,
  createListingReviewReplyRecord,
  deleteRecord,
  ensureProfileSelfRecord,
  fetchListingDetailRecord,
  putListingFavoriteRecord,
  putListingReviewRecord,
  putListingReviewReplyRecord,
} from "#/lib/atproto/repo-records";
import { resolveUrlToImageBytes } from "#/lib/atproto/resolve-image-bytes";
import { canonicalStandardSitePostUrl } from "#/lib/atproto/standard-site-canonical-url";
import { scheduleStandardSiteBackfillForProductDid } from "#/lib/atproto/standard-site-verify-backfill";
import {
  deleteGameFaveFromTap,
  upsertGameFaveFromTap,
} from "#/lib/atproto/tap-game-sync";
import { scheduleGermDeclarationBackfillForProductDid } from "#/lib/atproto/tap-germ-declaration-sync";
import {
  sqlReplyAuthorAllowedPredicate,
  upsertListingReviewReplyFromTap,
} from "#/lib/atproto/tap-review-reply-sync";
import { upsertListingReviewFromTap } from "#/lib/atproto/tap-review-sync";
import {
  fetchBlueskyHandleForDid,
  fetchBlueskyPublicProfileFields,
  fetchBlueskyPublicProfilesBatch,
  resolveBlueskyHandleToDid,
} from "#/lib/bluesky-public-profile";
import { bskyAppPostUrlFromAtUri } from "#/lib/bsky-app-urls";
import { isCommunityOnlyListing } from "#/lib/community-listing";
import { resolveGermDmHrefFromRecordJson } from "#/lib/germ-network-dm";
import {
  httpsListingImageUrlOrNull,
  publicMediaUrlOrNull,
} from "#/lib/listing-image-url";
import { LISTING_PAGE_SNAPSHOT_VERSION } from "#/lib/listing-page-snapshot.types";
import {
  computeOAuthLexiconHubData,
  getOAuthLexiconHubSnapshot,
} from "#/lib/oauth-lexicon-hub-snapshot.server";
import { PERMISSION_GRANT_SPACES_HEADING } from "#/lib/oauth-permission-grant-ui";
import { oauthClientDistinctTokensFromPublishedScopeLine } from "#/lib/oauth-scope-include-parse";
import {
  compareOAuthLexiconKeysForDisplayOrder,
  extractOAuthLexiconKeysForStorefrontProbe,
  filterLexiconKeysForCrossAppMatching,
  isRepoLexiconKeyForLexiconHub,
  normalizeLexiconClusterKeysForHub,
  parseOAuthLexiconKey,
} from "#/lib/oauth-scope-lexicon-keys";
import { findEligibleProductClaimsForDid } from "#/lib/product-claim-eligibility";
import { PRODUCT_REVIEW_PREVIEW_COUNT } from "#/lib/product-reviews";
import { serializeForJsonColumn } from "#/lib/serialize-for-json-column";
import { trendingScoreSortEnabled } from "#/lib/trending/config";
import { pruneReplacedProductAccountMentions } from "#/lib/trending/prune-replaced-product-account-mentions";
import {
  adminFnMiddleware,
  getAtprotoSessionForRequest,
  getStoredAtprotoClientForDid,
} from "#/middleware/auth";
import {
  and,
  arrayOverlaps,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  max,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import type { BrowseListing, BrowseSearch } from "../../lib/browse-listings";
import type {
  DirectoryCategoryAccent,
  DirectoryCategoryTreeNode,
} from "../../lib/directory-categories";

import { formatAppTagLabel } from "../../lib/app-tag-metadata";
import {
  normalizeAppTags,
  popularTagsFromAllAssignments,
  suggestAppTagsFromListing,
  suggestedTagsForListing,
} from "../../lib/app-tags";
import {
  getDataGroupKey,
  queryBrowseListings,
  validateBrowseSearch,
} from "../../lib/browse-listings";
import {
  buildDirectoryCategoryTree,
  findDirectoryCategoryNode,
  flattenDirectoryCategoryTree,
  getAppEcosystemRootCategoryId,
  getDirectoryCategoryDescendantIds,
  getDirectoryCategoryOption,
  primaryCategorySlug,
  shouldOmitUrlMentionsForBlueskyPlatformListing,
} from "../../lib/directory-categories";
import {
  RESERVED_STORE_LISTING_SLUGS,
  buildDirectoryListingSlug,
  getDirectoryListingSlug,
  getLegacyDirectoryListingId,
  listingSlugBaseFromCategorySlug,
  resolveStoreListingSlugBase,
  slugifyDirectoryListingName,
} from "../../lib/directory-listing-slugs";
import {
  discoverOgImageUrlFromPage,
  getListingExternalPageUrl,
} from "../../lib/discover-external-og-image";
import {
  sanitizeListingDescription,
  sanitizeListingTagline,
} from "../../lib/listing-copy";
import { buildFallbackOgImageUrl } from "../../lib/og-meta";
import { storeStats, validateStatsSearch } from "../../lib/store-stats";
import { dbMiddleware } from "./db-middleware";

/** Columns only on legacy `directory_listings`; absent on `store_listings` — selected as null for UI types. */
const storeListingLegacyDetailColumns = {
  rawCategoryHint: sql<string | null>`null::text`.as("rawCategoryHint"),
  scope: sql<string | null>`null::text`.as("scope"),
  productType: sql<string | null>`null::text`.as("productType"),
  domain: sql<string | null>`null::text`.as("domain"),
  vertical: sql<string | null>`null::text`.as("vertical"),
  classificationReason: sql<string | null>`null::text`.as(
    "classificationReason",
  ),
};

function listingPublicWhere(table: typeof dbSchema.storeListings, extra?: SQL) {
  const pub = eq(table.verificationStatus, "verified");
  return extra ? and(pub, extra) : pub;
}

/**
 * The listing's own OAuth client asks for ATProto Spaces (permissioned data): a `space:…` token
 * in its published client `scope` line, or an `include:` permission set with a
 * `resource: "space"` entry. Deliberately ignores `oauth_scopes_distinct`, which also merges the
 * authorization server's `scopes_supported` — a Spaces-capable PDS would flag every app.
 *
 * Bundle rows probed before the probe knew about spaces fell through to the generic
 * "Technical permission" heading followed by a `resource: space.` line, so match that too.
 */
function sqlProbeRequestsSpaces(
  probe: typeof dbSchema.storeListingOAuthProbes,
): SQL<boolean> {
  const bundleLines =
    "$.summary.scopeHumanReadable[*].includePermissionSet.structuredLines[*]";
  const spaceBundlePath = `${bundleLines} ? (@ == ${JSON.stringify(PERMISSION_GRANT_SPACES_HEADING)} || @ == "resource: space.")`;
  return sql<boolean>`(
    coalesce(${probe.clientScopeRawLine} ~* '(^|\\s)space:', false)
    or coalesce(${probe.reportJson} @? ${spaceBundlePath}::jsonpath, false)
  )`;
}

/** Verified public listings exposed over directory XRPC — must have a published listing.detail AT URI. */
function listingXrpcPublicWhere(
  table: typeof dbSchema.storeListings,
  extra?: SQL,
) {
  const uriClause = and(
    isNotNull(table.atUri),
    sql`trim(${table.atUri}) <> ''`,
  );
  return listingPublicWhere(table, extra ? and(extra, uriClause) : uriClause);
}

function viewerMayReplyOnListingReview(opts: {
  viewerDid?: string | null;
  reviewAuthorDid: string;
  listingRepoDid: string | null;
  listingProductAccountDid: string | null;
}) {
  const viewer = opts.viewerDid?.trim();
  if (!viewer) return false;
  if (viewer === opts.reviewAuthorDid) return true;
  const rd = opts.listingRepoDid?.trim();
  if (rd && viewer === rd) return true;
  const pd = opts.listingProductAccountDid?.trim();
  if (pd && viewer === pd) return true;
  return false;
}

/** "Popular" / trending ordering — uses `trending_score` when enabled, else legacy `updatedAt`. */
function orderByPopularListingSort(table: typeof dbSchema.storeListings) {
  if (!trendingScoreSortEnabled()) {
    return [desc(table.updatedAt), desc(table.createdAt)];
  }
  return [
    sql`${table.trendingScore} DESC NULLS LAST`,
    desc(table.updatedAt),
    desc(table.createdAt),
  ];
}

/** Listing has a two-segment path under `apps/…` (e.g. `apps/bluesky`). */
function sqlCategorySlugsHasRootTwoSegment(
  col: AnyPgColumn,
  prefix: "apps",
): SQL {
  const pattern = `${prefix}/%`;
  return sql<boolean>`exists (
    select 1 from unnest(${col}) as u(slug)
    where cardinality(string_to_array(trim(both from u.slug::text), '/')) = 2
      and trim(both from u.slug::text) like ${pattern}
  )`;
}

function sqlCategorySlugsMatchesLike(col: AnyPgColumn, pattern: string): SQL {
  return sql<boolean>`exists (
    select 1 from unnest(${col}) as u(slug) where trim(both from u.slug::text) like ${pattern}
  )`;
}

function categorySlugsOverlap(a: Array<string>, b: Array<string>): boolean {
  if (a.length === 0 || b.length === 0) {
    return false;
  }
  const bs = new Set(b);
  for (const x of a) {
    if (bs.has(x)) {
      return true;
    }
  }
  return false;
}

type DirectoryListingRow = {
  id: string;
  name: string;
  slug: string | null;
  atUri: string | null;
  iconUrl: string | null;
  /** Dedicated hero/cover from `store_listings.hero_image_url` (Tap / publish). */
  heroImageUrl: string | null;
  screenshotUrls: Array<string>;
  tagline: string | null;
  fullDescription: string | null;
  scope: string | null;
  productType: string | null;
  domain: string | null;
  categorySlugs: Array<string>;
  /** Present when selected from DB; omitted in some test/mocked rows. */
  appTags?: string[] | null;
  reviewCount: number;
  averageRating: number | null;
  productAccountHandle: string | null;
  /** Present when selected via {@link getListingSelect}; absent rows are apps. */
  listingType?: string;
};

type CategoryAccent = DirectoryCategoryAccent;

export interface DirectoryListingCard {
  id: string;
  name: string;
  slug?: string | null;
  tagline: string;
  description: string;
  iconUrl: string | null;
  /** Resolved hero for cards: `store_listings.hero_image_url`, else first screenshot. */
  heroImageUrl: string | null;
  /** Primary path (first of `categorySlugs`); used for ecosystem/category UI. */
  categorySlug: string | null;
  categorySlugs: Array<string>;
  category: string;
  accent: CategoryAccent;
  /** Mean star rating when there is at least one review; otherwise null. */
  rating: number | null;
  reviewCount: number;
  priceLabel: string;
  /** Official product Bluesky handle when set (Postgres mirror of resolved DID). */
  productAccountHandle: string | null;
  /** Editorial app tags (e.g. developer tool, social). */
  appTags: Array<string>;
  /** `game` for atmosphere.games-backed listings. Optional: cached snapshot cards predate it. */
  listingType?: ListingType;
}

/** Listing card shape for directory XRPC responses (`uri` only — no store UUID/slug). */
export type DirectoryListingCardXrpc = Omit<
  DirectoryListingCard,
  "id" | "slug"
> & {
  uri: string;
};

export interface DirectoryListingDetail extends DirectoryListingCard {
  /** Canonical AT URI for `fyi.atstore.listing.detail` when Tap-synced; needed to publish reviews. */
  atUri: string | null;
  /**
   * True when the listing record is hosted on the at-store publisher repo (or
   * is not yet on AT proto at all). False once an account other than at-store
   * has claimed the listing and now hosts the record themselves.
   */
  isStoreManaged: boolean;
  /** Official product Bluesky DID (`fyi.atstore.listing.detail`). */
  productAccountDid: string | null;
  /**
   * Germ DM deep link (`${messageMeUrl}/web#profileDid+viewerDid` per Germ AppView docs) when the viewer
   * may open Germ per declaration `messageMe.showButtonTo`; null otherwise.
   */
  germDmHref: string | null;
  /** Repo DID hosting `fyi.atstore.listing.detail` — used client-side for review-reply UX. */
  repoDid: string | null;
  /** Raw `store_listings.tagline` for owner edit forms (display tagline may fall back to description). */
  sourceTagline: string | null;
  /** Raw `store_listings.full_description` for owner edit forms (display `description` is sanitized). */
  sourceFullDescription: string | null;
  screenshots: Array<string>;
  externalUrl: string | null;
  sourceUrl: string | null;
  rawCategoryHint: string | null;
  scope: string | null;
  productType: string | null;
  domain: string | null;
  vertical: string | null;
  classificationReason: string | null;
  categoryPathLabel: string | null;
  appTags: Array<string>;
  createdAt: string | null;
  updatedAt: string | null;
  /** Trust/compliance/support/project links (see `fyi.atstore.listing.detail#link`). */
  links: Array<ListingLink>;
  /**
   * People behind the listing (`fyi.atstore.listing.detail#teamMember`), in display order.
   * Profiles (handle, name, avatar) live on the page snapshot's `team`.
   */
  team: Array<ListingTeamMember>;
  /** OAuth / authorization metadata sampled from storefront link (see cron sync). Null if never probed. */
  oauthProbe: DirectoryListingOAuthProbe | null;
  /**
   * Only set by `getDirectoryListingDetailForOwnerEdit` — sync with Postgres
   * `verification_status` for routing (e.g. back to Manage when not live).
   */
  verificationStatus?: string;
  /**
   * Full at.fund detail for the `<FundingPopoverChip/>` on the product page. Null when
   * the listing has no `productAccountDid` OR no `fund.at.actor.declaration` has been
   * mirrored.
   */
  fundingDetail: FundingDetail | null;
  /** `game` when backed by (or merged with) a `games.atmosphere.define` record. */
  listingType: ListingType;
  /** atmosphere.games data (status, developer, records it uses); null for plain apps. */
  game: GameDetails | null;
}

/** Public-safe snapshot from `store_listing_oauth_probes` (+ optional human-readable scopes from report). */
export interface DirectoryListingOAuthProbe {
  status: string;
  probedAt: string | null;
  probedUrl: string | null;
  probeError: string | null;
  oauthScopesDistinct: Array<string>;
  transitionalScopes: Array<string>;
  publishesAtprotoScope: boolean | null;
  clientScopeRawLine: string | null;
  clientScopeSyntaxOk: boolean | null;
  /**
   * Tokens from OAuth client_metadata only. When non-empty, storefront UI prefers this over
   * {@link oauthScopesDistinct} (merged with AS `scopes_supported` / resource metadata).
   */
  oauthClientScopesDistinct: Array<string>;
  hasProtectedResourceMetadata: boolean;
  hasAuthorizationServerMetadata: boolean;
  successfulClientMetadataUrl: string | null;
  scopeHumanReadable: Array<SummaryScopeHumanRow>;
  /** Normalized lexicon keys derived from OAuth scopes (`include:…`, `repo:…`, `rpc:…`). */
  oauthLexiconKeys: Array<string>;
}

export type {
  DirectoryOAuthLexiconClusterSummary,
  DirectoryOAuthLexiconHubData,
} from "#/lib/oauth-lexicon-hub.types";

export interface DirectoryOAuthLexiconClusterPagePayload {
  keys: Array<string>;
  count: number;
  listings: Array<DirectoryListingCard>;
}

export interface RelatedAppsByOAuthLexiconPayload {
  listings: Array<DirectoryListingCard>;
}

/** Full list of public app listings that share any OAuth lexicon key with the source listing. */
export interface LexiconCompatibleAppsPagePayload {
  /**
   * Repo record collection lexicon keys from this listing’s OAuth probe (`repo:…`
   * only—permission sets and RPC keys are omitted). Each entry counts **other**
   * public app listings that declare that key. Zero-match entries are omitted.
   */
  matchLexiconEntries: Array<{ key: string; otherAppCount: number }>;
  count: number;
  listings: Array<DirectoryListingCard>;
}

export interface DirectoryListingReviewReply {
  id: string;
  authorDid: string;
  text: string;
  replyCreatedAt: string;
  authorDisplayName: string | null;
  /** Resolved Bluesky handle (no leading @); null if profile lookup failed. */
  authorHandle: string | null;
  authorAvatarUrl: string | null;
}

export interface DirectoryListingReview {
  id: string;
  authorDid: string;
  rating: number;
  text: string | null;
  reviewCreatedAt: string;
  authorDisplayName: string | null;
  /** Resolved Bluesky handle (no leading @); null if profile lookup failed. */
  authorHandle: string | null;
  authorAvatarUrl: string | null;
  /** Mirrored reply rows for this review. */
  replyCount: number;
  /** True when the viewer may post in the reply thread for this listing. */
  canReply: boolean;
}

export interface DirectoryListingProductUpdate {
  id: string;
  atUri: string;
  title: string | null;
  description: string | null;
  path: string;
  publishedAt: string;
  /** HTTPS permalink when publication URL + document path resolve; otherwise null. */
  canonicalPostUrl: string | null;
  /** Resolved cover image (Bluesky CDN); null when absent or not an image. */
  coverImageUrl: string | null;
}

export interface DirectoryListingProductUpdatesPayload {
  updates: Array<DirectoryListingProductUpdate>;
  /** Standard.site publication base URL for the newest document (trimmed, no trailing slash); null when unknown. */
  publicationBaseUrl: string | null;
}

/** Bluesky post stored from Jetstream mention matching. */
export interface DirectoryListingMention {
  id: string;
  postUri: string;
  bskyPostUrl: string | null;
  authorDid: string;
  /** Resolved from DB and/or public Bluesky profile API. */
  authorHandle: string | null;
  /** From `app.bsky.actor.getProfile` when available. */
  authorDisplayName: string | null;
  authorAvatarUrl: string | null;
  postText: string | null;
  postFacets: DirectoryListingPostFacet[] | null;
  postCreatedAt: string;
  matchType: string;
  matchConfidence: number;
  matchEvidence: Record<string, {}> | null;
  postEmbed: DirectoryListingPostEmbed | null;
}

export interface DirectoryListingMentionsResult {
  mentions: Array<DirectoryListingMention>;
  total: number;
}

export interface DirectoryListingPostEmbed {
  type: "external_link";
  uri: string;
  title: string | null;
  description: string | null;
  thumbUrl: string | null;
}

export interface DirectoryListingPostFacet {
  index: { byteStart: number; byteEnd: number };
  features: Array<{
    $type: string;
    uri?: string;
    did?: string;
    tag?: string;
  }>;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t.length > 0 ? t : null;
}

function extractExternalEmbedFromUnknown(
  node: unknown,
): DirectoryListingPostEmbed | null {
  if (!node || typeof node !== "object") return null;
  const obj = node as Record<string, unknown>;
  const ext = obj.external;
  if (ext && typeof ext === "object" && !Array.isArray(ext)) {
    const extObj = ext as Record<string, unknown>;
    const uri = asNonEmptyString(extObj.uri);
    if (uri) {
      return {
        type: "external_link",
        uri,
        title: asNonEmptyString(extObj.title),
        description: asNonEmptyString(extObj.description),
        thumbUrl: asNonEmptyString(extObj.thumb),
      };
    }
  }
  return (
    extractExternalEmbedFromUnknown(obj.media) ??
    extractExternalEmbedFromUnknown(obj.embed) ??
    null
  );
}

async function fetchBlueskyPostEmbedsByUri(postUris: Array<string>): Promise<
  Map<
    string,
    {
      embed: DirectoryListingPostEmbed | null;
      text: string | null;
      facets: DirectoryListingPostFacet[] | null;
    }
  >
> {
  const uniqueUris = [
    ...new Set(postUris.map((u) => u.trim()).filter(Boolean)),
  ];
  if (uniqueUris.length === 0) return new Map();
  const chunks: Array<Array<string>> = [];
  for (let i = 0; i < uniqueUris.length; i += 25) {
    chunks.push(uniqueUris.slice(i, i + 25));
  }
  const out = new Map<
    string,
    {
      embed: DirectoryListingPostEmbed | null;
      text: string | null;
      facets: DirectoryListingPostFacet[] | null;
    }
  >();
  try {
    for (const chunk of chunks) {
      const url = new URL(
        "xrpc/app.bsky.feed.getPosts",
        "https://public.api.bsky.app",
      );
      for (const uri of chunk) {
        url.searchParams.append("uris", uri);
      }
      const response = await fetch(url.toString(), {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) continue;
      const json = (await response.json()) as {
        posts?: Array<{ uri?: string; embed?: unknown; record?: unknown }>;
      };
      for (const post of json.posts ?? []) {
        const uri = asNonEmptyString(post.uri);
        if (!uri) continue;
        const embed = extractExternalEmbedFromUnknown(post.embed);
        const record =
          post.record && typeof post.record === "object"
            ? (post.record as Record<string, unknown>)
            : null;
        const text = asNonEmptyString(record?.text) ?? null;
        const facetsRaw = Array.isArray(record?.facets)
          ? (record.facets as Array<unknown>)
          : null;
        const facets =
          facetsRaw
            ?.map((facet) => {
              if (!facet || typeof facet !== "object") return null;
              const f = facet as Record<string, unknown>;
              const idx =
                f.index && typeof f.index === "object"
                  ? (f.index as Record<string, unknown>)
                  : null;
              const byteStart =
                typeof idx?.byteStart === "number" ? idx.byteStart : null;
              const byteEnd =
                typeof idx?.byteEnd === "number" ? idx.byteEnd : null;
              const featuresRaw = Array.isArray(f.features)
                ? (f.features as Array<unknown>)
                : null;
              if (byteStart == null || byteEnd == null || !featuresRaw)
                return null;
              const features = featuresRaw
                .map((feature) => {
                  if (!feature || typeof feature !== "object") return null;
                  const x = feature as Record<string, unknown>;
                  const $type = asNonEmptyString(x.$type);
                  if (!$type) return null;
                  return {
                    $type,
                    uri: asNonEmptyString(x.uri) ?? undefined,
                    did: asNonEmptyString(x.did) ?? undefined,
                    tag: asNonEmptyString(x.tag) ?? undefined,
                  };
                })
                .filter((v): v is NonNullable<typeof v> => v != null);
              if (features.length === 0) return null;
              return { index: { byteStart, byteEnd }, features };
            })
            .filter((v): v is NonNullable<typeof v> => v != null) ?? null;
        out.set(uri, {
          embed,
          text,
          facets: facets && facets.length > 0 ? facets : null,
        });
      }
    }
    return out;
  } catch {
    return out;
  }
}

/** Listing summary embedded in a review shown on a user profile. */
export interface DirectoryUserReviewListing {
  id: string;
  name: string;
  slug: string;
  sourceUrl: string;
  iconUrl: string | null;
  tagline: string | null;
  repoDid: string | null;
  productAccountDid: string | null;
}

export interface DirectoryUserReview extends DirectoryListingReview {
  listing: DirectoryUserReviewListing;
}

export interface UserProfileReviewsPageData {
  did: string;
  displayName: string | null;
  handle: string | null;
  avatarUrl: string | null;
  /** Bluesky profile banner and bio, when the public AppView has them. */
  bannerUrl: string | null;
  description: string | null;
  reviews: Array<DirectoryUserReview>;
  /** Germ DM URL when mirrored declaration + viewer policy allows; null otherwise. */
  germDmHref: string | null;
}

export interface DirectoryUserFavoriteListing {
  id: string;
  name: string;
  slug: string | null;
  iconUrl: string | null;
  tagline: string | null;
  rating: number | null;
  reviewCount: number;
  appTags: Array<string>;
  favoritedAt: string;
}

export interface DirectoryListingFavoriteStatus {
  isFavorited: boolean;
}

export interface DirectoryCategorySummary {
  id: string;
  label: string;
  description: string;
  accent: CategoryAccent;
  count: number;
  pathLabels: Array<string>;
}

export interface DirectoryCategoryPageData {
  category: DirectoryCategoryTreeNode;
  listings: Array<DirectoryListingCard>;
}

export interface DirectoryAppTagGroup {
  tag: string;
  count: number;
  listings: Array<DirectoryListingCard>;
}

export interface DirectoryAppTagSummary {
  tag: string;
  count: number;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: string) {
  return UUID_PATTERN.test(value);
}

export interface DirectoryListingCategoryAssignment {
  id: string;
  name: string;
  iconUrl: string | null;
  tagline: string;
  description: string;
  externalUrl: string | null;
  categorySlug: string | null;
  categorySlugs: Array<string>;
  categoryPathLabel: string | null;
  legacyCategoryHint: string;
}

export interface DirectoryListingAppTagAssignment {
  id: string;
  name: string;
  iconUrl: string | null;
  tagline: string;
  description: string;
  externalUrl: string | null;
  appTags: Array<string>;
  suggestedTags: Array<string>;
  categorySlug: string | null;
  categorySlugs: Array<string>;
  scope: string | null;
  productType: string | null;
  domain: string | null;
  vertical: string | null;
  rawCategoryHint: string | null;
}

/** Just enough of a listing to draw it in an icon stack. */
export interface DirectoryListingIcon {
  name: string;
  iconUrl: string | null;
}

/** One `apps/<app>/<branch>` category in the home page ecosystem strip. */
export interface DirectoryHomeEcosystemBranch {
  id: string;
  label: string;
  count: number;
  /** Most popular listings in the branch, for the icon stack. */
  icons: Array<DirectoryListingIcon>;
}

/** A data producer (`app.bsky`, `site.standard`, …) and the apps that use its records. */
export interface DirectoryHomeDataProducer {
  /** First two NSID segments, the `/apps?data=` filter value. */
  groupKey: string;
  count: number;
  icons: Array<DirectoryListingIcon>;
}

export interface DirectoryHomePageData {
  /**
   * The home hero: the first admin-picked hero listing with a hero image, then
   * the admin promo, then the most popular app with an image.
   */
  featured: DirectoryListingCard & { externalUrl: string | null };
  /** Top apps by trending score (games have their own row). */
  popular: Array<DirectoryListingCard>;
  /** Newest listings of any kind. */
  fresh: Array<DirectoryListingCard & { createdAt: string }>;
  /** Most popular games. */
  games: Array<DirectoryListingCard>;
  /** Most used app tags (without `games`, which is its own section). */
  tags: Array<DirectoryAppTagSummary>;
  /** Distinct app tags in use, for "+N more". */
  tagCount: number;
  /** Public listing counts by kind. */
  stats: { apps: number; games: number };
  /** Bluesky's tool categories, largest first. */
  blueskyEcosystem: {
    /** Distinct listings across all branches. */
    total: number;
    branches: Array<DirectoryHomeEcosystemBranch>;
  };
  /** Data producers whose records are used by the most apps. */
  dataProducers: Array<DirectoryHomeDataProducer>;
  /** Apps whose OAuth client asks for ATProto Spaces (permissioned data). */
  spaces: {
    total: number;
    listings: Array<DirectoryListingCard>;
  };
}

const CATEGORY_ACCENTS: Array<CategoryAccent> = [
  "blue",
  "pink",
  "purple",
  "green",
];

const listDirectoryListingsInput = z.object({
  limit: z.number().int().min(1).max(24).default(12),
  query: z.string().trim().min(1).optional(),
  /**
   * When true, only listings with no `product_account_handle` (e.g. manual claim picker).
   */
  withoutProductAccountHandleOnly: z.boolean().optional().default(false),
  /**
   * When true, exclude listings the current session already “owns” (same `product_account_did`
   * or listing record lives in the user’s repo). Used by `/product/claim` manual search.
   */
  excludeOwnedListingsForSession: z.boolean().optional().default(false),
});

const listingSortInput = z
  .enum(["popular", "newest", "alphabetical"])
  .default("popular");

const getDirectoryCategoryPageInput = z.object({
  categoryId: z.string().trim().min(1),
  sort: listingSortInput,
});

const updateDirectoryListingCategoryAssignmentInput = z.object({
  id: z.string().min(1),
  categorySlug: z.string().trim().min(1).nullable(),
});

const deleteDirectoryListingInput = z.object({
  id: z.string().min(1),
});

const regenerateDirectoryListingContentInput = z.object({
  id: z.string().min(1),
});

const updateDirectoryListingAppTagsInput = z.object({
  id: z.string().min(1),
  appTags: z.array(z.string()).max(64),
});

const getRelatedDirectoryListingsInput = z.object({
  id: z.string().trim().min(1),
  limit: z.number().int().min(1).max(8).default(4),
});

const getRelatedListingsInCategoryInput = z.object({
  id: z.string().uuid(),
  limit: z.number().int().min(1).max(8).default(3),
});

const getDirectoryListingReviewsInput = z.object({
  id: z.string().min(1),
  limit: z.number().int().min(1).max(50).optional(),
});

const PRODUCT_SITE_UPDATES_LIMIT = 40;

const getDirectoryListingProductUpdatesInput = z.object({
  id: z.string().min(1),
});

const getDirectoryListingMentionsInput = z.object({
  id: z.string().min(1),
  limit: z.number().int().min(1).max(50).default(12),
});

const createDirectoryListingReviewInput = z.object({
  listingId: z.string().uuid(),
  rating: z.number().int().min(1).max(5),
  text: z.string().max(8000).optional().nullable(),
});

const updateDirectoryListingReviewInput = z.object({
  reviewId: z.string().uuid(),
  rating: z.number().int().min(1).max(5),
  text: z.string().max(8000).optional().nullable(),
});

const deleteDirectoryListingReviewInput = z.object({
  reviewId: z.string().uuid(),
});

const getDirectoryListingReviewRepliesInput = z.object({
  reviewId: z.string().uuid(),
});

const createDirectoryListingReviewReplyInput = z.object({
  reviewId: z.string().uuid(),
  text: z.string().min(1).max(8000),
});

const updateDirectoryListingReviewReplyInput = z.object({
  replyId: z.string().uuid(),
  text: z.string().min(1).max(8000),
});

const deleteDirectoryListingReviewReplyInput = z.object({
  replyId: z.string().uuid(),
});

const getUserProfileReviewsPageDataInput = z.object({
  did: z.string().trim().min(1).max(2048),
});

const getProfileFavoriteListingsInput = z.object({
  did: z.string().trim().min(1).max(2048),
});

const listingFavoriteInput = z.object({
  listingId: z.string().uuid(),
});

function isPlausiblePublicDid(value: string) {
  const s = value.trim();
  return s.startsWith("did:") && s.length >= 12 && s.length <= 2048;
}

const fallbackCategoryIds = ["apps"];

function formatMetadataLabel(value: string) {
  const normalized = value
    .trim()
    .replaceAll(/[_-]+/g, " ")
    .replaceAll(/\s+/g, " ");
  if (normalized.length === 0) {
    return "Utility";
  }

  const shouldTitleCase =
    /[_-]/.test(value) ||
    value === value.toLowerCase() ||
    value === value.toUpperCase();

  if (!shouldTitleCase) {
    return normalized;
  }

  return normalized
    .split(" ")
    .map((word) => word[0]?.toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function toDirectoryCategorySummary(input: {
  id: string;
  label: string;
  description: string;
  accent: CategoryAccent;
  count: number;
  pathLabels: Array<string>;
}) {
  return {
    id: input.id,
    label: input.label,
    description: input.description,
    accent: input.accent,
    count: input.count,
    pathLabels: input.pathLabels,
  } satisfies DirectoryCategorySummary;
}

function getListingCategory(row: Pick<DirectoryListingRow, "categorySlugs">) {
  return getDirectoryCategoryOption(primaryCategorySlug(row.categorySlugs));
}

function getCategoryLabel(
  row: Pick<
    DirectoryListingRow,
    "scope" | "productType" | "domain" | "categorySlugs"
  >,
) {
  const assignedCategory = getListingCategory(row);
  if (assignedCategory) {
    return (
      assignedCategory.pathLabels.slice(1).join(" ") || assignedCategory.label
    );
  }

  return formatMetadataLabel(
    row.productType || row.domain || row.scope || "Utility",
  );
}

function getCardAccent(input: string): CategoryAccent {
  const index =
    [...input].reduce(
      (sum, character) => sum + (character.codePointAt(0) ?? 0),
      0,
    ) % CATEGORY_ACCENTS.length;

  return CATEGORY_ACCENTS[index];
}

function getListingAccent(
  row: Pick<
    DirectoryListingRow,
    "name" | "categorySlugs" | "scope" | "productType" | "domain"
  >,
) {
  const assignedCategory = getListingCategory(row);
  if (assignedCategory) {
    return assignedCategory.accent;
  }

  return getCardAccent(`${row.name}-${getCategoryLabel(row)}`);
}

function getListingDescription(row: DirectoryListingRow) {
  return (
    sanitizeListingDescription(row.fullDescription) ||
    sanitizeListingTagline(row.tagline) ||
    "Discover a polished tool for your Bluesky workflow."
  );
}

function toListingCard(row: DirectoryListingRow): DirectoryListingCard {
  const category = getCategoryLabel(row);
  const isGame = row.listingType === "game";
  const tagline =
    sanitizeListingTagline(row.tagline) ||
    sanitizeListingTagline(row.fullDescription) ||
    (isGame
      ? "A game on the Atmosphere."
      : "Discover a polished Bluesky tool.");
  const slugs = row.categorySlugs ?? [];
  const reviewCount = row.reviewCount ?? 0;
  const averageRating = row.averageRating;
  const rating =
    reviewCount > 0 &&
    averageRating != null &&
    !Number.isNaN(Number(averageRating))
      ? Number(Number(averageRating).toFixed(1))
      : null;

  return {
    id: row.id,
    name: row.name,
    slug: row.slug || buildDirectoryListingSlug({ name: row.name }),
    tagline,
    description: getListingDescription(row),
    iconUrl: httpsListingImageUrlOrNull(row.iconUrl),
    heroImageUrl: httpsListingImageUrlOrNull(row.heroImageUrl),
    categorySlugs: slugs,
    categorySlug: primaryCategorySlug(slugs),
    category,
    accent: getListingAccent(row),
    rating,
    reviewCount,
    priceLabel: "GET",
    productAccountHandle: row.productAccountHandle ?? null,
    appTags: normalizeAppTags(row.appTags ?? []),
    listingType: row.listingType === "game" ? "game" : "app",
  };
}

function toListingCardXrpc(row: DirectoryListingRow): DirectoryListingCardXrpc {
  const uri = row.atUri?.trim();
  if (!uri) {
    throw new Error("listingXrpcPublicWhere invariant violated: missing atUri");
  }
  const base = toListingCard(row);
  const { id: _id, slug: _slug, ...rest } = base;
  return { ...rest, uri };
}

type DirectoryListingDetailRow = DirectoryListingRow & {
  atUri: string | null;
  repoDid: string | null;
  productAccountDid: string | null;
  productAccountHandle: string | null;
  sourceUrl: string;
  externalUrl: string | null;
  rawCategoryHint: string | null;
  vertical: string | null;
  classificationReason: string | null;
  appTags: Array<string>;
  links: ListingLink[] | null;
  team: ListingTeamMember[] | null;
  listingType: string;
  gameDetails: GameDetails | null;
  createdAt: Date;
  updatedAt: Date;
};

type DirectoryListingGenerationCandidate = {
  id: string;
  name: string;
  sourceUrl: string;
  externalUrl: string | null;
  screenshotUrls: Array<string>;
  tagline: string | null;
  fullDescription: string | null;
  rawCategoryHint: string | null;
  scope: string | null;
  productType: string | null;
  domain: string | null;
};

type ExtractedPageCopy = {
  finalUrl: string;
  title: string | null;
  metaDescription: string | null;
  ogDescription: string | null;
  headings: Array<string>;
  paragraphs: Array<string>;
};

async function fetchStoreListingOAuthProbe(
  listingId: string,
  ctx: {
    db: Database;
    schema: typeof dbSchema;
  },
): Promise<DirectoryListingOAuthProbe | null> {
  const probes = ctx.schema.storeListingOAuthProbes;
  const [row] = await ctx.db
    .select({
      status: probes.status,
      probeError: probes.probeError,
      probedUrl: probes.probedUrl,
      probedAt: probes.probedAt,
      oauthScopesDistinct: probes.oauthScopesDistinct,
      transitionalScopes: probes.transitionalScopes,
      publishesAtprotoScope: probes.publishesAtprotoScope,
      clientScopeRawLine: probes.clientScopeRawLine,
      clientScopeSyntaxOk: probes.clientScopeSyntaxOk,
      hasProtectedResourceMetadata: probes.hasProtectedResourceMetadata,
      hasAuthorizationServerMetadata: probes.hasAuthorizationServerMetadata,
      successfulClientMetadataUrl: probes.successfulClientMetadataUrl,
      reportJson: probes.reportJson,
      oauthLexiconKeys: probes.oauthLexiconKeys,
    })
    .from(probes)
    .where(eq(probes.storeListingId, listingId))
    .limit(1);

  if (!row) {
    return null;
  }

  const reportValue = row.reportJson;
  const scopeHumanReadable: Array<SummaryScopeHumanRow> =
    reportValue?.summary?.scopeHumanReadable != null &&
    Array.isArray(reportValue.summary.scopeHumanReadable)
      ? reportValue.summary.scopeHumanReadable
      : [];

  const oauthClientDistinctFromSummary =
    reportValue?.summary?.oauthClientScopesDistinct;

  /** Ignore `[]` in persisted reports so we still parse `clientScopeRawLine` (older rows can have both). */
  const oauthClientScopesDistinctFromSummary = Array.isArray(
    oauthClientDistinctFromSummary,
  )
    ? [
        ...new Set(
          oauthClientDistinctFromSummary
            .filter(
              (t): t is string => typeof t === "string" && t.trim().length > 0,
            )
            .map((t) => t.trim()),
        ),
      ].toSorted((a, b) => a.localeCompare(b))
    : [];

  const oauthClientScopesDistinct =
    oauthClientScopesDistinctFromSummary.length > 0
      ? oauthClientScopesDistinctFromSummary
      : oauthClientDistinctTokensFromPublishedScopeLine(row.clientScopeRawLine);

  return {
    status: row.status,
    probedAt: row.probedAt.toISOString(),
    probedUrl: row.probedUrl,
    probeError: row.probeError,
    oauthScopesDistinct: row.oauthScopesDistinct ?? [],
    transitionalScopes: row.transitionalScopes ?? [],
    publishesAtprotoScope: row.publishesAtprotoScope,
    clientScopeRawLine: row.clientScopeRawLine,
    clientScopeSyntaxOk: row.clientScopeSyntaxOk,
    oauthClientScopesDistinct,
    hasProtectedResourceMetadata: row.hasProtectedResourceMetadata,
    hasAuthorizationServerMetadata: row.hasAuthorizationServerMetadata,
    successfulClientMetadataUrl: row.successfulClientMetadataUrl,
    scopeHumanReadable,
    oauthLexiconKeys: row.oauthLexiconKeys ?? [],
  };
}

/** The listing's installable web app, if the last check of its current URL found one. */
async function loadListingWebApp(
  db: Database,
  listingId: string,
  externalUrl: string | null,
): Promise<InstallableWebApp | null> {
  const webApps = dbSchema.storeListingWebApps;
  const [row] = await db
    .select()
    .from(webApps)
    .where(eq(webApps.storeListingId, listingId))
    .limit(1);
  if (row?.status !== "installable" || !row.manifestUrl) return null;
  if (row.probedUrl !== externalUrl?.trim()) return null;
  return { manifestUrl: row.manifestUrl, manifestId: row.manifestId };
}

async function germDmHrefForMirroredRepoDid(input: {
  db: Database;
  schemaMod: typeof dbSchema;
  repoDid: string | null | undefined;
  session: AtprotoSessionContext | undefined;
}): Promise<string | null> {
  const trimmed = input.repoDid?.trim();
  if (!trimmed?.startsWith("did:")) return null;

  const germ = input.schemaMod.productGermDeclarations;
  const [row] = await input.db
    .select({ recordJson: germ.recordJson })
    .from(germ)
    .where(eq(germ.repoDid, trimmed))
    .limit(1);

  return resolveGermDmHrefFromRecordJson({
    recordJson: row?.recordJson ?? null,
    viewerDid: input.session?.did,
    subjectDid: trimmed,
    client: input.session?.client,
  });
}

const rescanListingOAuthProbeDevInput = z.object({
  listingId: z.string().uuid(),
});

/**
 * Re-run `probeOAuthListingAuth` against the listing's storefront URL and upsert
 * `store_listing_oauth_probes` — mirrors `scripts/sync-listing-oauth-probes.ts`.
 * Admin only.
 */
const rescanListingOAuthProbeDev = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(rescanListingOAuthProbeDevInput)
  .handler(async ({ data, context }) => {
    const listings = context.schema.storeListings;
    const probes = context.schema.storeListingOAuthProbes;

    const [listingRow] = await context.db
      .select({
        id: listings.id,
        slug: listings.slug,
        name: listings.name,
        sourceUrl: listings.sourceUrl,
        externalUrl: listings.externalUrl,
      })
      .from(listings)
      .where(eq(listings.id, data.listingId))
      .limit(1);

    if (!listingRow) {
      throw new Error("Listing not found.");
    }

    const slugText = getDirectoryListingSlug({
      name: listingRow.name,
      slug: listingRow.slug,
      sourceUrl: listingRow.sourceUrl,
    });

    const storefrontUrl = listingRow.externalUrl?.trim() ?? "";
    const now = new Date();

    async function upsertProbe(
      payload: typeof dbSchema.storeListingOAuthProbes.$inferInsert,
    ): Promise<void> {
      const { storeListingId: _listingPk, ...rest } = payload;
      void _listingPk;
      await context.db.insert(probes).values(payload).onConflictDoUpdate({
        target: probes.storeListingId,
        set: rest,
      });
    }

    if (!storefrontUrl) {
      await upsertProbe({
        storeListingId: listingRow.id,
        slug: slugText,
        status: "skipped_no_url",
        probeError: null,
        probedUrl: null,
        probedAt: now,
        oauthScopesDistinct: [],
        oauthLexiconKeys: [],
        transitionalScopes: [],
        publishesAtprotoScope: null,
        clientScopeRawLine: null,
        clientScopeSyntaxOk: null,
        hasProtectedResourceMetadata: false,
        hasAuthorizationServerMetadata: false,
        successfulClientMetadataUrl: null,
        reportJson: null,
        updatedAt: now,
      });
      const skippedSnapshot = await fetchStoreListingOAuthProbe(
        listingRow.id,
        context,
      );
      if (!skippedSnapshot) {
        throw new Error("OAuth probe snapshot missing after rescan.");
      }
      return skippedSnapshot;
    }

    try {
      const { probeOAuthListingAuth } =
        await import("#/lib/oauth-listing-auth-probe");
      const report = await probeOAuthListingAuth(storefrontUrl);
      const successfulClientUrl = report.clientMetadata.find(
        (c) => c.result.ok,
      )?.url;

      await upsertProbe({
        storeListingId: listingRow.id,
        slug: slugText,
        status: "completed",
        probeError: null,
        probedUrl: report.inputUrl,
        probedAt: now,
        oauthScopesDistinct: report.summary.oauthScopesDistinct,
        oauthLexiconKeys: extractOAuthLexiconKeysForStorefrontProbe({
          oauthScopesDistinct: report.summary.oauthScopesDistinct,
          scopeHumanReadable: report.summary.scopeHumanReadable,
        }),
        transitionalScopes: report.summary.transitionalScopesPresent,
        publishesAtprotoScope: report.summary.publishesAtprotoAs,
        clientScopeRawLine: report.summary.clientScopeRawLine,
        clientScopeSyntaxOk: report.summary.clientScopeSyntaxOk,
        hasProtectedResourceMetadata: Boolean(report.protectedResource.raw),
        hasAuthorizationServerMetadata: report.authorizationServersDetail.some(
          (r) => r.result.ok,
        ),
        successfulClientMetadataUrl: successfulClientUrl ?? null,
        reportJson: report,
        updatedAt: now,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await upsertProbe({
        storeListingId: listingRow.id,
        slug: slugText,
        status: "error",
        probeError: message,
        probedUrl: storefrontUrl,
        probedAt: now,
        oauthScopesDistinct: [],
        oauthLexiconKeys: [],
        transitionalScopes: [],
        publishesAtprotoScope: null,
        clientScopeRawLine: null,
        clientScopeSyntaxOk: null,
        hasProtectedResourceMetadata: false,
        hasAuthorizationServerMetadata: false,
        successfulClientMetadataUrl: null,
        reportJson: null,
        updatedAt: now,
      });
    }

    const snapshot = await fetchStoreListingOAuthProbe(listingRow.id, context);
    if (!snapshot) {
      throw new Error("OAuth probe snapshot missing after rescan.");
    }
    return snapshot;
  });

function toListingDetail(
  row: DirectoryListingDetailRow,
  options: {
    isStoreManaged: boolean;
    oauthProbe: DirectoryListingOAuthProbe | null;
    germDmHref: string | null;
    /** at.fund full panel — hydrated by the detail handler via `loadFundingDetailForDid`. */
    fundingDetail?: FundingDetail | null;
  },
): DirectoryListingDetail {
  const primary = primaryCategorySlug(row.categorySlugs);
  const assignedCategory = getDirectoryCategoryOption(primary);
  const fundingDetail = options.fundingDetail ?? null;

  return {
    ...toListingCard(row),
    atUri: row.atUri,
    isStoreManaged: options.isStoreManaged,
    repoDid: row.repoDid ?? null,
    productAccountDid: row.productAccountDid,
    sourceTagline: row.tagline ?? null,
    sourceFullDescription: row.fullDescription ?? null,
    screenshots: row.screenshotUrls,
    externalUrl: row.externalUrl,
    sourceUrl: row.sourceUrl,
    rawCategoryHint: row.rawCategoryHint
      ? formatMetadataLabel(row.rawCategoryHint)
      : null,
    scope: row.scope ? formatMetadataLabel(row.scope) : null,
    productType: row.productType ? formatMetadataLabel(row.productType) : null,
    domain: row.domain ? formatMetadataLabel(row.domain) : null,
    vertical: row.vertical ? formatMetadataLabel(row.vertical) : null,
    classificationReason: row.classificationReason,
    categorySlugs: row.categorySlugs ?? [],
    categorySlug: primary,
    categoryPathLabel: assignedCategory?.pathLabel || null,
    appTags: normalizeAppTags(row.appTags ?? []),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    links: normalizeListingLinks(row.links ?? null),
    team: normalizeListingTeam(row.team ?? null),
    oauthProbe: options.oauthProbe,
    germDmHref: options.germDmHref,
    fundingDetail,
    listingType: row.listingType === "game" ? "game" : "app",
    game: row.listingType === "game" ? (row.gameDetails ?? null) : null,
  };
}

function dedupeListings(rows: Array<DirectoryListingRow>) {
  const seen = new Set<string>();

  return rows.filter((row) => {
    if (seen.has(row.id)) {
      return false;
    }

    seen.add(row.id);
    return true;
  });
}

const HOME_POPULAR_COUNT = 10;
const HOME_FRESH_COUNT = 4;
const HOME_GAME_COUNT = 4;
const HOME_TAG_COUNT = 16;
const HOME_DATA_PRODUCER_COUNT = 8;
const HOME_ICON_STACK_COUNT = 4;
const HOME_SPACES_COUNT = 4;

function requireCards(
  cards: Array<DirectoryListingCard>,
  desiredCount: number,
  label: string,
) {
  if (cards.length < desiredCount) {
    throw new Error(`Expected ${desiredCount} ${label}, found ${cards.length}`);
  }

  return cards.slice(0, desiredCount);
}

function buildCategories(rows: Array<DirectoryListingRow>, limit = 4) {
  const tree = buildDirectoryCategoryTree(
    rows.flatMap((row) => row.categorySlugs ?? []),
  );
  const assignedCategories = flattenDirectoryCategoryTree(tree)
    .filter((node) => node.depth > 0 && node.count > 0)
    .toSorted((left, right) => {
      if (right.count !== left.count) {
        return right.count - left.count;
      }

      if (right.depth !== left.depth) {
        return right.depth - left.depth;
      }

      return left.pathLabels
        .join(" / ")
        .localeCompare(right.pathLabels.join(" / "));
    });

  if (assignedCategories.length > 0) {
    return assignedCategories
      .slice(0, limit)
      .map((category) => toDirectoryCategorySummary(category));
  }

  return fallbackCategoryIds
    .map((categoryId) => getDirectoryCategoryOption(categoryId))
    .filter(
      (category): category is NonNullable<typeof category> => category !== null,
    )
    .map((category) =>
      toDirectoryCategorySummary({
        ...category,
        count: 0,
      }),
    )
    .slice(0, limit);
}

type DirectoryListingAppTagRow = DirectoryListingRow & {
  appTags: string[] | null;
};

function isBrowseableAppRow(row: Pick<DirectoryListingRow, "categorySlugs">) {
  return row.categorySlugs.some(
    (slug) => slug.startsWith("apps/") && slug.split("/").length === 2,
  );
}

function buildAppTagGroups(
  rows: Array<DirectoryListingAppTagRow>,
  options?: { preserveListingOrder?: boolean },
) {
  const preserveListingOrder = options?.preserveListingOrder ?? false;
  const groups = new Map<string, Array<DirectoryListingCard>>();

  for (const row of rows) {
    if (!isBrowseableAppRow(row)) {
      continue;
    }

    const card = toListingCard(row);

    for (const tag of normalizeAppTags(row.appTags ?? [])) {
      const listings = groups.get(tag);
      if (listings) {
        listings.push(card);
        continue;
      }

      groups.set(tag, [card]);
    }
  }

  return [...groups.entries()]
    .map(
      ([tag, listings]) =>
        ({
          tag,
          count: listings.length,
          listings: preserveListingOrder
            ? [...listings]
            : [...listings].toSorted((left, right) =>
                left.name.localeCompare(right.name),
              ),
        }) satisfies DirectoryAppTagGroup,
    )
    .toSorted((left, right) => {
      if (right.count !== left.count) {
        return right.count - left.count;
      }

      return left.tag.localeCompare(right.tag);
    });
}

function isBrowseableProtocolRow(
  row: Pick<DirectoryListingRow, "categorySlugs">,
) {
  return row.categorySlugs.some(
    (slug) => getRootProtocolCategoryId(slug) !== null,
  );
}

function getRootProtocolCategoryId(slug: string): string | null {
  const parts = slug.split("/");
  if (parts[0] !== "protocol") {
    return null;
  }

  const rootSegment = parts[1];
  if (!rootSegment) {
    return null;
  }

  return `protocol/${rootSegment}`;
}

function toListingIcon(listing: BrowseListing): DirectoryListingIcon {
  return { name: listing.name, iconUrl: listing.iconUrl };
}

/**
 * App tags on top-level apps, most used first. `games` is left out: games
 * have their own home section and `/games` page.
 */
function buildHomePageTagSummaries(
  listings: ReadonlyArray<BrowseListing>,
): Array<DirectoryAppTagSummary> {
  const counts = new Map<string, number>();
  for (const listing of listings) {
    if (!isBrowseableAppRow(listing)) continue;
    for (const tag of new Set(listing.appTags)) {
      if (tag === "games") continue;
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, tagCount]) => ({ tag, count: tagCount }))
    .toSorted(
      (left, right) =>
        right.count - left.count || left.tag.localeCompare(right.tag),
    );
}

/** `apps/<app>/<branch>` categories under one app ecosystem, largest first. */
function buildHomeEcosystemBranches(
  listings: ReadonlyArray<BrowseListing>,
  rootId: string,
): DirectoryHomePageData["blueskyEcosystem"] {
  const branches = new Map<string, Array<BrowseListing>>();
  const members = new Set<string>();
  for (const listing of listings) {
    const ids = new Set(
      listing.categorySlugs
        .filter((slug) => slug.startsWith(`${rootId}/`))
        .map((slug) => slug.split("/").slice(0, 3).join("/")),
    );
    for (const id of ids) {
      const branch = branches.get(id) ?? [];
      branch.push(listing);
      branches.set(id, branch);
      members.add(listing.id);
    }
  }
  return {
    total: members.size,
    branches: [...branches.entries()]
      .map(([id, branchListings]) => ({
        id,
        label: getDirectoryCategoryOption(id)?.label ?? id,
        count: branchListings.length,
        // Listings arrive in popular order.
        icons: branchListings
          .slice(0, HOME_ICON_STACK_COUNT)
          .map((listing) => toListingIcon(listing)),
      }))
      .toSorted(
        (left, right) =>
          right.count - left.count || left.label.localeCompare(right.label),
      ),
  };
}

/** Data producers (by NSID group) whose records the most listings use. */
function buildHomeDataProducers(
  listings: ReadonlyArray<BrowseListing>,
): Array<DirectoryHomeDataProducer> {
  const producers = new Map<string, Array<BrowseListing>>();
  for (const listing of listings) {
    const groups = new Set(
      listing.dataNsids.flatMap((nsid) => getDataGroupKey(nsid) ?? []),
    );
    for (const groupKey of groups) {
      const users = producers.get(groupKey) ?? [];
      users.push(listing);
      producers.set(groupKey, users);
    }
  }
  return [...producers.entries()]
    .filter(([, users]) => users.length >= 2)
    .map(([groupKey, users]) => ({
      groupKey,
      count: users.length,
      icons: users
        .slice(0, HOME_ICON_STACK_COUNT)
        .map((listing) => toListingIcon(listing)),
    }))
    .toSorted(
      (left, right) =>
        right.count - left.count || left.groupKey.localeCompare(right.groupKey),
    )
    .slice(0, HOME_DATA_PRODUCER_COUNT);
}

/** Public listing card projection — never include `claim_pending_for_did` (server-only). */
function getListingSelect(table: typeof dbSchema.storeListings) {
  return {
    id: table.id,
    name: table.name,
    slug: table.slug,
    atUri: table.atUri,
    iconUrl: table.iconUrl,
    heroImageUrl: table.heroImageUrl,
    screenshotUrls: table.screenshotUrls,
    tagline: table.tagline,
    fullDescription: table.fullDescription,
    scope: sql<string | null>`null::text`.as("scope"),
    productType: sql<string | null>`null::text`.as("productType"),
    domain: sql<string | null>`null::text`.as("domain"),
    categorySlugs: table.categorySlugs,
    appTags: table.appTags,
    reviewCount: table.reviewCount,
    averageRating: table.averageRating,
    productAccountHandle: table.productAccountHandle,
    listingType: table.listingType,
  };
}

async function getFullDirectoryListing(
  context: { db: Database; schema: typeof dbSchema },
  id: string,
): Promise<StoreListing> {
  const table = context.schema.storeListings;
  const [row] = await context.db
    .select()
    .from(table)
    .where(eq(table.id, id))
    .limit(1);
  if (!row) {
    throw new Error(`Listing not found: ${id}`);
  }
  return row;
}

function getListingGenerationUrl(listing: DirectoryListingGenerationCandidate) {
  return listing.externalUrl || listing.sourceUrl || null;
}

function normalizeGeneratedText(
  value: string | null | undefined,
): string | null {
  if (!value) {
    return null;
  }

  const cleaned = value
    .replaceAll("\u00A0", " ")
    .replaceAll(/[ \t]{2,}/g, " ")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim();

  return cleaned.length > 0 ? cleaned : null;
}

function dedupeGeneratedStrings(
  values: Array<string | null | undefined>,
): Array<string> {
  const seen = new Set<string>();
  const out: Array<string> = [];

  for (const value of values) {
    const cleaned = normalizeGeneratedText(value);
    if (!cleaned) continue;

    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;

    seen.add(key);
    out.push(cleaned);
  }

  return out;
}

function shortenToSentence(value: string, maxLength = 160): string {
  const cleaned = normalizeGeneratedText(value) ?? value.trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }

  const sentenceMatch = cleaned.match(/^(.{30,200}?[.!?])(?:\s|$)/);
  if (sentenceMatch?.[1] && sentenceMatch[1].length <= maxLength) {
    return sentenceMatch[1].trim();
  }

  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
}

function isLikelyBoilerplateText(value: string) {
  const normalized = value.trim().toLowerCase();
  if (normalized.length < 30) {
    return true;
  }

  return (
    normalized.includes("cookie") ||
    normalized.includes("privacy policy") ||
    normalized.includes("terms of service") ||
    normalized.includes("all rights reserved") ||
    normalized.includes("sign in") ||
    normalized.includes("log in") ||
    normalized.includes("create account")
  );
}

async function extractPageCopy(url: string): Promise<ExtractedPageCopy> {
  const { chromium } = await import(/* @vite-ignore */ "playwright");
  const browser = await chromium.launch({
    headless: true,
  });

  try {
    const page = await browser.newPage({
      viewport: {
        width: 1440,
        height: 960,
      },
    });

    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForTimeout(2500);

    const [
      title,
      finalUrl,
      metaDescription,
      ogDescription,
      headings,
      paragraphs,
    ] = await Promise.all([
      page.title(),
      page.url(),
      page
        .locator('meta[name="description"]')
        .first()
        .getAttribute("content")
        .catch(() => null),
      page
        .locator('meta[property="og:description"]')
        .first()
        .getAttribute("content")
        .catch(() => null),
      page
        .locator(
          'main h1, main h2, main h3, article h1, article h2, article h3, [role="main"] h1, [role="main"] h2, [role="main"] h3, body h1, body h2, body h3',
        )
        .evaluateAll((nodes) =>
          nodes
            .map((node) => node.textContent ?? "")
            .map((value) => value.replaceAll(/\s+/g, " ").trim())
            .filter((value) => value.length > 0)
            .slice(0, 10),
        ),
      page
        .locator(
          'main p, main li, article p, article li, [role="main"] p, [role="main"] li, body p, body li',
        )
        .evaluateAll((nodes) =>
          nodes
            .map((node) => node.textContent ?? "")
            .map((value) => value.replaceAll(/\s+/g, " ").trim())
            .filter((value) => value.length >= 30)
            .slice(0, 24),
        ),
    ]);

    return {
      finalUrl,
      title,
      metaDescription,
      ogDescription,
      headings: dedupeGeneratedStrings(headings),
      paragraphs: dedupeGeneratedStrings(paragraphs),
    };
  } finally {
    await browser.close();
  }
}

function chooseSiteTagline(extracted: ExtractedPageCopy): string | null {
  const candidates = dedupeGeneratedStrings([
    extracted.metaDescription,
    extracted.ogDescription,
    extracted.headings[1],
    extracted.paragraphs[0],
    extracted.title,
  ]);

  for (const candidate of candidates) {
    if (isLikelyBoilerplateText(candidate)) continue;
    if (candidate.length < 24) continue;

    return shortenToSentence(candidate, 140);
  }

  return null;
}

function chooseSiteDescription(extracted: ExtractedPageCopy): string | null {
  const parts: Array<string> = [];

  for (const paragraph of extracted.paragraphs) {
    if (isLikelyBoilerplateText(paragraph)) continue;
    if (
      parts.some(
        (existing) => existing.toLowerCase() === paragraph.toLowerCase(),
      )
    ) {
      continue;
    }

    parts.push(paragraph);
    if (parts.join("\n\n").length >= 420) {
      break;
    }
  }

  const joined = normalizeGeneratedText(parts.join("\n\n"));
  if (joined && joined.length >= 80) {
    return joined;
  }

  return (
    dedupeGeneratedStrings([
      extracted.metaDescription,
      extracted.ogDescription,
      extracted.paragraphs[0],
    ])[0] ?? null
  );
}

function parseJsonObject(text: string): Record<string, unknown> {
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  const slice =
    start !== -1 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  const parsed: unknown = JSON.parse(slice);

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Expected JSON object from model");
  }

  return parsed as Record<string, unknown>;
}

async function generateListingCopyField(input: {
  field: "tagline" | "description";
  listing: DirectoryListingGenerationCandidate;
  extracted: ExtractedPageCopy;
  preferredTagline: string | null;
  preferredDescription: string | null;
}): Promise<string> {
  const apiKey =
    process.env.ANTHROPIC_API_KEY ?? process.env.ANTHROPIC_KEY ?? "";
  if (!apiKey) {
    throw new Error(
      "Missing ANTHROPIC_API_KEY or ANTHROPIC_KEY in the environment for copy generation.",
    );
  }

  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey });
  const model = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514";
  const responseKey = input.field === "tagline" ? "tagline" : "description";
  const payload = {
    name: input.listing.name,
    url: input.extracted.finalUrl,
    sourceUrl: input.listing.sourceUrl,
    rawCategoryHint: input.listing.rawCategoryHint,
    scope: input.listing.scope,
    productType: input.listing.productType,
    domain: input.listing.domain,
    currentTagline: sanitizeListingTagline(input.listing.tagline),
    currentDescription: sanitizeListingDescription(
      input.listing.fullDescription,
    ),
    preferredTagline: input.preferredTagline,
    preferredDescription: input.preferredDescription,
    pageTitle: input.extracted.title,
    metaDescription: input.extracted.metaDescription,
    ogDescription: input.extracted.ogDescription,
    headings: input.extracted.headings.slice(0, 8),
    paragraphs: input.extracted.paragraphs.slice(0, 10),
  };

  const message = await client.messages.create({
    model,
    max_tokens: 400,
    temperature: 0.2,
    system:
      input.field === "tagline"
        ? `You write concise, accurate software directory taglines.

Rules:
- Prefer the product's own wording when it is available and clear.
- Do not invent features, platforms, pricing, or claims not supported by the provided page text.
- The tagline must be a single sentence under 140 characters.
- Avoid hype, filler, and phrases like "revolutionary" or "next-generation".
- Return JSON only with the key "tagline".`
        : `You write concise, accurate software directory descriptions.

Rules:
- Prefer the product's own wording when it is available and clear.
- Do not invent features, platforms, pricing, or claims not supported by the provided page text.
- Always write the final description in English, even if the source website is in another language.
- Translate or paraphrase non-English source text into natural English.
- The description should be 2-4 sentences and explain what the product is and why someone would use it.
- Avoid hype, filler, and phrases like "revolutionary" or "next-generation".
- Never include metadata labels such as Category, Platforms, Status, or Last checked.
- Return JSON only with the key "description".`,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: JSON.stringify(payload),
          },
        ],
      },
    ],
  });

  const text = message.content
    .filter((block) => block.type === "text")
    .map((block) => ("text" in block ? block.text : ""))
    .join("")
    .trim();
  const parsed = parseJsonObject(text);
  const value = String(parsed[responseKey] ?? "");

  if (input.field === "tagline") {
    const tagline = sanitizeListingTagline(value);
    if (!tagline) {
      throw new Error("Model returned an empty tagline");
    }

    return tagline;
  }

  const description = sanitizeListingDescription(value);
  if (!description) {
    throw new Error("Model returned an empty description");
  }

  return description;
}

async function generateListingTextField(input: {
  field: "tagline" | "description";
  listing: DirectoryListingGenerationCandidate;
}): Promise<{ value: string; source: "website" | "model" }> {
  const pageUrl = getListingGenerationUrl(input.listing);
  if (!pageUrl) {
    throw new Error(`Missing URL for ${input.listing.name}`);
  }

  const extracted = await extractPageCopy(pageUrl);
  const siteTagline = chooseSiteTagline(extracted);
  const siteDescription = chooseSiteDescription(extracted);

  if (input.field === "tagline" && siteTagline) {
    return {
      value: siteTagline,
      source: "website",
    };
  }

  return {
    value: await generateListingCopyField({
      field: input.field,
      listing: input.listing,
      extracted,
      preferredTagline: siteTagline,
      preferredDescription: siteDescription,
    }),
    source: "model",
  };
}

async function getDirectoryListingGenerationCandidate(
  context: { db: Database; schema: typeof dbSchema },
  id: string,
): Promise<DirectoryListingGenerationCandidate> {
  const table = context.schema.storeListings;
  const [listing] = await context.db
    .select({
      id: table.id,
      name: table.name,
      sourceUrl: table.sourceUrl,
      externalUrl: table.externalUrl,
      screenshotUrls: table.screenshotUrls,
      tagline: table.tagline,
      fullDescription: table.fullDescription,
      rawCategoryHint: sql<string | null>`null::text`.as("rawCategoryHint"),
      scope: sql<string | null>`null::text`.as("scope"),
      productType: sql<string | null>`null::text`.as("productType"),
      domain: sql<string | null>`null::text`.as("domain"),
    })
    .from(table)
    .where(eq(table.id, id))
    .limit(1);

  if (!listing) {
    throw new Error(`Listing not found: ${id}`);
  }

  return listing;
}

const getHomePageData = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .handler(async ({ context }) => {
    const table = context.schema.storeListings;
    const homeHeroTable = context.schema.homePageHeroListings;
    const homePromoTable = context.schema.homePagePromoListing;
    const listingSelect = getListingSelect(table);
    const topLevelApps = sqlCategorySlugsHasRootTwoSegment(
      table.categorySlugs,
      "apps",
    );

    const [
      recentRows,
      newestRows,
      gameRows,
      kindCounts,
      browseListings,
      configuredHomeHeroRows,
      configuredHomePromoRow,
      spacesRows,
    ] = await Promise.all([
      context.db
        .select(listingSelect)
        .from(table)
        .where(listingPublicWhere(table, topLevelApps))
        .orderBy(...orderByPopularListingSort(table))
        .limit(60),
      context.db
        .select({ ...listingSelect, createdAt: table.createdAt })
        .from(table)
        .where(listingPublicWhere(table, topLevelApps))
        .orderBy(desc(table.createdAt))
        .limit(HOME_FRESH_COUNT + 1),
      context.db
        .select(listingSelect)
        .from(table)
        .where(listingPublicWhere(table, eq(table.listingType, "game")))
        .orderBy(...orderByPopularListingSort(table))
        .limit(HOME_GAME_COUNT),
      context.db
        .select({ listingType: table.listingType, count: count() })
        .from(table)
        .where(listingPublicWhere(table))
        .groupBy(table.listingType),
      getCachedBrowseListings(context),
      (async (): Promise<Array<DirectoryListingRow>> => {
        const configured = await context.db
          .select({
            listingId: homeHeroTable.storeListingId,
          })
          .from(homeHeroTable)
          .orderBy(asc(homeHeroTable.position));

        if (configured.length === 0) {
          return [] as Array<DirectoryListingRow>;
        }

        const configuredListingIds = configured.map((row) => row.listingId);
        const configuredListingRows = (await context.db
          .select(listingSelect)
          .from(table)
          .where(
            listingPublicWhere(
              table,
              and(inArray(table.id, configuredListingIds), topLevelApps),
            ),
          )) as Array<DirectoryListingRow>;

        const rowsById = new Map(
          configuredListingRows.map((row) => [row.id, row]),
        );
        return configuredListingIds
          .map((id) => rowsById.get(id) ?? null)
          .filter((row): row is DirectoryListingRow => row !== null);
      })(),
      (async (): Promise<DirectoryListingRow | null> => {
        const [configured] = await context.db
          .select({
            listingId: homePromoTable.storeListingId,
          })
          .from(homePromoTable)
          .limit(1);

        if (!configured) {
          return null;
        }

        const [row] = (await context.db
          .select(listingSelect)
          .from(table)
          .where(
            listingPublicWhere(
              table,
              and(eq(table.id, configured.listingId), topLevelApps),
            ),
          )
          .limit(1)) as Array<DirectoryListingRow>;

        return row ?? null;
      })(),
      context.db
        .select(listingSelect)
        .from(table)
        .innerJoin(
          context.schema.storeListingOAuthProbes,
          eq(context.schema.storeListingOAuthProbes.storeListingId, table.id),
        )
        .where(
          listingPublicWhere(
            table,
            and(
              sqlProbeRequestsSpaces(context.schema.storeListingOAuthProbes),
              // `/apps` leaves protocol tooling out; match it so "See all" agrees.
              sql`not ${sqlCategorySlugsMatchesLike(table.categorySlugs, "protocol/%")}`,
            ),
          ),
        )
        .orderBy(...orderByPopularListingSort(table))
        .limit(HOME_SPACES_COUNT),
    ]);

    if (recentRows.length === 0) {
      throw new Error("No recent rows found");
    }

    const popularAppRows = dedupeListings(recentRows).filter(
      (row) => row.listingType !== "game",
    );

    // Admin-picked hero listings first (in order), then the admin promo, then
    // popular apps; the hero block wants an image, so take the first that has one.
    const featuredCandidates = dedupeListings([
      ...configuredHomeHeroRows,
      ...(configuredHomePromoRow ? [configuredHomePromoRow] : []),
      ...popularAppRows,
    ]);
    const featuredSource =
      featuredCandidates.find((row) => row.heroImageUrl) ??
      featuredCandidates[0];

    if (!featuredSource) {
      throw new Error("No homepage featured listing found");
    }

    const [featuredLinks] = await context.db
      .select({ externalUrl: table.externalUrl })
      .from(table)
      .where(eq(table.id, featuredSource.id))
      .limit(1);
    const featured = {
      ...toListingCard(featuredSource),
      externalUrl: featuredLinks?.externalUrl ?? null,
    };

    const popular = requireCards(
      popularAppRows
        .filter((row) => row.id !== featuredSource.id)
        .slice(0, HOME_POPULAR_COUNT)
        .map((row) => toListingCard(row)),
      HOME_POPULAR_COUNT,
      "homepage popular listings",
    );

    const fresh = newestRows
      .filter((row) => row.id !== featuredSource.id)
      .slice(0, HOME_FRESH_COUNT)
      .map((row) => ({
        ...toListingCard(row),
        createdAt: row.createdAt.toISOString(),
      }));

    const games = gameRows.map((row) => toListingCard(row));

    let gameCount = 0;
    let appCount = 0;
    for (const row of kindCounts) {
      if (row.listingType === "game") gameCount += row.count;
      else appCount += row.count;
    }

    const tagSummaries = buildHomePageTagSummaries(browseListings);

    return {
      featured,
      popular,
      fresh,
      games,
      tags: tagSummaries.slice(0, HOME_TAG_COUNT),
      tagCount: tagSummaries.length,
      stats: { apps: appCount, games: gameCount },
      blueskyEcosystem: buildHomeEcosystemBranches(
        browseListings,
        "apps/bluesky",
      ),
      dataProducers: buildHomeDataProducers(
        browseListings.filter((listing) => !isProtocolListing(listing)),
      ),
      spaces: {
        total: browseListings.filter(
          (listing) => listing.supportsSpaces && !isProtocolListing(listing),
        ).length,
        listings: spacesRows.map((row) => toListingCard(row)),
      },
    } satisfies DirectoryHomePageData;
  });

const getHomePageQueryOptions = queryOptions({
  queryKey: ["storeListings", "home"],
  queryFn: async () => getHomePageData(),
});

const getDirectoryCategories = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .handler(async ({ context }) => {
    const table = context.schema.storeListings;
    const rows = await context.db
      .select(getListingSelect(table))
      .from(table)
      .where(listingPublicWhere(table))
      .orderBy(...orderByPopularListingSort(table))
      .limit(500);

    return buildCategories(rows, 12);
  });

const getDirectoryCategoriesQueryOptions = queryOptions({
  queryKey: ["storeListings", "categories"],
  queryFn: async () => getDirectoryCategories(),
});

const getDirectoryCategoryTree = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .handler(async ({ context }) => loadDirectoryCategoryTreeForContext(context));

const getDirectoryCategoryTreeQueryOptions = queryOptions({
  queryKey: ["storeListings", "categoryTree"],
  queryFn: async () => getDirectoryCategoryTree(),
});

const getDirectoryCategoryPage = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getDirectoryCategoryPageInput)
  .handler(async ({ data, context }) => {
    const input = getDirectoryCategoryPageInput.parse(data);
    const table = context.schema.storeListings;
    const rows = await context.db
      .select(getListingSelect(table))
      .from(table)
      .where(listingPublicWhere(table))
      .orderBy(
        ...(input.sort === "newest"
          ? [desc(table.createdAt)]
          : input.sort === "alphabetical"
            ? [asc(table.name)]
            : orderByPopularListingSort(table)),
      );

    const tree = buildDirectoryCategoryTree(
      rows.flatMap((row) => row.categorySlugs ?? []),
    );
    const category = findDirectoryCategoryNode(tree, input.categoryId);

    if (!category) {
      return null;
    }

    const descendantIds = new Set(
      getDirectoryCategoryDescendantIds(tree, category.id),
    );
    const listings = rows
      .filter((row) =>
        (row.categorySlugs ?? []).some((slug: string) =>
          descendantIds.has(slug),
        ),
      )
      .map((row) => toListingCard(row));

    return {
      category,
      listings,
    } satisfies DirectoryCategoryPageData;
  });

function getDirectoryCategoryPageQueryOptions(
  input: z.input<typeof getDirectoryCategoryPageInput>,
) {
  const normalizedInput = getDirectoryCategoryPageInput.parse(input);

  return queryOptions({
    queryKey: ["storeListings", "categoryPage", normalizedInput],
    queryFn: async () => getDirectoryCategoryPage({ data: normalizedInput }),
  });
}

const getAppsByTag = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .handler(async ({ context }) => {
    const table = context.schema.storeListings;
    const rows = await context.db
      .select(getListingSelect(table))
      .from(table)
      .where(
        listingPublicWhere(
          table,
          sqlCategorySlugsMatchesLike(table.categorySlugs, "apps/%"),
        ),
      )
      .orderBy(...orderByPopularListingSort(table));

    return buildAppTagGroups(rows, { preserveListingOrder: true });
  });

const getAppsByTagQueryOptions = queryOptions({
  queryKey: ["storeListings", "appsByTag"],
  queryFn: async () => getAppsByTag(),
});

/** A game listing card for `/games` — the shared card plus atmosphere.games fields. */
export type DirectoryGameCard = DirectoryListingCard & {
  favoriteCount: number;
  gameStatus: string | null;
  gameCategory: string | null;
  gameTags: Array<string>;
  developerName: string | null;
  externalUrl: string | null;
  createdAt: string;
};

/**
 * Every public game listing (`listing_type = 'game'`) for the `/games` section — game-only rows
 * from atmosphere.games and AT Store listings merged with a define record. Small enough to return
 * whole; status / search filtering happens client-side.
 */
const getGamesDirectory = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .handler(async ({ context }) => {
    const table = context.schema.storeListings;
    const rows = await context.db
      .select({
        ...getListingSelect(table),
        favoriteCount: table.favoriteCount,
        gameDetails: table.gameDetails,
        externalUrl: table.externalUrl,
        createdAt: table.createdAt,
      })
      .from(table)
      .where(listingPublicWhere(table, eq(table.listingType, "game")))
      .orderBy(...orderByPopularListingSort(table))
      .limit(1000);

    return rows.map(
      (row): DirectoryGameCard => ({
        ...toListingCard(row),
        favoriteCount: row.favoriteCount,
        gameStatus: row.gameDetails?.status ?? null,
        gameCategory: row.gameDetails?.category ?? null,
        gameTags: row.gameDetails?.tags ?? [],
        developerName: row.gameDetails?.developer?.name ?? null,
        externalUrl: row.externalUrl,
        createdAt: row.createdAt.toISOString(),
      }),
    );
  });

const getGamesDirectoryQueryOptions = queryOptions({
  queryKey: ["storeListings", "games"],
  queryFn: async () => getGamesDirectory(),
});

/**
 * Distinct app tags currently assigned to top-level `apps/<slug>` listings,
 * sorted by popularity then alphabetically. Powers the tag picker in the
 * listing editor so users choose from tags other top-level app listings
 * already use (rather than a hard-coded canonical set).
 *
 * Sub-app rows (e.g. `apps/bluesky/client`) are intentionally excluded — the
 * lexicon/form invariant is that app tags only apply to top-level apps, so
 * any tags lingering on sub-app rows are stale data and must not leak into
 * the picker.
 */
const getAllDirectoryListingAppTags = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .handler(async ({ context }) => {
    const table = context.schema.storeListings;
    const rows = await context.db
      .select({ appTags: table.appTags, categorySlugs: table.categorySlugs })
      .from(table);

    const counts = new Map<string, number>();
    for (const row of rows) {
      const hasTopLevelAppCategory = (row.categorySlugs ?? []).some((slug) =>
        isEditableAppCategorySlug(slug),
      );
      if (!hasTopLevelAppCategory) continue;
      for (const tag of normalizeAppTags(row.appTags ?? [])) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }

    return [...counts.entries()]
      .map(
        ([tag, listingCount]): DirectoryAppTagSummary => ({
          tag,
          count: listingCount,
        }),
      )
      .toSorted((left, right) => {
        if (right.count !== left.count) return right.count - left.count;
        return left.tag.localeCompare(right.tag);
      });
  });

const getAllDirectoryListingAppTagsQueryOptions = queryOptions({
  queryKey: ["storeListings", "allAppTags"] as const,
  queryFn: async () => getAllDirectoryListingAppTags(),
});

const getAppsOAuthLexiconSummaries = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .handler(async ({ context }) => {
    const cached = await getOAuthLexiconHubSnapshot(context.db);
    if (cached) {
      return cached;
    }
    return computeOAuthLexiconHubData(context.db);
  });

const getAppsOAuthLexiconSummariesQueryOptions = queryOptions({
  queryKey: ["storeListings", "appsOAuthLexiconSummaries"],
  queryFn: async () => getAppsOAuthLexiconSummaries(),
});

const getAppsByLexiconPageInput = z.object({
  key: z.string().min(1),
  sort: listingSortInput,
});

const getAppsByLexiconPage = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getAppsByLexiconPageInput)
  .handler(async ({ data, context }) => {
    const input = getAppsByLexiconPageInput.parse(data);
    const table = context.schema.storeListings;
    const probe = context.schema.storeListingOAuthProbes;

    const rows = await context.db
      .select({
        ...getListingSelect(table),
        updatedAt: table.updatedAt,
        createdAt: table.createdAt,
      })
      .from(table)
      .innerJoin(probe, eq(probe.storeListingId, table.id))
      .where(
        and(
          listingPublicWhere(table),
          sqlCategorySlugsMatchesLike(table.categorySlugs, "apps/%"),
          arrayOverlaps(probe.oauthLexiconKeys, [input.key]),
        ),
      )
      .orderBy(
        ...(input.sort === "newest"
          ? [desc(table.createdAt)]
          : input.sort === "alphabetical"
            ? [asc(table.name)]
            : orderByPopularListingSort(table)),
      );

    return {
      key: input.key,
      count: rows.length,
      listings: rows.map((row) => toListingCard(row)),
    };
  });

function getAppsByLexiconPageQueryOptions(
  input: z.input<typeof getAppsByLexiconPageInput>,
) {
  const normalizedInput = getAppsByLexiconPageInput.parse(input);

  return queryOptions({
    queryKey: ["storeListings", "appsByLexiconPage", normalizedInput],
    queryFn: async () => getAppsByLexiconPage({ data: normalizedInput }),
  });
}

const getLexiconRecordMainDescriptionForNsidInput = z.object({
  nsid: z.string().min(1),
});

const getLexiconRecordMainDescriptionForNsid = createServerFn({
  method: "GET",
})
  .inputValidator(getLexiconRecordMainDescriptionForNsidInput)
  .handler(async ({ data }) => {
    const { nsid } = getLexiconRecordMainDescriptionForNsidInput.parse(data);
    const { loadLexiconRecordDescriptionsForWorkspace } =
      await import("#/lib/lexicon-local-record-description");
    const map = await loadLexiconRecordDescriptionsForWorkspace([nsid]);
    return map[nsid] ?? null;
  });

function getLexiconRecordMainDescriptionForNsidQueryOptions(nsid: string) {
  return queryOptions({
    queryKey: ["lexiconRecordMainDescription", nsid],
    queryFn: async () =>
      getLexiconRecordMainDescriptionForNsid({ data: { nsid } }),
  });
}

const getAppsByLexiconClusterPageInput = z.object({
  keys: z.array(z.string().min(1)).min(1).max(48),
  sort: listingSortInput,
});

const getAppsByLexiconClusterPage = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getAppsByLexiconClusterPageInput)
  .handler(async ({ data, context }) => {
    const input = getAppsByLexiconClusterPageInput.parse(data);
    const normalizedKeys = normalizeLexiconClusterKeysForHub(input.keys);
    if (normalizedKeys.length === 0) {
      return null;
    }

    const table = context.schema.storeListings;
    const probe = context.schema.storeListingOAuthProbes;

    const overlapPredicates = normalizedKeys.map((k) =>
      arrayOverlaps(probe.oauthLexiconKeys, [k]),
    );

    const rows = await context.db
      .select({
        ...getListingSelect(table),
        updatedAt: table.updatedAt,
        createdAt: table.createdAt,
      })
      .from(table)
      .innerJoin(probe, eq(probe.storeListingId, table.id))
      .where(
        and(
          listingPublicWhere(table),
          sqlCategorySlugsMatchesLike(table.categorySlugs, "apps/%"),
          ...overlapPredicates,
        ),
      )
      .orderBy(
        ...(input.sort === "newest"
          ? [desc(table.createdAt)]
          : input.sort === "alphabetical"
            ? [asc(table.name)]
            : orderByPopularListingSort(table)),
      );

    return {
      keys: normalizedKeys,
      count: rows.length,
      listings: rows.map((row) => toListingCard(row)),
    } satisfies DirectoryOAuthLexiconClusterPagePayload;
  });

function getAppsByLexiconClusterPageQueryOptions(
  input: z.input<typeof getAppsByLexiconClusterPageInput>,
) {
  const normalizedInput = getAppsByLexiconClusterPageInput.parse(input);

  return queryOptions({
    queryKey: ["storeListings", "appsByLexiconClusterPage", normalizedInput],
    queryFn: async () => getAppsByLexiconClusterPage({ data: normalizedInput }),
  });
}

const OAUTH_LEXICON_COMPATIBLE_APPS_PAGE_LIMIT = 250;

async function loadCrossAppMatchingOAuthLexiconKeysForListing(
  context: { db: Database; schema: typeof dbSchema },
  listingId: string,
): Promise<Array<string> | null> {
  const listTable = context.schema.storeListings;
  const probeTable = context.schema.storeListingOAuthProbes;

  const [[probeRow], [listingRow]] = await Promise.all([
    context.db
      .select({
        keys: probeTable.oauthLexiconKeys,
        oauthScopesDistinct: probeTable.oauthScopesDistinct,
        reportJson: probeTable.reportJson,
      })
      .from(probeTable)
      .where(eq(probeTable.storeListingId, listingId))
      .limit(1),
    context.db
      .select({ categorySlugs: listTable.categorySlugs })
      .from(listTable)
      .where(eq(listTable.id, listingId))
      .limit(1),
  ]);

  const keysRaw =
    probeRow && probeRow.keys.length > 0
      ? probeRow.keys
      : probeRow
        ? extractOAuthLexiconKeysForStorefrontProbe({
            oauthScopesDistinct: probeRow.oauthScopesDistinct ?? [],
            scopeHumanReadable:
              probeRow.reportJson?.summary?.scopeHumanReadable,
          })
        : [];

  const isBlueskyPlatformListing =
    primaryCategorySlug(listingRow?.categorySlugs ?? []) === "apps/bluesky";

  const keys = filterLexiconKeysForCrossAppMatching(keysRaw, {
    isBlueskyPlatformListing,
  });

  return keys.length > 0 ? keys : null;
}

const getRelatedAppsBySharedLexiconKeysInput = z.object({
  listingId: z.string().uuid(),
  limit: z.number().int().min(1).max(24).optional().default(6),
});

const getRelatedAppsBySharedLexiconKeys = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getRelatedAppsBySharedLexiconKeysInput)
  .handler(async ({ data, context }) => {
    const input = getRelatedAppsBySharedLexiconKeysInput.parse(data);
    return loadRelatedAppsBySharedLexiconKeysForContext(
      context,
      input.listingId,
      input.limit,
    );
  });

function getRelatedAppsBySharedLexiconKeysQueryOptions(
  input: z.input<typeof getRelatedAppsBySharedLexiconKeysInput>,
) {
  const normalizedInput = getRelatedAppsBySharedLexiconKeysInput.parse(input);

  return queryOptions({
    queryKey: ["storeListings", "relatedAppsByLexicon", normalizedInput],
    queryFn: async () =>
      getRelatedAppsBySharedLexiconKeys({ data: normalizedInput }),
  });
}

const getLexiconCompatibleAppsPageInput = z.object({
  listingId: z.string().uuid(),
  sort: listingSortInput,
});

const getLexiconCompatibleAppsPage = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getLexiconCompatibleAppsPageInput)
  .handler(async ({ data, context }) => {
    const input = getLexiconCompatibleAppsPageInput.parse(data);
    const listTable = context.schema.storeListings;
    const probeTable = context.schema.storeListingOAuthProbes;

    const keys = await loadCrossAppMatchingOAuthLexiconKeysForListing(
      context,
      input.listingId,
    );

    if (keys == null) {
      return null;
    }

    const matchLexiconKeys = keys.toSorted(
      compareOAuthLexiconKeysForDisplayOrder,
    );

    /** Badge list: repo collection NSIDs only (omit `include:` / `rpc:` keys). */
    const badgeLexiconKeys = matchLexiconKeys.filter(
      (k) => parseOAuthLexiconKey(k)?.kind === "repo",
    );

    const overlapsOneKeyPredicate = (k: string) =>
      and(
        listingPublicWhere(listTable),
        sqlCategorySlugsMatchesLike(listTable.categorySlugs, "apps/%"),
        ne(listTable.id, input.listingId),
        sql`cardinality(${probeTable.oauthLexiconKeys}) > 0`,
        arrayOverlaps(probeTable.oauthLexiconKeys, [k]),
      );

    const allEntries = await Promise.all(
      badgeLexiconKeys.map(async (key) => {
        const [row] = await context.db
          .select({ otherAppCount: count() })
          .from(listTable)
          .innerJoin(probeTable, eq(probeTable.storeListingId, listTable.id))
          .where(overlapsOneKeyPredicate(key));
        return {
          key,
          otherAppCount: Number(row?.otherAppCount ?? 0),
        };
      }),
    );
    const matchLexiconEntries = allEntries.filter((e) => e.otherAppCount > 0);

    const rows = await context.db
      .select(getListingSelect(listTable))
      .from(listTable)
      .innerJoin(probeTable, eq(probeTable.storeListingId, listTable.id))
      .where(
        and(
          listingPublicWhere(listTable),
          sqlCategorySlugsMatchesLike(listTable.categorySlugs, "apps/%"),
          ne(listTable.id, input.listingId),
          sql`cardinality(${probeTable.oauthLexiconKeys}) > 0`,
          arrayOverlaps(probeTable.oauthLexiconKeys, keys),
        ),
      )
      .orderBy(
        ...(input.sort === "newest"
          ? [desc(listTable.createdAt)]
          : input.sort === "alphabetical"
            ? [asc(listTable.name)]
            : orderByPopularListingSort(listTable)),
      )
      .limit(OAUTH_LEXICON_COMPATIBLE_APPS_PAGE_LIMIT);

    return {
      matchLexiconEntries,
      count: rows.length,
      listings: rows.map((row) => toListingCard(row)),
    } satisfies LexiconCompatibleAppsPagePayload;
  });

function getLexiconCompatibleAppsPageQueryOptions(
  input: z.input<typeof getLexiconCompatibleAppsPageInput>,
) {
  const normalizedInput = getLexiconCompatibleAppsPageInput.parse(input);

  return queryOptions({
    queryKey: ["storeListings", "lexiconCompatibleAppsPage", normalizedInput],
    queryFn: async () =>
      getLexiconCompatibleAppsPage({ data: normalizedInput }),
  });
}

/**
 * Every verified listing with the fields browse filters and sorts on, in "popular" order
 * (`popularRank`). Shared by `/apps` and `fyi.atstore.directory.searchListings`.
 */
async function loadBrowseListings(context: {
  db: Database;
  schema: typeof dbSchema;
}): Promise<Array<BrowseListing>> {
  const table = context.schema.storeListings;
  const probe = context.schema.storeListingOAuthProbes;
  const rows = await context.db
    .select({
      ...getListingSelect(table),
      links: table.links,
      favoriteCount: table.favoriteCount,
      createdAt: table.createdAt,
      updatedAt: table.updatedAt,
      productAccountDid: table.productAccountDid,
      oauthLexiconKeys: probe.oauthLexiconKeys,
      supportsSpaces: sqlProbeRequestsSpaces(probe),
    })
    .from(table)
    .leftJoin(probe, eq(probe.storeListingId, table.id))
    .where(listingPublicWhere(table))
    .orderBy(...orderByPopularListingSort(table));

  return rows.map((row, index) => {
    const card = toListingCard(row);
    const dataNsids = (row.oauthLexiconKeys ?? [])
      .filter((key) => isRepoLexiconKeyForLexiconHub(key))
      .flatMap((key) => parseOAuthLexiconKey(key)?.nsid ?? []);
    const linkTypes = new Set(row.links.map((link) => link.type));

    return {
      id: card.id,
      name: card.name,
      slug: getDirectoryListingSlug(card),
      iconUrl: card.iconUrl,
      tagline: card.tagline,
      searchText: card.description,
      categorySlugs: card.categorySlugs,
      appTags: card.appTags,
      rating: card.rating,
      reviewCount: card.reviewCount,
      favoriteCount: row.favoriteCount,
      productAccountHandle: card.productAccountHandle,
      productAccountDid: row.productAccountDid,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      popularRank: index,
      dataNsids: [...new Set(dataNsids)],
      hasAtUri: Boolean(row.atUri?.trim()),
      atUri: row.atUri?.trim() || null,
      hasSourceLink: linkTypes.has("source"),
      acceptsDonations: linkTypes.has("donate"),
      supportsSpaces: row.supportsSpaces === true,
    };
  });
}

/** Facets need the whole catalog, so keep it in memory briefly instead of re-querying per filter click. */
const BROWSE_LISTINGS_CACHE_TTL_MS = 60 * 1000;
let browseListingsCache: {
  expiresAt: number;
  listings: Promise<Array<BrowseListing>>;
} | null = null;

function getCachedBrowseListings(context: {
  db: Database;
  schema: typeof dbSchema;
}) {
  const now = Date.now();
  if (!browseListingsCache || browseListingsCache.expiresAt <= now) {
    const listings = loadBrowseListings(context);
    browseListingsCache = {
      expiresAt: now + BROWSE_LISTINGS_CACHE_TTL_MS,
      listings,
    };
    // Don't cache failures.
    listings.catch(() => {
      if (browseListingsCache?.listings === listings)
        browseListingsCache = null;
    });
  }
  return browseListingsCache.listings;
}

function isProtocolListing(listing: Pick<BrowseListing, "categorySlugs">) {
  return listing.categorySlugs.some((slug) => slug.startsWith("protocol/"));
}

/**
 * One page of `/apps` results plus facet counts; filtering runs here so the client never loads
 * the catalog. Protocol tooling is left out of the web browse page.
 */
const getBrowsePage = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator((data: BrowseSearch) =>
    validateBrowseSearch(data as Record<string, unknown>),
  )
  .handler(async ({ data, context }) => {
    const listings = await getCachedBrowseListings(context);
    return queryBrowseListings(
      listings.filter((listing) => !isProtocolListing(listing)),
      data,
    );
  });

async function loadActivity(context: {
  db: Database;
  schema: typeof dbSchema;
}) {
  const {
    storeListingReviews: r,
    storeListingFavorites: f,
    storeListingMentions: m,
  } = context.schema;
  const since = sql`now() - interval '105 weeks'`;
  const day = (column: AnyPgColumn) =>
    sql<string>`to_char(date_trunc(
        case when ${column} >= date_trunc('hour', now(), 'UTC') - interval '336 hours' then 'hour' else 'day' end,
        ${column} at time zone 'UTC'
      ), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
  const inWindow = (column: AnyPgColumn) =>
    sql`${column} between ${since} and now()`;
  const byUrl = sql<boolean>`${m.matchType} = 'url'`;
  const [favorites, reviews, mentions] = await Promise.all([
    context.db
      .select({
        id: f.storeListingId,
        day: day(f.favoriteCreatedAt),
        count: count(),
      })
      .from(f)
      .where(inWindow(f.favoriteCreatedAt))
      .groupBy(f.storeListingId, day(f.favoriteCreatedAt)),
    context.db
      .select({
        id: r.storeListingId,
        day: day(r.reviewCreatedAt),
        count: count(),
      })
      .from(r)
      .where(and(inWindow(r.reviewCreatedAt), isNull(r.hiddenAt)))
      .groupBy(r.storeListingId, day(r.reviewCreatedAt)),
    context.db
      .select({
        id: m.storeListingId,
        day: day(m.postCreatedAt),
        byUrl,
        count: count(),
      })
      .from(m)
      .where(inWindow(m.postCreatedAt))
      .groupBy(m.storeListingId, day(m.postCreatedAt), byUrl),
  ]);
  return { favorites, reviews, mentions };
}

// Share activity between the page and the JSON feed for the lifetime of the browse cache.
const activityByCatalog = new WeakMap<
  ReadonlyArray<BrowseListing>,
  ReturnType<typeof loadActivity>
>();

export async function getStoreActivity(context: {
  db: Database;
  schema: typeof dbSchema;
}) {
  const catalog = await getCachedBrowseListings(context);
  let activity = activityByCatalog.get(catalog);
  if (!activity) {
    activity = loadActivity(context);
    activityByCatalog.set(catalog, activity);
    activity.catch(() => activityByCatalog.delete(catalog));
  }
  return {
    listings: catalog.filter((item) => !isProtocolListing(item)),
    activity: await activity,
  };
}

const getStoreStats = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(validateStatsSearch)
  .handler(async ({ data, context }) => {
    const { listings, activity } = await getStoreActivity(context);
    return storeStats(listings, activity, data);
  });

function getBrowsePageQueryOptions(search: BrowseSearch) {
  return queryOptions({
    queryKey: ["storeListings", "browsePage", search],
    queryFn: async () => getBrowsePage({ data: search }),
  });
}

const getDirectoryListingDetail = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(
    z.object({
      id: z.string().min(1),
    }),
  )
  .handler(async ({ data, context }) => {
    const table = context.schema.storeListings;
    /** Explicit columns only — never `claim_pending_for_did`. */
    const [row] = await context.db
      .select({
        id: table.id,
        sourceUrl: table.sourceUrl,
        name: table.name,
        slug: table.slug,
        externalUrl: table.externalUrl,
        iconUrl: table.iconUrl,
        heroImageUrl: table.heroImageUrl,
        screenshotUrls: table.screenshotUrls,
        tagline: table.tagline,
        fullDescription: table.fullDescription,
        categorySlugs: table.categorySlugs,
        atUri: table.atUri,
        repoDid: table.repoDid,
        migratedFromAtUri: table.migratedFromAtUri,
        productAccountDid: table.productAccountDid,
        productAccountHandle: table.productAccountHandle,
        reviewCount: table.reviewCount,
        averageRating: table.averageRating,
        ...storeListingLegacyDetailColumns,
        appTags: table.appTags,
        links: table.links,
        team: table.team,
        listingType: table.listingType,
        gameDetails: table.gameDetails,
        createdAt: table.createdAt,
        updatedAt: table.updatedAt,
      })
      .from(table)
      .where(listingPublicWhere(table, eq(table.id, data.id)))
      .limit(1);

    if (!row) {
      return null;
    }

    return toListingDetail(row, {
      isStoreManaged: computeIsStoreManagedSync(
        row,
        resolveAtstoreRepoDidFromEnv(),
      ),
      oauthProbe: null,
      germDmHref: null,
      fundingDetail: null,
    });
  });

const getDirectoryListingDetailBySlug = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(
    z.object({
      slug: z.string().trim().min(1),
    }),
  )
  .handler(async ({ data, context }) => {
    const table = context.schema.storeListings;
    /** Explicit columns only — never `claim_pending_for_did`. */
    const [row] = await context.db
      .select({
        id: table.id,
        sourceUrl: table.sourceUrl,
        name: table.name,
        slug: table.slug,
        externalUrl: table.externalUrl,
        iconUrl: table.iconUrl,
        heroImageUrl: table.heroImageUrl,
        screenshotUrls: table.screenshotUrls,
        tagline: table.tagline,
        fullDescription: table.fullDescription,
        categorySlugs: table.categorySlugs,
        atUri: table.atUri,
        repoDid: table.repoDid,
        migratedFromAtUri: table.migratedFromAtUri,
        productAccountDid: table.productAccountDid,
        productAccountHandle: table.productAccountHandle,
        reviewCount: table.reviewCount,
        averageRating: table.averageRating,
        ...storeListingLegacyDetailColumns,
        appTags: table.appTags,
        links: table.links,
        team: table.team,
        listingType: table.listingType,
        gameDetails: table.gameDetails,
        createdAt: table.createdAt,
        updatedAt: table.updatedAt,
      })
      .from(table)
      .where(listingPublicWhere(table, eq(table.slug, data.slug)))
      .limit(1);

    if (!row) {
      return null;
    }

    return toListingDetail(row, {
      isStoreManaged: computeIsStoreManagedSync(
        row,
        resolveAtstoreRepoDidFromEnv(),
      ),
      oauthProbe: null,
      germDmHref: null,
      fundingDetail: null,
    });
  });

type ListingStoreManagedRow = {
  atUri: string | null;
  repoDid: string | null;
  migratedFromAtUri: string | null;
};

/**
 * AT Store publisher DID without network I/O. Set `ATSTORE_REPO_DID` in prod so
 * product pages never call `getAtstoreRepoDid()` → PDS login on the hot path.
 */
function resolveAtstoreRepoDidFromEnv(): string | null {
  const fromEnv = process.env.ATSTORE_REPO_DID?.trim();
  return fromEnv?.startsWith("did:") ? fromEnv : null;
}

/**
 * Determines whether a listing's AT proto record is hosted by the at-store
 * publisher (or whether it is not yet on AT proto at all). Listings whose
 * record now lives on a different repo have been claimed by their owner.
 *
 * Edge case: when the at-store publisher account itself is the official product
 * account (e.g. the @atstore.fyi self-listing), a successful PDS claim leaves
 * `repoDid === atstoreDid` because the claimant *is* at-store. `migratedFromAtUri`
 * is set by `claimProductListingToPds` only after a successful PDS migration
 * (and is rolled back on failure), so it's our truthful "claim happened" signal.
 */
function computeIsStoreManagedSync(
  row: ListingStoreManagedRow,
  atstoreDid: string | null,
): boolean {
  const atUri = row.atUri?.trim();
  if (!atUri) return true;
  const repoDid = row.repoDid?.trim();
  if (!repoDid) return true;
  if (!atstoreDid) return false;
  if (repoDid !== atstoreDid) return false;
  return !row.migratedFromAtUri?.trim();
}

async function computeIsStoreManaged(
  row: ListingStoreManagedRow,
): Promise<boolean> {
  const atstoreDid =
    resolveAtstoreRepoDidFromEnv() ?? (await getAtstoreRepoDid());
  return computeIsStoreManagedSync(row, atstoreDid);
}

export type DirectoryListingDetailEnrichment = {
  oauthProbe: DirectoryListingOAuthProbe | null;
  germDmHref: string | null;
  fundingDetail: FundingDetail | null;
  isStoreManaged: boolean;
};

/** DB + schema handle for loaders callable outside TanStack request context (scripts, ingest). */
export type ListingDbContext = {
  db: Database;
  schema: typeof dbSchema;
};

export function listingDbContext(db: Database): ListingDbContext {
  return { db, schema: dbSchema };
}

async function loadDirectoryListingDetailEnrichmentForContext(
  context: ListingDbContext,
  listingId: string,
  session?: AtprotoSessionContext | undefined,
): Promise<DirectoryListingDetailEnrichment | null> {
  if (!isUuid(listingId)) {
    return null;
  }

  const table = context.schema.storeListings;
  const [row] = await context.db
    .select({
      id: table.id,
      atUri: table.atUri,
      repoDid: table.repoDid,
      migratedFromAtUri: table.migratedFromAtUri,
      productAccountDid: table.productAccountDid,
    })
    .from(table)
    .where(listingPublicWhere(table, eq(table.id, listingId)))
    .limit(1);

  if (!row) {
    return null;
  }

  const [oauthProbe, isStoreManaged, germDmHref, fundingDetail] =
    await Promise.all([
      fetchStoreListingOAuthProbe(row.id, context),
      computeIsStoreManaged(row),
      germDmHrefForMirroredRepoDid({
        db: context.db,
        schemaMod: context.schema,
        repoDid: row.productAccountDid,
        session,
      }),
      loadFundingDetailForDid(context.db, row.productAccountDid),
    ]);

  return {
    oauthProbe,
    germDmHref,
    fundingDetail,
    isStoreManaged,
  };
}

const getDirectoryListingDetailEnrichmentInput = z.object({
  id: z.string().min(1),
});

const getDirectoryListingDetailEnrichment = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getDirectoryListingDetailEnrichmentInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    return loadDirectoryListingDetailEnrichmentForContext(
      context,
      data.id,
      session ?? undefined,
    );
  });

function getDirectoryListingDetailEnrichmentQueryOptions(listingId: string) {
  return queryOptions({
    queryKey: ["storeListings", "detailEnrichment", listingId],
    queryFn: async () =>
      getDirectoryListingDetailEnrichment({ data: { id: listingId } }),
  });
}

const MENTION_SNAPSHOT_PREVIEW_LIMIT = 3;
const RELATED_BY_TAG_SNAPSHOT_LIMIT = 3;
const RELATED_IN_CATEGORY_SNAPSHOT_LIMIT = 3;
const RELATED_BY_LEXICON_SNAPSHOT_LIMIT = 6;

export type ProductPageLoaderResult = {
  productId: string;
  productSlug: string;
  ecosystemRootId: string | null;
  listing: DirectoryListingDetail;
  page: StoreListingPageSnapshotPayload;
};

async function selectDirectoryListingDetailRow(db: Database, whereClause: SQL) {
  const table = dbSchema.storeListings;
  const [row] = await db
    .select({
      id: table.id,
      sourceUrl: table.sourceUrl,
      name: table.name,
      slug: table.slug,
      externalUrl: table.externalUrl,
      iconUrl: table.iconUrl,
      heroImageUrl: table.heroImageUrl,
      screenshotUrls: table.screenshotUrls,
      tagline: table.tagline,
      fullDescription: table.fullDescription,
      categorySlugs: table.categorySlugs,
      atUri: table.atUri,
      repoDid: table.repoDid,
      migratedFromAtUri: table.migratedFromAtUri,
      productAccountDid: table.productAccountDid,
      productAccountHandle: table.productAccountHandle,
      reviewCount: table.reviewCount,
      averageRating: table.averageRating,
      ...storeListingLegacyDetailColumns,
      appTags: table.appTags,
      links: table.links,
      team: table.team,
      listingType: table.listingType,
      gameDetails: table.gameDetails,
      createdAt: table.createdAt,
      updatedAt: table.updatedAt,
    })
    .from(table)
    .where(listingPublicWhere(table, whereClause))
    .limit(1);

  return row ?? null;
}

/** Don't rebuild one listing's page snapshot more often than this. */
const SNAPSHOT_MENTION_REFRESH_MIN_INTERVAL_MS = 60_000;
const snapshotRefreshesInFlight = new Set<string>();

/**
 * The page snapshot (which holds the "On Bluesky" preview) is rebuilt when the
 * listing, its reviews or its funding change, but the mentions watcher only
 * inserts rows. If a newer mention exists than the snapshot, rebuild it in the
 * background so the next view is current without slowing this one down
 * (the rebuild calls the Bluesky API). One cheap indexed max() per view.
 */
async function refreshSnapshotIfMentionsAreNewer(
  db: Database,
  listingId: string,
  refreshedAt: Date,
) {
  if (snapshotRefreshesInFlight.has(listingId)) return;
  if (
    Date.now() - refreshedAt.getTime() <
    SNAPSHOT_MENTION_REFRESH_MIN_INTERVAL_MS
  ) {
    return;
  }
  const mentions = dbSchema.storeListingMentions;
  const [latest] = await db
    .select({ at: max(mentions.postCreatedAt) })
    .from(mentions)
    .where(eq(mentions.storeListingId, listingId));
  if (!latest?.at || latest.at <= refreshedAt) return;

  snapshotRefreshesInFlight.add(listingId);
  void refreshListingPageSnapshot(db, listingId)
    .catch((error: unknown) => {
      console.error(
        "[listing-snapshot] mention refresh failed",
        listingId,
        error,
      );
    })
    .finally(() => {
      snapshotRefreshesInFlight.delete(listingId);
    });
}

export async function loadProductPageByListingId(
  db: Database,
  listingId: string,
  options?: { refreshIfMissing?: boolean },
): Promise<ProductPageLoaderResult | null> {
  const row = await selectDirectoryListingDetailRow(
    db,
    eq(dbSchema.storeListings.id, listingId),
  );
  if (!row) {
    return null;
  }

  let [snapshot] = await db
    .select({
      payload: dbSchema.storeListingPageSnapshots.payload,
      refreshedAt: dbSchema.storeListingPageSnapshots.refreshedAt,
    })
    .from(dbSchema.storeListingPageSnapshots)
    .where(eq(dbSchema.storeListingPageSnapshots.storeListingId, listingId))
    .limit(1);

  if (snapshot) {
    await refreshSnapshotIfMentionsAreNewer(
      db,
      listingId,
      snapshot.refreshedAt,
    );
  }

  if (!snapshot && (options?.refreshIfMissing ?? true)) {
    await refreshListingPageSnapshot(db, listingId);
    [snapshot] = await db
      .select({
        payload: dbSchema.storeListingPageSnapshots.payload,
        refreshedAt: dbSchema.storeListingPageSnapshots.refreshedAt,
      })
      .from(dbSchema.storeListingPageSnapshots)
      .where(eq(dbSchema.storeListingPageSnapshots.storeListingId, listingId))
      .limit(1);
  }

  if (!snapshot) {
    return null;
  }

  const page = snapshot.payload;
  const listing = toListingDetail(row, {
    isStoreManaged: page.isStoreManaged,
    oauthProbe: page.oauthProbe as DirectoryListingOAuthProbe | null,
    germDmHref: page.germDmHref ?? null,
    fundingDetail: page.fundingDetail,
  });

  return {
    productId: listing.id,
    productSlug: getDirectoryListingSlug(listing),
    ecosystemRootId: getAppEcosystemRootCategoryId(listing.categorySlug),
    listing,
    page,
  };
}

const getProductPageBySlug = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(z.object({ slug: z.string().trim().min(1) }))
  .handler(
    async ({ data, context }): Promise<ProductPageLoaderResult | null> => {
      const row = await selectDirectoryListingDetailRow(
        context.db,
        eq(context.schema.storeListings.slug, data.slug),
      );
      if (!row) {
        return null;
      }
      return loadProductPageByListingId(context.db, row.id);
    },
  );

const getProductPageById = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(z.object({ id: z.string().min(1) }))
  .handler(
    async ({ data, context }): Promise<ProductPageLoaderResult | null> => {
      const legacyListingId = getLegacyDirectoryListingId(data.id);
      if (legacyListingId) {
        return loadProductPageByListingId(context.db, legacyListingId);
      }
      const row = await selectDirectoryListingDetailRow(
        context.db,
        eq(context.schema.storeListings.slug, data.id),
      );
      if (!row) {
        return null;
      }
      return loadProductPageByListingId(context.db, row.id);
    },
  );

function getProductPageBySlugQueryOptions(slug: string) {
  return queryOptions({
    queryKey: ["storeListings", "productPage", "slug", slug],
    queryFn: async (): Promise<ProductPageLoaderResult | null> =>
      getProductPageBySlug({ data: { slug } }),
  });
}

function getProductPageByIdQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["storeListings", "productPage", "id", id],
    queryFn: async (): Promise<ProductPageLoaderResult | null> =>
      getProductPageById({ data: { id } }),
  });
}

function getDirectoryListingDetailQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["storeListings", "detail", id],
    queryFn: async () => getDirectoryListingDetail({ data: { id } }),
  });
}

function getDirectoryListingDetailBySlugQueryOptions(slug: string) {
  return queryOptions({
    queryKey: ["storeListings", "detailBySlug", slug],
    queryFn: async () => getDirectoryListingDetailBySlug({ data: { slug } }),
  });
}

const getDirectoryListingDetailForOwnerEditInput = z.object({
  productId: z.string().min(1),
});

/** Owner or public-verified listings only — hides non-listed drafts from strangers. */
const getDirectoryListingDetailForOwnerEdit = createServerFn({
  method: "GET",
})
  .middleware([dbMiddleware])
  .inputValidator(getDirectoryListingDetailForOwnerEditInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      return null;
    }

    const legacyListingId = getLegacyDirectoryListingId(data.productId);
    const table = context.schema.storeListings;
    const [row] = await context.db
      .select({
        id: table.id,
        sourceUrl: table.sourceUrl,
        name: table.name,
        slug: table.slug,
        externalUrl: table.externalUrl,
        iconUrl: table.iconUrl,
        heroImageUrl: table.heroImageUrl,
        screenshotUrls: table.screenshotUrls,
        tagline: table.tagline,
        fullDescription: table.fullDescription,
        categorySlugs: table.categorySlugs,
        verificationStatus: table.verificationStatus,
        atUri: table.atUri,
        repoDid: table.repoDid,
        migratedFromAtUri: table.migratedFromAtUri,
        productAccountDid: table.productAccountDid,
        productAccountHandle: table.productAccountHandle,
        reviewCount: table.reviewCount,
        averageRating: table.averageRating,
        ...storeListingLegacyDetailColumns,
        appTags: table.appTags,
        links: table.links,
        team: table.team,
        listingType: table.listingType,
        gameDetails: table.gameDetails,
        createdAt: table.createdAt,
        updatedAt: table.updatedAt,
      })
      .from(table)
      .where(
        legacyListingId
          ? eq(table.id, legacyListingId)
          : eq(table.slug, data.productId.trim()),
      )
      .limit(1);

    if (!row) {
      return null;
    }

    const verified = row.verificationStatus === "verified";
    const isOwner = row.repoDid?.trim() === session.did;

    if (!verified && !isOwner) {
      return null;
    }

    const { verificationStatus: _removed, ...detailRow } = row;

    const [oauthProbe, isStoreManaged, germDmHref, fundingDetail] =
      await Promise.all([
        fetchStoreListingOAuthProbe(row.id, context),
        computeIsStoreManaged(row),
        germDmHrefForMirroredRepoDid({
          db: context.db,
          schemaMod: context.schema,
          repoDid: row.productAccountDid,
          session,
        }),
        loadFundingDetailForDid(context.db, row.productAccountDid),
      ]);

    return {
      ...toListingDetail(detailRow as DirectoryListingDetailRow, {
        isStoreManaged,
        oauthProbe,
        germDmHref,
        fundingDetail,
      }),
      verificationStatus: row.verificationStatus,
    };
  });

function getDirectoryListingDetailForOwnerEditQueryOptions(productId: string) {
  return queryOptions({
    queryKey: ["storeListings", "detailForOwnerEdit", productId] as const,
    queryFn: async () =>
      getDirectoryListingDetailForOwnerEdit({
        data: { productId },
      }),
  });
}

const getDirectoryListingReviews = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getDirectoryListingReviewsInput)
  .handler(async ({ data, context }) => {
    if (!isUuid(data.id)) {
      return [];
    }

    const table = context.schema.storeListings;
    const [listing] = await context.db
      .select({
        id: table.id,
        repoDid: table.repoDid,
        productAccountDid: table.productAccountDid,
      })
      .from(table)
      .where(listingPublicWhere(table, eq(table.id, data.id)))
      .limit(1);

    if (!listing) {
      return [];
    }

    const session = await getAtprotoSessionForRequest(getRequest());
    const viewerDid = session?.did ?? undefined;
    const reviews = await loadDirectoryListingReviewsForContext(
      context,
      data.id,
      data.limit,
    );

    return reviews.map((review) => ({
      ...review,
      canReply: viewerMayReplyOnListingReview({
        viewerDid,
        reviewAuthorDid: review.authorDid,
        listingRepoDid: listing.repoDid,
        listingProductAccountDid: listing.productAccountDid,
      }),
    }));
  });

function getDirectoryListingReviewsQueryOptions(id: string, limit?: number) {
  const normalized = getDirectoryListingReviewsInput.parse(
    limit == null ? { id } : { id, limit },
  );

  return queryOptions({
    queryKey: [
      "storeListings",
      "reviews",
      normalized.id,
      normalized.limit ?? "all",
    ],
    queryFn: async () => getDirectoryListingReviews({ data: normalized }),
  });
}

const getDirectoryListingProductUpdates = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getDirectoryListingProductUpdatesInput)
  .handler(async ({ data, context }) =>
    loadDirectoryListingProductUpdatesForContext(context, data.id),
  );

function getDirectoryListingProductUpdatesQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["storeListings", "productUpdates", id],
    queryFn: async (): Promise<DirectoryListingProductUpdatesPayload> =>
      getDirectoryListingProductUpdates({ data: { id } }),
  });
}

const getDirectoryListingMentions = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getDirectoryListingMentionsInput)
  .handler(async ({ data, context }) =>
    loadDirectoryListingMentionsForContext(context, data.id, data.limit),
  );

function getDirectoryListingMentionsQueryOptions(
  id: string,
  limit: number = 12,
) {
  const normalized = getDirectoryListingMentionsInput.parse({ id, limit });
  return queryOptions({
    queryKey: ["storeListings", "mentions", normalized.id, normalized.limit],
    queryFn: async () =>
      getDirectoryListingMentions({
        data: { id: normalized.id, limit: normalized.limit },
      }),
  });
}

const getUserProfileReviewsPageData = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getUserProfileReviewsPageDataInput)
  .handler(async ({ data, context }) => {
    const did = data.did.trim();
    if (!isPlausiblePublicDid(did)) {
      return null;
    }

    const profile = await fetchBlueskyPublicProfileFields(did);

    const session = await getAtprotoSessionForRequest(getRequest());
    const viewerDid = session?.did ?? undefined;

    const rev = context.schema.storeListingReviews;
    const list = context.schema.storeListings;
    const germDec = context.schema.productGermDeclarations;

    const [rows, germRow] = await Promise.all([
      context.db
        .select({
          id: rev.id,
          authorDid: rev.authorDid,
          rating: rev.rating,
          text: rev.text,
          reviewCreatedAt: rev.reviewCreatedAt,
          authorDisplayName: rev.authorDisplayName,
          authorAvatarUrl: rev.authorAvatarUrl,
          replyCount: rev.replyCount,
          listingId: list.id,
          listingName: list.name,
          listingSlug: list.slug,
          listingSourceUrl: list.sourceUrl,
          listingIconUrl: list.iconUrl,
          listingTagline: list.tagline,
          listingRepoDid: list.repoDid,
          listingProductAccountDid: list.productAccountDid,
        })
        .from(rev)
        .innerJoin(list, eq(rev.storeListingId, list.id))
        .where(
          and(
            eq(rev.authorDid, did),
            isNull(rev.hiddenAt),
            listingPublicWhere(list),
          ),
        )
        .orderBy(desc(rev.reviewCreatedAt)),
      context.db
        .select({ recordJson: germDec.recordJson })
        .from(germDec)
        .where(eq(germDec.repoDid, did))
        .limit(1),
    ]);

    const germDmHref = await resolveGermDmHrefFromRecordJson({
      recordJson: germRow[0]?.recordJson ?? null,
      viewerDid: session?.did,
      subjectDid: did,
      client: session?.client,
    });

    const enriched: Array<DirectoryUserReview> = rows.map((row) => {
      const displayName =
        row.authorDisplayName?.trim() ||
        profile?.displayName?.trim() ||
        profile?.handle ||
        null;
      const avatarUrl =
        row.authorAvatarUrl?.trim() || profile?.avatarUrl || null;

      const handle =
        profile?.handle?.trim() && profile.handle.trim().length > 0
          ? profile.handle.trim()
          : null;

      const replyCount = Number(row.replyCount ?? 0);
      return {
        id: row.id,
        authorDid: row.authorDid,
        rating: row.rating,
        text: row.text,
        reviewCreatedAt: row.reviewCreatedAt.toISOString(),
        authorDisplayName: displayName,
        authorHandle: handle,
        authorAvatarUrl: avatarUrl,
        replyCount,
        canReply: viewerMayReplyOnListingReview({
          viewerDid,
          reviewAuthorDid: row.authorDid,
          listingRepoDid: row.listingRepoDid,
          listingProductAccountDid: row.listingProductAccountDid,
        }),
        listing: {
          id: row.listingId,
          name: row.listingName,
          slug: row.listingSlug,
          sourceUrl: row.listingSourceUrl,
          iconUrl: httpsListingImageUrlOrNull(
            row.listingIconUrl?.trim() || null,
          ),
          tagline: row.listingTagline?.trim() || null,
          repoDid: row.listingRepoDid ?? null,
          productAccountDid: row.listingProductAccountDid ?? null,
        },
      };
    });

    return {
      did,
      displayName:
        profile?.displayName?.trim() ||
        enriched[0]?.authorDisplayName?.trim() ||
        null,
      handle: profile?.handle ?? null,
      avatarUrl:
        profile?.avatarUrl?.trim() ||
        enriched[0]?.authorAvatarUrl?.trim() ||
        null,
      bannerUrl: profile?.bannerUrl ?? null,
      description: profile?.description ?? null,
      reviews: enriched,
      germDmHref,
    } satisfies UserProfileReviewsPageData;
  });

function getUserProfileReviewsPageDataQueryOptions(did: string) {
  return queryOptions({
    queryKey: ["userProfileReviews", did],
    queryFn: async () => getUserProfileReviewsPageData({ data: { did } }),
  });
}

const getProfileFavoriteListings = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getProfileFavoriteListingsInput)
  .handler(async ({ data, context }) => {
    const did = data.did.trim();
    if (!isPlausiblePublicDid(did)) {
      return [];
    }
    const fav = context.schema.storeListingFavorites;
    const list = context.schema.storeListings;
    const rows = await context.db
      .select({
        id: list.id,
        name: list.name,
        slug: list.slug,
        iconUrl: list.iconUrl,
        tagline: list.tagline,
        reviewCount: list.reviewCount,
        averageRating: list.averageRating,
        appTags: list.appTags,
        favoritedAt: fav.favoriteCreatedAt,
      })
      .from(fav)
      .innerJoin(list, eq(fav.storeListingId, list.id))
      .where(and(eq(fav.authorDid, did), listingPublicWhere(list)))
      .orderBy(desc(fav.favoriteCreatedAt));

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      iconUrl: httpsListingImageUrlOrNull(row.iconUrl),
      tagline: row.tagline?.trim() || null,
      rating:
        row.averageRating == null
          ? null
          : Math.round(row.averageRating * 10) / 10,
      reviewCount: row.reviewCount,
      appTags: row.appTags,
      favoritedAt: row.favoritedAt.toISOString(),
    })) satisfies Array<DirectoryUserFavoriteListing>;
  });

function getProfileFavoriteListingsQueryOptions(did: string) {
  return queryOptions({
    queryKey: ["storeListings", "profileFavorites", did] as const,
    queryFn: async () => getProfileFavoriteListings({ data: { did } }),
  });
}

const getDirectoryListingFavoriteStatus = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(listingFavoriteInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session) {
      return { isFavorited: false } satisfies DirectoryListingFavoriteStatus;
    }

    const list = context.schema.storeListings;
    const [listing] = await context.db
      .select({ id: list.id })
      .from(list)
      .where(listingPublicWhere(list, eq(list.id, data.listingId)))
      .limit(1);

    if (!listing) {
      return { isFavorited: false } satisfies DirectoryListingFavoriteStatus;
    }

    const fav = context.schema.storeListingFavorites;
    const [favorite] = await context.db
      .select({ id: fav.id })
      .from(fav)
      .where(
        and(
          eq(fav.storeListingId, data.listingId),
          eq(fav.authorDid, session.did),
        ),
      )
      .limit(1);

    return {
      isFavorited: Boolean(favorite),
    } satisfies DirectoryListingFavoriteStatus;
  });

function getDirectoryListingFavoriteStatusQueryOptions(listingId: string) {
  return queryOptions({
    queryKey: ["storeListings", "favoriteStatus", listingId] as const,
    queryFn: async () =>
      getDirectoryListingFavoriteStatus({ data: { listingId } }),
  });
}

const favoriteDirectoryListing = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(listingFavoriteInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session) {
      throw new Error("Sign in to favorite products.");
    }

    const t = context.schema.storeListings;
    const [listing] = await context.db
      .select({
        id: t.id,
        atUri: t.atUri,
        listingType: t.listingType,
        gameDefineAtUri: t.gameDefineAtUri,
      })
      .from(t)
      .where(listingPublicWhere(t, eq(t.id, data.listingId)))
      .limit(1);
    if (!listing) {
      throw new Error("Listing not found.");
    }

    /**
     * Games are favorited with atmosphere.games' own `games.atmosphere.fave`, so the favorite
     * shows up there too. Mirrored right away: unfavorite needs the TID rkey from Postgres.
     */
    const game = listing.gameDefineAtUri?.trim();
    if (listing.listingType === "game" && game) {
      const fav = context.schema.storeListingFavorites;
      const [existing] = await context.db
        .select({ id: fav.id })
        .from(fav)
        .where(
          and(
            eq(fav.storeListingId, listing.id),
            eq(fav.authorDid, session.did),
          ),
        )
        .limit(1);
      if (existing) return { ok: true as const };

      const createdAt = new Date().toISOString();
      let rkey: string;
      try {
        ({ rkey } = await createGameFaveRecord(session.client, session.did, {
          game,
          createdAt,
        }));
      } catch (error) {
        // Sessions from before the `games.atmosphere.fave` scope was added can't write it.
        console.warn(
          `[favorite] games.atmosphere.fave create failed did=${session.did}`,
          error,
        );
        throw new Error(
          "Couldn't save this game to your favorites. Sign out and back in to allow AT Store to save game favorites, then try again.",
        );
      }
      await upsertGameFaveFromTap({
        db: context.db,
        did: session.did,
        rkey,
        record: { $type: GAMES_NSID.fave, game, createdAt },
      });
      return { ok: true as const };
    }

    const subject = listing.atUri?.trim();
    if (!subject) {
      throw new Error(
        "This listing cannot be favorited until it is published on AT Protocol.",
      );
    }

    const createdAt = new Date().toISOString();
    await putListingFavoriteRecord(
      session.client,
      session.did,
      data.listingId,
      {
        subject,
        createdAt,
      },
    );
    return { ok: true as const };
  });

const unfavoriteDirectoryListing = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(listingFavoriteInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session) {
      throw new Error("Sign in to manage favorites.");
    }

    const t = context.schema.storeListings;
    const [listing] = await context.db
      .select({ id: t.id, listingType: t.listingType })
      .from(t)
      .where(listingPublicWhere(t, eq(t.id, data.listingId)))
      .limit(1);
    if (!listing) {
      throw new Error("Listing not found.");
    }

    if (listing.listingType === "game") {
      /** Remove every favorite this user has on the game — `games.atmosphere.fave` and legacy ones. */
      const fav = context.schema.storeListingFavorites;
      const rows = await context.db
        .select({ atUri: fav.atUri })
        .from(fav)
        .where(
          and(
            eq(fav.storeListingId, listing.id),
            eq(fav.authorDid, session.did),
          ),
        );
      for (const row of rows) {
        const { collection, rkey } = parseAtUriParts(row.atUri);
        await deleteRecord(session.client, session.did, collection, rkey);
        if (collection === COLLECTION.gameFave) {
          await deleteGameFaveFromTap({
            db: context.db,
            did: session.did,
            rkey,
          });
        }
      }
      if (rows.length > 0) return { ok: true as const };
    }

    await deleteRecord(
      session.client,
      session.did,
      COLLECTION.listingFavorite,
      data.listingId,
    );
    return { ok: true as const };
  });

const createDirectoryListingReview = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(createDirectoryListingReviewInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session) {
      throw new Error("Sign in to post a review.");
    }

    const table = context.schema.storeListings;
    const [listing] = await context.db
      .select({
        id: table.id,
        atUri: table.atUri,
      })
      .from(table)
      .where(listingPublicWhere(table, eq(table.id, data.listingId)))
      .limit(1);

    if (!listing) {
      throw new Error("Listing not found.");
    }

    const atUri = listing.atUri?.trim();
    if (!atUri) {
      throw new Error(
        "This listing has no AT Protocol URI yet; reviews are unavailable until it is published to the network.",
      );
    }

    const rev = context.schema.storeListingReviews;
    const [existing] = await context.db
      .select({ id: rev.id })
      .from(rev)
      .where(
        and(eq(rev.storeListingId, listing.id), eq(rev.authorDid, session.did)),
      )
      .limit(1);

    if (existing) {
      throw new Error("You already reviewed this listing.");
    }

    try {
      const publicProfile = await fetchBlueskyPublicProfileFields(session.did);
      const handle =
        publicProfile?.handle?.trim() && publicProfile.handle.trim().length > 0
          ? publicProfile.handle.trim()
          : "";
      const displayName =
        publicProfile?.displayName?.trim() ||
        handle ||
        session.session.user.name.trim() ||
        session.did;
      await ensureProfileSelfRecord(session.client, session.did, {
        displayName,
      });
    } catch (error) {
      console.warn(
        "Failed to ensure fyi.atstore.profile record before listing review:",
        error,
      );
    }

    const createdAt = new Date().toISOString();
    const { uri } = await createListingReviewRecord(
      session.client,
      session.did,
      {
        subject: atUri,
        rating: data.rating,
        createdAt,
        text: data.text,
      },
    );

    const { repo, rkey } = parseAtUriParts(uri);
    if (repo !== session.did) {
      throw new Error("Unexpected review record repo DID.");
    }

    const record: {
      $type: typeof NSID.listingReview;
      subject: string;
      rating: number;
      createdAt: string;
      text?: string;
    } = {
      $type: NSID.listingReview,
      subject: atUri,
      rating: data.rating,
      createdAt,
    };
    const trimmed = data.text?.trim();
    if (trimmed) {
      record.text = trimmed;
    }

    await upsertListingReviewFromTap({
      db: context.db,
      did: repo,
      rkey,
      record,
    });

    const [reviewRow] = await context.db
      .select({ id: rev.id })
      .from(rev)
      .where(eq(rev.atUri, uri))
      .limit(1);

    if (!reviewRow) {
      throw new Error(
        "Review was created on the network but could not be mirrored locally.",
      );
    }

    return { uri, reviewId: reviewRow.id };
  });

const updateDirectoryListingReview = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(updateDirectoryListingReviewInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session) {
      throw new Error("Sign in to edit your review.");
    }

    const revTable = context.schema.storeListingReviews;
    const listTable = context.schema.storeListings;

    const [revRow] = await context.db
      .select({
        rkey: revTable.rkey,
        reviewCreatedAt: revTable.reviewCreatedAt,
        storeListingId: revTable.storeListingId,
      })
      .from(revTable)
      .where(
        and(
          eq(revTable.id, data.reviewId),
          eq(revTable.authorDid, session.did),
        ),
      )
      .limit(1);

    if (!revRow) {
      throw new Error(
        "Review not found or you do not have permission to edit it.",
      );
    }

    const [listing] = await context.db
      .select({
        atUri: listTable.atUri,
      })
      .from(listTable)
      .where(
        listingPublicWhere(listTable, eq(listTable.id, revRow.storeListingId)),
      )
      .limit(1);

    if (!listing) {
      throw new Error("Listing not found.");
    }

    const atUri = listing.atUri?.trim();
    if (!atUri) {
      throw new Error(
        "This listing has no AT Protocol URI yet; reviews cannot be updated until it is published to the network.",
      );
    }

    await putListingReviewRecord(session.client, session.did, revRow.rkey, {
      subject: atUri,
      rating: data.rating,
      createdAt: revRow.reviewCreatedAt.toISOString(),
      text: data.text,
    });

    return { ok: true as const };
  });

const deleteDirectoryListingReview = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(deleteDirectoryListingReviewInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session) {
      throw new Error("Sign in to delete your review.");
    }

    const revTable = context.schema.storeListingReviews;
    const [revRow] = await context.db
      .select({
        rkey: revTable.rkey,
      })
      .from(revTable)
      .where(
        and(
          eq(revTable.id, data.reviewId),
          eq(revTable.authorDid, session.did),
        ),
      )
      .limit(1);

    if (!revRow) {
      throw new Error(
        "Review not found or you do not have permission to delete it.",
      );
    }

    await deleteRecord(
      session.client,
      session.did,
      COLLECTION.listingReview,
      revRow.rkey,
    );

    return { ok: true as const };
  });

const getDirectoryListingReviewReplies = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getDirectoryListingReviewRepliesInput)
  .handler(async ({ data, context }) => {
    const rev = context.schema.storeListingReviews;
    const list = context.schema.storeListings;
    const rep = context.schema.storeListingReviewReplies;

    const [ctxRow] = await context.db
      .select({ reviewId: rev.id })
      .from(rev)
      .innerJoin(list, eq(rev.storeListingId, list.id))
      .where(
        and(
          eq(rev.id, data.reviewId),
          isNull(rev.hiddenAt),
          listingPublicWhere(list),
        ),
      )
      .limit(1);

    if (!ctxRow) {
      return [];
    }

    const authorAllowed = sqlReplyAuthorAllowedPredicate(rep, rev, list);

    const rows = await context.db
      .select({
        id: rep.id,
        authorDid: rep.authorDid,
        text: rep.text,
        replyCreatedAt: rep.replyCreatedAt,
      })
      .from(rep)
      .innerJoin(rev, eq(rep.reviewId, rev.id))
      .innerJoin(list, eq(rev.storeListingId, list.id))
      .where(
        and(
          eq(rep.reviewId, data.reviewId),
          listingPublicWhere(list),
          authorAllowed,
        ),
      )
      .orderBy(asc(rep.replyCreatedAt), asc(rep.id));

    const enriched: Array<DirectoryListingReviewReply> = await Promise.all(
      rows.map(async (row) => {
        const profile = await fetchBlueskyPublicProfileFields(row.authorDid);
        const handle =
          profile?.handle?.trim() && profile.handle.trim().length > 0
            ? profile.handle.trim()
            : null;
        const displayName =
          profile?.displayName?.trim() ||
          handle ||
          (row.authorDid.length > 16
            ? `${row.authorDid.slice(0, 10)}…`
            : row.authorDid);

        const avatarUrl = profile?.avatarUrl ?? null;

        return {
          id: row.id,
          authorDid: row.authorDid,
          text: row.text,
          replyCreatedAt: row.replyCreatedAt.toISOString(),
          authorDisplayName: displayName,
          authorHandle: handle,
          authorAvatarUrl: avatarUrl,
        };
      }),
    );

    return enriched;
  });

function getDirectoryListingReviewRepliesQueryOptions(reviewId: string) {
  return queryOptions({
    queryKey: ["storeListings", "reviewReplies", reviewId],
    queryFn: async () =>
      getDirectoryListingReviewReplies({ data: { reviewId } }),
  });
}

const createDirectoryListingReviewReply = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(createDirectoryListingReviewReplyInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session) {
      throw new Error("Sign in to post a reply.");
    }

    const revTable = context.schema.storeListingReviews;
    const listTable = context.schema.storeListings;

    const [row] = await context.db
      .select({
        reviewAtUri: revTable.atUri,
        reviewAuthorDid: revTable.authorDid,
        listingRepoDid: listTable.repoDid,
        listingProductDid: listTable.productAccountDid,
      })
      .from(revTable)
      .innerJoin(listTable, eq(revTable.storeListingId, listTable.id))
      .where(
        and(
          eq(revTable.id, data.reviewId),
          isNull(revTable.hiddenAt),
          listingPublicWhere(listTable),
        ),
      )
      .limit(1);

    if (!row) {
      throw new Error("Review not found.");
    }

    if (
      !viewerMayReplyOnListingReview({
        viewerDid: session.did,
        reviewAuthorDid: row.reviewAuthorDid,
        listingRepoDid: row.listingRepoDid,
        listingProductAccountDid: row.listingProductDid,
      })
    ) {
      throw new Error("You cannot reply on this thread.");
    }

    const subject = row.reviewAtUri?.trim();
    if (!subject) {
      throw new Error(
        "This listing has no AT Protocol URI yet; replies are unavailable until it is published to the network.",
      );
    }

    const createdAt = new Date().toISOString();
    const text = data.text.trim();
    const { uri } = await createListingReviewReplyRecord(
      session.client,
      session.did,
      { subject, text, createdAt },
    );

    const { repo, rkey } = parseAtUriParts(uri);
    if (repo !== session.did) {
      throw new Error("Unexpected reply record repo DID.");
    }

    const record: {
      $type: typeof NSID.listingReviewReply;
      subject: string;
      text: string;
      createdAt: string;
    } = {
      $type: NSID.listingReviewReply,
      subject,
      text,
      createdAt,
    };

    await upsertListingReviewReplyFromTap({
      db: context.db,
      did: repo,
      rkey,
      record,
    });

    const repTable = context.schema.storeListingReviewReplies;
    const [replyRow] = await context.db
      .select({ id: repTable.id })
      .from(repTable)
      .where(eq(repTable.atUri, uri))
      .limit(1);

    if (!replyRow) {
      throw new Error(
        "Reply was created on the network but could not be mirrored locally.",
      );
    }

    return { uri, replyId: replyRow.id };
  });

const updateDirectoryListingReviewReply = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(updateDirectoryListingReviewReplyInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session) {
      throw new Error("Sign in to edit your reply.");
    }

    const repTable = context.schema.storeListingReviewReplies;
    const revTable = context.schema.storeListingReviews;
    const listTable = context.schema.storeListings;

    const [joined] = await context.db
      .select({
        rkey: repTable.rkey,
        subjectUri: repTable.subjectUri,
        replyCreatedAt: repTable.replyCreatedAt,
      })
      .from(repTable)
      .innerJoin(revTable, eq(repTable.reviewId, revTable.id))
      .innerJoin(listTable, eq(revTable.storeListingId, listTable.id))
      .where(
        and(
          eq(repTable.id, data.replyId),
          eq(repTable.authorDid, session.did),
          listingPublicWhere(listTable),
        ),
      )
      .limit(1);

    if (!joined) {
      throw new Error(
        "Reply not found or you do not have permission to edit it.",
      );
    }

    await putListingReviewReplyRecord(
      session.client,
      session.did,
      joined.rkey,
      {
        subject: joined.subjectUri,
        createdAt: joined.replyCreatedAt.toISOString(),
        text: data.text.trim(),
      },
    );

    return { ok: true as const };
  });

const deleteDirectoryListingReviewReply = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(deleteDirectoryListingReviewReplyInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session) {
      throw new Error("Sign in to delete your reply.");
    }

    const repTable = context.schema.storeListingReviewReplies;
    const revTable = context.schema.storeListingReviews;
    const listTable = context.schema.storeListings;

    const [joined] = await context.db
      .select({
        rkey: repTable.rkey,
      })
      .from(repTable)
      .innerJoin(revTable, eq(repTable.reviewId, revTable.id))
      .innerJoin(listTable, eq(revTable.storeListingId, listTable.id))
      .where(
        and(
          eq(repTable.id, data.replyId),
          eq(repTable.authorDid, session.did),
          listingPublicWhere(listTable),
        ),
      )
      .limit(1);

    if (!joined) {
      throw new Error(
        "Reply not found or you do not have permission to delete it.",
      );
    }

    await deleteRecord(
      session.client,
      session.did,
      COLLECTION.listingReviewReply,
      joined.rkey,
    );

    return { ok: true as const };
  });

const getRelatedDirectoryListings = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getRelatedDirectoryListingsInput)
  .handler(async ({ data, context }) => {
    const input = getRelatedDirectoryListingsInput.parse(data);
    return loadRelatedDirectoryListingsForContext(
      context,
      input.id,
      input.limit,
    );
  });

function getRelatedDirectoryListingsQueryOptions(
  input: z.input<typeof getRelatedDirectoryListingsInput>,
) {
  const normalizedInput = getRelatedDirectoryListingsInput.parse(input);

  return queryOptions({
    queryKey: ["storeListings", "related", normalizedInput],
    queryFn: async () => getRelatedDirectoryListings({ data: normalizedInput }),
  });
}

const getRelatedListingsInCategory = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getRelatedListingsInCategoryInput)
  .handler(async ({ data, context }) => {
    const input = getRelatedListingsInCategoryInput.parse(data);
    return loadRelatedListingsInCategoryForContext(
      context,
      input.id,
      input.limit,
    );
  });

function getRelatedListingsInCategoryQueryOptions(
  input: z.input<typeof getRelatedListingsInCategoryInput>,
) {
  const normalizedInput = getRelatedListingsInCategoryInput.parse(input);

  return queryOptions({
    queryKey: ["storeListings", "relatedInCategory", normalizedInput],
    queryFn: async () =>
      getRelatedListingsInCategory({ data: normalizedInput }),
  });
}

const listDirectoryListings = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(listDirectoryListingsInput)
  .handler(async ({ data, context }) => {
    const table = context.schema.storeListings;
    const search = data.query?.trim();
    const listingSelect = getListingSelect(table);

    const searchClause = search
      ? or(
          ilike(table.name, `%${search}%`),
          ilike(table.tagline, `%${search}%`),
          ilike(table.fullDescription, `%${search}%`),
          ilike(
            sql<string>`array_to_string(${table.categorySlugs}, ' ')`,
            `%${search}%`,
          ),
          ilike(
            sql<string>`array_to_string(${table.appTags}, ' ')`,
            `%${search}%`,
          ),
        )
      : undefined;

    const noProductHandleClause = data.withoutProductAccountHandleOnly
      ? sql`coalesce(trim(${table.productAccountHandle}), '') = ''`
      : undefined;

    let filterExtra: SQL | undefined =
      searchClause && noProductHandleClause
        ? and(searchClause, noProductHandleClause)
        : (searchClause ?? noProductHandleClause);

    if (data.excludeOwnedListingsForSession) {
      const session = await getAtprotoSessionForRequest(getRequest());
      const did = session?.did?.trim();
      if (did) {
        const notAlreadyProductAccount = or(
          isNull(table.productAccountDid),
          ne(table.productAccountDid, did),
        );
        const notPublishedInClaimantRepo = or(
          isNull(table.repoDid),
          ne(table.repoDid, did),
        );
        const excludeOwned = and(
          notAlreadyProductAccount,
          notPublishedInClaimantRepo,
        );
        filterExtra = filterExtra
          ? and(filterExtra, excludeOwned)
          : excludeOwned;
      }
    }

    const rows = await context.db
      .select(listingSelect)
      .from(table)
      .where(listingPublicWhere(table, filterExtra))
      .orderBy(...orderByPopularListingSort(table))
      .limit(data.limit);

    return rows.map((row) => toListingCard(row));
  });

function getListDirectoryListingsQueryOptions(
  input: z.input<typeof listDirectoryListingsInput> = {},
) {
  const normalizedInput = listDirectoryListingsInput.parse(input);

  return queryOptions({
    queryKey: ["storeListings", "list", normalizedInput],
    queryFn: async () => listDirectoryListings({ data: normalizedInput }),
  });
}

const getDirectoryListingCategoryAssignments = createServerFn({ method: "GET" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .handler(async ({ context }) => {
    const table = context.schema.storeListings;
    const rows = await context.db
      .select({
        id: table.id,
        name: table.name,
        iconUrl: table.iconUrl,
        tagline: table.tagline,
        fullDescription: table.fullDescription,
        externalUrl: table.externalUrl,
        categorySlugs: table.categorySlugs,
        scope: sql<string | null>`null::text`.as("scope"),
        productType: sql<string | null>`null::text`.as("productType"),
        domain: sql<string | null>`null::text`.as("domain"),
        updatedAt: table.updatedAt,
      })
      .from(table)
      .orderBy(...orderByPopularListingSort(table));

    return rows
      .map((row) => {
        const slugs = row.categorySlugs ?? [];
        const primary = primaryCategorySlug(slugs);
        const assignedCategory = getDirectoryCategoryOption(primary);
        const legacyCategoryHint = [
          row.scope ? formatMetadataLabel(row.scope) : null,
          row.productType ? formatMetadataLabel(row.productType) : null,
          row.domain ? formatMetadataLabel(row.domain) : null,
        ]
          .filter(Boolean)
          .join(" / ");

        return {
          id: row.id,
          name: row.name,
          iconUrl: httpsListingImageUrlOrNull(row.iconUrl),
          tagline:
            sanitizeListingTagline(row.tagline) ||
            sanitizeListingTagline(row.fullDescription) ||
            "No tagline yet.",
          description:
            sanitizeListingDescription(row.fullDescription) ||
            sanitizeListingTagline(row.tagline) ||
            "No description yet.",
          externalUrl: row.externalUrl,
          categorySlugs: slugs,
          categorySlug: primary,
          categoryPathLabel: assignedCategory?.pathLabel || null,
          legacyCategoryHint: legacyCategoryHint || "Unclassified",
        } satisfies DirectoryListingCategoryAssignment;
      })
      .toSorted((left, right) => {
        if (left.categorySlug === null && right.categorySlug !== null) {
          return -1;
        }

        if (left.categorySlug !== null && right.categorySlug === null) {
          return 1;
        }

        return left.name.localeCompare(right.name);
      });
  });

const getDirectoryListingCategoryAssignmentsQueryOptions = queryOptions({
  queryKey: ["storeListings", "categoryAssignments"],
  queryFn: async () => getDirectoryListingCategoryAssignments(),
});

const getDirectoryListingAppTagAssignments = createServerFn({ method: "GET" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .handler(async ({ context }) => {
    const table = context.schema.storeListings;
    const rows = await context.db
      .select({
        id: table.id,
        name: table.name,
        iconUrl: table.iconUrl,
        tagline: table.tagline,
        fullDescription: table.fullDescription,
        externalUrl: table.externalUrl,
        appTags: table.appTags,
        categorySlugs: table.categorySlugs,
        scope: sql<string | null>`null::text`.as("scope"),
        productType: sql<string | null>`null::text`.as("productType"),
        domain: sql<string | null>`null::text`.as("domain"),
        vertical: sql<string | null>`null::text`.as("vertical"),
        rawCategoryHint: sql<string | null>`null::text`.as("rawCategoryHint"),
      })
      .from(table)
      .orderBy(...orderByPopularListingSort(table));

    const popular = popularTagsFromAllAssignments(
      rows.map((row) => row.appTags ?? []),
      80,
    );

    const assignments: Array<DirectoryListingAppTagAssignment> = rows.map(
      (row) => {
        const assigned = normalizeAppTags(row.appTags ?? []);
        const slugs = row.categorySlugs ?? [];
        const primary = primaryCategorySlug(slugs);
        const metadataSuggestions = suggestAppTagsFromListing({
          scope: row.scope,
          productType: row.productType,
          domain: row.domain,
          vertical: row.vertical,
          rawCategoryHint: row.rawCategoryHint,
          categorySlug: primary,
        });

        return {
          id: row.id,
          name: row.name,
          iconUrl: httpsListingImageUrlOrNull(row.iconUrl),
          tagline:
            sanitizeListingTagline(row.tagline) ||
            sanitizeListingTagline(row.fullDescription) ||
            "No tagline yet.",
          description:
            sanitizeListingDescription(row.fullDescription) ||
            sanitizeListingTagline(row.tagline) ||
            "No description yet.",
          externalUrl: row.externalUrl,
          appTags: assigned,
          suggestedTags: suggestedTagsForListing(
            assigned,
            metadataSuggestions,
            popular,
            24,
          ),
          categorySlugs: slugs,
          categorySlug: primary,
          scope: row.scope,
          productType: row.productType,
          domain: row.domain,
          vertical: row.vertical,
          rawCategoryHint: row.rawCategoryHint,
        } satisfies DirectoryListingAppTagAssignment;
      },
    );

    return assignments
      .toSorted((left, right) => {
        if (left.appTags.length === 0 && right.appTags.length > 0) {
          return -1;
        }

        if (left.appTags.length > 0 && right.appTags.length === 0) {
          return 1;
        }

        return left.name.localeCompare(right.name);
      })
      .filter((listing) =>
        listing.categorySlugs.some(
          (cs) => cs.split("/").length === 2 && !cs.startsWith("protocol/"),
        ),
      );
  });

const getDirectoryListingAppTagAssignmentsQueryOptions = queryOptions({
  queryKey: ["storeListings", "appTagAssignments"],
  queryFn: async () => getDirectoryListingAppTagAssignments(),
});

const updateDirectoryListingAppTags = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(updateDirectoryListingAppTagsInput)
  .handler(async ({ data, context }) => {
    const nextTags = normalizeAppTags(data.appTags);
    const full = await getFullDirectoryListing(context, data.id);
    const cs = primaryCategorySlug(full.categorySlugs);
    if (!cs || cs.startsWith("protocol/") || cs.split("/").length !== 2) {
      throw new Error(
        "App tags can only be edited for listings in an allowed Apps sub-branch, not Protocol.",
      );
    }

    await publishDirectoryListingDetail(full, { appTags: nextTags });

    return {
      id: data.id,
      appTags: nextTags,
    };
  });

const updateDirectoryListingCategoryAssignment = createServerFn({
  method: "POST",
})
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(updateDirectoryListingCategoryAssignmentInput)
  .handler(async ({ data, context }) => {
    const nextCategorySlug = data.categorySlug?.trim() || null;
    const full = await getFullDirectoryListing(context, data.id);
    const effective = nextCategorySlug ?? "misc";

    await publishDirectoryListingDetail(full, { categorySlugs: [effective] });

    return {
      id: data.id,
      categorySlug: nextCategorySlug,
    };
  });

const deleteDirectoryListing = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(deleteDirectoryListingInput)
  .handler(async ({ data, context }) => {
    const full = await getFullDirectoryListing(context, data.id);
    if (!full.rkey) {
      throw new Error(
        "Listing has no ATProto record (missing rkey). Nothing to delete on the PDS.",
      );
    }

    const { client, repoDid } = await createAtstorePublishClient();
    await deleteListingRecords(client, repoDid, {
      rkey: full.rkey,
      communityAtUri: full.communityAtUri,
    });

    return {
      id: data.id,
    };
  });

const removeStoreManagedListingHeroInput = z.object({
  id: z.string().min(1),
});

/**
 * Clear the hero image for an AtStore-managed listing: republish without a `heroImage` blob
 * (see `clearHero` in `buildListingDetailRecordWithBlobs`), then null `hero_image_url` in Postgres
 * so the site updates immediately.
 *
 * DB-only clears are not enough: Tap ingest mirrors the chain record and would restore `heroImageUrl`
 * from the blob on the next event.
 */
const removeStoreManagedListingHero = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(removeStoreManagedListingHeroInput)
  .handler(async ({ data, context }) => {
    const full = await getFullDirectoryListing(context, data.id);
    const atstoreRepoDid = await getAtstoreRepoDid();
    if (full.repoDid?.trim() !== atstoreRepoDid) {
      throw new Error(
        "Only AtStore-managed listings can have their hero image removed by an admin.",
      );
    }

    await publishDirectoryListingDetail(full, undefined, { clearHero: true });

    const t = context.schema.storeListings;
    await context.db
      .update(t)
      .set({ heroImageUrl: null, updatedAt: new Date() })
      .where(eq(t.id, data.id));

    return { id: data.id };
  });

const deleteStoreManagedListingInput = z.object({
  id: z.string().min(1),
});

/**
 * Admin: permanently delete an AtStore-managed directory listing.
 *
 * Tombstones the lexicon record on the store PDS and removes the mirror row from `storeListings`
 * so the directory updates immediately. Tap ingest will eventually see the tombstone too;
 * `markListingRemovedFromTap` is idempotent on a missing row so the double-delete is safe.
 */
const deleteStoreManagedListing = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(deleteStoreManagedListingInput)
  .handler(async ({ data, context }) => {
    const full = await getFullDirectoryListing(context, data.id);
    const atstoreRepoDid = await getAtstoreRepoDid();
    if (full.repoDid?.trim() !== atstoreRepoDid) {
      throw new Error(
        "Only AtStore-managed listings can be deleted from this admin page.",
      );
    }
    if (!full.rkey) {
      throw new Error(
        "Listing has no ATProto record (missing rkey). Nothing to delete on the PDS.",
      );
    }

    const { client, repoDid } = await createAtstorePublishClient();
    await deleteListingRecords(client, repoDid, {
      rkey: full.rkey,
      communityAtUri: full.communityAtUri,
    });

    const t = context.schema.storeListings;
    await context.db.delete(t).where(eq(t.id, data.id));

    return { id: data.id };
  });

const deleteOwnedProductListingInput = z.object({
  listingId: z.string().uuid(),
});

/**
 * Delete a listing hosted on the signed-in user's PDS and remove the Postgres mirror row.
 * A listing built from the owner's community.lexicon.app record is only removed from AT Store:
 * that record is theirs and other directories read it. The same goes for a converted listing's
 * community profile, which we never delete. Either is remembered so it isn't queued again.
 */
const deleteOwnedProductListing = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(deleteOwnedProductListingInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      throw new Error("Sign in to delete your listing.");
    }

    const full = await getFullDirectoryListing(context, data.listingId);

    if (full.repoDid?.trim() !== session.did) {
      throw new Error(
        "Only the account that hosts the listing record can delete it.",
      );
    }

    const communityOnly = isCommunityOnlyListing(full);
    if (!communityOnly) {
      if (!full.rkey?.trim()) {
        throw new Error(
          "Listing has no AT Proto record (missing rkey). Nothing to delete.",
        );
      }
      await deleteListingRecords(session.client, session.did, {
        rkey: full.rkey.trim(),
        communityAtUri: full.communityAtUri,
      });
    }

    const dismissed = [
      ...new Set(
        [communityOnly ? full.atUri : null, full.communityAtUri].filter(
          (uri): uri is string => Boolean(uri?.trim()),
        ),
      ),
    ];
    const t = context.schema.storeListings;
    await context.db.transaction(async (tx) => {
      if (dismissed.length > 0) {
        await tx
          .insert(context.schema.communityAppDismissals)
          .values(dismissed.map((atUri) => ({ atUri, repoDid: session.did })))
          .onConflictDoNothing();
      }
      await tx.delete(t).where(eq(t.id, data.listingId));
    });

    return { ok: true as const };
  });

const regenerateDirectoryListingTagline = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(regenerateDirectoryListingContentInput)
  .handler(async ({ data, context }) => {
    const listing = await getDirectoryListingGenerationCandidate(
      context,
      data.id,
    );
    const nextTagline = await generateListingTextField({
      field: "tagline",
      listing,
    });
    const full = await getFullDirectoryListing(context, data.id);

    await publishDirectoryListingDetail(full, { tagline: nextTagline.value });

    return {
      id: data.id,
      tagline: nextTagline.value,
      source: nextTagline.source,
    };
  });

const regenerateDirectoryListingDescription = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(regenerateDirectoryListingContentInput)
  .handler(async ({ data, context }) => {
    const listing = await getDirectoryListingGenerationCandidate(
      context,
      data.id,
    );
    const nextDescription = await generateListingTextField({
      field: "description",
      listing,
    });
    const full = await getFullDirectoryListing(context, data.id);

    await publishDirectoryListingDetail(full, {
      fullDescription: nextDescription.value,
    });

    return {
      id: data.id,
      description: nextDescription.value,
      source: nextDescription.source,
    };
  });

const confirmProductAccountCandidateInput = z.object({
  candidateId: z.string().uuid(),
});

const rejectProductAccountCandidateInput = z.object({
  candidateId: z.string().uuid(),
});

export type ProductAccountCandidateQueueItem = {
  candidateId: string;
  storeListingId: string;
  candidateDid: string;
  candidateHandle: string | null;
  source: string;
  createdAt: string;
  listingName: string;
  listingSlug: string;
  iconUrl: string | null;
  externalUrl: string | null;
  sourceUrl: string;
};

const getNextProductAccountCandidate = createServerFn({ method: "GET" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .handler(async ({ context }) => {
    const c = context.schema.storeListingProductAccountCandidates;
    const l = context.schema.storeListings;
    const [row] = await context.db
      .select({
        candidateId: c.id,
        storeListingId: c.storeListingId,
        candidateDid: c.candidateDid,
        candidateHandle: c.candidateHandle,
        source: c.source,
        createdAt: c.createdAt,
        listingName: l.name,
        listingSlug: l.slug,
        iconUrl: l.iconUrl,
        externalUrl: l.externalUrl,
        sourceUrl: l.sourceUrl,
      })
      .from(c)
      .innerJoin(l, eq(c.storeListingId, l.id))
      .where(eq(c.status, "pending"))
      .orderBy(asc(c.createdAt))
      .limit(1);

    if (!row) return null;
    return {
      ...row,
      iconUrl: httpsListingImageUrlOrNull(row.iconUrl),
      createdAt: row.createdAt.toISOString(),
    } satisfies ProductAccountCandidateQueueItem;
  });

const getNextProductAccountCandidateQueryOptions = queryOptions({
  queryKey: ["storeListings", "dev", "nextProductAccountCandidate"],
  queryFn: async () => getNextProductAccountCandidate(),
});

const getPendingProductAccountCandidates = createServerFn({ method: "GET" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .handler(async ({ context }) => {
    const c = context.schema.storeListingProductAccountCandidates;
    const l = context.schema.storeListings;
    const rows = await context.db
      .select({
        candidateId: c.id,
        storeListingId: c.storeListingId,
        candidateDid: c.candidateDid,
        candidateHandle: c.candidateHandle,
        source: c.source,
        createdAt: c.createdAt,
        listingName: l.name,
        listingSlug: l.slug,
        iconUrl: l.iconUrl,
        externalUrl: l.externalUrl,
        sourceUrl: l.sourceUrl,
      })
      .from(c)
      .innerJoin(l, eq(c.storeListingId, l.id))
      .where(eq(c.status, "pending"))
      .orderBy(asc(c.createdAt));

    return rows.map((row) => ({
      ...row,
      iconUrl: httpsListingImageUrlOrNull(row.iconUrl),
      createdAt: row.createdAt.toISOString(),
    })) satisfies Array<ProductAccountCandidateQueueItem>;
  });

const getPendingProductAccountCandidatesQueryOptions = queryOptions({
  queryKey: ["storeListings", "dev", "pendingProductAccountCandidates"],
  queryFn: async () => getPendingProductAccountCandidates(),
});

/** Listings with no usable Bluesky handle in DB (shows as @unknown on /apps/tags). */
export type ListingMissingProductAccountHandleItem = {
  id: string;
  slug: string;
  name: string;
  iconUrl: string | null;
  externalUrl: string | null;
  productAccountDid: string | null;
  productAccountHandleIgnoredAt: string | null;
};

const getListingsMissingProductAccountHandleInput = z.object({
  includeIgnored: z.boolean().optional().default(false),
});

const getListingsMissingProductAccountHandle = createServerFn({ method: "GET" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(getListingsMissingProductAccountHandleInput)
  .handler(async ({ data, context }) => {
    const t = context.schema.storeListings;
    const conditions = [
      sql`coalesce(trim(${t.productAccountHandle}), '') = ''`,
    ];
    if (!data.includeIgnored) {
      conditions.push(sql`${t.productAccountHandleIgnoredAt} is null`);
    }
    const rows = await context.db
      .select({
        id: t.id,
        slug: t.slug,
        name: t.name,
        iconUrl: t.iconUrl,
        externalUrl: t.externalUrl,
        productAccountDid: t.productAccountDid,
        productAccountHandleIgnoredAt: t.productAccountHandleIgnoredAt,
      })
      .from(t)
      .where(and(...conditions))
      .orderBy(asc(t.name));

    return rows.map((row) => ({
      ...row,
      iconUrl: httpsListingImageUrlOrNull(row.iconUrl),
      productAccountHandleIgnoredAt:
        row.productAccountHandleIgnoredAt?.toISOString() ?? null,
    })) satisfies Array<ListingMissingProductAccountHandleItem>;
  });

function getListingsMissingProductAccountHandleQueryOptions(
  input: z.input<typeof getListingsMissingProductAccountHandleInput> = {},
) {
  const normalizedInput =
    getListingsMissingProductAccountHandleInput.parse(input);
  return queryOptions({
    queryKey: [
      "storeListings",
      "dev",
      "listingsMissingProductAccountHandle",
      normalizedInput,
    ],
    queryFn: async () =>
      getListingsMissingProductAccountHandle({ data: normalizedInput }),
  });
}

function normalizeManualProductAccountHandle(raw: string): string {
  const s = raw.trim().replace(/^@+/, "");
  if (!s) {
    throw new Error("Handle is required.");
  }
  if (/\s/.test(s)) {
    throw new Error("Handle cannot contain whitespace.");
  }
  return s;
}

function normalizeManualProductAccountDid(raw: string): string {
  const s = raw.trim();
  if (!s) {
    throw new Error("DID is required.");
  }
  if (/\s/.test(s)) {
    throw new Error("DID cannot contain whitespace.");
  }
  if (!s.startsWith("did:")) {
    throw new Error('DID must start with "did:".');
  }
  return s;
}

async function mirrorProductAccountHandleFromDid(
  did: string | null,
): Promise<string | null> {
  const d = did?.trim();
  if (!d) return null;
  const profile = await fetchBlueskyPublicProfileFields(d);
  const h = profile?.handle?.trim();
  return h && h.length > 0 ? h.replace(/^@+/, "") : null;
}

const setProductAccountHandleDevInput = z
  .object({
    listingId: z.string().uuid(),
    handle: z.string().min(1).max(300).optional(),
    did: z.string().min(1).max(300).optional(),
  })
  .refine((value) => value.handle?.trim() || value.did?.trim(), {
    message: "Either handle or DID is required.",
  });

const setProductAccountHandleDev = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(setProductAccountHandleDevInput)
  .handler(async ({ data, context }) => {
    const t = context.schema.storeListings;

    const [found] = await context.db
      .select({ id: t.id })
      .from(t)
      .where(eq(t.id, data.listingId))
      .limit(1);

    if (!found) {
      throw new Error("Listing not found.");
    }

    const updates: {
      productAccountHandle?: string;
      productAccountDid?: string;
    } = {};
    const normalizedHandle = data.handle?.trim()
      ? normalizeManualProductAccountHandle(data.handle)
      : null;
    if (normalizedHandle) {
      updates.productAccountHandle = normalizedHandle;
    }
    if (data.did?.trim()) {
      updates.productAccountDid = normalizeManualProductAccountDid(data.did);
    } else if (normalizedHandle) {
      const resolvedDid = await resolveBlueskyHandleToDid(normalizedHandle);
      if (!resolvedDid) {
        throw new Error("Could not resolve that handle to a DID.");
      }
      updates.productAccountDid = resolvedDid;
    }
    if (!updates.productAccountHandle && !updates.productAccountDid) {
      throw new Error("Either handle or DID is required.");
    }

    const now = new Date();
    await context.db
      .update(t)
      .set({
        ...updates,
        productAccountHandleIgnoredAt: null,
        updatedAt: now,
      })
      .where(eq(t.id, data.listingId));

    return { ok: true as const };
  });

const ignoreMissingProductAccountHandleDevInput = z.object({
  listingId: z.string().uuid(),
});

const ignoreMissingProductAccountHandleDev = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(ignoreMissingProductAccountHandleDevInput)
  .handler(async ({ data, context }) => {
    const t = context.schema.storeListings;

    const [found] = await context.db
      .select({ id: t.id })
      .from(t)
      .where(eq(t.id, data.listingId))
      .limit(1);

    if (!found) {
      throw new Error("Listing not found.");
    }

    const now = new Date();
    await context.db
      .update(t)
      .set({
        productAccountHandleIgnoredAt: now,
        updatedAt: now,
      })
      .where(eq(t.id, data.listingId));

    return { ok: true as const };
  });

const unignoreMissingProductAccountHandleDevInput = z.object({
  listingId: z.string().uuid(),
});

const unignoreMissingProductAccountHandleDev = createServerFn({
  method: "POST",
})
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(unignoreMissingProductAccountHandleDevInput)
  .handler(async ({ data, context }) => {
    const t = context.schema.storeListings;

    const [found] = await context.db
      .select({ id: t.id })
      .from(t)
      .where(eq(t.id, data.listingId))
      .limit(1);

    if (!found) {
      throw new Error("Listing not found.");
    }

    const now = new Date();
    await context.db
      .update(t)
      .set({
        productAccountHandleIgnoredAt: null,
        updatedAt: now,
      })
      .where(eq(t.id, data.listingId));

    return { ok: true as const };
  });

async function runConfirmProductAccountCandidate(
  context: { db: Database; schema: typeof dbSchema },
  candidateId: string,
) {
  const c = context.schema.storeListingProductAccountCandidates;
  const t = context.schema.storeListings;
  const [candidate] = await context.db
    .select()
    .from(c)
    .where(eq(c.id, candidateId))
    .limit(1);

  if (!candidate || candidate.status !== "pending") {
    throw new Error("Candidate not found or not pending.");
  }

  const full = await getFullDirectoryListing(context, candidate.storeListingId);
  const did = candidate.candidateDid.trim();
  if (!did.startsWith("did:")) {
    throw new Error("Invalid candidate DID.");
  }

  await publishDirectoryListingDetail(full, { productAccountDid: did });

  const profile = await fetchBlueskyPublicProfileFields(did);
  const handle =
    profile?.handle?.trim() && profile.handle.length > 0
      ? profile.handle.trim()
      : null;
  const now = new Date();

  await context.db
    .update(t)
    .set({
      productAccountDid: did,
      productAccountHandle: handle,
      updatedAt: now,
    })
    .where(eq(t.id, candidate.storeListingId));

  await context.db
    .update(c)
    .set({ status: "verified", resolvedAt: now, updatedAt: now })
    .where(eq(c.id, candidate.id));

  await context.db
    .update(c)
    .set({ status: "superseded", updatedAt: now })
    .where(
      and(
        eq(c.storeListingId, candidate.storeListingId),
        eq(c.status, "pending"),
        ne(c.id, candidate.id),
      ),
    );
}

const confirmProductAccountCandidate = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(confirmProductAccountCandidateInput)
  .handler(async ({ data, context }) => {
    await runConfirmProductAccountCandidate(context, data.candidateId);
    return { ok: true as const };
  });

const applyProductAccountCandidatesBatchInput = z.object({
  /** Checked rows: one winning candidate per listing (last in list order wins duplicates). */
  confirmCandidateIds: z.array(z.string().uuid()),
});

const applyProductAccountCandidatesBatch = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(applyProductAccountCandidatesBatchInput)
  .handler(async ({ data, context }) => {
    const c = context.schema.storeListingProductAccountCandidates;
    const l = context.schema.storeListings;

    const rows = await context.db
      .select({
        candidateId: c.id,
        storeListingId: c.storeListingId,
      })
      .from(c)
      .innerJoin(l, eq(c.storeListingId, l.id))
      .where(eq(c.status, "pending"))
      .orderBy(asc(c.createdAt));

    const confirmSet = new Set(data.confirmCandidateIds);
    const winningByListing = new Map<string, string>();
    for (const row of rows) {
      if (confirmSet.has(row.candidateId)) {
        winningByListing.set(row.storeListingId, row.candidateId);
      }
    }
    const toConfirm = [...winningByListing.values()];

    let confirmed = 0;
    for (const candidateId of toConfirm) {
      try {
        await runConfirmProductAccountCandidate(context, candidateId);
        confirmed += 1;
      } catch (error) {
        console.warn(
          `[applyProductAccountCandidatesBatch] skip confirm ${candidateId}:`,
          error,
        );
      }
    }

    const now = new Date();
    const stillPending = await context.db
      .select({ id: c.id })
      .from(c)
      .where(eq(c.status, "pending"));

    let rejected = 0;
    for (const { id } of stillPending) {
      if (toConfirm.includes(id)) continue;
      const result = await context.db
        .update(c)
        .set({ status: "rejected", resolvedAt: now, updatedAt: now })
        .where(and(eq(c.id, id), eq(c.status, "pending")))
        .returning({ id: c.id });
      if (result.length > 0) rejected += 1;
    }

    return { ok: true as const, confirmed, rejected };
  });

const rejectProductAccountCandidate = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(rejectProductAccountCandidateInput)
  .handler(async ({ data, context }) => {
    const c = context.schema.storeListingProductAccountCandidates;
    const now = new Date();
    const result = await context.db
      .update(c)
      .set({ status: "rejected", resolvedAt: now, updatedAt: now })
      .where(and(eq(c.id, data.candidateId), eq(c.status, "pending")))
      .returning({ id: c.id });

    if (result.length === 0) {
      throw new Error("Candidate not found.");
    }

    return { ok: true as const };
  });

const claimProductListingToPdsInput = z.object({
  listingId: z.string().uuid(),
});

const getProfileOwnedProductListingsInput = z.object({
  did: z.string().trim().min(1).max(2048),
});

const getProductClaimEligibility = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .handler(async ({ context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      return { eligible: false as const, listings: [] };
    }
    const listings = await findEligibleProductClaimsForDid(
      context.db,
      session.did,
    );
    return {
      eligible: listings.length > 0,
      listings,
    };
  });

function getProductClaimEligibilityQueryOptions() {
  return queryOptions({
    queryKey: ["storeListings", "productClaimEligibility"] as const,
    queryFn: async () => getProductClaimEligibility(),
  });
}

const submitProductListingClaimInput = z.object({
  listingId: z.string().uuid(),
  message: z
    .string()
    .trim()
    .min(
      20,
      "Please add more detail so we can verify your request (at least 20 characters).",
    )
    .max(8000),
});

const submitProductListingClaim = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(submitProductListingClaimInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      throw new Error("Sign in to request a listing claim.");
    }

    const full = await getFullDirectoryListing(context, data.listingId);
    if (full.verificationStatus !== "verified") {
      throw new Error("Only verified listings can be claimed.");
    }
    if (isBrowseableProtocolRow({ categorySlugs: full.categorySlugs ?? [] })) {
      throw new Error("Protocol listings cannot be claimed through this flow.");
    }

    const atstoreDid = await getAtstoreRepoDid();
    if (full.repoDid?.trim() !== atstoreDid) {
      throw new Error(
        "This listing is not on the store account anymore, so it cannot be claimed here.",
      );
    }
    if (!full.atUri?.trim() || !full.rkey?.trim()) {
      throw new Error("This listing is missing ATProto coordinates.");
    }

    if (full.productAccountDid?.trim() === session.did) {
      throw new Error(
        "This listing is already associated with your account. Use the claim option above.",
      );
    }

    if (full.productAccountHandle?.trim()) {
      throw new Error(
        "This listing already has a Bluesky product account. Log in with that handle and use the claim option above.",
      );
    }

    const claimTable = context.schema.listingClaims;
    const [existingPending] = await context.db
      .select({ id: claimTable.id })
      .from(claimTable)
      .where(
        and(
          eq(claimTable.storeListingId, data.listingId),
          eq(claimTable.claimantDid, session.did),
          eq(claimTable.status, "pending"),
        ),
      )
      .limit(1);

    if (existingPending) {
      throw new Error("You already have a pending claim for this listing.");
    }

    const claimantHandle = await fetchBlueskyHandleForDid(session.did);

    await context.db.insert(claimTable).values({
      storeListingId: data.listingId,
      claimantDid: session.did,
      message: data.message,
      claimantHandle: claimantHandle ?? null,
      status: "pending",
      updatedAt: new Date(),
    });

    return { ok: true as const };
  });

const getUserProductListingClaimRequests = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .handler(async ({ context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      return [];
    }

    const c = context.schema.listingClaims;
    const l = context.schema.storeListings;

    const rows = await context.db
      .select({
        id: c.id,
        storeListingId: c.storeListingId,
        listingName: l.name,
        listingSlug: l.slug,
        listingIconUrl: l.iconUrl,
        status: c.status,
        message: c.message,
        createdAt: c.createdAt,
        decidedAt: c.decidedAt,
      })
      .from(c)
      .innerJoin(l, eq(c.storeListingId, l.id))
      .where(eq(c.claimantDid, session.did))
      .orderBy(desc(c.createdAt));

    return rows.map((row) => ({
      ...row,
      listingIconUrl: httpsListingImageUrlOrNull(row.listingIconUrl),
    }));
  });

function getUserProductListingClaimRequestsQueryOptions() {
  return queryOptions({
    queryKey: ["storeListings", "userProductListingClaims"] as const,
    queryFn: async () => getUserProductListingClaimRequests(),
  });
}

const listingExternalUrlSchema = z
  .string()
  .trim()
  .min(1, "URL is required")
  .max(2048)
  .refine((s) => {
    try {
      const u = new URL(s);
      return u.protocol === "https:" || u.protocol === "http:";
    } catch {
      return false;
    }
  }, "Enter a valid http(s) URL");

/**
 * App tags only apply to top-level app listings (`apps/<slug>`). App-tool
 * sub-branches and protocol listings must not carry tags — mirrors the invariant
 * enforced by `updateDirectoryListingAppTags`.
 */
function isEditableAppCategorySlug(categorySlug: string): boolean {
  const parts = categorySlug.split("/").filter(Boolean);
  return parts.length === 2 && parts[0] === "apps";
}

function normalizeEditableListingCategorySlug(value: string): string {
  const raw = value.trim().replace(/^app\//i, "apps/");
  const option = getDirectoryCategoryOption(raw);
  const ids = option?.pathIds ?? [];

  const isProtocolLeaf = ids[0] === "protocol" && ids.length === 2;
  const isAppLeaf = ids[0] === "apps" && (ids.length === 2 || ids.length === 3);
  if (!isProtocolLeaf && !isAppLeaf) {
    throw new Error(
      "Category must be `protocol/<category>`, `apps/<app>`, or `apps/<app>/<category>`.",
    );
  }

  return ids.join("/");
}

const listingLinkInputSchema = z.object({
  type: z.string().trim().min(1).max(128),
  url: z.string().trim().min(1).max(LISTING_LINK_URL_MAX_LENGTH),
  label: z
    .string()
    .trim()
    .max(LISTING_LINK_LABEL_MAX_LENGTH)
    .optional()
    .transform((s) => (s && s.length > 0 ? s : undefined)),
});

const listingTeamMemberInputSchema = z.object({
  /** Bluesky handle (with or without `@`) or DID. */
  actor: z.string().trim().min(1).max(2048),
  role: z.string().trim().max(LISTING_TEAM_ROLE_MAX_LENGTH).optional(),
});

const listingTeamInputSchema = z
  .array(listingTeamMemberInputSchema)
  .max(LISTING_TEAM_MAX_COUNT)
  .optional();

/**
 * Resolve the form's team rows (handles or DIDs) to `{ did, role }`. Throws a
 * readable error naming the first handle that does not resolve.
 */
async function resolveListingTeamInput(
  rows: ReadonlyArray<z.infer<typeof listingTeamMemberInputSchema>>,
): Promise<Array<ListingTeamMember>> {
  const resolved = await Promise.all(
    rows.map(async (row) => {
      const actor = row.actor.trim().replace(/^@+/, "");
      if (!actor) return null;
      const did = actor.startsWith("did:")
        ? actor
        : await resolveBlueskyHandleToDid(actor.toLowerCase());
      if (!did) {
        throw new Error(`Couldn't find @${actor} on Bluesky.`);
      }
      return { did, role: row.role };
    }),
  );
  return normalizeListingTeam(
    resolved.filter((m): m is NonNullable<typeof m> => m != null),
  );
}

const updateOwnedProductListingInput = z.object({
  listingId: z.string().uuid(),
  name: z.string().trim().min(1).max(640),
  /**
   * Owner-chosen URL slug. Optional/blank preserves today's auto-derive
   * behavior (see {@link resolveStoreListingSlugWithOverride}).
   */
  slug: z.string().trim().max(512).optional(),
  tagline: z.string().max(2000),
  fullDescription: z.string().max(20_000),
  externalUrl: listingExternalUrlSchema,
  categorySlug: z.string().trim().min(1).max(256),
  productHandle: z.string().max(300),
  links: z
    .array(listingLinkInputSchema)
    .max(LISTING_LINK_MAX_COUNT)
    .optional()
    .default([]),
  team: listingTeamInputSchema,
  appTags: z.array(z.string()).max(64).optional().default([]),
});

const createOwnedProductListingInput = z.object({
  name: z.string().trim().min(1).max(640),
  tagline: z.string().max(2000),
  fullDescription: z.string().max(20_000),
  externalUrl: listingExternalUrlSchema,
  categorySlug: z.string().trim().min(1).max(256),
  productHandle: z.string().max(300),
  heroImage: z
    .object({
      mimeType: z.string().min(3).max(128),
      imageBase64: z.string().min(1),
    })
    .optional(),
  iconImage: z
    .object({
      mimeType: z.string().min(3).max(128),
      imageBase64: z.string().min(1),
    })
    .optional(),
  screenshotImages: z
    .array(
      z.object({
        mimeType: z.string().min(3).max(128),
        imageBase64: z.string().min(1),
      }),
    )
    .min(1)
    .max(4)
    .optional(),
  links: z
    .array(listingLinkInputSchema)
    .max(LISTING_LINK_MAX_COUNT)
    .optional()
    .default([]),
  team: listingTeamInputSchema,
  appTags: z.array(z.string()).max(64).optional().default([]),
});

const getProductListingEditAccessInput = z.object({
  listingId: z.string().uuid(),
});

/**
 * Stable, human-readable URL slug. App listings use the app slug from
 * {@link listingSlugBaseFromCategorySlug}; others fall back to
 * {@link buildDirectoryListingSlug}. If the base is taken by another row,
 * allocates `slug-2`, `slug-3`, … rather than `--hex` prefixes from the old draft flow.
 */
async function allocateUniqueStoreListingSlug(
  db: Database,
  input: {
    categorySlug: string;
    name: string;
    sourceUrl: string;
    excludeListingId?: string;
  },
): Promise<string> {
  const base = resolveStoreListingSlugBase(input);
  const t = dbSchema.storeListings;
  let candidate = base;
  let suffix = 2;
  for (let attempt = 0; attempt < 5000; attempt++) {
    const slugTaken = input.excludeListingId
      ? and(eq(t.slug, candidate), ne(t.id, input.excludeListingId))
      : eq(t.slug, candidate);
    const [row] = await db
      .select({ id: t.id })
      .from(t)
      .where(slugTaken)
      .limit(1);
    if (!row) return candidate;
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  throw new Error("Could not allocate a unique listing slug.");
}

/** Recompute slug on save when the listing sits under `apps/{slug}`. */
async function resolveStoreListingSlugOnSave(
  db: Database,
  input: {
    categorySlug: string;
    name: string;
    sourceUrl: string;
    currentSlug: string;
    listingId: string;
  },
): Promise<string> {
  if (listingSlugBaseFromCategorySlug(input.categorySlug) == null) {
    return input.currentSlug;
  }
  return allocateUniqueStoreListingSlug(db, {
    categorySlug: input.categorySlug,
    name: input.name,
    sourceUrl: input.sourceUrl,
    excludeListingId: input.listingId,
  });
}

const USER_SLUG_MIN_LENGTH = 3;
const USER_SLUG_MAX_LENGTH = 120;

/**
 * Resolve the slug to persist on save, honoring an explicit owner-chosen value.
 *
 * When `requestedSlug` is present it wins even for `apps/*` listings (which
 * otherwise auto-derive) — that is the whole point of letting owners pick a URL.
 * The value is normalized through {@link slugifyDirectoryListingName} so the
 * stored slug is identical to what the read loaders redirect to (no redirect
 * loop), then validated for length, reserved words, and uniqueness against
 * other listings. When no slug is requested, behavior is unchanged
 * ({@link resolveStoreListingSlugOnSave}).
 */
async function resolveStoreListingSlugWithOverride(
  db: Database,
  input: {
    categorySlug: string;
    name: string;
    sourceUrl: string;
    currentSlug: string;
    listingId: string;
    requestedSlug?: string;
  },
): Promise<string> {
  const requested = input.requestedSlug?.trim();
  if (!requested) {
    return resolveStoreListingSlugOnSave(db, input);
  }

  const normalized = slugifyDirectoryListingName(requested);
  if (
    normalized.length < USER_SLUG_MIN_LENGTH ||
    normalized.length > USER_SLUG_MAX_LENGTH
  ) {
    throw new Error(
      `Custom URL must be between ${USER_SLUG_MIN_LENGTH} and ${USER_SLUG_MAX_LENGTH} characters.`,
    );
  }
  if (RESERVED_STORE_LISTING_SLUGS.has(normalized)) {
    throw new Error("That URL is reserved. Pick another.");
  }
  if (normalized === input.currentSlug) {
    return input.currentSlug;
  }

  const t = dbSchema.storeListings;
  const [taken] = await db
    .select({ id: t.id })
    .from(t)
    .where(and(eq(t.slug, normalized), ne(t.id, input.listingId)))
    .limit(1);
  if (taken) {
    throw new Error("That URL is already taken. Try another.");
  }
  return normalized;
}

/**
 * Detect a Postgres `unique_violation` (SQLSTATE 23505) on
 * `store_listings_slug_idx`. Drizzle wraps driver errors, so the Postgres error
 * may live on a nested `.cause`. Mirrors `isSourceUrlUniqueViolation` in
 * `tap-listing-sync.ts`.
 */
function isSlugUniqueViolation(err: unknown): boolean {
  const seen = new Set<unknown>();
  let cur: unknown = err;
  while (cur && typeof cur === "object" && !seen.has(cur)) {
    seen.add(cur);
    const e = cur as {
      code?: unknown;
      constraint_name?: unknown;
      cause?: unknown;
    };
    if (e.code === "23505" && e.constraint_name === "store_listings_slug_idx") {
      return true;
    }
    cur = e.cause;
  }
  return false;
}

const getProductListingEditAccess = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getProductListingEditAccessInput)
  .handler(async ({ data, context }) => {
    const full = await getFullDirectoryListing(context, data.listingId);

    if (!full.rkey?.trim() || !full.atUri?.trim()) {
      return {
        canEdit: false as const,
        needsClaim: false as const,
        isStoreManaged: false as const,
      };
    }

    const atstoreDid = await getAtstoreRepoDid();
    const repo = full.repoDid?.trim();
    const productDid = full.productAccountDid?.trim();
    /**
     * Once a listing has been migrated via `claimProductListingToPds`,
     * `migratedFromAtUri` is non-null even when the claimant *is* at-store
     * itself (so `repo === atstoreDid` would otherwise misreport the listing
     * as still store-managed and trigger a redundant claim CTA).
     */
    const isStoreManaged =
      repo === atstoreDid && !full.migratedFromAtUri?.trim();

    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      return {
        canEdit: false as const,
        needsClaim: false as const,
        isStoreManaged,
      };
    }

    const needsClaim = Boolean(productDid === session.did && isStoreManaged);

    /**
     * Only the PDS that hosts the listing record may edit it. Being the
     * `productAccountDid` is not enough when the record lives in someone
     * else's repo.
     */
    const canEdit = Boolean(repo === session.did);

    return { canEdit, needsClaim, isStoreManaged };
  });

function getProductListingEditAccessQueryOptions(listingId: string) {
  return queryOptions({
    queryKey: ["storeListings", "productListingEditAccess", listingId] as const,
    queryFn: async () => getProductListingEditAccess({ data: { listingId } }),
  });
}

const updateOwnedProductListing = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(updateOwnedProductListingInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      throw new Error("Sign in to edit your listing.");
    }

    const full = await getFullDirectoryListing(context, data.listingId);

    if (full.repoDid?.trim() !== session.did) {
      throw new Error(
        "Only the account that hosts the listing record can edit it. Claim the listing first if it is still on the store publisher.",
      );
    }

    const name = data.name.trim().slice(0, 640);
    const taglineClean = sanitizeListingTagline(data.tagline);
    const descClean = sanitizeListingDescription(data.fullDescription);
    const externalUrl = data.externalUrl.trim();
    const categorySlug = normalizeEditableListingCategorySlug(
      data.categorySlug,
    );

    const productHandleInput = data.productHandle.trim();

    let productAccountDid: string | null = null;
    let productAccountHandle: string | null = null;
    if (productHandleInput.length > 0) {
      productAccountHandle =
        normalizeManualProductAccountHandle(productHandleInput);
      const resolvedDid = await resolveBlueskyHandleToDid(productAccountHandle);
      if (!resolvedDid) {
        throw new Error("Could not resolve that handle to a DID.");
      }
      productAccountDid = resolvedDid;
    }

    const links = normalizeListingLinks(data.links as Array<ListingLink>);
    const team =
      data.team === undefined
        ? normalizeListingTeam(full.team)
        : await resolveListingTeamInput(data.team);

    /**
     * Only `apps/<slug>` listings surface app tags; clear them otherwise so we don't
     * carry stale editorial tags across a category change (mirrors the invariant
     * enforced by `updateDirectoryListingAppTags`).
     */
    const appTags = isEditableAppCategorySlug(categorySlug)
      ? normalizeAppTags(data.appTags ?? [])
      : [];

    const slug = await resolveStoreListingSlugWithOverride(context.db, {
      categorySlug,
      name,
      sourceUrl: externalUrl,
      currentSlug: full.slug,
      listingId: full.id,
      requestedSlug: data.slug,
    });

    const patch: Partial<StoreListing> = {
      name,
      slug,
      tagline: taglineClean,
      fullDescription: descClean,
      externalUrl,
      categorySlugs: [categorySlug],
      productAccountDid,
      productAccountHandle,
      links,
      team,
      appTags,
    };

    const { uri } = await publishOwnedListingDetail(
      session.client,
      session.did,
      full,
      patch,
      undefined,
      {
        community: await sessionAllowsCommunityRecords(session.atprotoSession),
      },
    );

    const now = new Date();
    const t = context.schema.storeListings;
    /**
     * An owner edit on a previously-rejected listing is a resubmission: flip the row
     * back to `unverified` so (a) the owner stops seeing a stuck "Rejected" badge on
     * `/products/manage` after they've revised, and (b) admins re-review it via the
     * normal queue. Rejection history is preserved in `store_listing_rejection_events`
     * and surfaced by the admin "Resubmitted after rejection" section
     * (see `getAdminDashboard`). Tap re-ingest of the edited record will then read
     * `unverified` and not re-pin to `rejected` (see `resolveListingVerificationStatus`).
     */
    const verificationStatusPatch =
      full.verificationStatus === "rejected"
        ? { verificationStatus: "unverified" as const }
        : {};

    try {
      await context.db
        .update(t)
        .set({
          name,
          slug,
          tagline: taglineClean,
          fullDescription: descClean,
          externalUrl,
          categorySlugs: [categorySlug],
          productAccountDid,
          productAccountHandle,
          atUri: uri,
          links,
          team,
          appTags,
          ...verificationStatusPatch,
          updatedAt: now,
        })
        .where(eq(t.id, full.id));
    } catch (error) {
      /**
       * `resolveStoreListingSlugWithOverride` pre-checks uniqueness before the
       * PDS publish above, but a concurrent save can still win the slug between
       * that check and this write. Surface the unique-index violation as a
       * friendly message instead of a raw 500.
       */
      if (isSlugUniqueViolation(error)) {
        throw new Error("That URL was just taken. Try another.");
      }
      throw error;
    }

    if ((full.productAccountDid ?? null) !== productAccountDid) {
      await pruneReplacedProductAccountMentionsSafely(context.db, full.id);
    }
    await refreshListingPageSnapshot(context.db, full.id);

    return { slug };
  });

/** Where a listing the signed-in owner is creating or claiming goes, or null if they can't yet. */
async function ownerCommunityTargetOrNull(
  db: Database,
  session: { did: string; client: Client; atprotoSession: unknown },
  detail: FyiAtstoreListingDetail,
  listingId: string | null = null,
): Promise<CommunityTarget | "app.entry" | null> {
  if (!(await sessionAllowsCommunityRecords(session.atprotoSession))) {
    return null;
  }
  try {
    const target = await resolveOwnerCommunityTarget(db, session.client, {
      did: session.did,
      // Unused for a profile; an entry takes the new listing's key when it is saved.
      rkey: "",
      listingId,
      detail,
    });
    return target.format === "app.profile" ? target : "app.entry";
  } catch (error) {
    console.warn("[community-records] could not pick a format:", error);
    return "app.entry";
  }
}

const createOwnedProductListing = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(createOwnedProductListingInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      throw new Error("Sign in to create a listing.");
    }

    const name = data.name.trim().slice(0, 640);
    const taglineClean = sanitizeListingTagline(data.tagline);
    const descClean = sanitizeListingDescription(data.fullDescription);
    const externalUrl = data.externalUrl.trim();
    const categorySlug = normalizeEditableListingCategorySlug(
      data.categorySlug,
    );

    /**
     * `store_listings` has a unique index on `source_url`, so a second listing
     * for the same product URL gets silently dropped by tap ingest (see
     * `tap-listing-sync.ts:isSourceUrlUniqueViolation`). Detect that here and
     * throw a friendly error pointing the owner at the edit flow — otherwise
     * the PDS write succeeds, the directory row never appears, and the
     * submission "goes into the void". This matters most when the existing row
     * is the owner's own previously-rejected listing: edit-and-resubmit is the
     * supported recovery path (see `updateOwnedProductListing`).
     */
    const conflictTable = context.schema.storeListings;
    const [conflictingListing] = await context.db
      .select({
        id: conflictTable.id,
        slug: conflictTable.slug,
        repoDid: conflictTable.repoDid,
        verificationStatus: conflictTable.verificationStatus,
      })
      .from(conflictTable)
      .where(eq(conflictTable.sourceUrl, externalUrl))
      .limit(1);
    if (conflictingListing) {
      if (conflictingListing.repoDid?.trim() === session.did) {
        throw new Error(
          "You already have a listing for this URL. Open it from \u201CManage listings\u201D and edit it to resubmit.",
        );
      }
      throw new Error(
        "Another listing already covers this URL. Reach out to support if you think this is a mistake.",
      );
    }

    const slug = await allocateUniqueStoreListingSlug(context.db, {
      categorySlug,
      name,
      sourceUrl: externalUrl,
    });
    const productHandleInput = data.productHandle.trim();

    let productAccountDid: string;
    let productAccountHandle: string | null = null;
    if (productHandleInput.length > 0) {
      productAccountHandle =
        normalizeManualProductAccountHandle(productHandleInput);
      const resolvedDid = await resolveBlueskyHandleToDid(productAccountHandle);
      if (!resolvedDid) {
        throw new Error("Could not resolve that handle to a DID.");
      }
      productAccountDid = resolvedDid;
    } else {
      productAccountDid = session.did;
      productAccountHandle = await mirrorProductAccountHandleFromDid(
        session.did,
      );
    }

    const now = new Date();
    const links = normalizeListingLinks(data.links as Array<ListingLink>);
    const team = await resolveListingTeamInput(data.team ?? []);
    /**
     * Only `apps/<slug>` listings carry app tags in the lexicon; other category kinds
     * drop them so we don't pin editorial tags onto protocol/app-tool records (mirrors
     * the invariant in `updateOwnedProductListing`).
     */
    const appTags = isEditableAppCategorySlug(categorySlug)
      ? normalizeAppTags(data.appTags ?? [])
      : [];
    const draftRow: StoreListing = {
      id: crypto.randomUUID(),
      sourceUrl: externalUrl,
      name,
      slug,
      externalUrl,
      iconUrl: null,
      screenshotUrls: [],
      tagline: taglineClean,
      fullDescription: descClean,
      categorySlugs: [categorySlug],
      appTags,
      links,
      team,
      atUri: null,
      repoDid: session.did,
      rkey: null,
      heroImageUrl: null,
      verificationStatus: "unverified",
      sourceAccountDid: session.did,
      claimedByDid: null,
      claimedAt: null,
      productAccountDid,
      productAccountHandle,
      productAccountHandleIgnoredAt: null,
      migratedFromAtUri: null,
      claimPendingForDid: null,
      priorAtUris: [],
      transferOfferedToDid: null,
      transferOfferedToHandle: null,
      transferOfferedAt: null,
      listingType: "app",
      gameDefineAtUri: null,
      gameDefinePriorAtUris: [],
      gameDetails: null,
      communityAtUri: null,
      communityRemovedAt: null,
      sourceUpdatedAt: null,
      reviewCount: 0,
      averageRating: null,
      favoriteCount: 0,
      mentionCount24h: 0,
      mentionCount7d: 0,
      trendingScore: null,
      trendingUpdatedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    let blobOverrides:
      | {
          heroImage?: { bytes: Uint8Array; mimeType: string };
          icon?: { bytes: Uint8Array; mimeType: string };
          screenshots?: Array<{ bytes: Uint8Array; mimeType: string }>;
        }
      | undefined;

    if (
      data.heroImage ||
      data.iconImage ||
      (data.screenshotImages?.length ?? 0) > 0
    ) {
      blobOverrides = {};
      if (data.heroImage) {
        const heroMime = data.heroImage.mimeType.trim().toLowerCase();
        if (!heroMime.startsWith("image/")) {
          throw new Error("Hero image must be an image.");
        }
        const heroRaw = Buffer.from(data.heroImage.imageBase64, "base64");
        if (heroRaw.length === 0 || heroRaw.length > 12_000_000) {
          throw new Error("Hero image must be at most 12 MB.");
        }
        blobOverrides.heroImage = {
          bytes: Uint8Array.from(heroRaw),
          mimeType: heroMime,
        };
      }
      if (data.iconImage) {
        const iconMime = data.iconImage.mimeType.trim().toLowerCase();
        if (!iconMime.startsWith("image/")) {
          throw new Error("Icon image must be an image.");
        }
        const iconRaw = Buffer.from(data.iconImage.imageBase64, "base64");
        if (iconRaw.length === 0) {
          throw new Error("Icon image must be an image.");
        }
        blobOverrides.icon = {
          bytes: Uint8Array.from(iconRaw),
          mimeType: iconMime,
        };
      }
      if (data.screenshotImages && data.screenshotImages.length > 0) {
        blobOverrides.screenshots = data.screenshotImages.map(
          (screenshot, index) => {
            const screenshotMime = screenshot.mimeType.trim().toLowerCase();
            if (!screenshotMime.startsWith("image/")) {
              throw new Error(`Screenshot ${index + 1} must be an image.`);
            }
            const screenshotRaw = Buffer.from(screenshot.imageBase64, "base64");
            if (
              screenshotRaw.length === 0 ||
              screenshotRaw.length > 12_000_000
            ) {
              throw new Error(`Screenshot ${index + 1} must be at most 12 MB.`);
            }
            return {
              bytes: Uint8Array.from(screenshotRaw),
              mimeType: screenshotMime,
            };
          },
        );
      }
    }

    const { record } = await buildListingDetailRecordWithBlobs(
      session.client,
      draftRow,
      await prepareListingImages(blobOverrides),
    );
    const createdAt = now.toISOString();
    record.createdAt = createdAt;
    record.updatedAt = createdAt;

    const { uri } = await createListingRecords(
      session.client,
      session.did,
      record,
      await ownerCommunityTargetOrNull(context.db, session, record),
    );
    return { uri, slug };
  });

const updateOwnedProductListingImageInput = z.object({
  listingId: z.string().uuid(),
  kind: z.enum(["hero", "icon"]),
  mimeType: z.string().min(3).max(128),
  imageBase64: z.string().min(1),
});

const updateOwnedProductListingScreenshotsInput = z.object({
  listingId: z.string().uuid(),
  retainedExistingScreenshotUrls: z.array(z.string().min(1)).max(4).default([]),
  screenshots: z
    .array(
      z.object({
        mimeType: z.string().min(3).max(128),
        imageBase64: z.string().min(1),
      }),
    )
    .max(4),
});

const updateOwnedProductListingImage = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(updateOwnedProductListingImageInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      throw new Error("Sign in to update images.");
    }

    const mime = data.mimeType.trim().toLowerCase();
    if (!mime.startsWith("image/")) {
      throw new Error("File must be an image.");
    }

    const full = await getFullDirectoryListing(context, data.listingId);

    if (full.repoDid?.trim() !== session.did) {
      throw new Error(
        "Only the account that hosts the listing record can edit it.",
      );
    }

    let raw: Buffer;
    try {
      raw = Buffer.from(data.imageBase64, "base64");
    } catch {
      throw new Error("Invalid image data.");
    }
    const maxBytes = data.kind === "hero" ? 12_000_000 : 2_000_000;
    if (raw.length === 0) {
      throw new Error(
        data.kind === "hero"
          ? "Hero image must be at most 12 MB."
          : "Icon image must be at most 2 MB.",
      );
    }

    let finalRaw = raw;
    let finalMime = mime;
    if (data.kind === "icon" && raw.length > maxBytes) {
      const { default: sharp } = await import("sharp");
      const scales = [1, 0.9, 0.8, 0.7, 0.6] as const;
      const qualities = [90, 80, 70, 60, 50, 40] as const;
      let bestBuffer: Buffer | null = null;

      for (const scale of scales) {
        let pipeline = sharp(raw, { failOn: "none" }).rotate();
        if (scale < 1) {
          const meta = await pipeline.metadata();
          const width = meta.width ?? 0;
          const height = meta.height ?? 0;
          if (width > 0 && height > 0) {
            pipeline = pipeline.resize({
              width: Math.max(1, Math.floor(width * scale)),
              height: Math.max(1, Math.floor(height * scale)),
              fit: "inside",
              withoutEnlargement: true,
            });
          }
        }

        for (const quality of qualities) {
          const webpBuffer = await pipeline
            .clone()
            .webp({ quality })
            .toBuffer();
          if (!bestBuffer || webpBuffer.length < bestBuffer.length) {
            bestBuffer = webpBuffer;
          }
          if (webpBuffer.length <= maxBytes) {
            finalRaw = webpBuffer;
            finalMime = "image/webp";
            break;
          }

          const jpegBuffer = await pipeline
            .clone()
            .jpeg({ quality, mozjpeg: true })
            .toBuffer();
          if (!bestBuffer || jpegBuffer.length < bestBuffer.length) {
            bestBuffer = jpegBuffer;
          }
          if (jpegBuffer.length <= maxBytes) {
            finalRaw = jpegBuffer;
            finalMime = "image/jpeg";
            break;
          }
        }

        if (finalRaw.length <= maxBytes) {
          break;
        }
      }
    }

    if (finalRaw.length > maxBytes) {
      throw new Error(
        data.kind === "hero"
          ? "Hero image must be at most 12 MB."
          : "Icon image must be at most 2 MB.",
      );
    }

    const bytes = Uint8Array.from(finalRaw);
    const blobOverrides =
      data.kind === "hero"
        ? {
            heroImage: {
              bytes,
              mimeType: finalMime,
            },
          }
        : {
            icon: {
              bytes,
              mimeType: finalMime,
            },
          };

    const { uri, dbUrls } = await publishOwnedListingDetail(
      session.client,
      session.did,
      full,
      undefined,
      blobOverrides,
      {
        community: await sessionAllowsCommunityRecords(session.atprotoSession),
      },
    );

    const now = new Date();
    const t = context.schema.storeListings;

    if (data.kind === "hero") {
      await context.db
        .update(t)
        .set({
          heroImageUrl: dbUrls.heroImageUrl,
          atUri: uri,
          updatedAt: now,
        })
        .where(eq(t.id, full.id));
    } else {
      await context.db
        .update(t)
        .set({
          iconUrl: dbUrls.iconUrl,
          atUri: uri,
          updatedAt: now,
        })
        .where(eq(t.id, full.id));
    }

    return { ok: true as const };
  });

const removeOwnedProductListingHeroImageInput = z.object({
  listingId: z.string().uuid(),
});

/**
 * Owner-side counterpart to `removeStoreManagedListingHero`. Republishes the
 * listing record to the owner's PDS with `clearHero: true` so the lexicon record
 * loses its `heroImage` blob, then clears `heroImageUrl` in Postgres so the
 * directory stops rendering the hero immediately. Tap ingest reconciles back to
 * a record without a hero, so this stays clean across re-syncs.
 */
const removeOwnedProductListingHeroImage = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(removeOwnedProductListingHeroImageInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      throw new Error("Sign in to update images.");
    }

    const full = await getFullDirectoryListing(context, data.listingId);

    if (full.repoDid?.trim() !== session.did) {
      throw new Error(
        "Only the account that hosts the listing record can edit it.",
      );
    }

    const { uri } = await publishOwnedListingDetail(
      session.client,
      session.did,
      full,
      undefined,
      { clearHero: true },
      {
        community: await sessionAllowsCommunityRecords(session.atprotoSession),
      },
    );

    const now = new Date();
    const t = context.schema.storeListings;
    await context.db
      .update(t)
      .set({
        heroImageUrl: null,
        atUri: uri,
        updatedAt: now,
      })
      .where(eq(t.id, full.id));

    return { ok: true as const };
  });

const updateOwnedProductListingScreenshots = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(updateOwnedProductListingScreenshotsInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      throw new Error("Sign in to update images.");
    }

    const full = await getFullDirectoryListing(context, data.listingId);

    if (full.repoDid?.trim() !== session.did) {
      throw new Error(
        "Only the account that hosts the listing record can edit it.",
      );
    }

    const retainedExistingScreenshotUrls = data.retainedExistingScreenshotUrls
      .map((url) => url.trim())
      .filter((url) => url.length > 0)
      .slice(0, 4);

    const uploadedScreenshots = data.screenshots.map((screenshot, index) => {
      const mimeType = screenshot.mimeType.trim().toLowerCase();
      if (!mimeType.startsWith("image/")) {
        throw new Error(`Screenshot ${index + 1} must be an image.`);
      }
      let raw: Buffer;
      try {
        raw = Buffer.from(screenshot.imageBase64, "base64");
      } catch {
        throw new Error(`Screenshot ${index + 1} has invalid image data.`);
      }
      if (raw.length === 0 || raw.length > 12_000_000) {
        throw new Error(`Screenshot ${index + 1} must be at most 12 MB.`);
      }
      return {
        bytes: Uint8Array.from(raw),
        mimeType,
      };
    });

    const keepExistingScreenshotsAsBlobs =
      retainedExistingScreenshotUrls.length > 0 &&
      uploadedScreenshots.length > 0
        ? await Promise.all(
            retainedExistingScreenshotUrls.map(async (url, index) => {
              const existingIndex = index + 1;
              let resolved;
              try {
                resolved = await resolveUrlToImageBytes(url);
              } catch {
                throw new Error(
                  `Could not keep existing screenshot ${existingIndex}; please re-upload it.`,
                );
              }
              if (
                !resolved.mimeType.startsWith("image/") ||
                resolved.bytes.length === 0 ||
                resolved.bytes.length > 12_000_000
              ) {
                throw new Error(
                  `Existing screenshot ${existingIndex} is invalid; please re-upload it.`,
                );
              }
              return resolved;
            }),
          )
        : [];

    const finalScreenshotOverrides =
      retainedExistingScreenshotUrls.length === 0 &&
      uploadedScreenshots.length === 0
        ? []
        : uploadedScreenshots.length > 0
          ? [...keepExistingScreenshotsAsBlobs, ...uploadedScreenshots].slice(
              0,
              4,
            )
          : undefined;

    const { uri, dbUrls } = await publishOwnedListingDetail(
      session.client,
      session.did,
      full,
      { screenshotUrls: retainedExistingScreenshotUrls },
      finalScreenshotOverrides === undefined
        ? undefined
        : { screenshots: finalScreenshotOverrides },
      {
        community: await sessionAllowsCommunityRecords(session.atprotoSession),
      },
    );

    const now = new Date();
    const t = context.schema.storeListings;
    await context.db
      .update(t)
      .set({
        screenshotUrls: dbUrls.screenshotUrls,
        atUri: uri,
        updatedAt: now,
      })
      .where(eq(t.id, full.id));

    return { ok: true as const };
  });

/**
 * Move a listing record onto the signed-in user's PDS. Two cases share the same handshake:
 * - **Claim** — the listing is still on the store repo and its product account is the user.
 * - **Transfer** — the current owner offered the listing to the user (`offerProductListingTransfer`).
 *   The product account follows the record when it pointed at the previous owner, and the previous
 *   owner's copy is removed afterwards (best effort; Tap skips it as superseded either way).
 */
const claimProductListingToPds = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(claimProductListingToPdsInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      throw new Error("Sign in to claim your product listing.");
    }

    const full = await getFullDirectoryListing(context, data.listingId);
    const atstoreDid = await getAtstoreRepoDid();
    const previousRepoDid = full.repoDid?.trim() ?? "";

    const isTransfer =
      full.transferOfferedToDid?.trim() === session.did &&
      previousRepoDid !== session.did;
    if (isTransfer) {
      if (!previousRepoDid) {
        throw new Error("This listing has no current owner to transfer from.");
      }
      if (full.verificationStatus === "rejected") {
        throw new Error("Rejected listings can't be transferred.");
      }
    } else {
      if (full.productAccountDid?.trim() !== session.did) {
        throw new Error("This listing is not associated with your account.");
      }
      if (previousRepoDid !== atstoreDid) {
        throw new Error("This listing is not published on the store account.");
      }
    }

    if (isBrowseableProtocolRow({ categorySlugs: full.categorySlugs ?? [] })) {
      throw new Error(
        "Protocol directory listings cannot be claimed to a product PDS.",
      );
    }

    const oldAtUri = full.atUri?.trim();
    const oldRkey = full.rkey?.trim();
    if (!oldAtUri?.startsWith("at://") || !oldRkey) {
      throw new Error("Listing is missing ATProto coordinates.");
    }

    /**
     * Must match `atUriFor()` in tap-listing-sync so `markListingRemovedFromTap` can correlate
     * delete events when Tap processes the old record's tombstone before the claim finishes.
     */
    const canonicalOldAtUri = `at://${previousRepoDid}/${COLLECTION.listingDetail}/${oldRkey}`;

    const { client } = session;
    const t = context.schema.storeListings;
    const claimStartedAt = new Date();

    /**
     * Set lineage + pending claimant DID *before* PDS writes:
     * - lineage so a racing Tap delete for the old record's tombstone hits the
     *   `migratedFromAtUri` skip in `markListingRemovedFromTap`.
     * - `claimPendingForDid` so any Tap ingest of the new owner-PDS record
     *   passes the combined-lineage+DID handshake in `tap-listing-sync.ts`
     *   even if the firehose event arrives before our handler-side
     *   update below lands.
     */
    await context.db
      .update(t)
      .set({
        migratedFromAtUri: canonicalOldAtUri,
        claimPendingForDid: session.did,
        updatedAt: claimStartedAt,
      })
      .where(eq(t.id, full.id));

    try {
      /**
       * Slug for directory URLs must stay aligned with the listing being moved. Prefer the
       * authoritative `fyi.atstore.listing.detail` on the old repo so the new record (and mirror
       * row) cannot drift from the migrated-from listing if Postgres was ever out of sync.
       */
      const priorRecord = await fetchListingDetailRecord(
        client,
        previousRepoDid,
        oldRkey,
      );
      const inheritedSlug =
        priorRecord?.value.slug?.trim() || full.slug?.trim() || "";
      if (!inheritedSlug) {
        throw new Error(
          "This listing has no stable slug; cannot complete the claim.",
        );
      }

      /**
       * A listing created without a product handle defaults its product account to the signer, so
       * after a transfer the Updates feed and Bluesky link would keep pointing at the old owner.
       * Follow the record in that case; an explicitly chosen product account stays put.
       */
      const productAccountFollowsOwner =
        isTransfer &&
        (!full.productAccountDid?.trim() ||
          full.productAccountDid.trim() === previousRepoDid);
      const productAccountDid = productAccountFollowsOwner
        ? session.did
        : full.productAccountDid;
      const productAccountHandle = productAccountFollowsOwner
        ? await mirrorProductAccountHandleFromDid(session.did)
        : full.productAccountHandle;

      const rowForClaim: StoreListing = {
        ...full,
        slug: inheritedSlug,
        productAccountDid,
        productAccountHandle,
      };

      const { record } = await buildListingDetailRecordWithBlobs(
        client,
        rowForClaim,
        undefined,
        {
          migratedFromAtUri: canonicalOldAtUri,
        },
      );
      record.updatedAt = new Date().toISOString();

      const { uri: newUri, communityAtUri } = await createListingRecords(
        client,
        session.did,
        record,
        await ownerCommunityTargetOrNull(context.db, session, record, full.id),
      );
      const { rkey: newRkey } = parseAtUriParts(newUri);

      const now = new Date();
      await context.db
        .update(t)
        .set({
          slug: inheritedSlug,
          atUri: newUri,
          repoDid: session.did,
          sourceAccountDid: session.did,
          rkey: newRkey,
          communityAtUri,
          communityRemovedAt: null,
          migratedFromAtUri: canonicalOldAtUri,
          priorAtUris: priorAtUrisKeepingCommunityUri(
            t,
            sql`array_append(array_remove(${t.priorAtUris}, ${canonicalOldAtUri}), ${canonicalOldAtUri})`,
          ),
          productAccountDid,
          productAccountHandle,
          /** A transfer moves the record; review status stays as it was. */
          verificationStatus: isTransfer ? full.verificationStatus : "verified",
          /** Handshake satisfied — clear so the marker cannot gate a future re-publish. */
          claimPendingForDid: null,
          transferOfferedToDid: null,
          transferOfferedToHandle: null,
          transferOfferedAt: null,
          /**
           * Mirrors admin approval (`setClaimStatus`): stable claim timestamp for admin
           * views and sorts. Tap ingest does not overwrite these columns.
           */
          ...(isTransfer ? {} : { claimedAt: now, claimedByDid: session.did }),
          updatedAt: now,
        })
        .where(eq(t.id, full.id));

      if (productAccountDid === session.did) {
        scheduleStandardSiteBackfillForProductDid(context.db, session.did);
        scheduleGermDeclarationBackfillForProductDid(context.db, session.did);
        scheduleFundBackfillForProductDid(context.db, session.did);
      }

      if (isTransfer) {
        await deletePreviousOwnerListingRecord(
          previousRepoDid,
          oldRkey,
          full.communityAtUri,
        );
      } else {
        await removeStoreCommunityRecords(atstoreDid, full.communityAtUri);
      }

      if ((full.productAccountDid ?? null) !== (productAccountDid ?? null)) {
        /** The record already moved; a failed cleanup must not trigger the rollback below. */
        try {
          await pruneReplacedProductAccountMentions(context.db, full.id);
          await refreshListingPageSnapshot(context.db, full.id);
        } catch (pruneError) {
          console.warn(
            `[listing-claim] mention prune failed id=${full.id}`,
            pruneError,
          );
        }
      }

      return { slug: inheritedSlug };
    } catch (error) {
      await context.db
        .update(t)
        .set({
          migratedFromAtUri: full.migratedFromAtUri,
          claimPendingForDid: full.claimPendingForDid,
          updatedAt: new Date(),
        })
        .where(eq(t.id, full.id));
      throw error;
    }
  });

/** Mention cleanup after a product-account change; the listing save itself already succeeded. */
async function pruneReplacedProductAccountMentionsSafely(
  db: Database,
  listingId: string,
) {
  try {
    await pruneReplacedProductAccountMentions(db, listingId);
  } catch (error) {
    console.warn(`[listing-edit] mention prune failed id=${listingId}`, error);
  }
}

/**
 * After a transfer, remove the listing record from the previous owner's repo using their stored
 * OAuth session — offering the transfer is their consent to move it. Best effort: if the session
 * has lapsed the stale copy stays, and Tap ingest ignores it because its URI is in `priorAtUris`.
 */
async function deletePreviousOwnerListingRecord(
  repoDid: string,
  rkey: string,
  communityAtUri: string | null,
) {
  try {
    const client = await getStoredAtprotoClientForDid(repoDid);
    if (!client) return;
    await deleteListingRecords(client, repoDid, { rkey, communityAtUri });
  } catch (error) {
    console.warn(
      `[listing-transfer] could not delete previous record at://${repoDid}/${COLLECTION.listingDetail}/${rkey}:`,
      error,
    );
  }
}

const offerProductListingTransferInput = z.object({
  listingId: z.string().uuid(),
  handle: z.string().trim().min(1).max(253),
});

/** Owner offers their listing to another account, which accepts on `/product/claim`. */
const offerProductListingTransfer = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(offerProductListingTransferInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      throw new Error("Sign in to transfer your listing.");
    }

    const full = await getFullDirectoryListing(context, data.listingId);
    if (full.repoDid?.trim() !== session.did) {
      throw new Error(
        "Only the account that hosts the listing record can transfer it.",
      );
    }
    if (full.gameDefineAtUri && full.atUri === full.gameDefineAtUri) {
      throw new Error(
        "Game listings mirror an atmosphere.games record; transfer that record instead.",
      );
    }
    if (isCommunityOnlyListing(full)) {
      throw new Error(
        "This listing mirrors the app's own community.lexicon.app record, so it can't be transferred here.",
      );
    }
    if (isBrowseableProtocolRow({ categorySlugs: full.categorySlugs ?? [] })) {
      throw new Error("Protocol directory listings can't be transferred.");
    }
    if (full.verificationStatus === "rejected") {
      throw new Error("Rejected listings can't be transferred.");
    }

    const handle = normalizeManualProductAccountHandle(data.handle);
    const did = await resolveBlueskyHandleToDid(handle);
    if (!did) {
      throw new Error("Could not resolve that handle to a DID.");
    }
    if (did === session.did) {
      throw new Error("That's the account you're signed in with.");
    }

    const now = new Date();
    const t = context.schema.storeListings;
    await context.db
      .update(t)
      .set({
        transferOfferedToDid: did,
        transferOfferedToHandle: handle,
        transferOfferedAt: now,
        updatedAt: now,
      })
      .where(eq(t.id, full.id));

    return { did, handle };
  });

const cancelProductListingTransferInput = z.object({
  listingId: z.string().uuid(),
});

const cancelProductListingTransfer = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(cancelProductListingTransferInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      throw new Error("Sign in to manage your listing.");
    }

    const full = await getFullDirectoryListing(context, data.listingId);
    if (full.repoDid?.trim() !== session.did) {
      throw new Error(
        "Only the account that hosts the listing record can cancel a transfer.",
      );
    }

    const t = context.schema.storeListings;
    await context.db
      .update(t)
      .set({
        transferOfferedToDid: null,
        transferOfferedToHandle: null,
        transferOfferedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(t.id, full.id));

    return { ok: true as const };
  });

const getProfileOwnedProductListings = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getProfileOwnedProductListingsInput)
  .handler(async ({ data, context }) => {
    const did = data.did.trim();
    if (!isPlausiblePublicDid(did)) {
      return null;
    }

    const t = context.schema.storeListings;
    const snap = context.schema.storeListingPageSnapshots;
    const rows = await context.db
      .select({
        id: t.id,
        name: t.name,
        slug: t.slug,
        tagline: t.tagline,
        iconUrl: t.iconUrl,
        heroImageUrl: t.heroImageUrl,
        reviewCount: t.reviewCount,
        averageRating: t.averageRating,
        team: t.team,
        /** Team profiles resolved when the listing's page snapshot was built. */
        teamProfiles: sql<Array<SnapshotTeamMember> | null>`${snap.payload}->'team'`,
      })
      .from(t)
      .leftJoin(snap, eq(snap.storeListingId, t.id))
      .where(
        listingPublicWhere(
          t,
          or(
            storeListingBelongsTo(t, did),
            // Listings that credit this account on their team (GIN-indexed containment).
            sql`${t.team} @> ${JSON.stringify([{ did }])}::jsonb`,
          ),
        ),
      )
      .orderBy(asc(t.name));

    return rows.map(({ team: rawTeam, teamProfiles, ...row }) => {
      const team = normalizeListingTeam(rawTeam);
      const profilesByDid = new Map(
        (Array.isArray(teamProfiles) ? teamProfiles : []).map((p) => [
          p.did,
          p,
        ]),
      );
      return {
        ...row,
        iconUrl: httpsListingImageUrlOrNull(row.iconUrl),
        heroImageUrl: httpsListingImageUrlOrNull(row.heroImageUrl),
        /** This account's role on the listing's team, when it is credited there. */
        teamRole: team.find((member) => member.did === did)?.role ?? null,
        /** Everyone else on the team, in display order. */
        teammates: team
          .filter((member) => member.did !== did)
          .map((member) => {
            const profile = profilesByDid.get(member.did);
            return {
              did: member.did,
              handle: profile?.handle ?? null,
              displayName: profile?.displayName ?? null,
              avatarUrl: profile?.avatarUrl ?? null,
            };
          }),
      };
    });
  });

function getProfileOwnedProductListingsQueryOptions(did: string) {
  return queryOptions({
    queryKey: ["storeListings", "profileOwnedProducts", did] as const,
    queryFn: async () => getProfileOwnedProductListings({ data: { did } }),
  });
}

/** Listings hosted on the signed-in user's PDS (`repo_did`), every verification status, with rejection history — for `/products/manage`. */
const getMyProductListings = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .handler(async ({ context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      return [];
    }

    const did = session.did;
    const t = context.schema.storeListings;
    const rej = context.schema.storeListingRejectionEvents;

    const rows = await context.db
      .select({
        id: t.id,
        name: t.name,
        slug: t.slug,
        iconUrl: t.iconUrl,
        tagline: t.tagline,
        reviewCount: t.reviewCount,
        averageRating: t.averageRating,
        verificationStatus: t.verificationStatus,
        updatedAt: t.updatedAt,
        listingType: t.listingType,
        atUri: t.atUri,
        gameDefineAtUri: t.gameDefineAtUri,
        transferOfferedToDid: t.transferOfferedToDid,
        transferOfferedToHandle: t.transferOfferedToHandle,
        communityAtUri: t.communityAtUri,
        communityRemovedAt: t.communityRemovedAt,
      })
      .from(t)
      .where(eq(t.repoDid, did))
      .orderBy(desc(t.updatedAt));

    if (rows.length === 0) {
      return [];
    }

    /** Once they've allowed it, conversion runs by itself at sign-in; there's nothing to press. */
    const needsCommunityPermission =
      communityAppRecordsEnabled() &&
      !(await sessionAllowsCommunityRecords(session.atprotoSession));

    const ids = rows.map((r) => r.id);
    const events = await context.db
      .select({
        storeListingId: rej.storeListingId,
        reason: rej.reason,
        createdAt: rej.createdAt,
      })
      .from(rej)
      .where(inArray(rej.storeListingId, ids))
      .orderBy(asc(rej.createdAt));

    const byListing = new Map<
      string,
      Array<{ createdAt: Date; reason: string }>
    >();

    for (const e of events) {
      const list = byListing.get(e.storeListingId) ?? [];
      list.push({ createdAt: e.createdAt, reason: e.reason });
      byListing.set(e.storeListingId, list);
    }

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      iconUrl: httpsListingImageUrlOrNull(row.iconUrl),
      tagline: row.tagline?.trim() || null,
      reviewCount: row.reviewCount,
      averageRating:
        row.averageRating == null
          ? null
          : Math.round(row.averageRating * 10) / 10,
      verificationStatus: row.verificationStatus,
      updatedAt: row.updatedAt.toISOString(),
      /** Signing in again would move this listing to the community app lexicons. */
      canUpgradeToCommunity:
        needsCommunityPermission &&
        !row.communityAtUri &&
        !row.communityRemovedAt &&
        row.verificationStatus !== "rejected" &&
        Boolean(row.atUri?.includes(`/${COLLECTION.listingDetail}/`)),
      /** They deleted its community record; we only bring it back if they ask. */
      canRestoreCommunity:
        communityAppRecordsEnabled() &&
        row.communityRemovedAt !== null &&
        row.verificationStatus !== "rejected",
      /** Game-only and community-only rows are edited where their record was published. */
      editableHere:
        !(row.gameDefineAtUri && row.atUri === row.gameDefineAtUri) &&
        !isCommunityOnlyListing(row),
      /** Built from their community.lexicon.app record; deleting only removes it from AT Store. */
      listedFromCommunityRecord: isCommunityOnlyListing(row),
      /** Game-only rows mirror an atmosphere.games record and can't be transferred here. */
      canTransfer:
        !(row.gameDefineAtUri && row.atUri === row.gameDefineAtUri) &&
        !isCommunityOnlyListing(row) &&
        row.verificationStatus !== "rejected",
      pendingTransfer: row.transferOfferedToDid
        ? {
            did: row.transferOfferedToDid,
            handle: row.transferOfferedToHandle?.trim() || null,
          }
        : null,
      rejectionHistory:
        byListing.get(row.id)?.map((h) => ({
          createdAt: h.createdAt.toISOString(),
          reason: h.reason,
        })) ?? [],
    }));
  });

function getMyProductListingsQueryOptions() {
  return queryOptions({
    queryKey: ["storeListings", "mine"] as const,
    queryFn: async () => getMyProductListings(),
  });
}

/** Bring back community records the owner deleted. They may have to sign in again to allow it. */
const restoreCommunityRecords = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(z.object({ listingId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      throw new Error("Sign in to publish your listing.");
    }
    if (!communityAppRecordsEnabled()) {
      throw new Error("This isn't available yet.");
    }
    const t = context.schema.storeListings;
    const updated = await context.db
      .update(t)
      .set({ communityRemovedAt: null })
      .where(and(eq(t.id, data.listingId), eq(t.repoDid, session.did)))
      .returning({ id: t.id });
    if (updated.length === 0) {
      throw new Error("Only the account that hosts the listing can do this.");
    }
    if (!(await sessionAllowsCommunityRecords(session.atprotoSession))) {
      return { needsSignIn: true };
    }
    const { converted } = await convertOwnedListings(
      context.db,
      session.client,
      session.did,
      data.listingId,
    );
    if (converted === 0) {
      throw new Error(
        "Couldn't publish it just now. We'll try again next time you sign in.",
      );
    }
    return { needsSignIn: false };
  });

export type StoreManagedListingSummary = {
  id: string;
  slug: string;
  name: string;
  iconUrl: string | null;
  externalUrl: string | null;
  categorySlug: string | null;
  verificationStatus: string;
  productAccountHandle: string | null;
  updatedAt: string | null;
};

/**
 * Admin-only: lists every `store_listings` row still published on the store
 * account (i.e. `repo_did = atstoreDid`). These are the listings an admin can
 * freely edit via `updateStoreManagedListing` and the regenerate/preview tooling.
 */
const getStoreManagedListings = createServerFn({ method: "GET" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .handler(async ({ context }) => {
    const atstoreDid = await getAtstoreRepoDid();
    const t = context.schema.storeListings;
    const rows = await context.db
      .select({
        id: t.id,
        slug: t.slug,
        name: t.name,
        iconUrl: t.iconUrl,
        externalUrl: t.externalUrl,
        categorySlugs: t.categorySlugs,
        verificationStatus: t.verificationStatus,
        productAccountHandle: t.productAccountHandle,
        updatedAt: t.updatedAt,
      })
      .from(t)
      .where(eq(t.repoDid, atstoreDid))
      .orderBy(asc(t.name));

    return rows.map(
      (row): StoreManagedListingSummary => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        iconUrl: httpsListingImageUrlOrNull(row.iconUrl),
        externalUrl: row.externalUrl,
        categorySlug: primaryCategorySlug(row.categorySlugs ?? []),
        verificationStatus: row.verificationStatus,
        productAccountHandle: row.productAccountHandle,
        updatedAt: row.updatedAt?.toISOString() ?? null,
      }),
    );
  });

const getStoreManagedListingsQueryOptions = queryOptions({
  queryKey: ["storeListings", "storeManagedListings"] as const,
  queryFn: async () => getStoreManagedListings(),
});

export type AdminListingHeroReviewRow = {
  id: string;
  name: string;
  productSlug: string;
  heroImageUrl: string | null;
  /** Public hero image URL when set on the listing. */
  ogShareImageFromHero: string | null;
  /** `/og?…` card used for Open Graph when there is no hero. */
  ogFallbackImagePath: string;
  /** Relative URL: resolved hero if set, otherwise the fallback `/og` card. */
  effectiveOgImagePath: string;
  /** Product site URL used to scrape `og:image` (external link, else source URL). */
  externalPageUrl: string | null;
  /** `repo_did` is the store publisher — hero can be cleared only when one exists (`canRemoveHero`). */
  isStorePublished: boolean;
  canRemoveHero: boolean;
};

/**
 * Admin-only: every verified listing with fields needed to review on-page hero vs social preview.
 */
const getAdminListingHeroReview = createServerFn({ method: "GET" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .handler(async ({ context }) => {
    const atstoreDid = await getAtstoreRepoDid();
    const t = context.schema.storeListings;
    const rows = await context.db
      .select({
        id: t.id,
        name: t.name,
        slug: t.slug,
        tagline: t.tagline,
        fullDescription: t.fullDescription,
        heroImageUrl: t.heroImageUrl,
        repoDid: t.repoDid,
        appTags: t.appTags,
        externalUrl: t.externalUrl,
        sourceUrl: t.sourceUrl,
      })
      .from(t)
      .where(listingPublicWhere(t))
      .orderBy(asc(t.name));

    return rows.map((row): AdminListingHeroReviewRow => {
      const heroImageUrl = httpsListingImageUrlOrNull(row.heroImageUrl);
      const tagline =
        sanitizeListingTagline(row.tagline) ||
        sanitizeListingTagline(row.fullDescription) ||
        "Discover a polished Bluesky tool.";
      const primaryTag = row.appTags?.[0]
        ? formatAppTagLabel(row.appTags[0])
        : null;
      const ogDescription = primaryTag
        ? `${tagline} Tag: ${primaryTag}.`
        : tagline;
      const ogTitle = `${row.name} | at-store`;
      const resolvedHero = publicMediaUrlOrNull(heroImageUrl);
      const ogFallbackImagePath = buildFallbackOgImageUrl({
        title: ogTitle,
        description: ogDescription,
      });
      const effectiveOgImagePath = resolvedHero ?? ogFallbackImagePath;
      const productSlug =
        row.slug?.trim() || buildDirectoryListingSlug({ name: row.name });
      const rawHero = row.heroImageUrl?.trim();
      const isStorePublished = row.repoDid?.trim() === atstoreDid;

      return {
        id: row.id,
        name: row.name,
        productSlug,
        heroImageUrl,
        ogShareImageFromHero: resolvedHero,
        ogFallbackImagePath,
        effectiveOgImagePath,
        externalPageUrl: getListingExternalPageUrl({
          externalUrl: row.externalUrl,
          sourceUrl: row.sourceUrl,
        }),
        isStorePublished,
        canRemoveHero: isStorePublished && Boolean(rawHero),
      };
    });
  });

const getAdminListingHeroReviewQueryOptions = queryOptions({
  queryKey: ["storeListings", "adminListingHeroReview"] as const,
  queryFn: async () => getAdminListingHeroReview(),
});

const fetchListingExternalOgImageInput = z.object({
  id: z.string().uuid(),
});

const fetchListingExternalOgImage = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(fetchListingExternalOgImageInput)
  .handler(async ({ data, context }) => {
    const t = context.schema.storeListings;
    const [row] = await context.db
      .select({
        externalUrl: t.externalUrl,
        sourceUrl: t.sourceUrl,
      })
      .from(t)
      .where(and(listingPublicWhere(t), eq(t.id, data.id)))
      .limit(1);

    if (!row) {
      throw new Error("Listing not found.");
    }

    const pageUrl = getListingExternalPageUrl({
      externalUrl: row.externalUrl,
      sourceUrl: row.sourceUrl,
    });

    if (!pageUrl) {
      return {
        ogImageUrl: null as string | null,
        pageUrl: null as string | null,
      };
    }

    const ogImageUrl = await discoverOgImageUrlFromPage(pageUrl);
    return { ogImageUrl, pageUrl };
  });

function getFetchListingExternalOgImageQueryOptions(listingId: string) {
  const id = fetchListingExternalOgImageInput.parse({ id: listingId }).id;
  return queryOptions({
    queryKey: ["storeListings", "adminExternalOg", id] as const,
    queryFn: async () => fetchListingExternalOgImage({ data: { id } }),
    staleTime: 60 * 60 * 1000,
  });
}

const applyListingHeroFromExternalOgInput = z.object({
  id: z.string().uuid(),
});

/**
 * Re-fetch og:image from the listing product URL, upload as a new hero blob on the store
 * record, and mirror the CDN URL into `hero_image_url` (same constraints as remove hero).
 */
const applyListingHeroFromExternalOg = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(applyListingHeroFromExternalOgInput)
  .handler(async ({ data, context }) => {
    const full = await getFullDirectoryListing(context, data.id);
    const atstoreRepoDid = await getAtstoreRepoDid();
    if (full.repoDid?.trim() !== atstoreRepoDid) {
      throw new Error(
        "Only listings published from the store account can set hero from site OG.",
      );
    }

    const pageUrl = getListingExternalPageUrl({
      externalUrl: full.externalUrl,
      sourceUrl: full.sourceUrl,
    });
    if (!pageUrl?.trim()) {
      throw new Error("Listing has no product URL to scrape for og:image.");
    }

    const ogUrl = await discoverOgImageUrlFromPage(pageUrl);
    if (!ogUrl) {
      throw new Error(
        "No og:image (or Twitter image) meta tag found on the product page.",
      );
    }

    const { bytes, mimeType } = await resolveUrlToImageBytes(ogUrl);
    if (!mimeType.startsWith("image/")) {
      throw new Error(`og:image resolved to non-image content: ${mimeType}`);
    }
    const maxBytes = 12_000_000;
    if (bytes.byteLength > maxBytes) {
      throw new Error(
        `og:image is too large (${bytes.byteLength} bytes); max ${maxBytes}.`,
      );
    }

    const { heroImageUrl: publishedHero } = await publishDirectoryListingDetail(
      full,
      undefined,
      {
        heroImage: {
          bytes,
          mimeType,
        },
      },
    );

    const t = context.schema.storeListings;
    await context.db
      .update(t)
      .set({
        heroImageUrl: publishedHero ?? null,
        updatedAt: new Date(),
      })
      .where(eq(t.id, data.id));

    return {
      id: data.id,
      heroImageUrl: publishedHero ?? null,
      ogSourceUrl: ogUrl,
    };
  });

const updateStoreManagedListingInput = z.object({
  listingId: z.string().uuid(),
  name: z.string().trim().min(1).max(640),
  tagline: z.string().max(2000),
  fullDescription: z.string().max(20_000),
  externalUrl: listingExternalUrlSchema,
  categorySlug: z.string().trim().min(1).max(256),
  productHandle: z.string().max(300),
  links: z
    .array(listingLinkInputSchema)
    .max(LISTING_LINK_MAX_COUNT)
    .optional()
    .default([]),
  team: listingTeamInputSchema,
  appTags: z.array(z.string()).max(64).optional().default([]),
  heroImage: z
    .object({
      mimeType: z.string().min(3).max(128),
      imageBase64: z.string().min(1),
    })
    .optional(),
  iconImage: z
    .object({
      mimeType: z.string().min(3).max(128),
      imageBase64: z.string().min(1),
    })
    .optional(),
  retainedExistingScreenshotUrls: z
    .array(z.string().min(1))
    .max(4)
    .optional()
    .default([]),
  screenshotImages: z
    .array(
      z.object({
        mimeType: z.string().min(3).max(128),
        imageBase64: z.string().min(1),
      }),
    )
    .max(4)
    .optional()
    .default([]),
});

async function assertStoreManagedListing(
  context: { db: Database; schema: typeof dbSchema },
  listingId: string,
): Promise<StoreListing> {
  const full = await getFullDirectoryListing(context, listingId);
  const atstoreDid = await getAtstoreRepoDid();
  if (full.repoDid?.trim() !== atstoreDid) {
    throw new Error(
      "This listing is not published from the store account and cannot be edited here.",
    );
  }
  return full;
}

/**
 * Admin-only bulk edit for store-PDS listings. Mirrors `updateOwnedProductListing` +
 * image/screenshot helpers but publishes via the store account and bypasses the
 * session-based ownership checks. Only works for listings whose `repo_did`
 * matches the store DID.
 */
const updateStoreManagedListing = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(updateStoreManagedListingInput)
  .handler(async ({ data, context }) => {
    const full = await assertStoreManagedListing(context, data.listingId);

    const name = data.name.trim().slice(0, 640);
    const taglineClean = sanitizeListingTagline(data.tagline);
    const descClean = sanitizeListingDescription(data.fullDescription);
    const externalUrl = data.externalUrl.trim();
    const categorySlug = normalizeEditableListingCategorySlug(
      data.categorySlug,
    );
    const productHandleInput = data.productHandle.trim();

    let productAccountHandle: string | null = null;
    let productAccountDid: string | null = full.productAccountDid ?? null;
    if (productHandleInput.length > 0) {
      productAccountHandle =
        normalizeManualProductAccountHandle(productHandleInput);
      const resolvedDid = await resolveBlueskyHandleToDid(productAccountHandle);
      if (!resolvedDid) {
        throw new Error("Could not resolve that handle to a DID.");
      }
      productAccountDid = resolvedDid;
    }

    const links = normalizeListingLinks(data.links as Array<ListingLink>);
    const team =
      data.team === undefined
        ? normalizeListingTeam(full.team)
        : await resolveListingTeamInput(data.team);
    const appTags = isEditableAppCategorySlug(categorySlug)
      ? normalizeAppTags(data.appTags ?? [])
      : [];

    let blobOverrides:
      | {
          heroImage?: { bytes: Uint8Array; mimeType: string };
          icon?: { bytes: Uint8Array; mimeType: string };
          screenshots?: Array<{ bytes: Uint8Array; mimeType: string }>;
        }
      | undefined;

    if (data.heroImage) {
      const heroMime = data.heroImage.mimeType.trim().toLowerCase();
      if (!heroMime.startsWith("image/")) {
        throw new Error("Hero image must be an image.");
      }
      const heroRaw = Buffer.from(data.heroImage.imageBase64, "base64");
      if (heroRaw.length === 0 || heroRaw.length > 12_000_000) {
        throw new Error("Hero image must be at most 12 MB.");
      }
      blobOverrides = blobOverrides ?? {};
      blobOverrides.heroImage = {
        bytes: Uint8Array.from(heroRaw),
        mimeType: heroMime,
      };
    }

    if (data.iconImage) {
      const iconMime = data.iconImage.mimeType.trim().toLowerCase();
      if (!iconMime.startsWith("image/")) {
        throw new Error("Icon image must be an image.");
      }
      const iconRaw = Buffer.from(data.iconImage.imageBase64, "base64");
      if (iconRaw.length === 0 || iconRaw.length > 2_000_000) {
        throw new Error("Icon image must be at most 2 MB.");
      }
      blobOverrides = blobOverrides ?? {};
      blobOverrides.icon = {
        bytes: Uint8Array.from(iconRaw),
        mimeType: iconMime,
      };
    }

    const retainedExistingScreenshotUrls = (
      data.retainedExistingScreenshotUrls ?? []
    )
      .map((url) => url.trim())
      .filter((url) => url.length > 0)
      .slice(0, 4);
    const newScreenshots = (data.screenshotImages ?? []).map(
      (screenshot, index) => {
        const mime = screenshot.mimeType.trim().toLowerCase();
        if (!mime.startsWith("image/")) {
          throw new Error(`Screenshot ${index + 1} must be an image.`);
        }
        const raw = Buffer.from(screenshot.imageBase64, "base64");
        if (raw.length === 0 || raw.length > 12_000_000) {
          throw new Error(`Screenshot ${index + 1} must be at most 12 MB.`);
        }
        return { bytes: Uint8Array.from(raw), mimeType: mime };
      },
    );

    const existingScreenshotUrls = full.screenshotUrls ?? [];
    const screenshotsChanged =
      newScreenshots.length > 0 ||
      retainedExistingScreenshotUrls.length !== existingScreenshotUrls.length ||
      retainedExistingScreenshotUrls.some(
        (url, index) => url !== existingScreenshotUrls[index],
      );

    if (screenshotsChanged) {
      const retainedAsBlobs =
        retainedExistingScreenshotUrls.length > 0 && newScreenshots.length > 0
          ? await Promise.all(
              retainedExistingScreenshotUrls.map(async (url, index) => {
                let resolved;
                try {
                  resolved = await resolveUrlToImageBytes(url);
                } catch {
                  throw new Error(
                    `Could not keep existing screenshot ${index + 1}; please re-upload it.`,
                  );
                }
                if (
                  !resolved.mimeType.startsWith("image/") ||
                  resolved.bytes.length === 0 ||
                  resolved.bytes.length > 12_000_000
                ) {
                  throw new Error(
                    `Existing screenshot ${index + 1} is invalid; please re-upload it.`,
                  );
                }
                return resolved;
              }),
            )
          : [];

      /**
       * When the caller uploaded new screenshots, re-pack the full ordered list (retained
       * first, new next) as blob overrides; otherwise we just trim the existing list by
       * passing through `screenshotUrls` in the patch below.
       */
      if (newScreenshots.length > 0) {
        blobOverrides = blobOverrides ?? {};
        blobOverrides.screenshots = [
          ...retainedAsBlobs,
          ...newScreenshots,
        ].slice(0, 4);
      }
    }

    /**
     * Only include keys we actually want to override. Setting a key to `undefined`
     * here still overwrites `row.<key>` via `{ ...row, ...patch }` in
     * `mergeListingRow`, which previously nuked `screenshotUrls` on text-only saves
     * and caused `row.screenshotUrls.filter(...)` to throw in
     * `buildListingDetailRecordWithBlobs`.
     */
    const slug = await resolveStoreListingSlugOnSave(context.db, {
      categorySlug,
      name,
      sourceUrl: externalUrl,
      currentSlug: full.slug,
      listingId: full.id,
    });

    const patch: Partial<StoreListing> = {
      name,
      slug,
      tagline: taglineClean,
      fullDescription: descClean,
      externalUrl,
      categorySlugs: [categorySlug],
      links,
      team,
      appTags,
    };
    if (productAccountDid) {
      patch.productAccountDid = productAccountDid;
    }
    if (screenshotsChanged && newScreenshots.length === 0) {
      patch.screenshotUrls = retainedExistingScreenshotUrls;
    }

    const { uri } = await publishDirectoryListingDetail(
      full,
      patch,
      blobOverrides,
    );

    const now = new Date();
    const t = context.schema.storeListings;
    await context.db
      .update(t)
      .set({
        name,
        slug,
        tagline: taglineClean,
        fullDescription: descClean,
        externalUrl,
        categorySlugs: [categorySlug],
        productAccountDid,
        productAccountHandle,
        atUri: uri,
        links,
        team,
        appTags,
        updatedAt: now,
      })
      .where(eq(t.id, full.id));

    if ((full.productAccountDid ?? null) !== (productAccountDid ?? null)) {
      await pruneReplacedProductAccountMentionsSafely(context.db, full.id);
    }
    await refreshListingPageSnapshot(context.db, full.id);

    return { slug };
  });

const createStoreManagedListingInput = z.object({
  name: z.string().trim().min(1).max(640),
  tagline: z.string().max(2000),
  fullDescription: z.string().max(20_000),
  externalUrl: listingExternalUrlSchema,
  categorySlug: z.string().trim().min(1).max(256),
  productHandle: z.string().max(300),
  links: z
    .array(listingLinkInputSchema)
    .max(LISTING_LINK_MAX_COUNT)
    .optional()
    .default([]),
  team: listingTeamInputSchema,
  appTags: z.array(z.string()).max(64).optional().default([]),
  heroImage: z
    .object({
      mimeType: z.string().min(3).max(128),
      imageBase64: z.string().min(1),
    })
    .optional(),
  iconImage: z
    .object({
      mimeType: z.string().min(3).max(128),
      imageBase64: z.string().min(1),
    })
    .optional(),
  screenshotImages: z
    .array(
      z.object({
        mimeType: z.string().min(3).max(128),
        imageBase64: z.string().min(1),
      }),
    )
    .max(4)
    .optional()
    .default([]),
});

/**
 * Admin-only: create a brand-new `fyi.atstore.listing.detail` record on the
 * store PDS. The row in Postgres is created by Tap ingest when the record
 * lands; this server fn only publishes to the PDS and returns the slug/uri.
 */
const createStoreManagedListing = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(createStoreManagedListingInput)
  .handler(async ({ data, context }) => {
    const { client, repoDid } = await createAtstorePublishClient();

    const name = data.name.trim().slice(0, 640);
    const taglineClean = sanitizeListingTagline(data.tagline);
    const descClean = sanitizeListingDescription(data.fullDescription);
    const externalUrl = data.externalUrl.trim();
    const categorySlug = normalizeEditableListingCategorySlug(
      data.categorySlug,
    );
    const slug = await allocateUniqueStoreListingSlug(context.db, {
      categorySlug,
      name,
      sourceUrl: externalUrl,
    });
    const productHandleInput = data.productHandle.trim();

    let productAccountHandle: string | null = null;
    let productAccountDid: string | null = null;
    if (productHandleInput.length > 0) {
      productAccountHandle =
        normalizeManualProductAccountHandle(productHandleInput);
      const resolvedDid = await resolveBlueskyHandleToDid(productAccountHandle);
      if (!resolvedDid) {
        throw new Error("Could not resolve that handle to a DID.");
      }
      productAccountDid = resolvedDid;
    }

    const now = new Date();
    const links = normalizeListingLinks(data.links as Array<ListingLink>);
    const team = await resolveListingTeamInput(data.team ?? []);
    const appTags = isEditableAppCategorySlug(categorySlug)
      ? normalizeAppTags(data.appTags ?? [])
      : [];
    const draftRow: StoreListing = {
      id: crypto.randomUUID(),
      sourceUrl: externalUrl,
      name,
      slug,
      externalUrl,
      iconUrl: null,
      screenshotUrls: [],
      tagline: taglineClean,
      fullDescription: descClean,
      categorySlugs: [categorySlug],
      appTags,
      links,
      team,
      atUri: null,
      repoDid,
      rkey: null,
      heroImageUrl: null,
      verificationStatus: "unverified",
      sourceAccountDid: repoDid,
      claimedByDid: null,
      claimedAt: null,
      productAccountDid,
      productAccountHandle,
      productAccountHandleIgnoredAt: null,
      migratedFromAtUri: null,
      claimPendingForDid: null,
      priorAtUris: [],
      transferOfferedToDid: null,
      transferOfferedToHandle: null,
      transferOfferedAt: null,
      listingType: "app",
      gameDefineAtUri: null,
      gameDefinePriorAtUris: [],
      gameDetails: null,
      communityAtUri: null,
      communityRemovedAt: null,
      sourceUpdatedAt: null,
      reviewCount: 0,
      averageRating: null,
      favoriteCount: 0,
      mentionCount24h: 0,
      mentionCount7d: 0,
      trendingScore: null,
      trendingUpdatedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    let blobOverrides:
      | {
          heroImage?: { bytes: Uint8Array; mimeType: string };
          icon?: { bytes: Uint8Array; mimeType: string };
          screenshots?: Array<{ bytes: Uint8Array; mimeType: string }>;
        }
      | undefined;

    if (data.heroImage) {
      const heroMime = data.heroImage.mimeType.trim().toLowerCase();
      if (!heroMime.startsWith("image/")) {
        throw new Error("Hero image must be an image.");
      }
      const heroRaw = Buffer.from(data.heroImage.imageBase64, "base64");
      if (heroRaw.length === 0 || heroRaw.length > 12_000_000) {
        throw new Error("Hero image must be at most 12 MB.");
      }
      blobOverrides = blobOverrides ?? {};
      blobOverrides.heroImage = {
        bytes: Uint8Array.from(heroRaw),
        mimeType: heroMime,
      };
    }

    if (data.iconImage) {
      const iconMime = data.iconImage.mimeType.trim().toLowerCase();
      if (!iconMime.startsWith("image/")) {
        throw new Error("Icon image must be an image.");
      }
      const iconRaw = Buffer.from(data.iconImage.imageBase64, "base64");
      if (iconRaw.length === 0 || iconRaw.length > 2_000_000) {
        throw new Error("Icon image must be at most 2 MB.");
      }
      blobOverrides = blobOverrides ?? {};
      blobOverrides.icon = {
        bytes: Uint8Array.from(iconRaw),
        mimeType: iconMime,
      };
    }

    if (data.screenshotImages && data.screenshotImages.length > 0) {
      blobOverrides = blobOverrides ?? {};
      blobOverrides.screenshots = data.screenshotImages.map(
        (screenshot, index) => {
          const mime = screenshot.mimeType.trim().toLowerCase();
          if (!mime.startsWith("image/")) {
            throw new Error(`Screenshot ${index + 1} must be an image.`);
          }
          const raw = Buffer.from(screenshot.imageBase64, "base64");
          if (raw.length === 0 || raw.length > 12_000_000) {
            throw new Error(`Screenshot ${index + 1} must be at most 12 MB.`);
          }
          return { bytes: Uint8Array.from(raw), mimeType: mime };
        },
      );
    }

    const { record } = await buildListingDetailRecordWithBlobs(
      client,
      draftRow,
      await prepareListingImages(blobOverrides),
    );
    const createdAt = now.toISOString();
    record.createdAt = createdAt;
    record.updatedAt = createdAt;

    const { uri } = await createListingRecords(
      client,
      repoDid,
      record,
      communityAppRecordsEnabled() ? "app.entry" : null,
    );
    return { uri, slug };
  });

/** Server-only helpers shared with AT Store XRPC handlers. */
async function loadDirectoryListingReviewsForContext(
  context: ListingDbContext,
  listingId: string,
  limit?: number,
): Promise<Array<DirectoryListingReview>> {
  if (!isUuid(listingId)) {
    return [];
  }

  const table = context.schema.storeListings;
  const [listing] = await context.db
    .select({
      id: table.id,
      repoDid: table.repoDid,
      productAccountDid: table.productAccountDid,
    })
    .from(table)
    .where(listingPublicWhere(table, eq(table.id, listingId)))
    .limit(1);

  if (!listing) {
    return [];
  }

  const rev = context.schema.storeListingReviews;
  const reviewsQuery = context.db
    .select({
      id: rev.id,
      authorDid: rev.authorDid,
      rating: rev.rating,
      text: rev.text,
      reviewCreatedAt: rev.reviewCreatedAt,
      authorDisplayName: rev.authorDisplayName,
      authorAvatarUrl: rev.authorAvatarUrl,
      replyCount: rev.replyCount,
    })
    .from(rev)
    .where(and(eq(rev.storeListingId, listing.id), isNull(rev.hiddenAt)))
    .orderBy(desc(rev.reviewCreatedAt));

  const rows =
    limit == null ? await reviewsQuery : await reviewsQuery.limit(limit);

  const profilesByDid = await fetchBlueskyPublicProfilesBatch(
    rows.map((row) => row.authorDid),
  );

  return rows.map((row) => {
    const profile = profilesByDid.get(row.authorDid) ?? null;
    const handle =
      profile?.handle?.trim() && profile.handle.trim().length > 0
        ? profile.handle.trim()
        : null;
    const displayName =
      row.authorDisplayName?.trim() ||
      profile?.displayName?.trim() ||
      profile?.handle ||
      null;
    const avatarUrl = row.authorAvatarUrl?.trim() || profile?.avatarUrl || null;

    const replyCount = Number(row.replyCount ?? 0);
    return {
      id: row.id,
      authorDid: row.authorDid,
      rating: row.rating,
      text: row.text,
      reviewCreatedAt: row.reviewCreatedAt.toISOString(),
      authorDisplayName: displayName,
      authorHandle: handle,
      authorAvatarUrl: avatarUrl,
      replyCount,
      canReply: viewerMayReplyOnListingReview({
        viewerDid: undefined,
        reviewAuthorDid: row.authorDid,
        listingRepoDid: listing.repoDid,
        listingProductAccountDid: listing.productAccountDid,
      }),
    };
  });
}

async function loadDirectoryListingProductUpdatesForContext(
  context: ListingDbContext,
  listingId: string,
): Promise<DirectoryListingProductUpdatesPayload> {
  const empty: DirectoryListingProductUpdatesPayload = {
    updates: [],
    publicationBaseUrl: null,
  };

  if (!isUuid(listingId)) {
    return empty;
  }

  const table = context.schema.storeListings;
  const [listing] = await context.db
    .select({ id: table.id, productAccountDid: table.productAccountDid })
    .from(table)
    .where(listingPublicWhere(table, eq(table.id, listingId)))
    .limit(1);

  if (!listing) {
    return empty;
  }

  const productDid = listing.productAccountDid?.trim();
  if (!productDid?.startsWith("did:")) {
    return empty;
  }

  const docs = context.schema.productSiteDocuments;
  const pubs = context.schema.productSitePublications;

  const publicationRows = await context.db
    .select({
      atUri: pubs.atUri,
      baseUrl: pubs.baseUrl,
    })
    .from(pubs)
    .where(eq(pubs.repoDid, productDid));

  const pubByAtUri = new Map(
    publicationRows.map((r) => [r.atUri, r.baseUrl] as const),
  );
  const fallbackBase =
    publicationRows.length === 1 ? publicationRows[0].baseUrl : null;

  const docRows = await context.db
    .select({
      id: docs.id,
      atUri: docs.atUri,
      title: docs.title,
      description: docs.description,
      path: docs.path,
      documentPublishedAt: docs.documentPublishedAt,
      publicationAtUri: docs.publicationAtUri,
      coverImageUrl: docs.coverImageUrl,
    })
    .from(docs)
    .where(eq(docs.repoDid, productDid))
    .orderBy(desc(docs.documentPublishedAt))
    .limit(PRODUCT_SITE_UPDATES_LIMIT);

  const out: Array<DirectoryListingProductUpdate> = [];
  let publicationBaseUrl: string | null = null;
  for (const row of docRows) {
    let baseUrl: string | null = null;
    const pAt = row.publicationAtUri?.trim();
    if (pAt && pubByAtUri.has(pAt)) {
      baseUrl = pubByAtUri.get(pAt) ?? null;
    } else if (fallbackBase) {
      baseUrl = fallbackBase;
    } else if (publicationRows.length > 0) {
      baseUrl = publicationRows[0].baseUrl;
    }
    if (publicationBaseUrl === null && baseUrl?.trim()) {
      publicationBaseUrl = baseUrl.trim().replace(/\/+$/, "");
    }
    const canonicalPostUrl =
      baseUrl != null && baseUrl.length > 0
        ? canonicalStandardSitePostUrl(baseUrl, row.path)
        : null;

    out.push({
      id: row.id,
      atUri: row.atUri,
      title: row.title,
      description: row.description,
      path: row.path,
      publishedAt: row.documentPublishedAt.toISOString(),
      canonicalPostUrl,
      coverImageUrl: httpsListingImageUrlOrNull(row.coverImageUrl),
    });
  }

  return { updates: out, publicationBaseUrl };
}

async function loadDirectoryListingMentionsForContext(
  context: ListingDbContext,
  listingId: string,
  limit: number,
): Promise<DirectoryListingMentionsResult> {
  if (!isUuid(listingId)) {
    return { mentions: [], total: 0 };
  }

  const table = context.schema.storeListings;
  const [listing] = await context.db
    .select({ id: table.id, categorySlugs: table.categorySlugs })
    .from(table)
    .where(listingPublicWhere(table, eq(table.id, listingId)))
    .limit(1);

  if (!listing) {
    return { mentions: [], total: 0 };
  }

  const omitUrl = shouldOmitUrlMentionsForBlueskyPlatformListing(
    listing.categorySlugs,
  );
  const m = context.schema.storeListingMentions;
  const mentionWhere = (
    omitUrl
      ? and(eq(m.storeListingId, listing.id), ne(m.matchType, "url"))
      : eq(m.storeListingId, listing.id)
  ) as SQL;

  const [{ total: mentionCount }] = await context.db
    .select({ total: count() })
    .from(m)
    .where(mentionWhere);
  const total = Number(mentionCount ?? 0);

  const rows = await context.db
    .select({
      id: m.id,
      postUri: m.postUri,
      authorDid: m.authorDid,
      authorHandle: m.authorHandle,
      postText: m.postText,
      postCreatedAt: m.postCreatedAt,
      matchType: m.matchType,
      matchConfidence: m.matchConfidence,
      matchEvidence: m.matchEvidence,
    })
    .from(m)
    .where(mentionWhere)
    .orderBy(desc(m.postCreatedAt))
    .limit(limit);

  const postDataByPostUri = await fetchBlueskyPostEmbedsByUri(
    rows.map((row) => row.postUri),
  );

  const profileByDid = new Map<
    string,
    Awaited<ReturnType<typeof fetchBlueskyPublicProfileFields>>
  >();

  async function profileForDid(
    did: string,
  ): Promise<Awaited<ReturnType<typeof fetchBlueskyPublicProfileFields>>> {
    if (profileByDid.has(did)) return profileByDid.get(did) ?? null;
    const p = await fetchBlueskyPublicProfileFields(did);
    profileByDid.set(did, p);
    return p;
  }

  const enriched: Array<DirectoryListingMention> = await Promise.all(
    rows.map(async (row) => {
      const profile = await profileForDid(row.authorDid);
      const handle =
        row.authorHandle?.trim() || profile?.handle?.trim() || null;
      const authorDisplayName = profile?.displayName?.trim() || null;
      const authorAvatarUrl = profile?.avatarUrl ?? null;

      return {
        id: row.id,
        postUri: row.postUri,
        bskyPostUrl: bskyAppPostUrlFromAtUri(row.postUri),
        authorDid: row.authorDid,
        authorHandle: handle,
        authorDisplayName,
        authorAvatarUrl,
        postText: postDataByPostUri.get(row.postUri)?.text ?? row.postText,
        postFacets: postDataByPostUri.get(row.postUri)?.facets ?? null,
        postCreatedAt: row.postCreatedAt.toISOString(),
        matchType: row.matchType,
        matchConfidence: row.matchConfidence,
        matchEvidence:
          row.matchEvidence &&
          typeof row.matchEvidence === "object" &&
          !Array.isArray(row.matchEvidence)
            ? (row.matchEvidence as Record<string, {}>)
            : null,
        postEmbed: postDataByPostUri.get(row.postUri)?.embed ?? null,
      };
    }),
  );

  return { mentions: enriched, total };
}

async function loadRelatedDirectoryListingsForContext(
  context: ListingDbContext,
  listingId: string,
  limit: number,
): Promise<Array<DirectoryListingCard>> {
  if (!isUuid(listingId)) {
    return [];
  }

  const table = context.schema.storeListings;
  const listingSelect = getListingSelect(table);

  const [currentRow, candidateRows] = await Promise.all([
    context.db
      .select({
        id: table.id,
        appTags: table.appTags,
        categorySlugs: table.categorySlugs,
      })
      .from(table)
      .where(listingPublicWhere(table, eq(table.id, listingId)))
      .limit(1)
      .then((rows) => rows[0] ?? null),
    context.db
      .select({
        ...listingSelect,
        updatedAt: table.updatedAt,
        createdAt: table.createdAt,
      })
      .from(table)
      .where(listingPublicWhere(table, ne(table.id, listingId)))
      .orderBy(...orderByPopularListingSort(table))
      .limit(128),
  ]);

  if (!currentRow) {
    return [];
  }

  const currentTags = new Set(normalizeAppTags(currentRow.appTags ?? []));
  if (currentTags.size === 0) {
    return [];
  }

  return candidateRows
    .map((row) => {
      const tags = normalizeAppTags(row.appTags ?? []);
      let overlapCount = 0;

      for (const tag of tags) {
        if (currentTags.has(tag)) {
          overlapCount += 1;
        }
      }

      if (overlapCount === 0) {
        return null;
      }

      return {
        card: toListingCard(row),
        overlapCount,
        sameCategory: categorySlugsOverlap(
          row.categorySlugs,
          currentRow.categorySlugs,
        ),
        updatedAt: row.updatedAt,
        createdAt: row.createdAt,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .toSorted((left, right) => {
      if (right.overlapCount !== left.overlapCount) {
        return right.overlapCount - left.overlapCount;
      }

      if (left.sameCategory !== right.sameCategory) {
        return left.sameCategory ? -1 : 1;
      }

      const updatedDelta = right.updatedAt.getTime() - left.updatedAt.getTime();
      if (updatedDelta !== 0) {
        return updatedDelta;
      }

      const createdDelta = right.createdAt.getTime() - left.createdAt.getTime();
      if (createdDelta !== 0) {
        return createdDelta;
      }

      return left.card.name.localeCompare(right.card.name);
    })
    .slice(0, limit)
    .map((item) => item.card);
}

async function loadRelatedListingsInCategoryForContext(
  context: ListingDbContext,
  listingId: string,
  limit: number,
): Promise<Array<DirectoryListingCard>> {
  const table = context.schema.storeListings;
  const [current] = await context.db
    .select({
      id: table.id,
      categorySlugs: table.categorySlugs,
    })
    .from(table)
    .where(listingPublicWhere(table, eq(table.id, listingId)))
    .limit(1);

  if (!current) {
    return [];
  }

  const categoryId = primaryCategorySlug(current.categorySlugs ?? []);
  if (!categoryId) {
    return [];
  }

  const slugRows = await context.db
    .select({ categorySlugs: table.categorySlugs })
    .from(table)
    .where(listingPublicWhere(table));

  const tree = buildDirectoryCategoryTree(
    slugRows.flatMap((row) => row.categorySlugs ?? []),
  );
  const descendantIds = getDirectoryCategoryDescendantIds(tree, categoryId);
  if (descendantIds.length === 0) {
    return [];
  }

  const rows = await context.db
    .select(getListingSelect(table))
    .from(table)
    .where(
      listingPublicWhere(
        table,
        and(
          ne(table.id, listingId),
          arrayOverlaps(table.categorySlugs, descendantIds),
        ),
      ),
    )
    .orderBy(...orderByPopularListingSort(table))
    .limit(limit);

  return rows.map((row) => toListingCard(row));
}

async function loadRelatedAppsBySharedLexiconKeysForContext(
  context: ListingDbContext,
  listingId: string,
  limit: number,
): Promise<RelatedAppsByOAuthLexiconPayload> {
  const listTable = context.schema.storeListings;
  const probeTable = context.schema.storeListingOAuthProbes;

  const keys = await loadCrossAppMatchingOAuthLexiconKeysForListing(
    context,
    listingId,
  );

  if (keys == null) {
    return { listings: [] };
  }

  const candidateRows = await context.db
    .select(getListingSelect(listTable))
    .from(listTable)
    .innerJoin(probeTable, eq(probeTable.storeListingId, listTable.id))
    .where(
      and(
        listingPublicWhere(listTable),
        sqlCategorySlugsMatchesLike(listTable.categorySlugs, "apps/%"),
        ne(listTable.id, listingId),
        sql`cardinality(${probeTable.oauthLexiconKeys}) > 0`,
        arrayOverlaps(probeTable.oauthLexiconKeys, keys),
      ),
    )
    .orderBy(...orderByPopularListingSort(listTable))
    .limit(limit);

  return {
    listings: candidateRows.map((row) => toListingCard(row)),
  };
}

async function loadDirectoryCategoryTreeForContext(
  context: ListingDbContext,
): Promise<Array<DirectoryCategoryTreeNode>> {
  const table = context.schema.storeListings;
  const rows = await context.db
    .select({
      categorySlugs: table.categorySlugs,
    })
    .from(table)
    .where(listingPublicWhere(table));

  return buildDirectoryCategoryTree(
    rows.flatMap((row) => row.categorySlugs ?? []),
  );
}

/** Resolve each team member's Bluesky profile (one batched call) for the page snapshot. */
async function loadListingTeamProfiles(
  raw: ReadonlyArray<ListingTeamMember> | null,
): Promise<Array<SnapshotTeamMember>> {
  const team = normalizeListingTeam(raw);
  if (team.length === 0) return [];
  const profiles = await fetchBlueskyPublicProfilesBatch(
    team.map((member) => member.did),
  );
  return team.map((member) => {
    const profile = profiles.get(member.did) ?? null;
    return {
      did: member.did,
      role: member.role ?? null,
      handle: profile?.handle ?? null,
      displayName: profile?.displayName ?? null,
      avatarUrl: profile?.avatarUrl ?? null,
    };
  });
}

/**
 * Rebuild the precomputed product-page JSON for one listing. Safe to call from
 * Tap ingest, Jetstream, OAuth probe jobs, or lazy on first page view.
 */
export async function refreshListingPageSnapshot(
  db: Database,
  listingId: string,
): Promise<void> {
  if (!isUuid(listingId)) {
    return;
  }

  const ctx = listingDbContext(db);
  const enrichment = await loadDirectoryListingDetailEnrichmentForContext(
    ctx,
    listingId,
  );
  if (!enrichment) {
    await db
      .delete(dbSchema.storeListingPageSnapshots)
      .where(eq(dbSchema.storeListingPageSnapshots.storeListingId, listingId));
    return;
  }

  const [row] = await db
    .select({
      categorySlugs: dbSchema.storeListings.categorySlugs,
      team: dbSchema.storeListings.team,
      externalUrl: dbSchema.storeListings.externalUrl,
    })
    .from(dbSchema.storeListings)
    .where(eq(dbSchema.storeListings.id, listingId))
    .limit(1);

  const [
    reviewPreview,
    mentionsResult,
    productUpdatesPayload,
    relatedByTag,
    relatedInCategory,
    relatedByLexicon,
    categoryTree,
    team,
    webApp,
  ] = await Promise.all([
    loadDirectoryListingReviewsForContext(
      ctx,
      listingId,
      PRODUCT_REVIEW_PREVIEW_COUNT,
    ),
    loadDirectoryListingMentionsForContext(
      ctx,
      listingId,
      MENTION_SNAPSHOT_PREVIEW_LIMIT,
    ),
    loadDirectoryListingProductUpdatesForContext(ctx, listingId),
    loadRelatedDirectoryListingsForContext(
      ctx,
      listingId,
      RELATED_BY_TAG_SNAPSHOT_LIMIT,
    ),
    loadRelatedListingsInCategoryForContext(
      ctx,
      listingId,
      RELATED_IN_CATEGORY_SNAPSHOT_LIMIT,
    ),
    loadRelatedAppsBySharedLexiconKeysForContext(
      ctx,
      listingId,
      RELATED_BY_LEXICON_SNAPSHOT_LIMIT,
    ),
    loadDirectoryCategoryTreeForContext(ctx),
    loadListingTeamProfiles(row?.team ?? null),
    loadListingWebApp(db, listingId, row?.externalUrl ?? null),
  ]);

  const ecosystemRootId = getAppEcosystemRootCategoryId(
    row?.categorySlugs ?? [],
  );
  const ecosystemNode = ecosystemRootId
    ? findDirectoryCategoryNode(categoryTree, ecosystemRootId)
    : null;

  const payload = serializeForJsonColumn({
    version: LISTING_PAGE_SNAPSHOT_VERSION,
    isStoreManaged: enrichment.isStoreManaged,
    germDmHref: enrichment.germDmHref,
    oauthProbe: enrichment.oauthProbe,
    fundingDetail: enrichment.fundingDetail,
    reviewPreview,
    mentions: mentionsResult.mentions,
    mentionTotal: mentionsResult.total,
    productUpdates: productUpdatesPayload.updates,
    productUpdatesPublicationUrl: productUpdatesPayload.publicationBaseUrl,
    relatedByTag,
    relatedInCategory,
    relatedByLexicon: relatedByLexicon.listings,
    ecosystemChildren: ecosystemNode?.children ?? null,
    team,
    webApp,
  } satisfies StoreListingPageSnapshotPayload);

  const now = new Date();
  await db
    .insert(dbSchema.storeListingPageSnapshots)
    .values({
      storeListingId: listingId,
      payload,
      payloadVersion: LISTING_PAGE_SNAPSHOT_VERSION,
      refreshedAt: now,
    })
    .onConflictDoUpdate({
      target: dbSchema.storeListingPageSnapshots.storeListingId,
      set: {
        payload,
        payloadVersion: LISTING_PAGE_SNAPSHOT_VERSION,
        refreshedAt: now,
      },
    });
}

export const directoryListingXrpcHelpers = {
  getCachedBrowseListings,
  listingPublicWhere,
  listingXrpcPublicWhere,
  getListingSelect,
  orderByPopularListingSort,
  toListingCard,
  toListingCardXrpc,
  computeIsStoreManaged,
  viewerMayReplyOnListingReview,
  normalizeListingLinks,
  normalizeListingTeam,
} as const;

export const directoryListingApi = {
  getHomePageData,
  getHomePageQueryOptions,
  getDirectoryCategories,
  getDirectoryCategoriesQueryOptions,
  getDirectoryCategoryTree,
  getDirectoryCategoryTreeQueryOptions,
  getDirectoryCategoryPage,
  getDirectoryCategoryPageQueryOptions,
  getAppsByTag,
  getAppsByTagQueryOptions,
  getGamesDirectoryQueryOptions,
  getAllDirectoryListingAppTags,
  getAllDirectoryListingAppTagsQueryOptions,
  getAppsOAuthLexiconSummaries,
  getAppsOAuthLexiconSummariesQueryOptions,
  getAppsByLexiconPage,
  getAppsByLexiconPageQueryOptions,
  getLexiconRecordMainDescriptionForNsidQueryOptions,
  getAppsByLexiconClusterPage,
  getAppsByLexiconClusterPageQueryOptions,
  getRelatedAppsBySharedLexiconKeys,
  getRelatedAppsBySharedLexiconKeysQueryOptions,
  getLexiconCompatibleAppsPage,
  getLexiconCompatibleAppsPageQueryOptions,
  getBrowsePageQueryOptions,
  getStoreStats,
  getDirectoryListingDetail,
  getDirectoryListingDetailQueryOptions,
  getDirectoryListingDetailBySlug,
  getDirectoryListingDetailBySlugQueryOptions,
  getDirectoryListingDetailEnrichment,
  getDirectoryListingDetailEnrichmentQueryOptions,
  getProductPageBySlug,
  getProductPageById,
  getProductPageBySlugQueryOptions,
  getProductPageByIdQueryOptions,
  refreshListingPageSnapshot,
  getDirectoryListingDetailForOwnerEdit,
  getDirectoryListingDetailForOwnerEditQueryOptions,
  getDirectoryListingReviews,
  getDirectoryListingReviewsQueryOptions,
  getDirectoryListingProductUpdates,
  getDirectoryListingProductUpdatesQueryOptions,
  getDirectoryListingReviewReplies,
  getDirectoryListingReviewRepliesQueryOptions,
  getDirectoryListingMentions,
  getDirectoryListingMentionsQueryOptions,
  getUserProfileReviewsPageData,
  getUserProfileReviewsPageDataQueryOptions,
  getProfileFavoriteListings,
  getProfileFavoriteListingsQueryOptions,
  getDirectoryListingFavoriteStatus,
  getDirectoryListingFavoriteStatusQueryOptions,
  favoriteDirectoryListing,
  unfavoriteDirectoryListing,
  createDirectoryListingReview,
  updateDirectoryListingReview,
  deleteDirectoryListingReview,
  createDirectoryListingReviewReply,
  updateDirectoryListingReviewReply,
  deleteDirectoryListingReviewReply,
  getRelatedDirectoryListings,
  getRelatedDirectoryListingsQueryOptions,
  getRelatedListingsInCategory,
  getRelatedListingsInCategoryQueryOptions,
  listDirectoryListings,
  getListDirectoryListingsQueryOptions,
  getDirectoryListingCategoryAssignments,
  getDirectoryListingCategoryAssignmentsQueryOptions,
  getDirectoryListingAppTagAssignments,
  getDirectoryListingAppTagAssignmentsQueryOptions,
  updateDirectoryListingAppTags,
  updateDirectoryListingCategoryAssignment,
  deleteDirectoryListing,
  removeStoreManagedListingHero,
  deleteStoreManagedListing,
  deleteOwnedProductListing,
  regenerateDirectoryListingTagline,
  regenerateDirectoryListingDescription,
  getNextProductAccountCandidate,
  getNextProductAccountCandidateQueryOptions,
  getPendingProductAccountCandidates,
  getPendingProductAccountCandidatesQueryOptions,
  getListingsMissingProductAccountHandle,
  getListingsMissingProductAccountHandleQueryOptions,
  setProductAccountHandleDev,
  ignoreMissingProductAccountHandleDev,
  unignoreMissingProductAccountHandleDev,
  rescanListingOAuthProbeDev,
  applyProductAccountCandidatesBatch,
  confirmProductAccountCandidate,
  rejectProductAccountCandidate,
  getProductClaimEligibility,
  getProductClaimEligibilityQueryOptions,
  submitProductListingClaim,
  getUserProductListingClaimRequests,
  getUserProductListingClaimRequestsQueryOptions,
  getProductListingEditAccessQueryOptions,
  createOwnedProductListing,
  updateOwnedProductListing,
  updateOwnedProductListingImage,
  removeOwnedProductListingHeroImage,
  updateOwnedProductListingScreenshots,
  claimProductListingToPds,
  offerProductListingTransfer,
  cancelProductListingTransfer,
  getProfileOwnedProductListings,
  getProfileOwnedProductListingsQueryOptions,
  getMyProductListings,
  getMyProductListingsQueryOptions,
  restoreCommunityRecords,
  getStoreManagedListings,
  getStoreManagedListingsQueryOptions,
  getAdminListingHeroReview,
  getAdminListingHeroReviewQueryOptions,
  fetchListingExternalOgImage,
  getFetchListingExternalOgImageQueryOptions,
  applyListingHeroFromExternalOg,
  updateStoreManagedListing,
  createStoreManagedListing,
};
