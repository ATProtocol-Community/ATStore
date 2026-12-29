import { createFileRoute } from "@tanstack/react-router";
import { db } from "#/db/index.server";
import * as schema from "#/db/schema";
import { directoryListingXrpcHelpers } from "#/integrations/tanstack-query/api-directory-listings.functions";
import {
  handleOg,
  ogError,
  renderOgCard,
  truncateOgText,
} from "#/lib/og-card.server";
import { loadOgIcons } from "#/lib/og-icons.server";
import { OgIconWall, OgWallCard } from "#/lib/og-wall-card";
import { eq } from "drizzle-orm";

import {
  formatAppTagCount,
  formatAppTagLabel,
  getAppTagSlug,
} from "../lib/app-tag-metadata";
import { filterAndSortBrowseListings } from "../lib/browse-listings";
import { getDirectoryCategoryTitle } from "../lib/directory-categories";
import { GAMES_APP_TAG_SLUG } from "../lib/game-listing";

type Section = { tag: string } | { in: string };

/** Icons of the section's listings, most popular first. Matches what `/games` and `/apps` list. */
async function getSectionIconUrls(
  section: Section,
): Promise<Array<string | null>> {
  const {
    getCachedBrowseListings,
    listingPublicWhere,
    orderByPopularListingSort,
  } = directoryListingXrpcHelpers;

  if ("tag" in section && section.tag === GAMES_APP_TAG_SLUG) {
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
    section,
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

/** Card for a tag (`?tag=music`) or a category (`?category=apps/bluesky/client`). */
export const Route = createFileRoute("/og/tag")({
  server: {
    handlers: {
      GET: ({ request }) =>
        handleOg(async () => {
          const { searchParams } = new URL(request.url);
          const category = searchParams.get("category")?.trim() ?? "";
          const tag = searchParams.get("tag")?.trim() ?? "";
          const tagSlug = getAppTagSlug(tag);
          if (!category && !tagSlug) {
            return ogError("Missing tag or category.", 400);
          }

          const label =
            searchParams.get("label")?.trim() ||
            (category
              ? getDirectoryCategoryTitle(category)
              : formatAppTagLabel(tag));
          const countRaw = searchParams.get("count")?.trim() ?? "";
          const count = /^\d{1,6}$/.test(countRaw) ? Number(countRaw) : null;
          const { icons, complete } = await loadOgIcons(
            await getSectionIconUrls(
              category ? { in: category } : { tag: tagSlug },
            ),
          );

          return renderOgCard(
            <OgWallCard
              title={truncateOgText(label, 64)}
              description={getDescription(
                !category && tagSlug === GAMES_APP_TAG_SLUG,
                count,
              )}
              wall={<OgIconWall icons={icons} />}
            />,
            { complete },
          );
        }),
    },
  },
});
