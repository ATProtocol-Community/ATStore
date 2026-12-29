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
import { loadOgIcon, loadOgIcons } from "#/lib/og-icons.server";
import { OgIconWall, OgStatRow, OgWallCard } from "#/lib/og-wall-card";
import { and, avg, count, desc, eq, isNull } from "drizzle-orm";

function isPlausiblePublicDid(value: string) {
  return value.startsWith("did:") && value.length >= 12 && value.length <= 2048;
}

function formatDidShort(did: string) {
  return did.length <= 28 ? did : `${did.slice(0, 16)}…${did.slice(-6)}`;
}

const compactNumber = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** Card for a profile: who they are, next to a wall of the apps they've favorited. */
export const Route = createFileRoute("/og/profile")({
  server: {
    handlers: {
      GET: ({ request }) =>
        handleOg(async () => {
          const did =
            new URL(request.url).searchParams.get("did")?.trim() ?? "";
          if (!isPlausiblePublicDid(did)) return ogError("Invalid did.", 400);

          const reviews = schema.storeListingReviews;
          const favorites = schema.storeListingFavorites;
          const listings = schema.storeListings;
          const verified = eq(listings.verificationStatus, "verified");

          const [profile, [reviewStats], favoriteRows] = await Promise.all([
            fetchBlueskyPublicProfileFields(did),
            db
              .select({ count: count(), rating: avg(reviews.rating) })
              .from(reviews)
              .innerJoin(listings, eq(reviews.storeListingId, listings.id))
              .where(
                and(
                  eq(reviews.authorDid, did),
                  isNull(reviews.hiddenAt),
                  verified,
                ),
              ),
            db
              .select({ iconUrl: listings.iconUrl })
              .from(favorites)
              .innerJoin(listings, eq(favorites.storeListingId, listings.id))
              .where(and(eq(favorites.authorDid, did), verified))
              .orderBy(desc(favorites.favoriteCreatedAt)),
          ]);

          const [avatar, { icons, complete }] = await Promise.all([
            loadOgIcon(profile?.avatarUrl),
            loadOgIcons(favoriteRows.map((row) => row.iconUrl)),
          ]);

          const handle = profile?.handle?.trim().replace(/^@/, "");
          const name =
            profile?.displayName?.trim() ||
            (handle ? `@${handle}` : formatDidShort(did));
          const reviewCount = reviewStats?.count ?? 0;
          const stats = [
            {
              value: compactNumber.format(favoriteRows.length),
              label: favoriteRows.length === 1 ? "Favorite" : "Favorites",
            },
            {
              value: compactNumber.format(reviewCount),
              label: reviewCount === 1 ? "Review" : "Reviews",
            },
          ];
          if (reviewCount > 0) {
            stats.push({
              value: Number(reviewStats?.rating ?? 0).toFixed(1),
              label: "Average rating",
            });
          }

          // Without favorites, the avatar takes the wall.
          const showAvatarOnWall = icons.length === 0;
          return renderOgCard(
            <OgWallCard
              lead={
                avatar && !showAvatarOnWall ? (
                  <img
                    alt=""
                    src={avatar.src}
                    width={112}
                    height={112}
                    style={{ borderRadius: 56 }}
                  />
                ) : null
              }
              title={truncateOgText(name, 36)}
              description={handle && !name.startsWith("@") ? `@${handle}` : ""}
              footer={
                favoriteRows.length > 0 || reviewCount > 0 ? (
                  <OgStatRow stats={stats} />
                ) : null
              }
              wall={
                <OgIconWall
                  icons={showAvatarOnWall && avatar ? [avatar.src] : icons}
                />
              }
            />,
            { complete: complete && (Boolean(avatar) || !profile?.avatarUrl) },
          );
        }),
    },
  },
});
