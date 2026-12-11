import * as stylex from "@stylexjs/stylex";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  UsersRound,
} from "lucide-react";
import { useState } from "react";

import type { StatsData, StatsSearch } from "../lib/store-stats";

import { ListingIcon } from "../components/shelf/ListingIcon";
import { MoreLink } from "../components/shelf/Section";
import { Activity, Sparkline } from "../components/stats/Activity";
import { date, names, number } from "../components/stats/format";
import { uiColor } from "../design-system/theme/color.stylex";
import { blue } from "../design-system/theme/colors/blue.stylex";
import { iris } from "../design-system/theme/colors/iris.stylex";
import { jade } from "../design-system/theme/colors/jade.stylex";
import { orange } from "../design-system/theme/colors/orange.stylex";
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
        "Explore new apps, favorites, reviews and Bluesky mentions over time, including listings that request Spaces access.",
    }),
  component: Stats,
});

const styles = stylex.create({
  table: {
    borderSpacing: { default: 2, [breakpoints.sm]: 5 },
    fontSize: { default: 11, [breakpoints.sm]: 14 },
    tableLayout: "fixed",
    textAlign: "center",
    marginTop: 12,
    width: "100%",
  },
  cell: { borderRadius: 6, fontFamily: fontFamily.mono, height: 40 },
  feature: {
    fontSize: { default: 12, [breakpoints.sm]: 15 },
    fontWeight: 600,
    textAlign: "left",
    width: { default: 76, [breakpoints.sm]: 160 },
  },
  heat: (fraction: number) => ({
    backgroundColor: `color-mix(in srgb, currentColor ${Math.round(fraction * 28 + 3)}%, transparent)`,
  }),
  button: { borderWidth: 0, backgroundColor: "transparent", cursor: "pointer" },

  block: { display: "block" },
  page: {
    marginInline: "auto",
    paddingBlock: 36,
    color: uiColor.text2,
    fontVariantNumeric: "tabular-nums",
    maxWidth: 1040,
  },
  split: {
    alignItems: "center",
    columnGap: 14,
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 12,
  },
  title: {
    margin: 0,
    fontFamily: fontFamily.title,
    fontSize: { default: 36, [breakpoints.md]: 48 },
    letterSpacing: "-0.035em",
    lineHeight: 1.05,
  },
  heading: {
    margin: 0,
    fontFamily: fontFamily.title,
    fontSize: 26,
    letterSpacing: "-0.025em",
  },
  tabs: {
    padding: 3,
    borderRadius: 24,
    backgroundColor: uiColor.component1,
    columnGap: 2,
    display: "flex",
  },
  tab: {
    borderRadius: 22,
    paddingInline: { default: 11, [breakpoints.sm]: 16 },
    textDecoration: "none",
    alignItems: "center",
    color: { default: uiColor.text1, ":hover": uiColor.text2 },
    display: "inline-flex",
    fontSize: 14,
    fontWeight: 600,
    justifyContent: "center",
    minHeight: 44,
  },
  active: {
    backgroundColor: uiColor.text2,
    color: { default: uiColor.bg, ":hover": uiColor.bg },
  },
  intro: {
    marginBlock: 20,
    color: uiColor.text1,
    columnGap: 20,
    display: "flex",
    flexWrap: "wrap",
    fontSize: 15,
    rowGap: 8,
  },
  section: { marginTop: 40 },
  header: { marginBottom: 16 },
  quiet: {
    marginBlock: 6,
    color: uiColor.text1,
    fontSize: 14,
    lineHeight: 1.6,
  },
  mono: { fontFamily: fontFamily.mono, fontSize: 13 },
  strong: { color: uiColor.text2, fontWeight: 600 },
  link: {
    paddingBlock: 10,
    textDecoration: "underline",
    color: blue.text1,
    textUnderlineOffset: 3,
  },
  grid: {
    columnGap: 54,
    display: "grid",
    gridTemplateColumns: {
      default: "minmax(0,1fr)",
      [breakpoints.md]: "repeat(2,minmax(0,1fr))",
    },
    rowGap: 36,
    marginTop: 24,
  },
  divider: {
    borderTopColor: uiColor.border2,
    borderTopStyle: "solid",
    borderTopWidth: 1,
    paddingTop: 28,
  },
  line: {
    paddingBlock: 10,
    textDecoration: "none",
    alignItems: "center",
    color: { default: uiColor.text2, ":hover": blue.text1 },
    columnGap: 12,
    display: "grid",
    gridTemplateColumns: {
      default: "22px 36px minmax(0,1fr) auto",
      [breakpoints.md]: "32px 36px minmax(0,1fr) 120px 90px 90px 90px",
    },
    borderBottomColor: uiColor.border1,
    borderBottomStyle: "solid",
    borderBottomWidth: 1,
  },
  labels: { color: uiColor.text1, fontSize: 13 },
  product: { gridColumnEnd: "4", gridColumnStart: "2" },
  truncate: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  sub: { color: uiColor.text1, display: "block", fontSize: 13, marginTop: 3 },
  right: { textAlign: "right" },
  extra: {
    display: { default: "none", [breakpoints.md]: "flex" },
    justifyContent: "flex-end",
  },
  space: { color: blue.text1, verticalAlign: "middle", marginLeft: 6 },
  pager: { alignItems: "center", columnGap: 12, display: "inline-flex" },
  action: {
    borderRadius: 24,
    placeItems: "center",
    backgroundColor: {
      default: uiColor.component1,
      ":hover": uiColor.component2,
    },
    color: uiColor.text2,
    display: "inline-grid",
    height: 44,
    width: 44,
  },
  meter: {
    textDecoration: "none",
    alignItems: "center",
    color: uiColor.text2,
    columnGap: 12,
    display: "grid",
    fontSize: 14,
    gridTemplateColumns: "minmax(0,1.2fr) minmax(0,1fr) 52px",
    borderBottomColor: uiColor.border1,
    borderBottomStyle: "solid",
    borderBottomWidth: 1,
    minHeight: 44,
  },
  interactive: {
    backgroundColor: { default: "transparent", ":hover": uiColor.component1 },
  },
  track: {
    borderRadius: 4,
    overflow: "hidden",
    backgroundColor: uiColor.component2,
    height: 8,
  },
  fill: (width: string) => ({
    borderRadius: 4,
    backgroundColor: "currentColor",
    height: "100%",
    width,
  }),
  tags: { color: iris.text1 },
  data: { color: jade.text1 },
  has: { color: blue.text1 },
  rating: { color: orange.text1 },
  note: { color: uiColor.text1, fontSize: 14, lineHeight: 1.65, marginTop: 38 },
});

