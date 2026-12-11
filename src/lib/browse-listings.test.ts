import { describe, expect, it } from "vitest";

import type { BrowseListing } from "./browse-listings";

import { appActivity, parseActivityParams } from "./app-activity";
import {
  buildBrowseFacets,
  getBrowseFilters,
  listingMatchesFilters,
  queryBrowseListings,
  sortBrowseListings,
  toggleBrowseFilter,
  validateBrowseSearch,
} from "./browse-listings";
import { storeStats, validateStatsSearch } from "./store-stats";

function listing(overrides: Partial<BrowseListing>): BrowseListing {
  return {
    id: overrides.name ?? "id",
    name: "Listing",
    slug: "listing",
    iconUrl: null,
    tagline: "",
    searchText: "",
    categorySlugs: [],
    appTags: [],
    rating: null,
    reviewCount: 0,
    favoriteCount: 0,
    productAccountHandle: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    popularRank: 0,
    dataNsids: [],
    hasAtUri: true,
    hasSourceLink: false,
    acceptsDonations: false,
    supportsSpaces: false,
    ...overrides,
  };
}

const graysky = listing({
  name: "Graysky",
  categorySlugs: ["apps/bluesky/client"],
  appTags: ["social"],
  rating: 4.7,
  reviewCount: 10,
  popularRank: 1,
  dataNsids: ["app.bsky.feed.post"],
});
const smokeSignal = listing({
  name: "Smoke Signal",
  categorySlugs: ["apps/smoke-signal"],
  appTags: ["events", "community"],
  rating: 4.2,
  reviewCount: 3,
  popularRank: 0,
  dataNsids: ["events.smokesignal.calendar.event", "app.bsky.feed.post"],
  hasSourceLink: true,
});
const pds = listing({
  name: "Stratos",
  categorySlugs: ["protocol/pds"],
  appTags: ["developer tool"],
  popularRank: 2,
});
const all = [graysky, smokeSignal, pds];

describe("validateBrowseSearch", () => {
  it("drops defaults and invalid values", () => {
    expect(
      validateBrowseSearch({
        sort: "popular",
        page: "1",
        rating: "2",
        has: "open-source,nope",
        tag: " social , social,games ",
      }),
    ).toEqual({
      q: undefined,
      in: undefined,
      tag: "social,games",
      data: undefined,
      rating: undefined,
      has: "open-source",
      sort: undefined,
      page: undefined,
    });
  });

  it("canonicalizes raw tags and slugs", () => {
    expect(
      validateBrowseSearch({ tag: "developer tool,personal-page,Social" }).tag,
    ).toBe("developer,personal-page,social");
  });

  it("keeps non-default sort, rating and page", () => {
    const search = validateBrowseSearch({ sort: "rating", rating: 4, page: 3 });
    expect(search.sort).toBe("rating");
    expect(search.rating).toBe(4);
    expect(search.page).toBe(3);
  });
});

describe("listingMatchesFilters", () => {
  const match = (search: Record<string, unknown>) =>
    all
      .filter((l) =>
        listingMatchesFilters(
          l,
          getBrowseFilters(validateBrowseSearch(search)),
        ),
      )
      .map((l) => l.name);

  it("treats `apps` as top-level apps only", () => {
    expect(match({ in: "apps" })).toEqual(["Smoke Signal"]);
  });

  it("matches a category and its descendants", () => {
    expect(match({ in: "apps/bluesky" })).toEqual(["Graysky"]);
    expect(match({ in: "protocol" })).toEqual(["Stratos"]);
  });

  it("ORs within a facet and ANDs across facets", () => {
    expect(match({ tag: "social,events" })).toEqual([
      "Graysky",
      "Smoke Signal",
    ]);
    expect(match({ tag: "social,events", has: "open-source" })).toEqual([
      "Smoke Signal",
    ]);
  });

  it("filters to apps that support Spaces", () => {
    const forum = listing({ name: "Forum", supportsSpaces: true });
    const filters = getBrowseFilters(validateBrowseSearch({ has: "spaces" }));
    expect(
      [...all, forum]
        .filter((l) => listingMatchesFilters(l, filters))
        .map((l) => l.name),
    ).toEqual(["Forum"]);
  });

  it("matches tags by slug", () => {
    expect(match({ tag: "developer" })).toEqual(["Stratos"]);
  });

  it("groups data by producer", () => {
    expect(match({ data: "app.bsky" })).toEqual(["Graysky", "Smoke Signal"]);
    expect(match({ data: "events.smokesignal" })).toEqual(["Smoke Signal"]);
  });

  it("searches name, tags and category labels", () => {
    expect(match({ q: "client" })).toEqual(["Graysky"]);
    expect(match({ q: "COMMUNITY" })).toEqual(["Smoke Signal"]);
  });

  it("filters by minimum rating", () => {
    expect(match({ rating: 4.5 })).toEqual(["Graysky"]);
  });
});

