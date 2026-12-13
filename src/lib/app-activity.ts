import type { BrowseListing } from "./browse-listings";
import type { Activity } from "./store-stats";

import { includeEvent } from "./store-stats";

const hour = 3_600_000;
const day = 24 * hour;
const counts = () => ({ mentions: 0, favorites: 0, reviews: 0 });

export function parseActivityParams(params: URLSearchParams) {
  const range = params.get("range") ?? "24h";
  const age = params.get("maxAgeDays") ?? "30";
  if (range !== "24h" && range !== "7d") return null;
  if (age !== "all" && !/^[1-9]\d{0,3}$/.test(age)) return null;
  return { range, maxAgeDays: age === "all" ? null : Number(age) } as const;
}

export function appActivity(
  listings: ReadonlyArray<BrowseListing>,
  activity: Activity,
  options: NonNullable<ReturnType<typeof parseActivityParams>>,
  now = new Date(),
) {
  const { range, maxAgeDays } = options;
  const end = Math.floor(now.getTime() / hour) * hour;
  const width = range === "24h" ? day : 7 * day;
  const start = end - width;
  const previousStart = start - width;
  const cutoff =
    maxAgeDays === null ? -Infinity : now.getTime() - maxAgeDays * day;
  const rows = new Map<
    string,
    {
      item: BrowseListing;
      current: ReturnType<typeof counts>;
      previous: ReturnType<typeof counts>;
    }
  >();
  for (const item of listings) {
    const created = Date.parse(item.createdAt);
    if (created >= cutoff && created <= now.getTime())
      rows.set(item.id, { item, current: counts(), previous: counts() });
  }
  for (const key of ["mentions", "favorites", "reviews"] as const) {
    for (const event of activity[key]) {
      const row = rows.get(event.id);
      if (!row || !includeEvent(row.item, event)) continue;
      const time = Date.parse(event.day);
      if (time >= previousStart && time < end) {
        const period = time >= start ? row.current : row.previous;
        period[key] += event.count;
      }
    }
  }
  const apps = [...rows.values()]
    .map(({ item, current, previous }) => ({
      slug: item.slug,
      name: item.name,
      tagline: item.tagline,
      uri: item.atUri ?? null,
      path: "/products/" + encodeURIComponent(item.slug),
      handle: item.productAccountHandle,
      did: item.productAccountDid ?? null,
      listedAt: item.createdAt,
      supportsSpaces: item.supportsSpaces,
      current,
      previous,
      delta: {
        mentions: current.mentions - previous.mentions,
        favorites: current.favorites - previous.favorites,
        reviews: current.reviews - previous.reviews,
      },
    }))
    .toSorted(
      (a, b) =>
        b.delta.mentions - a.delta.mentions ||
        b.current.mentions - a.current.mentions ||
        b.listedAt.localeCompare(a.listedAt) ||
        a.slug.localeCompare(b.slug),
    );
  return {
    asOf: now.toISOString(),
    range,
    maxAgeDays,
    previousStart: new Date(previousStart).toISOString(),
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    apps,
  };
}
