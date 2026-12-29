import type { SatoriOptions } from "satori";

import { createFileRoute } from "@tanstack/react-router";
import { db } from "#/db/index.server";
import * as schema from "#/db/schema";
import { directoryListingXrpcHelpers } from "#/integrations/tanstack-query/api-directory-listings.functions";
import { loadAppleEmojiAsset } from "#/lib/og-emoji.server";
import { getOgFonts } from "#/lib/og-fonts.server";
import { loadOgIcons } from "#/lib/og-icons.server";
import { OgIconWall, OgWallCard } from "#/lib/og-wall-card";
import {
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  renderOg,
} from "#/lib/render-og.server";
import { eq } from "drizzle-orm";
import satori from "satori";

import {
  formatAppTagCount,
  formatAppTagLabel,
  getAppTagSlug,
} from "../lib/app-tag-metadata";
import { filterAndSortBrowseListings } from "../lib/browse-listings";
import { GAMES_APP_TAG_SLUG } from "../lib/game-listing";

/** Icons of the section's listings, most popular first. Matches what `/games` and `/apps` list. */
async function getSectionIconUrls(
  tagSlug: string,
): Promise<Array<string | null>> {
  const {
    getCachedBrowseListings,
    listingPublicWhere,
    orderByPopularListingSort,
  } = directoryListingXrpcHelpers;

  if (tagSlug === GAMES_APP_TAG_SLUG) {
    const table = schema.storeListings;
    const rows = await db
      .select({ iconUrl: table.iconUrl })
      .from(table)
      .where(listingPublicWhere(table, eq(table.listingType, "game")))
      .orderBy(...orderByPopularListingSort(table));
    return rows.map((row) => row.iconUrl);
  }

  const catalog = await getCachedBrowseListings({ db, schema });
  return filterAndSortBrowseListings(
    catalog.filter(
      (listing) =>
        !listing.categorySlugs.some((slug) => slug.startsWith("protocol/")),
    ),
    { tag: tagSlug },
  ).map((listing) => listing.iconUrl);
}

function getDescription(isGames: boolean, count: number | null) {
  if (isGames) {
    const games =
      count === null ? "Games" : `${count} ${count === 1 ? "game" : "games"}`;
    return `${games} built on the AT Protocol. Play with the one account you already have.`;
  }
  const apps = count === null ? "Apps" : formatAppTagCount(count);
  return `${apps} for the Atmosphere, working with the one account you already have.`;
}

export const Route = createFileRoute("/og/tag")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { searchParams } = new URL(request.url);
          const tag = searchParams.get("tag")?.trim() ?? "";
          const tagSlug = getAppTagSlug(tag);
          if (!tagSlug) {
            return new Response("Missing tag.", {
              status: 400,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            });
          }

          const label = (
            searchParams.get("label")?.trim() || formatAppTagLabel(tag)
          ).slice(0, 64);
          const countRaw = searchParams.get("count")?.trim() ?? "";
          const count = /^\d{1,6}$/.test(countRaw) ? Number(countRaw) : null;

          const [fonts, { icons, complete }] = await Promise.all([
            getOgFonts("site"),
            getSectionIconUrls(tagSlug).then((urls) => loadOgIcons(urls)),
          ]);

          const svg = await satori(
            <OgWallCard
              title={label}
              description={getDescription(
                tagSlug === GAMES_APP_TAG_SLUG,
                count,
              )}
              wall={<OgIconWall icons={icons} />}
            />,
            {
              width: OG_IMAGE_WIDTH,
              height: OG_IMAGE_HEIGHT,
              fonts,
              loadAdditionalAsset: loadAppleEmojiAsset as NonNullable<
                SatoriOptions["loadAdditionalAsset"]
              >,
            },
          );

          return renderOg(svg, {
            // Don't let a card with missing icons stick around in caches.
            cacheControl: complete
              ? "public, max-age=3600"
              : "public, max-age=60",
          });
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : "Could not render OG tag image.";

          return new Response(message, {
            status: 500,
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
            },
          });
        }
      },
    },
  },
});
