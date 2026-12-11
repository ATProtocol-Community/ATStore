import type { BrowseListing } from "./browse-listings";

import { sortBrowseListings } from "./browse-listings";

export type StatsSearch = { has?: "spaces"; week?: string };

export function validateStatsSearch(
  search: Record<string, unknown>,
): StatsSearch {
  return {
    has: search.has === "spaces" ? "spaces" : undefined,
    week:
      typeof search.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(search.week)
        ? search.week
        : undefined,
  };
}

const DAY = 86_400_000;

function summary({
  id,
  slug,
  name,
  iconUrl,
  createdAt,
  favoriteCount,
}: BrowseListing) {
  return { id, slug, name, iconUrl, createdAt, favoriteCount };
}

export function storeStats(
  catalog: ReadonlyArray<BrowseListing>,
  search: StatsSearch,
  now = new Date(),
) {
  const listings =
    search.has === "spaces"
      ? catalog.filter((item) => item.supportsSpaces)
      : catalog;
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const monday = today - ((now.getUTCDay() + 6) % 7) * DAY;
  const start = monday - 11 * 7 * DAY;
  const weeks = Array.from({ length: 12 }, (_, i) => ({
    date: new Date(start + i * 7 * DAY).toISOString().slice(0, 10),
    count: 0,
    spaces: 0,
  }));
  const selected = weeks.find((week) => week.date === search.week);
  const matches: Array<BrowseListing> = [];
  let reviews = 0;
  let favorites = 0;
  let spaces = 0;
  for (const listing of listings) {
    reviews += listing.reviewCount;
    favorites += listing.favoriteCount;
    if (listing.supportsSpaces) spaces++;
    const created = Date.parse(listing.createdAt);
    const week = weeks[Math.floor((created - start) / (7 * DAY))];
    if (week && created <= now.getTime()) {
      week.count++;
      if (listing.supportsSpaces) week.spaces++;
      if (week === selected) matches.push(listing);
    }
  }
  const pool = selected ? matches : listings;
  return {
    total: listings.length,
    reviews,
    favorites,
    spaces,
    weeks,
    selected,
    newest: sortBrowseListings(pool, "newest")
      .slice(0, 8)
      .map((item) => summary(item)),
    favoritesRank: sortBrowseListings(
      pool.filter((item) => item.favoriteCount > 0),
      "favorites",
    )
      .slice(0, 8)
      .map((item) => summary(item)),
  };
}