function Leaders({ data, search }: { data: StatsData; search: StatsSearch }) {
  const { metric, selected, page, pages, weekly } = data;
  const newest = metric === "listings";
  const title = {
    listings: "New arrivals",
    favorites: "Most favorited",
    reviews: "Most reviewed",
    mentions: "Most mentioned",
  }[metric];
  return (
    <section {...stylex.props(styles.section)}>
      <div {...stylex.props(styles.split)}>
        <h2 {...stylex.props(styles.heading)}>{title}</h2>
        {selected ? (
          <Link
            to="/stats"
            search={{ ...search, date: undefined, page: undefined }}
            resetScroll={false}
            {...stylex.props(styles.link)}
          >
            Clear {weekly ? "week" : "day"}
          </Link>
        ) : (
          <MoreLink
            to="/apps"
            search={{
              has: search.has,
              sort: newest
                ? "newest"
                : metric === "mentions"
                  ? "popular"
                  : metric,
            }}
          >
            Browse apps
          </MoreLink>
        )}
      </div>
      <p aria-live="polite" {...stylex.props(styles.quiet)}>
        {number.format(data.matched)}{" "}
        {data.matched === 1 ? "listing" : "listings"} ·{" "}
        {selected
          ? (weekly ? "Week of " : "") + date(selected)
          : date(data.buckets[0].date) + " – " + date(data.asOf)}
      </p>
      {data.matched > 0 && (
        <div {...stylex.props(styles.line, styles.labels)}>
          <span>#</span>
          <span {...stylex.props(styles.product)}>Listing</span>
          <span {...stylex.props(styles.extra)}>{newest ? "" : "Trend"}</span>
          <span {...stylex.props(styles.extra)}>All favorites</span>
          <span {...stylex.props(styles.extra)}>All reviews</span>
          <span {...stylex.props(styles.right)}>
            {newest
              ? "Added"
              : metric === "mentions"
                ? "Mentions"
                : names[metric]}
          </span>
        </div>
      )}
      {data.leaders.map((item) => (
        <Link
          key={item.rank}
          to={
            metric === "mentions"
              ? "/products/$productId/mentions"
              : metric === "reviews"
                ? "/products/$productId/reviews"
                : "/products/$productId"
          }
          params={{ productId: item.slug }}
          {...stylex.props(styles.line)}
        >
          <span {...stylex.props(styles.mono)}>{item.rank}</span>
          <ListingIcon name={item.name} src={item.iconUrl} size={36} />
          <span {...stylex.props(styles.truncate)}>
            <strong>{item.name}</strong>
            {item.spaces && (
              <UsersRound
                size={15}
                aria-label="Requests Spaces access"
                {...stylex.props(styles.space)}
              />
            )}
            <span {...stylex.props(styles.truncate, styles.sub)}>
              {item.tagline}
            </span>
          </span>
          <span {...stylex.props(styles.extra)}>
            {!newest && (
              <Sparkline width="92%" values={item.trend} metric={metric} />
            )}
          </span>
          <span {...stylex.props(styles.extra, styles.mono)}>
            {number.format(item.favorites)}
          </span>
          <span {...stylex.props(styles.extra, styles.mono)}>
            {number.format(item.reviews)}
          </span>
          <strong {...stylex.props(styles.right, styles.mono)}>
            {newest ? date(item.createdAt) : number.format(item.count)}
          </strong>
        </Link>
      ))}
      {pages > 1 && (
        <nav
          aria-label="Rankings"
          {...stylex.props(styles.split, styles.quiet)}
        >
          Page {page} of {pages}
          <span {...stylex.props(styles.pager)}>
            {([-1, 1] as const).map(
              (dir) =>
                page + dir >= 1 &&
                page + dir <= pages && (
                  <Link
                    key={dir}
                    to="/stats"
                    resetScroll={false}
                    search={{ ...search, page: page + dir }}
                    aria-label={dir === 1 ? "Next page" : "Previous page"}
                    {...stylex.props(styles.action)}
                  >
                    {dir === 1 ? (
                      <ChevronRight size={18} />
                    ) : (
                      <ChevronLeft size={18} />
                    )}
                  </Link>
                ),
            )}
          </span>
        </nav>
      )}
    </section>
  );
}

