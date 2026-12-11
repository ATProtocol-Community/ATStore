import * as stylex from "@stylexjs/stylex";
import { Link, createFileRoute } from "@tanstack/react-router";

import type { storeStats } from "../lib/store-stats";

import { ListingIcon } from "../components/shelf/ListingIcon";
import { MoreLink, PageHero, SectionHeader } from "../components/shelf/Section";
import { uiColor } from "../design-system/theme/color.stylex";
import { blue } from "../design-system/theme/colors/blue.stylex";
import { breakpoints } from "../design-system/theme/media-queries.stylex";
import { fontFamily } from "../design-system/theme/typography.stylex";
import { directoryListingApi } from "../integrations/tanstack-query/api-directory-listings.functions";
import { buildRouteOgMeta } from "../lib/og-meta";
import { validateStatsSearch } from "../lib/store-stats";

export const Route = createFileRoute("/_header-layout/stats")({
  validateSearch: validateStatsSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => directoryListingApi.getStoreStats({ data: deps }),
  head: () =>
    buildRouteOgMeta({
      title: "Store stats | at-store",
      description:
        "See new listings by week, explore apps using Spaces and find the most favorited listings.",
    }),
  component: Stats,
});

const number = new Intl.NumberFormat("en-US");
const date = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
function label(value: string) {
  return date.format(new Date(value));
}

