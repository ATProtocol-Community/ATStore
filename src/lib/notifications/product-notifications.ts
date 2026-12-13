/**
 * Notification inbox for a signed-in DID: engagement on listings they own (reviews, favorites,
 * review replies), moderation outcomes (verified / rejected) and claim decisions. Shared by the
 * web app's server functions and the `fyi.atstore.notifications.*` XRPC methods so both return
 * the same items.
 *
 * Items come from six tables merged in memory, newest first. Pagination is keyset-style on
 * `(createdAt, id)` so a cursor stays valid as new notifications arrive.
 */
import type { Database } from "#/db/index.server";
import type * as schemaModule from "#/db/schema";
import type { SQL } from "drizzle-orm";

import { storeListingBelongsTo } from "#/lib/atproto/listing-subject";
import { fetchBlueskyHandleForDid } from "#/lib/bluesky-public-profile";
import { httpsListingImageUrlOrNull } from "#/lib/listing-image-url";
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
} from "drizzle-orm";

export type ProductNotificationType =
  | "listing_liked"
  | "listing_reviewed"
  | "listing_review_reply_owner"
  | "listing_review_reply_reviewer"
  | "listing_review_reply_dual"
  | "listing_verified"
  | "listing_rejected"
  | "claim_approved"
  | "claim_rejected";

export const PRODUCT_NOTIFICATION_TYPES: ReadonlyArray<ProductNotificationType> =
  [
    "listing_liked",
    "listing_reviewed",
    "listing_review_reply_owner",
    "listing_review_reply_reviewer",
    "listing_review_reply_dual",
    "listing_verified",
    "listing_rejected",
    "claim_approved",
    "claim_rejected",
  ];

export interface ProductNotification {
  id: string;
  type: ProductNotificationType;
  createdAt: string;
  listingId: string;
  listingName: string;
  listingSlug: string | null;
  listingIconUrl: string | null;
  /** The listing record's AT URI, when it has one. */
  listingUri: string | null;
  actorDid: string;
  actorHandle: string | null;
  actorDisplayName: string | null;
  actorAvatarUrl: string | null;
  reviewRating: number | null;
  reviewText: string | null;
  /** AT URI of the record that caused the notification (review, favorite or review reply). */
  recordUri: string | null;
  /** AT URI of the review a reply belongs to (reply notifications only). */
  reviewUri: string | null;
  /** Deep link `/products/:id/reviews?review=&reply=` (reply thread notifications only). */
  reviewThreadReviewId?: string | null;
  reviewThreadReplyId?: string | null;
}

/** Position after the last item of a page: items strictly older than this come next. */
export interface NotificationCursor {
  /** `createdAt` of the last item, in epoch milliseconds. */
  createdAtMs: number;
  /** `id` of the last item, to break ties between items with the same `createdAt`. */
  id: string;
}

export interface LoadProductNotificationsOptions {
  db: Database;
  schema: typeof schemaModule;
  did: string;
  limit: number;
  /** Continue after this position (older items only). */
  cursor?: NotificationCursor;
  /** Only items created strictly after this time (for unread counts). */
  since?: Date;
}

export interface ProductNotificationsPage {
  notifications: Array<ProductNotification>;
  /** Set when more items exist after this page. */
  cursor?: NotificationCursor;
}