function Breakdown({
  title,
  description,
  kind,
  rows,
  has,
  total,
}: {
  title: string;
  description: string;
  kind: "tags" | "data" | "has" | "rating";
  rows: Array<{ label: string; id: string; count: number }>;
  has: StatsSearch["has"];
  total: number;
}) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <section>
      <h3 {...stylex.props(styles.heading)}>{title}</h3>
      <p {...stylex.props(styles.quiet)}>{description}</p>
      {rows.length === 0 && (
        <p {...stylex.props(styles.quiet)}>No matching listings.</p>
      )}
      {rows.map((row) => {
        const contents = (
          <>
            <span {...stylex.props(styles.truncate)}>
              {row.label} {kind !== "rating" && <ArrowUpRight size={12} />}
            </span>
            <span {...stylex.props(styles.track, styles[kind])}>
              <span
                {...stylex.props(
                  styles.fill(
                    (row.count * 100) /
                      (kind === "has" ? Math.max(1, total) : max) +
                      "%",
                  ),
                  styles.block,
                )}
              />
            </span>
            <span {...stylex.props(styles.right, styles.mono)}>
              {number.format(row.count)}
            </span>
          </>
        );
        if (kind === "rating")
          return (
            <div key={row.id} {...stylex.props(styles.meter)}>
              {contents}
            </div>
          );
        return (
          <Link
            key={row.id}
            to="/apps"
            search={{
              has:
                kind === "has"
                  ? [...new Set([has, row.id].filter(Boolean))].join(",")
                  : has,
              tag: kind === "tags" ? row.id : undefined,
              data: kind === "data" ? row.id : undefined,
            }}
            {...stylex.props(styles.meter, styles.interactive)}
          >
            {contents}
          </Link>
        );
      })}
    </section>
  );
}

