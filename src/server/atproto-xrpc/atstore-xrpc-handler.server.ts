import type { DirectoryListingCardXrpc } from "#/integrations/tanstack-query/api-directory-listings.functions";
import type {
  ListingLink,
  ListingTeamMember,
} from "#/lib/atproto/listing-record";
import type { ProductNotification } from "#/lib/notifications/product-notifications";

import { db } from "#/db/index.server";
import * as schema from "#/db/schema";
import { directoryListingXrpcHelpers } from "#/integrations/tanstack-query/api-directory-listings.functions";
import { parseAtUriParts } from "#/lib/atproto/at-uri";
import { storeListingMatchesSubject } from "#/lib/atproto/listing-subject";
import {
  ATSTORE_AUTHENTICATED_XRPC_METHODS,
  ATSTORE_XRPC_METHOD,
  COMMUNITY_APP_NSID,
  GAMES_NSID,
  NSID,
} from "#/lib/atproto/nsids";
import { fetchBlueskyPublicProfileFields } from "#/lib/bluesky-public-profile";
import {
  filterAndSortBrowseListings,
  joinList,
  validateBrowseSearch,
} from "#/lib/browse-listings";
import { getDirectoryListingHref } from "#/lib/directory-listing-slugs";
import {
  decodeNotificationCursor,
  encodeNotificationCursor,
  getNotificationsSeenAt,
  isNotificationRead,
  loadProductNotifications,
  setNotificationsSeenAt,
} from "#/lib/notifications/product-notifications";
import { getAtprotoSessionForRequest } from "#/middleware/auth";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import {
  ATSTORE_SERVICE_ID,
  ServiceAuthError,
  bearerTokenFromRequest,
  getAtstoreServiceDid,
  getAtstoreServiceEndpoint,
  verifyServiceJwt,
} from "./service-auth.server";

const LEGACY_DETAIL_SQL = {
  rawCategoryHint: sql<string | null>`null::text`.as("rawCategoryHint"),
  scope: sql<string | null>`null::text`.as("scope"),
  productType: sql<string | null>`null::text`.as("productType"),
  domain: sql<string | null>`null::text`.as("domain"),
  vertical: sql<string | null>`null::text`.as("vertical"),
  classificationReason: sql<string | null>`null::text`.as(
    "classificationReason",
  ),
};

const corsJsonHeaders: HeadersInit = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
};

function xrpcJson(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsJsonHeaders,
  });
}

function xrpcErr(status: number, error: string, message?: string) {
  return xrpcJson({ error, message: message ?? error }, status);
}

function encodeOffsetCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), "utf8").toString(
    "base64url",
  );
}

function decodeOffsetCursor(cursor: string | null): number | undefined {
  if (!cursor?.trim()) {
    return undefined;
  }
  try {
    const raw = Buffer.from(cursor.trim(), "base64url").toString("utf8");
    const parsed = JSON.parse(raw) as { o?: unknown };
    if (
      typeof parsed.o !== "number" ||
      !Number.isFinite(parsed.o) ||
      parsed.o < 0
    ) {
      return undefined;
    }
    return Math.floor(parsed.o);
  } catch {
    return undefined;
  }
}

function listingDetailUriOrNull(uriRaw: string): string | null {
  const trimmed = uriRaw.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const { collection } = parseAtUriParts(trimmed);
    return collection === NSID.listingDetail ||
      collection === GAMES_NSID.define ||
      collection === COMMUNITY_APP_NSID.entry ||
      collection === COMMUNITY_APP_NSID.profile
      ? trimmed
      : null;
  } catch {
    return null;
  }
}

function listingCardXrpcJson(card: DirectoryListingCardXrpc) {
  return {
    ...card,
    rating:
      card.rating == null || Number.isNaN(Number(card.rating))
        ? null
        : String(card.rating),
  };
}

function normalizeExternalUrlCandidates(raw: string): Array<string> {
  const t = raw.trim();
  if (!t) {
    return [];
  }
  const noTrail = t.replace(/\/+$/, "");
  if (noTrail === t) {
    return [t];
  }
  return [t, noTrail];
}