describe("sortBrowseListings", () => {
  it("sorts by popular rank by default", () => {
    expect(sortBrowseListings(all, "popular").map((l) => l.name)).toEqual([
      "Smoke Signal",
      "Graysky",
      "Stratos",
    ]);
  });

  it("puts unrated listings last when sorting by rating", () => {
    expect(sortBrowseListings(all, "rating").map((l) => l.name)).toEqual([
      "Graysky",
      "Smoke Signal",
      "Stratos",
    ]);
  });
});

describe("buildBrowseFacets", () => {
  it("counts each facet ignoring its own selection", () => {
    const facets = buildBrowseFacets(all, getBrowseFilters({ tag: "social" }));
    expect(facets.tags.find((t) => t.id === "events")?.count).toBe(1);
    expect(facets.categories.find((c) => c.id === "apps")?.count).toBe(0);
  });

  it("builds ecosystem branches without protocol tooling", () => {
    const facets = buildBrowseFacets(all, getBrowseFilters({}));
    const bluesky = facets.categories.find((c) => c.id === "apps/bluesky");
    expect(bluesky?.children?.map((c) => c.id)).toEqual([
      "apps/bluesky/client",
    ]);
    expect(facets.categories.map((c) => c.id)).toEqual([
      "apps",
      "apps/bluesky",
    ]);
  });

  it("only offers data producers shared by two or more listings", () => {
    const facets = buildBrowseFacets(all, getBrowseFilters({}));
    expect(facets.data.map((d) => d.id)).toEqual(["app.bsky"]);
    expect(facets.data[0]?.label).toBe("bsky.app");
  });
});

describe("toggleBrowseFilter", () => {
  it("adds and removes values and resets the page", () => {
    const added = toggleBrowseFilter(
      { tag: "social", page: 3 },
      "tags",
      "games",
    );
    expect(added).toEqual({ tag: "social,games", page: undefined });
    expect(toggleBrowseFilter(added, "tags", "social").tag).toBe("games");
    expect(toggleBrowseFilter({ rating: 4 }, "minRating", "4").rating).toBe(
      undefined,
    );
  });
});

describe("queryBrowseListings", () => {
  const many = Array.from({ length: 30 }, (_, index) =>
    listing({
      id: `l${index}`,
      name: `Listing ${index}`,
      popularRank: index,
      searchText: "a very long description",
      appTags: index % 2 === 0 ? ["social"] : ["games"],
    }),
  );

  it("returns one page of trimmed cards with totals", () => {
    const page = queryBrowseListings(many, { page: 2 });
    expect(page.total).toBe(30);
    expect(page.totalListings).toBe(30);
    expect(page.totalPages).toBe(2);
    expect(page.page).toBe(2);
    expect(page.results.map((r) => r.id)).toEqual([
      "l24",
      "l25",
      "l26",
      "l27",
      "l28",
      "l29",
    ]);
    expect(page.results[0]).not.toHaveProperty("searchText");
  });

  it("clamps out-of-range pages and filters before paginating", () => {
    const page = queryBrowseListings(many, { tag: "games", page: 9 });
    expect(page.total).toBe(15);
    expect(page.totalPages).toBe(1);
    expect(page.page).toBe(1);
    expect(page.facets.tags.find((t) => t.id === "social")?.count).toBe(15);
  });
});

