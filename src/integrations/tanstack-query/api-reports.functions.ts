import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { recomputeListingReviewAggregates } from "#/lib/atproto/tap-review-sync";
import { fetchBlueskyPublicProfilesBatch } from "#/lib/bluesky-public-profile";
import {
  REPORT_DETAILS_MAX_LENGTH,
  REPORT_REASONS,
  REPORT_REASONS_BY_SUBJECT,
} from "#/lib/content-reports";
import { httpsListingImageUrlOrNull } from "#/lib/listing-image-url";
import {
  adminFnMiddleware,
  getAtprotoSessionForRequest,
} from "#/middleware/auth";
import { and, count, desc, eq, gte, isNull, ne } from "drizzle-orm";
import { z } from "zod";

import { dbMiddleware } from "./db-middleware";

/** Per-person cap so one account can't flood the queue. */
const REPORTS_PER_DAY_LIMIT = 20;
const RECENTLY_RESOLVED_LIMIT = 40;

const subjectInput = z.discriminatedUnion("subjectType", [
  z.object({
    subjectType: z.literal("listing"),
    listingId: z.string().uuid(),
  }),
  z.object({
    subjectType: z.literal("review"),
    listingId: z.string().uuid(),
    reviewId: z.string().uuid(),
  }),
]);

const submitReportInput = z
  .object({
    subject: subjectInput,
    reason: z.enum(REPORT_REASONS),
    details: z.string().max(REPORT_DETAILS_MAX_LENGTH).default(""),
  })
  .superRefine((val, ctx) => {
    if (
      !REPORT_REASONS_BY_SUBJECT[val.subject.subjectType].includes(val.reason)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "That reason doesn't apply here.",
        path: ["reason"],
      });
    }
    if (val.reason === "other" && val.details.trim().length === 0) {
      ctx.addIssue({
        code: "custom",
        message: "Tell us what's wrong.",
        path: ["details"],
      });
    }
  });

const submitContentReport = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(submitReportInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      throw new Error("Sign in to report.");
    }
    const { db, schema } = context;
    const reports = schema.contentReports;
    const listings = schema.storeListings;
    const reviews = schema.storeListingReviews;
    const { subject } = data;
    const reviewId = subject.subjectType === "review" ? subject.reviewId : null;

    if (reviewId == null) {
      const [listing] = await db
        .select({ id: listings.id })
        .from(listings)
        .where(
          and(
            eq(listings.id, subject.listingId),
            eq(listings.verificationStatus, "verified"),
          ),
        )
        .limit(1);
      if (!listing) throw new Error("Listing not found.");
    } else {
      const [review] = await db
        .select({ authorDid: reviews.authorDid })
        .from(reviews)
        .innerJoin(listings, eq(reviews.storeListingId, listings.id))
        .where(
          and(
            eq(reviews.id, reviewId),
            eq(reviews.storeListingId, subject.listingId),
            isNull(reviews.hiddenAt),
            eq(listings.verificationStatus, "verified"),
          ),
        )
        .limit(1);
      if (!review) throw new Error("Review not found.");
      if (review.authorDid === session.did) {
        throw new Error("You can't report your own review.");
      }
    }

    const subjectWhere = and(
      eq(reports.reporterDid, session.did),
      eq(reports.status, "open"),
      eq(reports.subjectType, subject.subjectType),
      reviewId == null
        ? eq(reports.storeListingId, subject.listingId)
        : eq(reports.reviewId, reviewId),
    );
    const details = data.details.trim();

    const [existing] = await db
      .select({ id: reports.id })
      .from(reports)
      .where(subjectWhere)
      .limit(1);

    // Re-reporting the same thing updates the open report instead of adding another.
    if (existing) {
      await db
        .update(reports)
        .set({ reason: data.reason, details })
        .where(eq(reports.id, existing.id));
      return { ok: true as const };
    }

    const [recent] = await db
      .select({ n: count() })
      .from(reports)
      .where(
        and(
          eq(reports.reporterDid, session.did),
          gte(reports.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
        ),
      );
    if ((recent?.n ?? 0) >= REPORTS_PER_DAY_LIMIT) {
      throw new Error(
        "You've sent a lot of reports today. Try again tomorrow.",
      );
    }

    await db
      .insert(reports)
      .values({
        subjectType: subject.subjectType,
        storeListingId: subject.listingId,
        reviewId,
        reporterDid: session.did,
        reason: data.reason,
        details,
      })
      .onConflictDoNothing();

    return { ok: true as const };
  });