const styles = stylex.create({
  tabs: {
    padding: 4,
    borderRadius: 28,
    backgroundColor: uiColor.component1,
    columnGap: 4,
    display: "flex",
    rowGap: 4,
  },
  tab: {
    borderRadius: 24,
    paddingInline: 18,
    textDecoration: "none",
    alignItems: "center",
    color: { default: uiColor.text1, ":hover": uiColor.text2 },
    display: "flex",
    fontWeight: 600,
    justifyContent: "center",
    whiteSpace: "nowrap",
    minHeight: 44,
  },
  active: {
    backgroundColor: uiColor.text2,
    color: { default: uiColor.bg, ":hover": uiColor.bg },
  },
  totals: {
    borderBlockStyle: "solid",
    margin: 0,
    paddingBlock: 24,
    borderBlockColor: uiColor.border2,
    borderBlockWidth: 1,
    display: "grid",
    gridTemplateColumns: {
      default: "repeat(2,1fr)",
      [breakpoints.sm]: "repeat(4,1fr)",
    },
    rowGap: 24,
  },
  metric: {
    color: uiColor.text1,
    columnGap: 4,
    display: "flex",
    flexDirection: "column-reverse",
    fontSize: 15,
    rowGap: 4,
  },
  value: {
    margin: 0,
    color: uiColor.text2,
    fontFamily: fontFamily.title,
    fontSize: { default: 34, [breakpoints.sm]: 42 },
    fontWeight: 700,
    lineHeight: 1.1,
  },
  accent: { color: blue.text1 },
  chart: { marginBlock: 40 },
  plot: {
    columnGap: { default: 2, [breakpoints.sm]: 8 },
    display: "grid",
    gridTemplateColumns: "repeat(12,minmax(0,1fr))",
  },
  column: {
    borderRadius: 8,
    textDecoration: "none",
    alignItems: "center",
    backgroundColor: { default: "transparent", ":hover": uiColor.component1 },
    color: uiColor.text2,
    columnGap: 8,
    display: "flex",
    flexDirection: "column",
    fontFamily: fontFamily.mono,
    fontSize: { default: 11, [breakpoints.sm]: 14 },
    justifyContent: "flex-end",
    rowGap: 8,
    height: 178,
    paddingTop: 8,
  },
  chosen: {
    backgroundColor: blue.component1,
    boxShadow: "inset 0 0 0 2px currentColor",
  },
  bar: (height: number) => ({
    borderRadius: "5px 5px 0 0",
    overflow: "hidden",
    alignItems: "flex-end",
    backgroundColor: uiColor.border3,
    display: "flex",
    height,
    width: "82%",
  }),
  part: (height: string) => ({
    backgroundColor: blue.solid1,
    height,
    width: "100%",
  }),
  tick: {
    color: uiColor.text1,
    display: "flex",
    fontSize: 12,
    justifyContent: "center",
    whiteSpace: "nowrap",
    height: 22,
    marginTop: 8,
  },
  sparse: { visibility: { default: "hidden", [breakpoints.md]: "visible" } },
  note: {
    marginBlock: 12,
    color: uiColor.text1,
    fontSize: 14,
    lineHeight: 1.55,
  },
  lists: {
    columnGap: { default: 36, [breakpoints.md]: 64 },
    display: "grid",
    gridTemplateColumns: {
      default: "minmax(0,1fr)",
      [breakpoints.md]: "repeat(2,minmax(0,1fr))",
    },
    rowGap: 36,
    marginBottom: 48,
  },
  row: {
    paddingBlock: 12,
    textDecoration: "none",
    alignItems: "center",
    color: { default: uiColor.text2, ":hover": blue.text1 },
    columnGap: 12,
    display: "grid",
    gridTemplateColumns: "20px auto minmax(0,1fr) auto",
    rowGap: 12,
    borderTopColor: uiColor.border1,
    borderTopStyle: "solid",
    borderTopWidth: 1,
  },
  name: {
    overflow: "hidden",
    fontWeight: 600,
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  count: { color: uiColor.text1, fontFamily: fontFamily.mono, fontSize: 14 },
  selection: {
    alignItems: "center",
    color: uiColor.text2,
    columnGap: 18,
    display: "flex",
    flexWrap: "wrap",
    rowGap: 4,
    marginBottom: 24,
  },
  clear: { paddingBlock: 12, color: blue.text1 },
});

type StatsData = ReturnType<typeof storeStats>;

function Ranking({
  items,
  newest = false,
}: {
  items: StatsData["newest"];
  newest?: boolean;
}) {
  return (
    <section>
      <SectionHeader title={newest ? "Newest listings" : "Most favorited"} />
      {items.length === 0 && (
        <p {...stylex.props(styles.note)}>
          {newest
            ? "No listings in this period."
            : "No favorites for these listings yet."}
        </p>
      )}
      {items.map((item, index) => (
        <Link
          key={item.id}
          to="/products/$productId"
          params={{ productId: item.slug }}
          {...stylex.props(styles.row)}
        >
          <span {...stylex.props(styles.count)}>{index + 1}</span>
          <ListingIcon name={item.name} src={item.iconUrl} size={40} />
          <span {...stylex.props(styles.name)}>{item.name}</span>
          <span {...stylex.props(styles.count)}>
            {newest ? label(item.createdAt) : number.format(item.favoriteCount)}
          </span>
        </Link>
      ))}
    </section>
  );
}

function Stats() {
  const data = Route.useLoaderData();
  const { has } = Route.useSearch();
  const completed = data.weeks.slice(0, -1);
  const recent = completed.slice(-4).reduce((sum, w) => sum + w.count, 0);
  const previous = completed.slice(-8, -4).reduce((sum, w) => sum + w.count, 0);
  const peak = Math.max(1, ...data.weeks.map((week) => week.count));
  return (
    <>
      <PageHero
        title="Store stats"
        aside={
          <nav aria-label="Listings" {...stylex.props(styles.tabs)}>
            <Link
              to="/stats"
              search={{ week: data.selected?.date }}
              activeOptions={{ exact: true }}
              {...stylex.props(styles.tab, !has && styles.active)}
            >
              All listings
            </Link>
            <Link
              to="/stats"
              search={{ has: "spaces", week: data.selected?.date }}
              activeOptions={{ exact: true }}
              {...stylex.props(styles.tab, has && styles.active)}
            >
              Spaces
            </Link>
          </nav>
        }
      />
      <dl {...stylex.props(styles.totals)}>
        {(
          [
            ["Listings", data.total],
            [
              has ? "Added this week" : "Using Spaces",
              has ? (data.weeks.at(-1)?.count ?? 0) : data.spaces,
            ],
            ["Reviews", data.reviews],
            ["Favorites", data.favorites],
          ] as const
        ).map(([title, count], i) => (
          <div key={title} {...stylex.props(styles.metric)}>
            <dt>{title}</dt>
            <dd {...stylex.props(styles.value, i === 1 && styles.accent)}>
              {number.format(count)}
            </dd>
          </div>
        ))}
      </dl>
      <section {...stylex.props(styles.chart)}>
        <SectionHeader
          title="New listings"
          description={
            <>
              <strong>{number.format(recent)}</strong> in the last four full
              weeks, compared with <strong>{number.format(previous)}</strong> in
              the previous four. Select a week to see its listings.
            </>
          }
        />
        <div {...stylex.props(styles.plot)}>
          {data.weeks.map((week) => {
            const selected = data.selected?.date === week.date;
            const text = `Week of ${label(week.date)} · ${week.count} listings · ${week.spaces} using Spaces`;
            return (
              <Link
                key={week.date}
                to="/stats"
                search={{ has, week: week.date }}
                resetScroll={false}
                title={text}
                activeOptions={{ exact: true }}
                aria-label={text}
                {...stylex.props(styles.column, selected && styles.chosen)}
              >
                <span>{week.count}</span>
                <span
                  {...stylex.props(
                    styles.bar(
                      week.count
                        ? Math.max(4, Math.round((145 * week.count) / peak))
                        : 1,
                    ),
                  )}
                >
                  <span
                    {...stylex.props(
                      styles.part(
                        week.count
                          ? `${(100 * week.spaces) / week.count}%`
                          : "0%",
                      ),
                    )}
                  />
                </span>
              </Link>
            );
          })}
        </div>
        <div aria-hidden {...stylex.props(styles.plot)}>
          {data.weeks.map((week, i) => (
            <span
              key={week.date}
              {...stylex.props(styles.tick, i % 3 !== 1 && styles.sparse)}
            >
              {label(week.date)}
            </span>
          ))}
        </div>
        <p {...stylex.props(styles.note)}>
          <strong {...stylex.props(styles.accent)}>Blue</strong> shows listings
          that currently request Spaces access. Listings are grouped by creation
          date. Weeks start Monday UTC and the last week is in progress.
        </p>
      </section>
      {data.selected && (
        <div {...stylex.props(styles.selection)}>
          <strong>
            Week of {label(data.selected.date)} · {data.selected.count} total
            {!has && <> · {data.selected.spaces} using Spaces</>}
          </strong>
          <Link
            to="/stats"
            search={{ has }}
            resetScroll={false}
            {...stylex.props(styles.clear)}
          >
            Clear week
          </Link>
        </div>
      )}
      <div {...stylex.props(styles.lists)}>
        <Ranking items={data.newest} newest />
        <Ranking items={data.favoritesRank} />
      </div>
      <MoreLink to="/apps" search={{ has, sort: "newest" }}>
        {has ? "Browse Spaces listings" : "Browse all listings"}
      </MoreLink>
    </>
  );
}
