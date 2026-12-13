import * as stylex from "@stylexjs/stylex";
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute, createLink } from "@tanstack/react-router";
import { Fragment, useState } from "react";

import type { AdminReportGroup } from "../integrations/tanstack-query/api-reports.functions";

import { AdminReviewVisibilityButton } from "../components/AdminReviewVisibilityButton";
import { RestrictedMarkdownContent } from "../components/restricted-markdown-content";
import { Badge } from "../design-system/badge";
import { Button } from "../design-system/button";
import { Card, CardBody, CardHeader, CardTitle } from "../design-system/card";
import {
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
} from "../design-system/dialog";
import { Flex } from "../design-system/flex";
import { Link } from "../design-system/link";
import { Page } from "../design-system/page";
import { Separator } from "../design-system/separator";
import { StarRating } from "../design-system/star-rating";
import { TextArea } from "../design-system/text-area";
import { uiColor } from "../design-system/theme/color.stylex";
import { radius } from "../design-system/theme/radius.stylex";
import {
  gap,
  horizontalSpace,
  verticalSpace,
} from "../design-system/theme/semantic-spacing.stylex";
import { Body, Heading1, SmallBody } from "../design-system/typography";
import { Text } from "../design-system/typography/text";
import { reportsApi } from "../integrations/tanstack-query/api-reports.functions";
import { reportReasonLabel } from "../lib/content-reports";
import { getDirectoryListingSlug } from "../lib/directory-listing-slugs";

export const Route = createFileRoute(
  "/_header-layout/_admin-layout/admin/reports",
)({
  loader: async ({ context }) => {
    await context.queryClient.ensureQueryData(
      reportsApi.getContentReportsQueryOptions,
    );
  },
  component: AdminReportsPage,
});

const styles = stylex.create({
  page: {
    paddingBottom: verticalSpace["10xl"],
    paddingTop: verticalSpace["6xl"],
  },
  section: {
    maxWidth: "60rem",
  },
  listStack: {
    gap: gap["3xl"],
  },
  row: {
    gap: gap.md,
    alignItems: "center",
    flexWrap: "wrap",
    justifyContent: "space-between",
    width: "100%",
  },
  listingRow: {
    gap: gap.md,
    alignItems: "center",
    minWidth: 0,
  },
  listingIcon: {
    borderRadius: "8px",
    flexShrink: 0,
    objectFit: "cover",
    height: "32px",
    width: "32px",
  },
  quote: {
    borderRadius: radius.md,
    backgroundColor: uiColor.component1,
    maxWidth: "100%",
    paddingBottom: verticalSpace.lg,
    paddingLeft: horizontalSpace.lg,
    paddingRight: horizontalSpace.lg,
    paddingTop: verticalSpace.lg,
  },
  reportList: {
    borderLeftColor: uiColor.border2,
    borderLeftStyle: "solid",
    borderLeftWidth: 3,
    paddingLeft: horizontalSpace.md,
  },
  actions: {
    gap: gap.md,
    flexWrap: "wrap",
  },
});

const ProductLink = createLink(Link);

function formatDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function bskyProfileUrl(didOrHandle: string) {
  return `https://bsky.app/profile/${encodeURIComponent(didOrHandle)}`;
}

function subjectInput(group: AdminReportGroup) {
  return group.review
    ? {
        subjectType: "review" as const,
        listingId: group.listing.id,
        reviewId: group.review.id,
      }
    : { subjectType: "listing" as const, listingId: group.listing.id };
}

function useInvalidateReports() {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: ["admin"] });
    await queryClient.invalidateQueries({ queryKey: ["storeListings"] });
  };
}

