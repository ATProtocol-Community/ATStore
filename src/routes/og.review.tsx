import { createFileRoute } from "@tanstack/react-router";
import { db } from "#/db/index.server";
import * as schema from "#/db/schema";
import { fetchBlueskyPublicProfileFields } from "#/lib/bluesky-public-profile";
import {
  handleOg,
  ogError,
  renderOgCard,
  truncateOgText,
} from "#/lib/og-card.server";
import { loadOgIcon } from "#/lib/og-icons.server";
import { OgByline, OgIconWall, OgStars, OgWallCard } from "#/lib/og-wall-card";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";

const searchSchema = z.object({ listingId: z.uuid(), reviewId: z.uuid() });

const TEXT_WIDTH = 690;
/** Wide characters (Japanese, Chinese, Korean) take about twice the room. */
const WIDE_CHARACTER =
  /[\u1100-\u11FF\u2E80-\u9FFF\uAC00-\uD7AF\uFF00-\uFFEF]/g;
const MAX_TEXT_LENGTH = 260;

function ReviewText({ text }: { text: string }) {
  const wide = text.match(WIDE_CHARACTER)?.length ?? 0;
  const excerpt = truncateOgText(
    text,
    wide > text.length / 2 ? MAX_TEXT_LENGTH / 2 : MAX_TEXT_LENGTH,
  );
  const length = excerpt.length + wide;
  const fontSize = length <= 60 ? 50 : length <= 140 ? 40 : 31;
  return (
    <div
      style={{
        display: "flex",
        fontFamily: "Mona Sans",
        fontSize,
        fontWeight: length <= 60 ? 700 : 400,
        letterSpacing: "-0.01em",
        lineHeight: 1.35,
      }}
    >
      {excerpt}
    </div>
  );
}

/** Card for one review: the stars, what they wrote, and the app's icon. */
export const Route = createFileRoute("/og/review")({
  server: {
    handlers: {
      GET: ({ request }) =>
        handleOg(async () => {
          const search = searchSchema.safeParse(
            Object.fromEntries(new URL(request.url).searchParams),
          );
          if (!search.success) {
            return ogError("Invalid listing or review id.", 400);
          }

          const listings = schema.storeListings;
          const reviews = schema.storeListingReviews;
          const [review] = await db
            .select({
              listingName: listings.name,
              iconUrl: listings.iconUrl,
              text: reviews.text,
              rating: reviews.rating,
              authorDid: reviews.authorDid,
              authorDisplayName: reviews.authorDisplayName,
              authorAvatarUrl: reviews.authorAvatarUrl,
            })
            .from(reviews)
            .innerJoin(listings, eq(reviews.storeListingId, listings.id))
            .where(
              and(
                eq(listings.verificationStatus, "verified"),
                eq(listings.id, search.data.listingId),
                eq(reviews.id, search.data.reviewId),
                isNull(reviews.hiddenAt),
              ),
            )
            .limit(1);
          if (!review) return ogError("Review not found.", 404);

          const profile = await fetchBlueskyPublicProfileFields(
            review.authorDid,
          );
          const avatarUrl = review.authorAvatarUrl || profile?.avatarUrl;
          const [icon, avatar] = await Promise.all([
            loadOgIcon(review.iconUrl),
            loadOgIcon(avatarUrl),
          ]);

          const handle = profile?.handle?.trim().replace(/^@/, "");
          const author =
            review.authorDisplayName?.trim() ||
            profile?.displayName?.trim() ||
            (handle ? `@${handle}` : "Someone");
          const listingName = truncateOgText(review.listingName, 40);
          // Line breaks would leave holes in a card this small.
          const text = review.text?.replaceAll(/\s+/g, " ").trim();

          return renderOgCard(
            <OgWallCard
              textWidth={TEXT_WIDTH}
              lead={<OgStars rating={review.rating} size={46} />}
              title={
                text ? (
                  <ReviewText text={text} />
                ) : (
                  `Rated ${listingName} ${review.rating} out of 5`
                )
              }
              footer={
                <OgByline
                  image={avatar?.src ?? null}
                  name={truncateOgText(author, 36)}
                  detail={`Review of ${listingName}`}
                />
              }
              wall={
                <OgIconWall
                  icons={icon ? [icon.src] : []}
                  left={TEXT_WIDTH + 60}
                  focusX={1020}
                />
              }
            />,
            {
              complete:
                (Boolean(icon) || !review.iconUrl) &&
                (Boolean(avatar) || !avatarUrl),
            },
          );
        }),
    },
  },
});
