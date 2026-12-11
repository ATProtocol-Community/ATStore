import { describe, expect, it } from "vitest";

import type { BrowseListing } from "./browse-listings";

import {
  buildBrowseFacets,
  getBrowseFilters,
  listingMatchesFilters,
  queryBrowseListings,
  sortBrowseListings,
  toggleBrowseFilter,
  validateBrowseSearch,
} from "./browse-listings";
import { storeStats } from "./store-stats";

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

  it("splits weeks at Monday UTC and keeps older listings in the totals", () => {
    const stats = storeStats(catalog, {}, now);
    expect(stats).toMatchObject({
      total: 3,
      spaces: 1,
      favorites: 10,
      reviews: 2,
    });
    expect(stats.weeks).toHaveLength(12);
    expect(stats.weeks.slice(-3)).toEqual([
      { date: "2025-12-22", count: 0, spaces: 0 },
      { date: "2025-12-29", count: 1, spaces: 0 },
      { date: "2026-01-05", count: 1, spaces: 1 },
    ]);
    expect(stats.favoritesRank.map((item) => item.name)).toEqual([
      "Old",
      "Sunday",
    ]);
    expect(stats.newest[0].name).toBe("Monday");
  });

  it("filters by current Spaces support before counting and selecting weeks", () => {
    const stats = storeStats(
      catalog,
      { has: "spaces", week: "2025-12-29" },
      now,
    );
    expect(stats).toMatchObject({
      total: 1,
      spaces: 1,
      reviews: 2,
      favorites: 0,
      selected: { count: 0 },
      newest: [],
      favoritesRank: [],
    });
  });

  it("limits both rankings to the selected cohort without changing the chart", () => {
    const stats = storeStats(catalog, { week: "2025-12-29" }, now);
    expect(stats.newest.map((item) => item.name)).toEqual(["Sunday"]);
    expect(stats.favoritesRank).toEqual(stats.newest);
    expect(stats.weeks.at(-1)?.count).toBe(1);
  });

  it("ignores expired weeks and limits the response to summary rows", () => {
    const stats = storeStats(
      Array.from({ length: 12 }, (_, i) =>
        listing({ name: String(i), favoriteCount: i }),
      ),
      { week: "2020-01-06" },
      now,
    );
    expect(stats.selected).toBeUndefined();
    expect(stats.newest).toHaveLength(8);
    expect(stats.favoritesRank).toHaveLength(8);
    expect(stats.newest[0]).not.toHaveProperty("searchText");
  });
});