async function handleDescribe() {
  const methods = (
    Object.values(ATSTORE_XRPC_METHOD) as Array<string>
  ).toSorted((a, b) => a.localeCompare(b));
  const serviceDid = getAtstoreServiceDid();
  return xrpcJson({
    service: "at-store-directory",
    ...(serviceDid
      ? { did: serviceDid, serviceId: `#${ATSTORE_SERVICE_ID}` }
      : {}),
    publicReads: true,
    reviewsWrittenOnAuthorRepo: true,
    defaultListingLimit: 24,
    maxListingLimit: 100,
    maxReviewLimit: 100,
    maxNotificationLimit: 100,
    methods,
    authenticatedMethods: ATSTORE_AUTHENTICATED_XRPC_METHODS.toSorted((a, b) =>
      a.localeCompare(b),
    ),
  });
}

/** Repeated XRPC array params (`?tag=a&tag=b`), also accepting comma-joined values. */
function getListParam(url: URL, name: string): string | undefined {
  return joinList(
    url.searchParams
      .getAll(name)
      .flatMap((value) => value.split(","))
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

/**
 * Filters and sorts with the same logic as `/apps` (over the cached catalog), then loads full
 * card rows for just the requested page.
 */
async function handleSearchListings(url: URL) {
  const limitParam = Number(url.searchParams.get("limit") ?? "24");
  const limit = Number.isFinite(limitParam)
    ? Math.min(100, Math.max(1, Math.floor(limitParam)))
    : 24;
  const cursorParam = url.searchParams.get("cursor");
  const offset = decodeOffsetCursor(cursorParam);
  if (cursorParam?.trim() && offset === undefined) {
    return xrpcErr(400, "InvalidCursor");
  }
  const start = offset ?? 0;

  const search = validateBrowseSearch({
    q: url.searchParams.get("q") ?? undefined,
    sort: url.searchParams.get("sort") ?? undefined,
    tag: getListParam(url, "tag"),
    in: getListParam(url, "category"),
    data: getListParam(url, "data"),
    rating: url.searchParams.get("minRating") ?? undefined,
    has: getListParam(url, "has"),
  });

  const {
    getCachedBrowseListings,
    listingXrpcPublicWhere,
    getListingSelect,
    toListingCardXrpc,
  } = directoryListingXrpcHelpers;

  const catalog = await getCachedBrowseListings({ db, schema });
  const matching = filterAndSortBrowseListings(
    catalog.filter((listing) => listing.hasAtUri),
    search,
  );
  const pageIds = matching
    .slice(start, start + limit)
    .map((listing) => listing.id);

  const table = schema.storeListings;
  const rows =
    pageIds.length === 0
      ? []
      : await db
          .select(getListingSelect(table))
          .from(table)
          .where(listingXrpcPublicWhere(table, inArray(table.id, pageIds)));
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const listings = pageIds
    .flatMap((id) => rowsById.get(id) ?? [])
    .map((row) => listingCardXrpcJson(toListingCardXrpc(row)));

  const hasMore = matching.length > start + limit;
  return xrpcJson({
    listings,
    ...(hasMore ? { cursor: encodeOffsetCursor(start + limit) } : {}),
  });
}

function verifiedListingDetailSelect(table: typeof schema.storeListings) {
  return {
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
    ...LEGACY_DETAIL_SQL,
    appTags: table.appTags,
    links: table.links,
    team: table.team,
    listingType: table.listingType,
    createdAt: table.createdAt,
    updatedAt: table.updatedAt,
  };
}

type VerifiedListingDetailRowForXrpc = Parameters<
  (typeof directoryListingXrpcHelpers)["toListingCardXrpc"]
>[0] & {
  links: unknown;
  team: unknown;
  repoDid: string | null;
  migratedFromAtUri: string | null;
  productAccountDid: string | null;
  sourceUrl: string;
  externalUrl: string | null;
  tagline: string | null;
  fullDescription: string | null;
  screenshotUrls: Array<string>;
  createdAt: Date;
  updatedAt: Date;
};

async function listingDetailXrpcPayload(row: VerifiedListingDetailRowForXrpc) {
  const {
    toListingCardXrpc,
    computeIsStoreManaged,
    normalizeListingLinks,
    normalizeListingTeam,
  } = directoryListingXrpcHelpers;

  const listing = listingCardXrpcJson(toListingCardXrpc(row));
  const isStoreManaged = await computeIsStoreManaged(row);

  const linksRaw = normalizeListingLinks(
    row.links as Array<ListingLink> | null,
  );

  return {
    listing,
    isStoreManaged,
    repoDid: row.repoDid ?? null,
    productAccountDid: row.productAccountDid ?? null,
    sourceTagline: row.tagline ?? null,
    sourceFullDescription: row.fullDescription ?? null,
    screenshots: row.screenshotUrls ?? [],
    externalUrl: row.externalUrl ?? null,
    sourceUrl: row.sourceUrl ?? null,
    createdAt: row.createdAt?.toISOString() ?? null,
    updatedAt: row.updatedAt?.toISOString() ?? null,
    links: linksRaw.map((link) => ({
      ...(link.label ? { label: link.label } : {}),
      uri: link.url,
    })),
    team: normalizeListingTeam(row.team as Array<ListingTeamMember> | null),
  };
}

async function fetchVerifiedListingDetailRowByUri(uriRaw: string) {
  const canonical = listingDetailUriOrNull(uriRaw);
  if (!canonical) {
    return { error: "InvalidParams" as const };
  }

  const table = schema.storeListings;
  const { listingXrpcPublicWhere } = directoryListingXrpcHelpers;

  const filter = storeListingMatchesSubject(canonical);

  const [row] = await db
    .select(verifiedListingDetailSelect(table))
    .from(table)
    .where(listingXrpcPublicWhere(table, filter))
    .limit(1);

  if (!row) {
    return { error: "ListingNotFound" as const };
  }
  return { row };
}

async function handleGetListing(url: URL) {
  const uriParam = url.searchParams.get("uri")?.trim() ?? "";
  const externalUrlParam = url.searchParams.get("externalUrl")?.trim() ?? "";
  const hasUri = uriParam.length > 0;
  const hasExternal = externalUrlParam.length > 0;

  if (hasUri === hasExternal) {
    return xrpcErr(
      400,
      "InvalidParams",
      "Provide exactly one of uri or externalUrl.",
    );
  }

  if (hasUri) {
    const fetched = await fetchVerifiedListingDetailRowByUri(uriParam);
    if ("error" in fetched) {
      switch (fetched.error) {
        case "InvalidParams": {
          return xrpcErr(400, fetched.error);
        }
        case "ListingNotFound": {
          return xrpcErr(404, fetched.error);
        }
        default: {
          return xrpcErr(500, "InternalError");
        }
      }
    }

    return xrpcJson(await listingDetailXrpcPayload(fetched.row));
  }

  const variants = normalizeExternalUrlCandidates(externalUrlParam);
  if (variants.length === 0) {
    return xrpcErr(400, "InvalidParams");
  }

  const table = schema.storeListings;
  const { listingXrpcPublicWhere } = directoryListingXrpcHelpers;

  const clause =
    variants.length === 1
      ? (() => {
          const only = variants[0];
          return only ? eq(table.externalUrl, only) : undefined;
        })()
      : or(...variants.map((v) => eq(table.externalUrl, v)));

  if (!clause) {
    return xrpcErr(400, "InvalidParams");
  }

  const rows = await db
    .select(verifiedListingDetailSelect(table))
    .from(table)
    .where(listingXrpcPublicWhere(table, clause))
    .limit(4);

  if (rows.length === 0) {
    return xrpcErr(404, "ListingNotFound");
  }
  if (rows.length > 1) {
    return xrpcErr(409, "AmbiguousResolution");
  }

  const row = rows.at(0);
  if (!row?.atUri?.trim()) {
    return xrpcErr(404, "ListingNotFound");
  }

  return xrpcJson(await listingDetailXrpcPayload(row));
}

const LISTING_AUTH_METHODS = new Set([
  "oauth",
  "app_password",
  "unsupported_mobile",
]);

/**
 * `client_metadata_url` from `store_listing_oauth_discovery` (well-known probes,
 * Playwright or manual triage) wins over the periodic probe's
 * `successful_client_metadata_url`, which only tries well-known paths.
 */
async function handleGetListingAuth(url: URL) {
  const canonical = listingDetailUriOrNull(url.searchParams.get("uri") ?? "");
  if (!canonical) {
    return xrpcErr(400, "InvalidParams");
  }

  const table = schema.storeListings;
  const discovery = schema.storeListingOauthDiscovery;
  const probes = schema.storeListingOAuthProbes;
  const { listingXrpcPublicWhere } = directoryListingXrpcHelpers;

  const [row] = await db
    .select({
      authMethod: discovery.authMethod,
      discoveredClientMetadataUrl: discovery.clientMetadataUrl,
      probedClientMetadataUrl: probes.successfulClientMetadataUrl,
      scope: probes.clientScopeRawLine,
      probedAt: probes.probedAt,
    })
    .from(table)
    .leftJoin(discovery, eq(discovery.storeListingId, table.id))
    .leftJoin(probes, eq(probes.storeListingId, table.id))
    .where(listingXrpcPublicWhere(table, storeListingMatchesSubject(canonical)))
    .limit(1);

  if (!row) {
    return xrpcErr(404, "ListingNotFound");
  }

  const clientMetadataUrl =
    row.discoveredClientMetadataUrl?.trim() ||
    row.probedClientMetadataUrl?.trim() ||
    null;
  const authMethod =
    row.authMethod && LISTING_AUTH_METHODS.has(row.authMethod)
      ? row.authMethod
      : clientMetadataUrl
        ? "oauth"
        : "unknown";
  // the probe's scope belongs to the URL it found; drop it if discovery
  // settled on a different client
  const scope =
    row.scope?.trim() &&
    (!row.discoveredClientMetadataUrl?.trim() ||
      row.discoveredClientMetadataUrl.trim() ===
        row.probedClientMetadataUrl?.trim())
      ? row.scope.trim()
      : null;

  return xrpcJson({
    uri: canonical,
    authMethod,
    clientMetadataUrl,
    scope,
    checkedAt: row.probedAt?.toISOString() ?? null,
  });
}

async function handleListReviews(url: URL, request: Request) {
  const uriParam = url.searchParams.get("uri") ?? "";
  const canonical = listingDetailUriOrNull(uriParam);
  if (!canonical) {
    return xrpcErr(400, "InvalidParams");
  }

  const limitParam = Number(url.searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(limitParam)
    ? Math.min(100, Math.max(1, Math.floor(limitParam)))
    : 50;
  const cursorParam = url.searchParams.get("cursor");
  const offset = decodeOffsetCursor(cursorParam);
  if (cursorParam?.trim() && offset === undefined) {
    return xrpcErr(400, "InvalidCursor");
  }
  const start = offset ?? 0;

  const table = schema.storeListings;
  const { listingXrpcPublicWhere, viewerMayReplyOnListingReview } =
    directoryListingXrpcHelpers;

  const [listing] = await db
    .select({
      id: table.id,
      repoDid: table.repoDid,
      productAccountDid: table.productAccountDid,
    })
    .from(table)
    .where(listingXrpcPublicWhere(table, storeListingMatchesSubject(canonical)))
    .limit(1);

  if (!listing) {
    return xrpcErr(404, "ListingNotFound");
  }

  const session = await getAtprotoSessionForRequest(request);
  const viewerDid = session?.did ?? undefined;

  const rev = schema.storeListingReviews;
  const rows = await db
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
    .orderBy(desc(rev.reviewCreatedAt))
    .offset(start)
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const slice = hasMore ? rows.slice(0, limit) : rows;

  const reviews = await Promise.all(
    slice.map(async (row) => {
      const profile = await fetchBlueskyPublicProfileFields(row.authorDid);
      const handle =
        profile?.handle?.trim() && profile.handle.trim().length > 0
          ? profile.handle.trim()
          : null;
      const displayName =
        row.authorDisplayName?.trim() ||
        profile?.displayName?.trim() ||
        profile?.handle ||
        null;
      const avatarUrl =
        row.authorAvatarUrl?.trim() || profile?.avatarUrl || null;

      return {
        id: row.id,
        authorDid: row.authorDid,
        rating: row.rating,
        text: row.text,
        reviewCreatedAt: row.reviewCreatedAt.toISOString(),
        authorDisplayName: displayName,
        authorHandle: handle,
        authorAvatarUrl: avatarUrl,
        replyCount: Number(row.replyCount ?? 0),
        canReply: viewerMayReplyOnListingReview({
          viewerDid,
          reviewAuthorDid: row.authorDid,
          listingRepoDid: listing.repoDid,
          listingProductAccountDid: listing.productAccountDid,
        }),
      };
    }),
  );

  return xrpcJson({
    reviews,
    ...(hasMore ? { cursor: encodeOffsetCursor(start + limit) } : {}),
  });
}

/**
 * The account an authenticated method acts for. A `Bearer` service-auth JWT (sent by the PDS when
 * proxying, or minted with `com.atproto.server.getServiceAuth`) is checked first. Same-site GETs
 * from the web app may use the browser session cookie instead; writes never do, since the cookie
 * would make them forgeable cross-site.
 */
async function requireViewerDid(
  request: Request,
  lxm: string,
): Promise<string> {
  const token = bearerTokenFromRequest(request);
  if (token) {
    const serviceDid = getAtstoreServiceDid();
    if (!serviceDid) {
      throw new Error("ATPROTO_BASE_URL is required for service auth");
    }
    return verifyServiceJwt(token, { serviceDid, lxm });
  }
  if (request.method === "GET") {
    const session = await getAtprotoSessionForRequest(request);
    if (session?.did) return session.did;
  }
  throw new ServiceAuthError(
    "AuthenticationRequired",
    "Send a service-auth JWT: proxy through the user's PDS with atproto-proxy, or use com.atproto.server.getServiceAuth.",
  );
}

function notificationXrpcView(
  item: ProductNotification,
  seenAt: Date | null,
  origin: string | null,
) {
  const listingPath = getDirectoryListingHref({
    slug: item.listingSlug,
    name: item.listingName,
  });
  return {
    id: item.id,
    reason: item.type,
    createdAt: item.createdAt,
    isRead: isNotificationRead(item, seenAt),
    listing: {
      ...(item.listingUri ? { uri: item.listingUri } : {}),
      id: item.listingId,
      name: item.listingName,
      ...(item.listingSlug ? { slug: item.listingSlug } : {}),
      ...(item.listingIconUrl ? { iconUrl: item.listingIconUrl } : {}),
      ...(origin ? { webUrl: `${origin}${listingPath}` } : {}),
    },
    author: {
      did: item.actorDid,
      ...(item.actorHandle ? { handle: item.actorHandle } : {}),
      ...(item.actorDisplayName ? { displayName: item.actorDisplayName } : {}),
      ...(item.actorAvatarUrl ? { avatarUrl: item.actorAvatarUrl } : {}),
    },
    ...(item.recordUri ? { recordUri: item.recordUri } : {}),
    ...(item.reviewUri ? { reviewUri: item.reviewUri } : {}),
    ...(item.reviewRating == null ? {} : { rating: item.reviewRating }),
    ...(item.reviewText ? { text: item.reviewText } : {}),
  };
}

async function handleListNotifications(url: URL, request: Request) {
  const did = await requireViewerDid(
    request,
    ATSTORE_XRPC_METHOD.notificationsList,
  );

  const limitParam = Number(url.searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(limitParam)
    ? Math.min(100, Math.max(1, Math.floor(limitParam)))
    : 50;
  const cursorParam = url.searchParams.get("cursor");
  const cursor = decodeNotificationCursor(cursorParam);
  if (cursorParam?.trim() && !cursor) {
    return xrpcErr(400, "InvalidCursor");
  }

  const [page, seenAt] = await Promise.all([
    loadProductNotifications({ db, schema, did, limit, cursor }),
    getNotificationsSeenAt({ db, schema, did }),
  ]);
  const origin = getAtstoreServiceEndpoint();

  return xrpcJson({
    notifications: page.notifications.map((item) =>
      notificationXrpcView(item, seenAt, origin),
    ),
    ...(page.cursor ? { cursor: encodeNotificationCursor(page.cursor) } : {}),
    ...(seenAt ? { seenAt: seenAt.toISOString() } : {}),
  });
}

const MAX_UNREAD_COUNT = 100;

async function handleGetUnreadCount(request: Request) {
  const did = await requireViewerDid(
    request,
    ATSTORE_XRPC_METHOD.notificationsGetUnreadCount,
  );
  const seenAt = await getNotificationsSeenAt({ db, schema, did });
  const page = await loadProductNotifications({
    db,
    schema,
    did,
    limit: MAX_UNREAD_COUNT,
    ...(seenAt ? { since: seenAt } : {}),
  });
  return xrpcJson({
    count: page.notifications.length,
    ...(seenAt ? { seenAt: seenAt.toISOString() } : {}),
  });
}

async function handleMarkRead(request: Request) {
  const did = await requireViewerDid(
    request,
    ATSTORE_XRPC_METHOD.notificationsMarkRead,
  );

  let body: unknown = {};
  const raw = await request.text();
  if (raw.trim()) {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return xrpcErr(400, "InvalidRequest", "Body must be application/json.");
    }
    try {
      body = JSON.parse(raw);
    } catch {
      return xrpcErr(400, "InvalidRequest", "Body is not valid JSON.");
    }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return xrpcErr(400, "InvalidRequest", "Body must be a JSON object.");
  }

  const seenAtRaw = (body as { seenAt?: unknown }).seenAt;
  let seenAt = new Date();
  if (seenAtRaw !== undefined) {
    const ms =
      typeof seenAtRaw === "string" ? Date.parse(seenAtRaw) : Number.NaN;
    if (!Number.isFinite(ms)) {
      return xrpcErr(400, "InvalidRequest", "seenAt must be a datetime.");
    }
    seenAt = new Date(ms);
  }

  const stored = await setNotificationsSeenAt({
    db,
    schema,
    did,
    seenAt,
    newUser: async () => {
      const profile = await fetchBlueskyPublicProfileFields(did);
      return {
        name: profile?.displayName?.trim() || profile?.handle?.trim() || did,
        image: profile?.avatarUrl ?? null,
      };
    },
  });
  return xrpcJson({ seenAt: stored.toISOString() });
}

export async function handleAtstoreXrpc(
  request: Request,
  nsid: string,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers":
          "Content-Type, Authorization, atproto-proxy, atproto-accept-labelers",
        "Access-Control-Max-Age": "86400",
      },
    });
  }

  const url = new URL(request.url);

  try {
    switch (nsid) {
      case ATSTORE_XRPC_METHOD.serverDescribe: {
        if (request.method !== "GET") {
          return xrpcErr(405, "MethodNotAllowed");
        }
        return handleDescribe();
      }

      case ATSTORE_XRPC_METHOD.directorySearchListings: {
        if (request.method !== "GET") {
          return xrpcErr(405, "MethodNotAllowed");
        }
        return handleSearchListings(url);
      }

      case ATSTORE_XRPC_METHOD.directoryGetListing: {
        if (request.method !== "GET") {
          return xrpcErr(405, "MethodNotAllowed");
        }
        return handleGetListing(url);
      }

      case ATSTORE_XRPC_METHOD.directoryGetListingAuth: {
        if (request.method !== "GET") {
          return xrpcErr(405, "MethodNotAllowed");
        }
        return handleGetListingAuth(url);
      }

      case ATSTORE_XRPC_METHOD.reviewsListForListing: {
        if (request.method !== "GET") {
          return xrpcErr(405, "MethodNotAllowed");
        }
        return handleListReviews(url, request);
      }

      case ATSTORE_XRPC_METHOD.notificationsList: {
        if (request.method !== "GET") {
          return xrpcErr(405, "MethodNotAllowed");
        }
        return await handleListNotifications(url, request);
      }

      case ATSTORE_XRPC_METHOD.notificationsGetUnreadCount: {
        if (request.method !== "GET") {
          return xrpcErr(405, "MethodNotAllowed");
        }
        return await handleGetUnreadCount(request);
      }

      case ATSTORE_XRPC_METHOD.notificationsMarkRead: {
        if (request.method !== "POST") {
          return xrpcErr(405, "MethodNotAllowed");
        }
        return await handleMarkRead(request);
      }

      default: {
        return xrpcErr(404, "MethodNotFound");
      }
    }
  } catch (error) {
    if (error instanceof ServiceAuthError) {
      return xrpcErr(error.status, error.error, error.message);
    }
    console.error("atstore xrpc handler error", error);
    return xrpcErr(500, "InternalError");
  }
}