describe("store stats", () => {
  const now = new Date("2026-01-05T08:00:00Z");
  const sunday = listing({
    name: "Sunday",
    createdAt: "2026-01-04T23:59:59.999Z",
    favoriteCount: 4,
  });
  const monday = listing({
    name: "Monday",
    createdAt: "2026-01-05T00:00:00Z",
    supportsSpaces: true,
    reviewCount: 2,
  });
  const old = listing({
    name: "Old",
    createdAt: "2025-01-01T00:00:00Z",
    favoriteCount: 6,
  });
  const catalog = [sunday, monday, old];

  const activity = {
    favorites: [
      { id: old.id, day: "2026-01-04", count: 2 },
      { id: monday.id, day: "2026-01-05", count: 1 },
      { id: sunday.id, day: "2025-12-29", count: 3 },
    ],
    reviews: [{ id: monday.id, day: "2026-01-05", count: 2 }],
    mentions: [
      { id: old.id, day: "2026-01-05", count: 5 },
      { id: "private", day: "2026-01-05", count: 80 },
    ],
  };

  it("ranks recent apps by mention growth across complete hours", () => {
    const recent = {
      ...sunday,
      atUri: "at://did:plc:example/fyi.atstore.listing.detail/self",
    };
    const feed = appActivity(
      [recent, monday, old],
      {
        ...activity,
        mentions: [
          ...activity.mentions,
          { id: sunday.id, day: "2026-01-03T08:00:00Z", count: 10 },
          { id: sunday.id, day: "2026-01-04T08:00:00Z", count: 11 },
          { id: monday.id, day: "2026-01-03T07:59:59Z", count: 7 },
          { id: monday.id, day: "2026-01-05T07:59:59Z", count: 4 },
          { id: monday.id, day: "2026-01-05T08:00:00Z", count: 8 },
        ],
      },
      { range: "24h", maxAgeDays: 30 },
      new Date("2026-01-05T08:15:00Z"),
    );
    expect(feed.end).toBe(now.toISOString());
    expect(feed.apps).toMatchObject([
      {
        name: "Monday",
        supportsSpaces: true,
        current: { mentions: 4, favorites: 1, reviews: 2 },
        previous: { mentions: 0 },
        delta: { mentions: 4, favorites: 1, reviews: 2 },
      },
      {
        name: "Sunday",
        uri: recent.atUri,
        current: { mentions: 11 },
        previous: { mentions: 10 },
        delta: { mentions: 1 },
      },
    ]);
    expect(feed.apps[0]).not.toHaveProperty("id");
  });

  it("includes quiet apps and applies the same URL match exclusions as the page", () => {
    const sky = listing({ name: "Bluesky", categorySlugs: ["apps/bluesky"] });
    const feed = appActivity(
      [...catalog, sky],
      {
        ...activity,
        mentions: [
          ...activity.mentions,
          { id: sky.id, day: "2026-01-04", count: 90, byUrl: true },
        ],
      },
      { range: "7d", maxAgeDays: null },
      now,
    );
    expect(feed.apps).toHaveLength(4);
    expect(feed.apps[0].name).toBe("Old");
    expect(feed.apps.find((a) => a.name === "Sunday")?.delta.favorites).toBe(
      -3,
    );
    expect(feed.apps.find((a) => a.name === "Bluesky")?.current.mentions).toBe(
      0,
    );
  });

  it("validates the public feed range and listing age", () => {
    const parse = (q: string) => parseActivityParams(new URLSearchParams(q));
    expect(parse("")).toEqual({ range: "24h", maxAgeDays: 30 });
    expect(parse("range=7d&maxAgeDays=all")).toEqual({
      range: "7d",
      maxAgeDays: null,
    });
    expect(parse("maxAgeDays=5")?.maxAgeDays).toBe(5);
    for (const q of [
      "range=1m",
      "maxAgeDays=-1",
      "maxAgeDays=0",
      "maxAgeDays=1.5",
      "maxAgeDays=Infinity",
    ])
      expect(parse(q)).toBeNull();
  });

  it("splits weeks at Monday UTC and keeps older listings in catalog totals", () => {
    const stats = storeStats(
      catalog,
      activity,
      { range: "12w", metric: "listings" },
      now,
    );
    expect(stats).toMatchObject({
      total: 3,
      favorites: 10,
      reviews: 2,
      current: { listings: 2, favorites: 6, mentions: 5 },
    });
    expect(stats.buckets).toHaveLength(12);
    expect(
      stats.buckets.slice(-3).map((b) => [b.date, b.current.listings]),
    ).toEqual([
      ["2025-12-22", 0],
      ["2025-12-29", 1],
      ["2026-01-05", 1],
    ]);
    expect(stats.leaders.map((row) => row.name)).toEqual(["Monday", "Sunday"]);
  });
  it("uses event dates even when the listing predates both periods", () => {
    const stats = storeStats(
      catalog,
      activity,
      { range: "7d", metric: "favorites" },
      now,
    );
    expect(stats.current.favorites).toBe(3);
    expect(stats.previous.favorites).toBe(3);
    expect(stats.leaders[0]).toMatchObject({
      name: "Old",
      count: 2,
      trend: [0, 0, 0, 0, 0, 2, 0],
    });
    expect(stats.buckets.at(-1)).toMatchObject({
      date: "2026-01-05",
      priorDate: "2025-12-29",
      previous: { favorites: 3 },
    });
  });
  it("aligns hourly drilldowns and the prior day in UTC", () => {
    const mentions = [
      "2026-01-03T08:59:59Z",
      "2026-01-03T09:00:00Z",
      "2026-01-04T08:59:59Z",
      "2026-01-04T09:00:00Z",
      "2026-01-05T08:00:00Z",
    ].map((day) => ({ day, id: monday.id, count: 1 }));
    const stats = storeStats(
      catalog,
      { ...activity, mentions },
      validateStatsSearch({ range: "24h", date: "2026-01-04T09:00Z" }),
      now,
    );
    expect(stats.buckets).toHaveLength(24);
    expect(stats.selected).toBe(stats.buckets[0].date);
    expect(stats.current.mentions).toBe(2);
    expect(stats.previous.mentions).toBe(2);
    expect(stats.leaders[0].count).toBe(1);
    expect(stats.buckets[0].previous.mentions).toBe(1);
  });
  it("keeps overlapping features out of the activity filters", () => {
    const both = {
      ...monday,
      hasSourceLink: true,
      productAccountDid: "did:plc:product",
      productAccountHandle: "app.example",
    };
    const stats = storeStats(
      [old, both],
      activity,
      validateStatsSearch({ has: "spaces", metric: "favorites" }),
      now,
    );
    expect(stats.current.favorites).toBe(3);
    expect(stats.leaders[1]).toMatchObject({
      handle: "app.example",
      did: "did:plc:product",
    });
    expect(
      stats.extras.filter((row) => row.count === 1).map((row) => row.id),
    ).toEqual(expect.arrayContaining(["spaces", "open-source"]));
  });
  it("keeps the chart's top apps stable when drilling into a day", () => {
    const search = { metric: "favorites" } as const;
    const stats = storeStats(catalog, activity, search, now);
    const selected = storeStats(
      catalog,
      activity,
      { ...search, date: "2026-01-05" },
      now,
    );
    expect(selected.series).toEqual(stats.series);
    expect(selected.leaders[0].name).toBe("Monday");
    expect(stats.series[0]).toMatchObject({ name: "Sunday", total: 3 });
  });
  it("limits rankings to the selected day without changing the chart", () => {
    const stats = storeStats(
      catalog,
      activity,
      { metric: "favorites", date: "2026-01-05" },
      now,
    );
    expect(stats.leaders.map((item) => item.name)).toEqual(["Monday"]);
    expect(stats.current.favorites).toBe(6);
  });
  it("ranks rising apps by their gain over the previous period", () => {
    const stats = storeStats(
      catalog,
      {
        ...activity,
        favorites: [
          ...activity.favorites,
          { id: old.id, day: "2025-12-28", count: 1 },
        ],
      },
      { range: "7d", metric: "favorites" },
      now,
    );
    // Old: 1 → 2, Monday: 0 → 1, Sunday: 3 → 0 (falling, so excluded).
    expect(stats.movers).toEqual([
      expect.objectContaining({ name: "Old", current: 2, previous: 1 }),
      expect.objectContaining({ name: "Monday", current: 1, previous: 0 }),
    ]);
    expect(stats.reach).toMatchObject({ favorites: 2, reviews: 1 });
    // Apps with only prior activity stay out of the rankings and chart.
    expect(stats.leaders.map((row) => row.name)).not.toContain("Sunday");
    expect(stats.series.map((row) => row.name)).not.toContain("Sunday");
    expect(
      storeStats(catalog, activity, { metric: "listings" }, now).movers,
    ).toEqual([]);
  });
  it("summarizes catalog engagement across all listings", () => {
    const stats = storeStats(
      [
        { ...sunday, rating: 4 },
        { ...monday, rating: 5, productAccountHandle: "monday.example" },
        old,
      ],
      activity,
      {},
      now,
    );
    expect(stats.engagement).toEqual({
      rated: 2,
      averageRating: 4.5,
      reviewed: 1,
      favorited: 2,
      official: 1,
    });
    expect(storeStats([], activity, {}, now).engagement.averageRating).toBe(
      null,
    );
  });
  it("excludes URL-only matches for the Bluesky platform", () => {
    const item = listing({ name: "Bluesky", categorySlugs: ["apps/bluesky"] });
    const hits = { id: item.id, day: "2026-01-05", count: 2 };
    expect(
      storeStats(
        [item],
        { ...activity, mentions: [hits, { ...hits, byUrl: true }] },
        {},
        now,
      ).current.mentions,
    ).toBe(2);
  });
  it("clamps pagination, ignores expired dates and limits the response to summary rows", () => {
    const stats = storeStats(
      Array.from({ length: 12 }, (_, i) => listing({ name: String(i) })),
      activity,
      { metric: "listings", date: "2020-01-06", page: 77 },
      now,
    );
    expect(stats.selected).toBeUndefined();
    expect(stats.page).toBe(2);
    expect(stats.leaders).toHaveLength(4);
    expect(stats.leaders[0].rank).toBe(9);
    expect(stats.leaders[0]).not.toHaveProperty("searchText");
  });
  it("does not count the same app twice for a shared namespace", () => {
    const dataNsids = ["app.bsky.feed.post", "app.bsky.actor.profile"];
    const stats = storeStats(
      catalog.map((item) => ({ ...item, dataNsids })),
      activity,
      {},
      now,
    );
    expect(stats.producers[0]).toMatchObject({ id: "app.bsky", count: 3 });
  });
  it("keeps the whole store as the monthly denominator across year boundaries", () => {
    const stats = storeStats(
      [
        ...catalog,
        listing({ name: "December", createdAt: "2025-12-31T23:59:59.999Z" }),
      ],
      activity,
      {},
      now,
    );
    expect(stats.months.slice(-2)).toMatchObject([
      { month: "2025-12", total: 1, spaces: 0 },
      { month: "2026-01", total: 2, spaces: 1 },
    ]);
    expect(stats.months[0].total).toBe(0);
  });
  it("discards malformed query values", () => {
    expect(
      validateStatsSearch({
        date: ["2026-01-05"],
        page: -1,
        metric: "invalid",
        range: "__proto__",
        has: "any",
      }),
    ).toEqual({});
  });
});