function AdminReportsPage() {
  const { data } = useSuspenseQuery(reportsApi.getContentReportsQueryOptions);

  return (
    <Page.Root variant="large" style={styles.page}>
      <Flex direction="column" gap="6xl" style={styles.section}>
        <Heading1>Reports</Heading1>
        <SmallBody>
          Listings and reviews people have flagged. Reports on the same thing
          are grouped; acting on a group closes all of its reports. Hidden
          reviews stay in the reviewer's repo but disappear from AT Store and
          stop counting toward the rating.
        </SmallBody>

        <Card>
          <CardHeader>
            <CardTitle>Open ({data.open.length})</CardTitle>
          </CardHeader>
          <CardBody>
            {data.open.length === 0 ? (
              <Body>Nothing to review.</Body>
            ) : (
              <Flex direction="column" style={styles.listStack}>
                {data.open.map((group, i) => (
                  <Fragment key={group.key}>
                    <ReportGroup group={group} isOpen />
                    {i < data.open.length - 1 && <Separator />}
                  </Fragment>
                ))}
              </Flex>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recently resolved</CardTitle>
          </CardHeader>
          <CardBody>
            {data.resolved.length === 0 ? (
              <Body>None.</Body>
            ) : (
              <Flex direction="column" style={styles.listStack}>
                {data.resolved.map((group, i) => (
                  <Fragment key={group.key}>
                    <ReportGroup group={group} isOpen={false} />
                    {i < data.resolved.length - 1 && <Separator />}
                  </Fragment>
                ))}
              </Flex>
            )}
          </CardBody>
        </Card>
      </Flex>
    </Page.Root>
  );
}

function ReportGroup({
  group,
  isOpen,
}: {
  group: AdminReportGroup;
  isOpen: boolean;
}) {
  const { listing, review } = group;
  const productId = getDirectoryListingSlug({
    name: listing.name,
    slug: listing.slug,
  });

  return (
    <Flex direction="column" gap="2xl">
      <Flex style={styles.row}>
        <Flex style={styles.listingRow}>
          <Badge size="sm" variant={review ? "default" : "primary"}>
            {review ? "Review" : "Listing"}
          </Badge>
          <ProductLink to="/products/$productId" params={{ productId }}>
            <Flex style={styles.listingRow}>
              {listing.iconUrl ? (
                <img
                  src={listing.iconUrl}
                  alt=""
                  {...stylex.props(styles.listingIcon)}
                />
              ) : null}
              <Body>{listing.name}</Body>
            </Flex>
          </ProductLink>
          {listing.verificationStatus === "verified" ? null : (
            <Badge size="sm" variant="critical">
              {listing.verificationStatus}
            </Badge>
          )}
          {review?.hiddenAt ? (
            <Badge size="sm" variant="warning">
              Hidden
            </Badge>
          ) : null}
        </Flex>
        <Text size="sm" variant="secondary">
          {group.reports.length}{" "}
          {group.reports.length === 1 ? "report" : "reports"}
        </Text>
      </Flex>

      {review ? (
        <Flex direction="column" gap="md">
          <Flex style={styles.listingRow}>
            <StarRating rating={review.rating} showReviewCount={false} />
            <Link
              href={bskyProfileUrl(review.authorHandle ?? review.authorDid)}
              rel="noopener noreferrer"
              target="_blank"
            >
              <Text size="sm" weight="semibold">
                {review.authorDisplayName ??
                  (review.authorHandle
                    ? `@${review.authorHandle}`
                    : review.authorDid)}
              </Text>
            </Link>
            <Text size="xs" variant="secondary">
              {formatDate(review.reviewCreatedAt)}
            </Text>
          </Flex>
          {review.text?.trim() ? (
            <div {...stylex.props(styles.quote)}>
              <RestrictedMarkdownContent
                compact
                content={review.text}
                paragraphVariant="secondary"
              />
            </div>
          ) : (
            <Text size="sm" variant="secondary">
              (No review text.)
            </Text>
          )}
        </Flex>
      ) : null}

      <Flex direction="column" gap="lg" style={styles.reportList}>
        {group.reports.map((report) => (
          <Flex key={report.id} direction="column" gap="xs">
            <Flex gap="md" align="center" wrap>
              <Text size="sm" weight="semibold">
                {reportReasonLabel(report.reason)}
              </Text>
              <Text size="xs" variant="secondary">
                by{" "}
                <Link
                  href={bskyProfileUrl(
                    report.reporterHandle ?? report.reporterDid,
                  )}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  {report.reporterHandle
                    ? `@${report.reporterHandle}`
                    : report.reporterDid}
                </Link>{" "}
                · {formatDate(report.createdAt)}
              </Text>
              {isOpen ? null : (
                <Badge
                  size="sm"
                  variant={report.status === "actioned" ? "success" : "default"}
                >
                  {report.status === "actioned" ? "Actioned" : "Dismissed"}
                </Badge>
              )}
            </Flex>
            {report.details ? (
              <Text size="sm" variant="secondary">
                {report.details}
              </Text>
            ) : null}
          </Flex>
        ))}
      </Flex>

      {isOpen ? (
        <OpenReportActions group={group} />
      ) : review?.hiddenAt ? (
        <Flex style={styles.actions}>
          <AdminReviewVisibilityButton reviewId={review.id} isHidden />
        </Flex>
      ) : null}
    </Flex>
  );
}

function OpenReportActions({ group }: { group: AdminReportGroup }) {
  const invalidate = useInvalidateReports();
  const resolve = useMutation({
    mutationFn: async (action: "dismiss" | "hide_review") =>
      reportsApi.resolveContentReports({
        data: { subject: subjectInput(group), action },
      }),
    onSuccess: invalidate,
  });

  return (
    <Flex direction="column" gap="md">
      <Flex style={styles.actions}>
        {group.review ? (
          <Button
            variant="critical"
            size="sm"
            isPending={resolve.isPending && resolve.variables === "hide_review"}
            isDisabled={resolve.isPending}
            onPress={() => resolve.mutate("hide_review")}
          >
            Hide review
          </Button>
        ) : group.listing.verificationStatus === "verified" ? (
          <RejectListingFromReportDialog group={group} />
        ) : null}
        <Button
          variant="secondary"
          size="sm"
          isPending={resolve.isPending && resolve.variables === "dismiss"}
          isDisabled={resolve.isPending}
          onPress={() => resolve.mutate("dismiss")}
        >
          Dismiss
        </Button>
      </Flex>
      {resolve.isError ? (
        <SmallBody variant="critical">
          {resolve.error instanceof Error
            ? resolve.error.message
            : "Couldn't resolve these reports."}
        </SmallBody>
      ) : null}
    </Flex>
  );
}

function RejectListingFromReportDialog({ group }: { group: AdminReportGroup }) {
  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState("");
  const invalidate = useInvalidateReports();
  const reject = useMutation({
    mutationFn: async () =>
      reportsApi.resolveContentReports({
        data: {
          subject: subjectInput(group),
          action: "reject_listing",
          notes: reason.trim(),
        },
      }),
    onSuccess: async () => {
      setIsOpen(false);
      await invalidate();
    },
  });

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      trigger={
        <Button variant="critical" size="sm">
          Reject listing
        </Button>
      }
    >
      <DialogHeader>Reject {group.listing.name}?</DialogHeader>
      <DialogDescription>
        The listing is hidden from AT Store and its owner sees the reason below.
        All open reports on it are closed.
      </DialogDescription>
      <DialogBody>
        <TextArea
          label="Rejection reason"
          placeholder="Explain why — required to reject."
          rows={3}
          value={reason}
          onChange={setReason}
        />
        {reject.isError ? (
          <SmallBody variant="critical">
            {reject.error instanceof Error
              ? reject.error.message
              : "Couldn't reject this listing."}
          </SmallBody>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button slot="close" variant="secondary">
          Cancel
        </Button>
        <Button
          variant="critical"
          isPending={reject.isPending}
          isDisabled={reason.trim().length === 0 || reject.isPending}
          onPress={() => reject.mutate()}
        >
          Reject
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