function notificationReplyExcerpt(text: string, maxLen: number): string {
  const t = text.trim();
  if (t.length <= maxLen) return t;
  return `${t.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

/** Newest first, then by id descending so ties have a stable order. */
export function compareNotificationsNewestFirst(
  a: Pick<ProductNotification, "createdAt" | "id">,
  b: Pick<ProductNotification, "createdAt" | "id">,
): number {
  const byTime = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  if (byTime !== 0) return byTime;
  if (a.id === b.id) return 0;
  return a.id < b.id ? 1 : -1;
}

/** Whether `item` sorts after the cursor position (i.e. belongs on a later page). */
export function isAfterNotificationCursor(
  item: Pick<ProductNotification, "createdAt" | "id">,
  cursor: NotificationCursor,
): boolean {
  const ms = Date.parse(item.createdAt);
  if (ms !== cursor.createdAtMs) return ms < cursor.createdAtMs;
  return item.id < cursor.id;
}

export function encodeNotificationCursor(cursor: NotificationCursor): string {
  return Buffer.from(
    JSON.stringify({ t: cursor.createdAtMs, i: cursor.id }),
    "utf8",
  ).toString("base64url");
}

export function decodeNotificationCursor(
  raw: string | null | undefined,
): NotificationCursor | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(
      Buffer.from(trimmed, "base64url").toString("utf8"),
    ) as { t?: unknown; i?: unknown };
    if (
      typeof parsed.t !== "number" ||
      !Number.isFinite(parsed.t) ||
      typeof parsed.i !== "string" ||
      parsed.i.length === 0 ||
      parsed.i.length > 128
    ) {
      return undefined;
    }
    return { createdAtMs: Math.floor(parsed.t), id: parsed.i };
  } catch {
    return undefined;
  }
}

function listingUriOrNull(uri: string | null): string | null {
  return uri?.trim() || null;
}

export async function loadProductNotifications({
  db,
  schema,
  did,
  limit,
  cursor,
  since,
}: LoadProductNotificationsOptions): Promise<ProductNotificationsPage> {
  const list = schema.storeListings;
  const rev = schema.storeListingReviews;
  const fav = schema.storeListingFavorites;
  const claims = schema.listingClaims;
  const rej = schema.storeListingRejectionEvents;
  const approvals = schema.storeListingVerificationApprovalEvents;
  const rep = schema.storeListingReviewReplies;

  /**
   * Postgres keeps microseconds but JS dates stop at milliseconds, so bound the query at the
   * next millisecond and let `isAfterNotificationCursor` do the exact comparison in memory.
   */
  const upperBound = cursor ? new Date(cursor.createdAtMs + 1) : undefined;
  // One extra row per source tells us whether another page exists.
  const perSourceLimit = limit + 1;

  function window(column: Parameters<typeof lt>[0]): Array<SQL | undefined> {
    return [
      upperBound ? lt(column, upperBound) : undefined,
      since ? gt(column, since) : undefined,
    ];
  }

  const [
    reviewRows,
    favoriteRows,
    claimRows,
    rejectionRows,
    approvalRows,
    reviewReplyRows,
  ] = await Promise.all([
    db
      .select({
        id: rev.id,
        atUri: rev.atUri,
        createdAt: rev.reviewCreatedAt,
        listingId: list.id,
        listingName: list.name,
        listingSlug: list.slug,
        listingIconUrl: list.iconUrl,
        listingUri: list.atUri,
        actorDid: rev.authorDid,
        actorDisplayName: rev.authorDisplayName,
        actorAvatarUrl: rev.authorAvatarUrl,
        reviewRating: rev.rating,
        reviewText: rev.text,
      })
      .from(rev)
      .innerJoin(list, eq(rev.storeListingId, list.id))
      .where(
        and(
          eq(list.verificationStatus, "verified"),
          storeListingBelongsTo(list, did),
          ne(rev.authorDid, did),
          isNull(rev.hiddenAt),
          ...window(rev.reviewCreatedAt),
        ),
      )
      .orderBy(desc(rev.reviewCreatedAt))
      .limit(perSourceLimit),
    db
      .select({
        id: fav.id,
        atUri: fav.atUri,
        createdAt: fav.favoriteCreatedAt,
        listingId: list.id,
        listingName: list.name,
        listingSlug: list.slug,
        listingIconUrl: list.iconUrl,
        listingUri: list.atUri,
        actorDid: fav.authorDid,
      })
      .from(fav)
      .innerJoin(list, eq(fav.storeListingId, list.id))
      .where(
        and(
          eq(list.verificationStatus, "verified"),
          storeListingBelongsTo(list, did),
          ne(fav.authorDid, did),
          ...window(fav.favoriteCreatedAt),
        ),
      )
      .orderBy(desc(fav.favoriteCreatedAt))
      .limit(perSourceLimit),
    db
      .select({
        id: claims.id,
        decidedAt: claims.decidedAt,
        status: claims.status,
        listingId: list.id,
        listingName: list.name,
        listingSlug: list.slug,
        listingIconUrl: list.iconUrl,
        listingUri: list.atUri,
      })
      .from(claims)
      .innerJoin(list, eq(claims.storeListingId, list.id))
      .where(
        and(
          eq(claims.claimantDid, did),
          inArray(claims.status, ["approved", "rejected"]),
          isNotNull(claims.decidedAt),
          ...window(claims.decidedAt),
        ),
      )
      .orderBy(desc(claims.decidedAt))
      .limit(perSourceLimit),
    db
      .select({
        id: rej.id,
        createdAt: rej.createdAt,
        reason: rej.reason,
        reviewerDid: rej.reviewerDid,
        listingId: list.id,
        listingName: list.name,
        listingSlug: list.slug,
        listingIconUrl: list.iconUrl,
        listingUri: list.atUri,
      })
      .from(rej)
      .innerJoin(list, eq(rej.storeListingId, list.id))
      .where(and(storeListingBelongsTo(list, did), ...window(rej.createdAt)))
      .orderBy(desc(rej.createdAt))
      .limit(perSourceLimit),
    db
      .select({
        id: approvals.id,
        createdAt: approvals.createdAt,
        reviewerDid: approvals.reviewerDid,
        listingId: list.id,
        listingName: list.name,
        listingSlug: list.slug,
        listingIconUrl: list.iconUrl,
        listingUri: list.atUri,
      })
      .from(approvals)
      .innerJoin(list, eq(approvals.storeListingId, list.id))
      .where(
        and(storeListingBelongsTo(list, did), ...window(approvals.createdAt)),
      )
      .orderBy(desc(approvals.createdAt))
      .limit(perSourceLimit),
    db
      .select({
        id: rep.id,
        atUri: rep.atUri,
        replyCreatedAt: rep.replyCreatedAt,
        replyText: rep.text,
        replyAuthorDid: rep.authorDid,
        reviewPk: rev.id,
        reviewAtUri: rev.atUri,
        listingId: list.id,
        listingName: list.name,
        listingSlug: list.slug,
        listingIconUrl: list.iconUrl,
        listingUri: list.atUri,
        reviewAuthorDid: rev.authorDid,
        productAccountDid: list.productAccountDid,
        repoDid: list.repoDid,
      })
      .from(rep)
      .innerJoin(rev, eq(rep.reviewId, rev.id))
      .innerJoin(list, eq(rep.storeListingId, list.id))
      .where(
        and(
          eq(list.verificationStatus, "verified"),
          ne(rep.authorDid, did),
          isNull(rev.hiddenAt),
          or(
            storeListingBelongsTo(list, did),
            and(isNotNull(list.repoDid), eq(list.repoDid, did)),
            eq(rev.authorDid, did),
          ),
          ...window(rep.replyCreatedAt),
        ),
      )
      .orderBy(desc(rep.replyCreatedAt))
      .limit(perSourceLimit),
  ]);

  const merged: Array<ProductNotification> = [
    ...reviewRows.map((row) => ({
      id: `review:${row.id}`,
      type: "listing_reviewed" as const,
      createdAt: row.createdAt.toISOString(),
      listingId: row.listingId,
      listingName: row.listingName,
      listingSlug: row.listingSlug,
      listingIconUrl: httpsListingImageUrlOrNull(row.listingIconUrl),
      listingUri: listingUriOrNull(row.listingUri),
      actorDid: row.actorDid,
      actorHandle: null,
      actorDisplayName: row.actorDisplayName?.trim() || null,
      actorAvatarUrl: row.actorAvatarUrl?.trim() || null,
      reviewRating: row.reviewRating,
      reviewText: row.reviewText?.trim() || null,
      recordUri: row.atUri,
      reviewUri: null,
    })),
    ...favoriteRows.map((row) => ({
      id: `favorite:${row.id}`,
      type: "listing_liked" as const,
      createdAt: row.createdAt.toISOString(),
      listingId: row.listingId,
      listingName: row.listingName,
      listingSlug: row.listingSlug,
      listingIconUrl: httpsListingImageUrlOrNull(row.listingIconUrl),
      listingUri: listingUriOrNull(row.listingUri),
      actorDid: row.actorDid,
      actorHandle: null,
      actorDisplayName: null,
      actorAvatarUrl: null,
      reviewRating: null,
      reviewText: null,
      recordUri: row.atUri,
      reviewUri: null,
    })),
    ...claimRows.map((row) => ({
      id: `claim:${row.id}`,
      type:
        row.status === "approved"
          ? ("claim_approved" as const)
          : ("claim_rejected" as const),
      createdAt: (row.decidedAt ?? new Date(0)).toISOString(),
      listingId: row.listingId,
      listingName: row.listingName,
      listingSlug: row.listingSlug,
      listingIconUrl: httpsListingImageUrlOrNull(row.listingIconUrl),
      listingUri: listingUriOrNull(row.listingUri),
      actorDid: did,
      actorHandle: null,
      actorDisplayName: null,
      actorAvatarUrl: null,
      reviewRating: null,
      reviewText: null,
      recordUri: null,
      reviewUri: null,
    })),
    ...rejectionRows.map((row) => ({
      id: `listing_rejected:${row.id}`,
      type: "listing_rejected" as const,
      createdAt: row.createdAt.toISOString(),
      listingId: row.listingId,
      listingName: row.listingName,
      listingSlug: row.listingSlug,
      listingIconUrl: httpsListingImageUrlOrNull(row.listingIconUrl),
      listingUri: listingUriOrNull(row.listingUri),
      actorDid: row.reviewerDid?.trim() || did,
      actorHandle: null,
      actorDisplayName: null,
      actorAvatarUrl: null,
      reviewRating: null,
      reviewText: row.reason.trim(),
      recordUri: null,
      reviewUri: null,
    })),
    ...approvalRows.map((row) => ({
      id: `listing_verified:${row.id}`,
      type: "listing_verified" as const,
      createdAt: row.createdAt.toISOString(),
      listingId: row.listingId,
      listingName: row.listingName,
      listingSlug: row.listingSlug,
      listingIconUrl: httpsListingImageUrlOrNull(row.listingIconUrl),
      listingUri: listingUriOrNull(row.listingUri),
      actorDid: row.reviewerDid?.trim() || did,
      actorHandle: null,
      actorDisplayName: null,
      actorAvatarUrl: null,
      reviewRating: null,
      reviewText: null,
      recordUri: null,
      reviewUri: null,
    })),
    ...reviewReplyRows.map((row) => {
      const sid = did.trim();
      const productDid = row.productAccountDid?.trim() ?? "";
      const repoDidRow = row.repoDid?.trim() ?? "";
      const isListingStakeholder =
        (productDid.length > 0 && productDid === sid) ||
        (repoDidRow.length > 0 && repoDidRow === sid);
      const isReviewer = row.reviewAuthorDid.trim() === sid;
      const replyType =
        isListingStakeholder && isReviewer
          ? ("listing_review_reply_dual" as const)
          : isListingStakeholder
            ? ("listing_review_reply_owner" as const)
            : ("listing_review_reply_reviewer" as const);
      const body = notificationReplyExcerpt(row.replyText, 280);

      return {
        id: `reviewReply:${row.id}`,
        type: replyType,
        createdAt: row.replyCreatedAt.toISOString(),
        listingId: row.listingId,
        listingName: row.listingName,
        listingSlug: row.listingSlug,
        listingIconUrl: httpsListingImageUrlOrNull(row.listingIconUrl),
        listingUri: listingUriOrNull(row.listingUri),
        actorDid: row.replyAuthorDid,
        actorHandle: null,
        actorDisplayName: null,
        actorAvatarUrl: null,
        reviewRating: null,
        reviewText: body.length > 0 ? body : null,
        recordUri: row.atUri,
        reviewUri: row.reviewAtUri,
        reviewThreadReviewId: row.reviewPk,
        reviewThreadReplyId: row.id,
      };
    }),
  ];

  const ordered = (
    cursor
      ? merged.filter((item) => isAfterNotificationCursor(item, cursor))
      : merged
  ).toSorted(compareNotificationsNewestFirst);
  const page = ordered.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    ordered.length > limit && last
      ? { createdAtMs: Date.parse(last.createdAt), id: last.id }
      : undefined;

  // Resolve handles only for the actors on this page (claims are the viewer themselves).
  const actorDids = [
    ...new Set(
      page.flatMap((item) =>
        item.type === "claim_approved" || item.type === "claim_rejected"
          ? []
          : [item.actorDid],
      ),
    ),
  ];
  const handleEntries = await Promise.all(
    actorDids.map(
      async (actorDid) =>
        [actorDid, await fetchBlueskyHandleForDid(actorDid)] as const,
    ),
  );
  const handleByDid = new Map(handleEntries);
  const notifications = page.map((item) =>
    item.type === "claim_approved" || item.type === "claim_rejected"
      ? item
      : { ...item, actorHandle: handleByDid.get(item.actorDid) ?? null },
  );

  return {
    notifications,
    ...(nextCursor ? { cursor: nextCursor } : {}),
  };
}

/** When the DID last marked notifications read, or `null` if never (or no account row). */
export async function getNotificationsSeenAt({
  db,
  schema,
  did,
}: {
  db: Database;
  schema: typeof schemaModule;
  did: string;
}): Promise<Date | null> {
  const [row] = await db
    .select({ notificationsReadAt: schema.user.notificationsReadAt })
    .from(schema.user)
    .where(eq(schema.user.did, did))
    .limit(1);
  return row?.notificationsReadAt ?? null;
}

export function isNotificationRead(
  item: Pick<ProductNotification, "createdAt">,
  seenAt: Date | null,
): boolean {
  return seenAt != null && Date.parse(item.createdAt) <= seenAt.getTime();
}

/**
 * Mark everything up to `seenAt` as read (clamped to now, so a client clock running ahead can't
 * hide notifications that haven't happened yet). Returns the stored time.
 *
 * Web sessions always have a `user` row. A third-party client can call this for a DID that has
 * never signed in to the web app; pass `newUser` to create the row in that case (sign-in later
 * finds it by DID and reuses it).
 */
export async function setNotificationsSeenAt({
  db,
  schema,
  did,
  seenAt,
  newUser,
}: {
  db: Database;
  schema: typeof schemaModule;
  did: string;
  seenAt: Date;
  newUser?: () => Promise<{ name: string; image: string | null }>;
}): Promise<Date> {
  const now = new Date();
  const stored = seenAt.getTime() > now.getTime() ? now : seenAt;

  const updated = await db
    .update(schema.user)
    .set({ notificationsReadAt: stored, updatedAt: now })
    .where(eq(schema.user.did, did))
    .returning({ id: schema.user.id });

  if (updated.length === 0 && newUser) {
    const { name, image } = await newUser();
    await db
      .insert(schema.user)
      .values({
        id: crypto.randomUUID(),
        name,
        did,
        emailVerified: true,
        image: image ?? undefined,
        notificationsReadAt: stored,
      })
      .onConflictDoUpdate({
        target: schema.user.did,
        set: { notificationsReadAt: stored, updatedAt: now },
      });
  }

  return stored;
}