const featureLabels = [
  ["spaces", "Spaces"],
  ["source", "Open source"],
  ["donations", "Donations"],
  ["official", "Official account"],
] as const;
const monthLabel = new Intl.DateTimeFormat("en-US", {
  month: "short",
  timeZone: "UTC",
});
function Cohorts({ months }: { months: StatsData["months"] }) {
  const [percent, setPercent] = useState(true);
  return (
    <section {...stylex.props(styles.section, styles.divider)}>
      <div {...stylex.props(styles.split)}>
        <h2 {...stylex.props(styles.heading)}>New listings by month</h2>
        <div {...stylex.props(styles.tabs)}>
          {["Share", "Count"].map((label, i) => (
            <button
              type="button"
              key={label}
              aria-pressed={percent === (i === 0)}
              onClick={() => setPercent(i === 0)}
              {...stylex.props(
                styles.tab,
                styles.button,
                percent === (i === 0) && styles.active,
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p {...stylex.props(styles.quiet)}>
        Across the whole store, grouped by month added. Features reflect current
        settings. The final month is in progress.
      </p>
      <table
        aria-label="Current features of new listings by month"
        {...stylex.props(styles.table)}
      >
        <thead>
          <tr>
            <th scope="col" {...stylex.props(styles.feature)}>
              Added
            </th>
            {months.map((m) => (
              <th scope="col" key={m.month} {...stylex.props(styles.cell)}>
                <time dateTime={m.month} title={m.month}>
                  {monthLabel.format(new Date(m.month + "-01"))}
                </time>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" {...stylex.props(styles.feature)}>
              All listings
            </th>
            {months.map((m) => (
              <td key={m.month} {...stylex.props(styles.cell, styles.strong)}>
                {number.format(m.total)}
              </td>
            ))}
          </tr>
          {featureLabels.map(([key, label]) => {
            const max = Math.max(1, ...months.map((m) => m[key]));
            return (
              <tr key={key}>
                <th scope="row" {...stylex.props(styles.feature)}>
                  {label}
                </th>
                {months.map((m) => {
                  const fraction = m.total ? m[key] / m.total : 0;
                  return (
                    <td
                      key={m.month}
                      title={m[key] + " of " + m.total}
                      {...stylex.props(
                        styles.cell,
                        m.total > 0 &&
                          styles.heat(percent ? fraction : m[key] / max),
                      )}
                    >
                      {percent
                        ? m.total
                          ? Math.round(100 * fraction) + "%"
                          : "—"
                        : number.format(m[key])}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function Stats() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const { has } = search;
  const rated = data.ratings.reduce((sum, row) => sum + row.count, 0);
  return (
    <div {...stylex.props(styles.page)}>
      <div {...stylex.props(styles.split)}>
        <h1 {...stylex.props(styles.title)}>Store stats</h1>
        <nav aria-label="Catalog filter" {...stylex.props(styles.tabs)}>
          {([undefined, "spaces", "open-source"] as const).map((scope) => (
            <Link
              key={scope ?? "all"}
              to="/stats"
              search={{ ...search, has: scope, page: undefined }}
              aria-current={scope === has ? "true" : undefined}
              {...stylex.props(styles.tab, scope === has && styles.active)}
            >
              {scope === "spaces"
                ? "Spaces"
                : scope === "open-source"
                  ? "Open source"
                  : "All listings"}
            </Link>
          ))}
        </nav>
      </div>
      <div {...stylex.props(styles.intro)}>
        {(
          [
            ["listings", data.total],
            ["favorites", data.favorites],
            ["reviews", data.reviews],
          ] as const
        ).map(([label, value]) => (
          <span key={label}>
            <strong {...stylex.props(styles.strong)}>
              {number.format(value)}
            </strong>{" "}
            {label}
          </span>
        ))}
        <span>
          As of {date(data.asOf)}, {data.asOf.slice(11, 16)} UTC
        </span>
      </div>
      <div {...stylex.props(styles.split, styles.header, styles.section)}>
        <h2 {...stylex.props(styles.heading)}>Activity</h2>
        <nav aria-label="Time range" {...stylex.props(styles.tabs)}>
          {(["7d", "30d", "12w", "52w"] as const).map((range) => (
            <Link
              key={range}
              to="/stats"
              search={{ ...search, range, date: undefined, page: undefined }}
              resetScroll={false}
              aria-current={range === data.range ? "true" : undefined}
              {...stylex.props(
                styles.tab,
                data.range === range && styles.active,
              )}
            >
              {range}
            </Link>
          ))}
        </nav>
      </div>
      <Activity key={data.range} data={data} search={search} />
      <p {...stylex.props(styles.quiet)}>
        The current {data.weekly ? "week" : "day"} is still in progress.
        Comparisons use the preceding{" "}
        {data.range.endsWith("w")
          ? data.range.slice(0, -1) + " weeks"
          : data.range.slice(0, -1) + " days"}
        .
      </p>
      <Leaders data={data} search={search} />
      <Cohorts months={data.months} />
      <section {...stylex.props(styles.section, styles.divider)}>
        <h2 {...stylex.props(styles.heading)}>Inside the catalog</h2>
        <p {...stylex.props(styles.quiet)}>
          {number.format(data.total)} matching listings across all dates.
        </p>
        <div {...stylex.props(styles.grid)}>
          <Breakdown
            title="Features"
            description="Listings with each feature. An app can have several."
            rows={data.extras}
            kind="has"
            has={has}
            total={data.total}
          />
          <Breakdown
            title="Ratings"
            description={
              number.format(rated) +
              " listings with reviews, by rounded average."
            }
            rows={data.ratings.map((r) => ({
              id: String(r.stars),
              label: r.stars + " ★",
              count: r.count,
            }))}
            kind="rating"
            has={has}
            total={data.total}
          />
          <Breakdown
            title="Top tags"
            description="Listings per tag"
            rows={data.tags}
            kind="tags"
            has={has}
            total={data.total}
          />
          <Breakdown
            title="Shared data"
            description="Listings requesting records from each namespace"
            rows={data.producers}
            kind="data"
            has={has}
            total={data.total}
          />
        </div>
      </section>
      <details {...stylex.props(styles.note)}>
        <summary>How these numbers are counted</summary>
        <p>
          Stats cover verified listings in Browse apps. New listings use their
          store creation date. Spaces uses current OAuth permissions, and open
          source uses the current source link. These filters also apply to past
          activity.
        </p>
        <p>
          Favorites and reviews use the creation dates of records still in the
          store. Mentions count indexed Bluesky posts once per matched listing.
          Deleted records can change historical totals. Weeks begin Monday UTC.
        </p>
      </details>
    </div>
  );
}
