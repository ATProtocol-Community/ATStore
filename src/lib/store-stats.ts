import type { BrowseListing } from "./browse-listings";

import {
  buildBrowseFacets,
  getBrowseFilters,
  listingHasExtra,
} from "./browse-listings";
import { shouldOmitUrlMentionsForBlueskyPlatformListing } from "./directory-categories";

export const metrics = [
  "listings",
  "favorites",
  "reviews",
  "mentions",
] as const;
export type Metric = (typeof metrics)[number];
export const periods = { "7d": 7, "30d": 30, "12w": 12, "52w": 52 };
export type StatsSearch = {
  has?: "spaces" | "open-source";
  range?: keyof typeof periods;
  metric?: Metric;
  date?: string;
  page?: number;
};

export function validateStatsSearch(raw: Record<string, unknown>): StatsSearch {
  const metric = metrics.find((key) => raw.metric === key);
  const range = raw.range;
  return {
    has:
      raw.has === "spaces" || raw.has === "open-source" ? raw.has : undefined,
    range:
      range === "7d" || range === "30d" || range === "12w" || range === "52w"
        ? range
        : undefined,
    metric,
    date:
      typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)
        ? raw.date
        : undefined,
    page:
      typeof raw.page === "number" &&
      Number.isSafeInteger(raw.page) &&
      raw.page > 1
        ? raw.page
        : undefined,
  };
}

export interface DayCount {
  id: string;
  day: string;
  count: number;
  byUrl?: boolean;
}
export interface Activity {
  favorites: ReadonlyArray<DayCount>;
  reviews: ReadonlyArray<DayCount>;
  mentions: ReadonlyArray<DayCount>;
}
const dayMs = 86_400_000;
const totals = () => ({ listings: 0, favorites: 0, reviews: 0, mentions: 0 });
const perPage = 8;

function recentMonths(catalog: ReadonlyArray<BrowseListing>, now: Date) {
  return Array.from({ length: 6 }, (_, index) => {
    const month = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + index, 1),
    )
      .toISOString()
      .slice(0, 7);
    const created = catalog.filter(
      (item) =>
        item.createdAt.startsWith(month) &&
        Date.parse(item.createdAt) <= now.getTime(),
    );
    return {
      month,
      total: created.length,
      spaces: created.filter((item) => item.supportsSpaces).length,
      source: created.filter((item) => item.hasSourceLink).length,
      donations: created.filter((item) => item.acceptsDonations).length,
      official: created.filter((item) => item.productAccountHandle).length,
    };
  });
}

export function storeStats(
  catalog: ReadonlyArray<BrowseListing>,
  activity: Activity,
  search: StatsSearch,
  now = new Date(),
) {
  const range = search.range ?? "30d";
  const metric = search.metric ?? "listings";
  const size = periods[range];
  const weekly = range.endsWith("w");
  const step = (weekly ? 7 : 1) * dayMs;
  const asOf = now.toISOString();
  const today = Date.parse(asOf.slice(0, 10));
  const anchor = today - (weekly ? (now.getUTCDay() + 6) % 7 : 0) * dayMs;
  const first = anchor - (size - 1) * step;
  const buckets = Array.from({ length: size }, (_, i) => ({
    date: new Date(first + i * step).toISOString().slice(0, 10),
    priorDate: new Date(first + (i - size) * step).toISOString().slice(0, 10),
    current: totals(),
    previous: totals(),
  }));
  const selected = buckets.find((bucket) => bucket.date === search.date);
  const listings = catalog.filter(
    (item) => !search.has || listingHasExtra(item, search.has),
  );
  const byId = new Map(listings.map((item) => [item.id, item]));
  const rows = new Map<
    string,
    { item: BrowseListing; count: number; trend: Array<number> }
  >();
  const current = totals();
  const previous = totals();

  function record(
    key: Metric,
    item: BrowseListing,
    day: string,
    count: number,
  ) {
    const timestamp = Date.parse(day);
    if (timestamp > now.getTime()) return;
    const index = Math.floor((timestamp - first) / step);
    const bucket = buckets[index < 0 ? index + size : index];
    if (!bucket) return;
    if (index < 0) {
      bucket.previous[key] += count;
      previous[key] += count;
      return;
    }
    bucket.current[key] += count;
    current[key] += count;
    if (key !== metric) return;
    let row = rows.get(item.id);
    if (!row) {
      row = { item, count: 0, trend: Array.from({ length: size }, () => 0) };
      rows.set(item.id, row);
    }
    row.trend[index] += count;
    if (!selected || selected === bucket) row.count += count;
  }

  for (const item of listings) record("listings", item, item.createdAt, 1);
  for (const key of ["favorites", "reviews", "mentions"] as const) {
    for (const event of activity[key]) {
      const item = byId.get(event.id);
      if (
        !item ||
        (event.byUrl &&
          shouldOmitUrlMentionsForBlueskyPlatformListing(item.categorySlugs))
      )
        continue;
      record(key, item, event.day, event.count);
    }
  }
  const ranked = [...rows.values()]
    .filter((row) => row.count > 0)
    .toSorted(
      (a, b) =>
        b.count - a.count ||
        b.item.createdAt.localeCompare(a.item.createdAt) ||
        a.item.id.localeCompare(b.item.id),
    );
  const pages = Math.max(1, Math.ceil(ranked.length / perPage));
  const page = Math.min(search.page ?? 1, pages);
  const leaders = ranked
    .slice((page - 1) * perPage, page * perPage)
    .map(({ item, count, trend }, i) => ({
      rank: (page - 1) * perPage + i + 1,
      name: item.name,
      slug: item.slug,
      iconUrl: item.iconUrl,
      tagline: item.tagline,
      createdAt: item.createdAt,
      spaces: item.supportsSpaces,
      count,
      trend,
      favorites: item.favoriteCount,
      reviews: item.reviewCount,
    }));
  const { tags, data, extras } = buildBrowseFacets(
    listings,
    getBrowseFilters({}),
  );
  return {
    asOf,
    months: recentMonths(catalog, now),
    metric,
    range,
    weekly,
    buckets,
    current,
    previous,
    selected: selected?.date,
    leaders,
    page,
    pages,
    matched: ranked.length,
    total: listings.length,
    reviews: listings.reduce((sum, item) => sum + item.reviewCount, 0),
    favorites: listings.reduce((sum, item) => sum + item.favoriteCount, 0),
    tags: tags.filter((tag) => tag.count > 0).slice(0, 8),
    producers: data.slice(0, 8),
    extras,
    ratings: [5, 4, 3, 2, 1].map((stars) => ({
      stars,
      count: listings.filter(
        (item) => item.rating !== null && Math.round(item.rating) === stars,
      ).length,
    })),
  };
}

export type StatsData = ReturnType<typeof storeStats>;