export type AdminReportEntry = {
  id: string;
  reason: string;
  details: string;
  status: string;
  createdAt: string;
  resolvedAt: string | null;
  reporterDid: string;
  reporterHandle: string | null;
};

export type AdminReportGroup = {
  key: string;
  subjectType: "listing" | "review";
  listing: {
    id: string;
    name: string;
    slug: string | null;
    iconUrl: string | null;
    verificationStatus: string;
  };
  review: {
    id: string;
    rating: number;
    text: string | null;
    authorDid: string;
    authorHandle: string | null;
    authorDisplayName: string | null;
    reviewCreatedAt: string;
    hiddenAt: string | null;
  } | null;
  reports: Array<AdminReportEntry>;
  latestReportAt: string;
};

const getContentReports = createServerFn({ method: "GET" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .handler(async ({ context }) => {
    const { db, schema } = context;
    const reports = schema.contentReports;
    const listings = schema.storeListings;
    const reviews = schema.storeListingReviews;

    const select = {
      id: reports.id,
      subjectType: reports.subjectType,
      reason: reports.reason,
      details: reports.details,
      status: reports.status,
      createdAt: reports.createdAt,
      resolvedAt: reports.resolvedAt,
      reporterDid: reports.reporterDid,
      listingId: listings.id,
      listingName: listings.name,
      listingSlug: listings.slug,
      listingIconUrl: listings.iconUrl,
      listingVerificationStatus: listings.verificationStatus,
      reviewId: reviews.id,
      reviewRating: reviews.rating,
      reviewText: reviews.text,
      reviewAuthorDid: reviews.authorDid,
      reviewAuthorDisplayName: reviews.authorDisplayName,
      reviewCreatedAt: reviews.reviewCreatedAt,
      reviewHiddenAt: reviews.hiddenAt,
    };

    const [openRows, resolvedRows] = await Promise.all([
      db
        .select(select)
        .from(reports)
        .innerJoin(listings, eq(reports.storeListingId, listings.id))
        .leftJoin(reviews, eq(reports.reviewId, reviews.id))
        .where(eq(reports.status, "open"))
        .orderBy(desc(reports.createdAt)),
      db
        .select(select)
        .from(reports)
        .innerJoin(listings, eq(reports.storeListingId, listings.id))
        .leftJoin(reviews, eq(reports.reviewId, reviews.id))
        .where(ne(reports.status, "open"))
        .orderBy(desc(reports.resolvedAt))
        .limit(RECENTLY_RESOLVED_LIMIT),
    ]);

    const profiles = await fetchBlueskyPublicProfilesBatch([
      ...new Set(
        [...openRows, ...resolvedRows].flatMap((row) =>
          row.reviewAuthorDid
            ? [row.reporterDid, row.reviewAuthorDid]
            : [row.reporterDid],
        ),
      ),
    ]);
    const handleFor = (did: string) => profiles.get(did)?.handle ?? null;

    function groupRows(rows: typeof openRows): Array<AdminReportGroup> {
      const groups = new Map<string, AdminReportGroup>();
      for (const row of rows) {
        const key = row.reviewId
          ? `review:${row.reviewId}`
          : `listing:${row.listingId}`;
        let group = groups.get(key);
        if (!group) {
          group = {
            key,
            subjectType: row.reviewId ? "review" : "listing",
            listing: {
              id: row.listingId,
              name: row.listingName,
              slug: row.listingSlug,
              iconUrl: httpsListingImageUrlOrNull(row.listingIconUrl),
              verificationStatus: row.listingVerificationStatus,
            },
            review:
              row.reviewId && row.reviewAuthorDid && row.reviewCreatedAt
                ? {
                    id: row.reviewId,
                    rating: row.reviewRating ?? 0,
                    text: row.reviewText,
                    authorDid: row.reviewAuthorDid,
                    authorHandle: handleFor(row.reviewAuthorDid),
                    authorDisplayName:
                      row.reviewAuthorDisplayName?.trim() ||
                      profiles.get(row.reviewAuthorDid)?.displayName?.trim() ||
                      null,
                    reviewCreatedAt: row.reviewCreatedAt.toISOString(),
                    hiddenAt: row.reviewHiddenAt?.toISOString() ?? null,
                  }
                : null,
            reports: [],
            latestReportAt: (row.resolvedAt ?? row.createdAt).toISOString(),
          };
          groups.set(key, group);
        }
        group.reports.push({
          id: row.id,
          reason: row.reason,
          details: row.details,
          status: row.status,
          createdAt: row.createdAt.toISOString(),
          resolvedAt: row.resolvedAt?.toISOString() ?? null,
          reporterDid: row.reporterDid,
          reporterHandle: handleFor(row.reporterDid),
        });
      }
      return [...groups.values()];
    }

    return {
      open: groupRows(openRows),
      resolved: groupRows(resolvedRows),
    };
  });

const getContentReportsQueryOptions = queryOptions({
  queryKey: ["admin", "content-reports"],
  queryFn: async () => getContentReports(),
});

const resolveContentReportsInput = z
  .object({
    subject: subjectInput,
    action: z.enum(["dismiss", "hide_review", "reject_listing"]),
    /** Required for `reject_listing` — shown to the listing owner. */
    notes: z.string().max(8000).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.action === "hide_review" && val.subject.subjectType !== "review") {
      ctx.addIssue({ code: "custom", message: "Not a review report." });
    }
    if (val.action === "reject_listing" && !val.notes?.trim()) {
      ctx.addIssue({
        code: "custom",
        message: "A rejection reason is required.",
        path: ["notes"],
      });
    }
  });

/**
 * Closes every open report on one subject. `hide_review` and `reject_listing` act on the subject
 * in the same transaction; `dismiss` just closes the reports.
 */
const resolveContentReports = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(resolveContentReportsInput)
  .handler(async ({ data, context }) => {
    const { db, schema } = context;
    const adminDid = context.adminSession.did;
    const reports = schema.contentReports;
    const { subject } = data;
    const reviewId = subject.subjectType === "review" ? subject.reviewId : null;
    const now = new Date();

    await db.transaction(async (tx) => {
      if (data.action === "hide_review" && reviewId != null) {
        await tx
          .update(schema.storeListingReviews)
          .set({ hiddenAt: now, hiddenByDid: adminDid })
          .where(eq(schema.storeListingReviews.id, reviewId));
      }

      if (data.action === "reject_listing") {
        await tx
          .update(schema.storeListings)
          .set({ verificationStatus: "rejected", updatedAt: now })
          .where(eq(schema.storeListings.id, subject.listingId));
        await tx.insert(schema.storeListingRejectionEvents).values({
          storeListingId: subject.listingId,
          reason: data.notes?.trim() ?? "",
          reviewerDid: adminDid,
        });
      }

      await tx
        .update(reports)
        .set({
          status: data.action === "dismiss" ? "dismissed" : "actioned",
          resolvedAt: now,
          resolvedByDid: adminDid,
        })
        .where(
          and(
            eq(reports.status, "open"),
            eq(reports.subjectType, subject.subjectType),
            reviewId == null
              ? eq(reports.storeListingId, subject.listingId)
              : eq(reports.reviewId, reviewId),
          ),
        );
    });

    if (data.action === "hide_review") {
      await recomputeListingReviewAggregates(db, subject.listingId);
    }

    return { ok: true as const };
  });

const setReviewHiddenInput = z.object({
  reviewId: z.string().uuid(),
  hidden: z.boolean(),
});

/** Hide or restore a review directly (e.g. undoing a hide from the reports page). */
const setReviewHidden = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, adminFnMiddleware])
  .inputValidator(setReviewHiddenInput)
  .handler(async ({ data, context }) => {
    const { db, schema } = context;
    const reviews = schema.storeListingReviews;
    const [row] = await db
      .update(reviews)
      .set(
        data.hidden
          ? { hiddenAt: new Date(), hiddenByDid: context.adminSession.did }
          : { hiddenAt: null, hiddenByDid: null },
      )
      .where(eq(reviews.id, data.reviewId))
      .returning({ storeListingId: reviews.storeListingId });
    if (!row) throw new Error("Review not found.");
    await recomputeListingReviewAggregates(db, row.storeListingId);
    return { ok: true as const };
  });

export const reportsApi = {
  submitContentReport,
  getContentReports,
  getContentReportsQueryOptions,
  resolveContentReports,
  setReviewHidden,
};
