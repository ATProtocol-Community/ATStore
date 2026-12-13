import * as stylex from "@stylexjs/stylex";
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";

import type { StatsData, StatsSearch } from "../lib/store-stats";

import { PersonAvatar } from "../components/shelf/account/PersonAvatar";
import { ListingIcon } from "../components/shelf/ListingIcon";
import {
  MoreLink,
  PageHero,
  SectionHeader,
  ShelfSection,
} from "../components/shelf/Section";
import { Activity, Sparkline } from "../components/stats/Activity";
import { chartColor } from "../components/stats/chart.stylex";
import { date, names, number } from "../components/stats/format";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "../design-system/segmented-control";
import { uiColor } from "../design-system/theme/color.stylex";
import { breakpoints } from "../design-system/theme/media-queries.stylex";
import {
  fontFamily,
  fontWeight,
} from "../design-system/theme/typography.stylex";
import { directoryListingApi } from "../integrations/tanstack-query/api-directory-listings.functions";
import { fetchBlueskyPublicProfilesBatch } from "../lib/bluesky-public-profile";
import { buildRouteOgMeta, buildStatsOgImageUrl } from "../lib/og-meta";
import { periods, validateStatsSearch } from "../lib/store-stats";

export const Route = createFileRoute("/_header-layout/stats")({
  validateSearch: validateStatsSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => directoryListingApi.getStoreStats({ data: deps }),
  head: ({ loaderData }) =>
    buildRouteOgMeta({
      title: "Store stats | at-store",
      description:
        "Explore new apps, favorites, reviews and Bluesky mentions over time across the store.",
      image: buildStatsOgImageUrl(loaderData),
      imageAlt: "Chart of store activity with the busiest apps",
    }),
  component: Stats,
});

const styles = stylex.create({
  range: { maxWidth: "100%", overflowX: "auto" },
  activity: { paddingBottom: { default: 44, [breakpoints.md]: 72 } },
  quiet: {
    marginBlock: 0,
    color: uiColor.text1,
    fontSize: 14,
    lineHeight: 1.6,
  },
  mono: {
    fontFamily: fontFamily.mono,
    fontSize: 13,
    fontVariantNumeric: "tabular-nums",
  },
  strong: { color: uiColor.text2, fontWeight: fontWeight.semibold },
  textLink: {
    textDecoration: "underline",
    color: { default: uiColor.text2, ":hover": uiColor.text1 },
    textDecorationColor: uiColor.border2,
    textUnderlineOffset: 3,
  },
  quietLink: {
    textDecoration: "none",
    alignItems: "center",
    color: { default: uiColor.text1, ":hover": uiColor.text2 },
    display: "inline-flex",
    fontSize: 15,
    whiteSpace: "nowrap",
    minHeight: 44,
  },

  // Leaders + Rising sit side by side on wide screens.
  ranked: {
    columnGap: 48,
    display: "grid",
    gridTemplateColumns: {
      default: "minmax(0,1fr)",
      [breakpoints.xl]: "minmax(0,1fr) 300px",
    },
    rowGap: 40,
  },
  rankedSingle: { gridTemplateColumns: "minmax(0,1fr)" },
  line: {
    paddingBlock: 10,
    textDecoration: "none",
    alignItems: "center",
    color: uiColor.text2,
    columnGap: 12,
    display: "grid",
    gridTemplateColumns: {
      default: "18px 40px minmax(0,1fr) auto",
      [breakpoints.md]:
        "25px 40px minmax(0,1.35fr) minmax(0,1fr) 112px 72px 78px",
    },
    rowGap: 6,
    borderBottomColor: uiColor.border1,
    borderBottomStyle: "solid",
    borderBottomWidth: 1,
  },
  labels: {
    paddingBlock: 8,
    color: uiColor.text1,
    fontSize: 12,
    fontWeight: fontWeight.semibold,
    letterSpacing: "0.04em",
    textTransform: "uppercase",
  },
  rank: { color: uiColor.text1 },
  product: { gridColumnEnd: "4", gridColumnStart: "2" },
  truncate: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  name: { fontWeight: fontWeight.semibold },
  sub: { color: uiColor.text1, display: "block", fontSize: 13, marginTop: 3 },
  right: { textAlign: "right" },
  extra: {
    display: { default: "none", [breakpoints.md]: "flex" },
    justifyContent: "flex-end",
  },
  identity: {
    textDecoration: "none",
    alignItems: "center",
    color: { default: uiColor.text2, ":hover": uiColor.text1 },
    columnGap: 12,
    display: "flex",
    minWidth: 0,
  },
  profile: {
    textDecoration: "none",
    alignItems: "center",
    color: { default: uiColor.text1, ":hover": uiColor.text2 },
    columnGap: 6,
    display: "flex",
    fontSize: 13,
    gridColumnEnd: { default: "5", [breakpoints.md]: "auto" },
    gridColumnStart: { default: "3", [breakpoints.md]: "auto" },
    justifyContent: { default: "flex-start", [breakpoints.md]: "flex-end" },
    minWidth: 0,
  },
  amount: {
    paddingBlock: 12,
    textDecoration: "none",
    color: { default: uiColor.text2, ":hover": uiColor.text1 },
    fontWeight: fontWeight.semibold,
    gridColumnStart: { default: "4", [breakpoints.md]: "auto" },
    gridRowStart: { default: "1", [breakpoints.md]: "auto" },
  },
  pager: { alignItems: "center", columnGap: 12, display: "inline-flex" },
  pagerRow: {
    alignItems: "center",
    display: "flex",
    justifyContent: "space-between",
    marginTop: 16,
  },
  action: {
    borderRadius: 999,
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

  // Rising: compact list of the biggest gains vs the previous period.
  riseRow: {
    textDecoration: "none",
    alignItems: "center",
    color: { default: uiColor.text2, ":hover": uiColor.text1 },
    columnGap: 12,
    display: "grid",
    gridTemplateColumns: "32px minmax(0,1fr) auto",
    borderBottomColor: uiColor.border1,
    borderBottomStyle: "solid",
    borderBottomWidth: 1,
    minHeight: 56,
  },
  gain: {
    alignItems: "flex-end",
    display: "flex",
    flexDirection: "column",
    rowGap: 2,
  },
  gainValue: {
    alignItems: "center",
    color: uiColor.text2,
    columnGap: 2,
    display: "inline-flex",
    fontWeight: fontWeight.semibold,
  },
  from: { color: uiColor.text1, fontSize: 12 },

  // Monthly cohort heat table.
  table: {
    borderSpacing: { default: 2, [breakpoints.sm]: 4 },
    fontSize: { default: 11, [breakpoints.sm]: 14 },
    tableLayout: "fixed",
    textAlign: "center",
    width: "100%",
  },
  cell: {
    borderRadius: 8,
    fontFamily: fontFamily.mono,
    fontVariantNumeric: "tabular-nums",
    height: 44,
  },
  head: { color: uiColor.text1, fontWeight: fontWeight.medium },
  feature: {
    fontSize: { default: 12, [breakpoints.sm]: 14 },
    fontWeight: fontWeight.semibold,
    textAlign: "left",
    width: { default: 76, [breakpoints.sm]: 160 },
  },
  totalCell: { backgroundColor: uiColor.component1 },
  heat: (fraction: number) => ({
    backgroundColor: `color-mix(in srgb, ${chartColor.series1} ${Math.round(fraction * 34 + 4)}%, transparent)`,
  }),

  // Catalog engagement tiles.
  stats: {
    gap: { default: 8, [breakpoints.md]: 12 },
    display: "grid",
    gridTemplateColumns: {
      default: "repeat(2,minmax(0,1fr))",
      [breakpoints.md]: "repeat(4,minmax(0,1fr))",
    },
  },
  stat: {
    padding: { default: 14, [breakpoints.md]: 18 },
    borderColor: uiColor.border1,
    borderRadius: 16,
    borderStyle: "solid",
    borderWidth: 1,
    backgroundColor: uiColor.bg,
    display: "flex",
    flexDirection: "column",
    rowGap: 6,
  },
  statLabel: {
    color: uiColor.text1,
    fontSize: 13,
    fontWeight: fontWeight.semibold,
  },
  statValue: {
    color: uiColor.text2,
    fontFamily: fontFamily.title,
    fontSize: { default: 26, [breakpoints.md]: 32 },
    fontWeight: fontWeight.bold,
    letterSpacing: "-0.03em",
    lineHeight: 1,
  },
  statNote: { color: uiColor.text1, fontSize: 12 },

  breakdowns: {
    columnGap: 56,
    display: "grid",
    gridTemplateColumns: {
      default: "minmax(0,1fr)",
      [breakpoints.md]: "repeat(2,minmax(0,1fr))",
    },
    rowGap: 40,
    marginTop: 40,
  },
  subheading: {
    margin: 0,
    color: uiColor.text2,
    fontFamily: fontFamily.title,
    fontSize: 20,
    fontWeight: fontWeight.bold,
    letterSpacing: "-0.017em",
  },
  subdesc: { marginBottom: 10, marginTop: 4 },
  meter: {
    marginInline: -8,
    paddingInline: 8,
    textDecoration: "none",
    alignItems: "center",
    color: uiColor.text2,
    columnGap: 14,
    display: "grid",
    fontSize: 14,
    gridTemplateColumns: "minmax(0,1.2fr) minmax(0,1fr) 52px",
    borderBottomColor: uiColor.border1,
    borderBottomStyle: "solid",
    borderBottomWidth: 1,
    minHeight: 44,
  },
  interactive: {
    borderRadius: 8,
    backgroundColor: { default: "transparent", ":hover": uiColor.component1 },
  },
  arrow: { color: uiColor.text1, verticalAlign: "-1px", marginLeft: 4 },
  track: {
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: chartColor.wash,
    display: "block",
    height: 8,
  },
  fill: (width: string) => ({
    borderRadius: 999,
    backgroundColor: chartColor.series1,
    display: "block",
    height: "100%",
    minWidth: width === "0%" ? 0 : 4,
    width,
  }),
  note: { color: uiColor.text1, fontSize: 14, lineHeight: 1.65 },
  summary: {
    color: uiColor.text2,
    cursor: "pointer",
    fontWeight: fontWeight.semibold,
  },
});

function RangeControl({
  range,
  search,
}: {
  range: StatsData["range"];
  search: StatsSearch;
}) {
  const navigate = useNavigate({ from: "/stats" });
  return (
    <SegmentedControl
      aria-label="Time range"
      size="lg"
      selectedKeys={[range]}
      style={styles.range}
      onSelectionChange={(keys) => {
        const [key] = keys;
        const next = Object.keys(periods).find((id) => id === key) as
          | StatsData["range"]
          | undefined;
        if (!next) return;
        void navigate({
          search: { ...search, range: next, date: undefined, page: undefined },
          resetScroll: false,
        });
      }}
    >
      {Object.keys(periods).map((id) => (
        <SegmentedControlItem key={id} id={id}>
          {id}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

function Leaders({ data, search }: { data: StatsData; search: StatsSearch }) {
  const { metric, selected, page, pages, weekly } = data;
  const dids = data.leaders
    .flatMap((row) => (row.did ? [row.did] : []))
    .toSorted();
  const { data: profiles } = useQuery({
    queryKey: ["stats", "profiles", dids],
    queryFn: () => fetchBlueskyPublicProfilesBatch(dids),
    enabled: dids.length > 0,
    staleTime: 300_000,
  });
  const periodCount =
    data.buckets.find((b) => b.date === selected)?.current[metric] ??
    data.current[metric];
  const newest = metric === "listings";
  const title = {
    listings: "New arrivals",
    favorites: "Most favorited",
    reviews: "Most reviewed",
    mentions: "Most mentioned",
  }[metric];
  return (
    <div>
      <SectionHeader
        title={title}
        description={
          <span aria-live="polite">
            {data.matched === 0
              ? "No activity for this period"
              : number.format(data.matched) +
                (data.matched === 1 ? " listing" : " listings")}{" "}
            ·{" "}
            {selected
              ? (weekly ? "Week of " : "") + date(selected, data.hourly)
              : date(data.buckets[0].date) + " – " + date(data.asOf)}
          </span>
        }
        action={
          selected ? (
            <Link
              to="/stats"
              search={{ ...search, date: undefined, page: undefined }}
              resetScroll={false}
              {...stylex.props(styles.quietLink)}
            >
              Clear {data.hourly ? "hour" : weekly ? "week" : "day"}
            </Link>
          ) : (
            <MoreLink
              to="/apps"
              search={{
                sort: newest
                  ? "newest"
                  : metric === "mentions"
                    ? "popular"
                    : metric,
              }}
            >
              Browse apps
            </MoreLink>
          )
        }
      />
      {data.matched > 0 && (
        <div {...stylex.props(styles.line, styles.labels)}>
          <span>#</span>
          <span {...stylex.props(styles.product)}>App</span>
          <span {...stylex.props(styles.extra)}>Account</span>
          <span {...stylex.props(styles.extra)}>
            {newest ? "Reviews" : "Trend"}
          </span>
          <span {...stylex.props(styles.extra)}>
            {newest ? "Favorites" : "Share"}
          </span>
          <span {...stylex.props(styles.right)}>
            {newest
              ? "Added"
              : metric === "mentions"
                ? "Mentions"
                : names[metric]}
          </span>
        </div>
      )}
      {data.leaders.map((item) => {
        const profile = item.did ? profiles?.get(item.did) : null;
        const handle = profile?.handle ?? item.handle;
        const avatar = profile?.avatarUrl;
        const share = item.count / Math.max(1, periodCount);
        return (
          <div key={item.slug} {...stylex.props(styles.line)}>
            <span {...stylex.props(styles.mono, styles.rank)}>{item.rank}</span>
            <Link
              to="/products/$productId"
              params={{ productId: item.slug }}
              {...stylex.props(styles.product, styles.identity)}
            >
              <ListingIcon
                name={item.name}
                src={item.iconUrl || avatar}
                size={40}
              />
              <span {...stylex.props(styles.truncate)}>
                <span {...stylex.props(styles.name)}>{item.name}</span>
                <span {...stylex.props(styles.sub, styles.truncate)}>
                  {item.tagline}
                </span>
              </span>
            </Link>
            {handle ? (
              <Link
                to="/profile/$actor"
                params={{ actor: handle }}
                {...stylex.props(styles.profile)}
              >
                {avatar && (
                  <PersonAvatar
                    key={avatar}
                    name={handle}
                    src={avatar}
                    size={22}
                  />
                )}
                <span {...stylex.props(styles.truncate)}>@{handle}</span>
              </Link>
            ) : (
              <span {...stylex.props(styles.extra)}>—</span>
            )}
            <span {...stylex.props(styles.extra, styles.mono)}>
              {newest ? (
                number.format(item.reviews)
              ) : (
                <Sparkline width="96%" values={item.trend} />
              )}
            </span>
            <span {...stylex.props(styles.extra, styles.mono)}>
              {newest
                ? number.format(item.favorites)
                : (share * 100).toFixed(1) + "%"}
            </span>
            <Link
              to={
                metric === "mentions"
                  ? "/products/$productId/mentions"
                  : metric === "reviews"
                    ? "/products/$productId/reviews"
                    : "/products/$productId"
              }
              params={{ productId: item.slug }}
              aria-label={
                item.name +
                " · " +
                (newest
                  ? date(item.createdAt)
                  : item.count + " " + names[metric])
              }
              {...stylex.props(styles.right, styles.mono, styles.amount)}
            >
              {newest ? date(item.createdAt) : number.format(item.count)}
            </Link>
          </div>
        );
      })}
      {pages > 1 && (
        <nav
          aria-label="Rankings"
          {...stylex.props(styles.pagerRow, styles.quiet)}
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
    </div>
  );
}

function Rising({ data }: { data: StatsData }) {
  const noun =
    data.metric === "mentions"
      ? "Bluesky mentions"
      : names[data.metric].toLowerCase();
  const span = data.hourly
    ? "24 hours"
    : `${data.buckets.length} ${data.weekly ? "weeks" : "days"}`;
  return (
    <div>
      <SectionHeader
        headingLevel={3}
        title="Rising"
        description={`Biggest gains in ${noun}, last ${span} vs the ${span} before.`}
      />
      {data.movers.length === 0 && (
        <p {...stylex.props(styles.quiet)}>No app grew this period.</p>
      )}
      {data.movers.map((item) => (
        <Link
          key={item.slug}
          to="/products/$productId"
          params={{ productId: item.slug }}
          aria-label={`${item.name} · ${item.current} ${noun}, up from ${item.previous}`}
          {...stylex.props(styles.riseRow)}
        >
          <ListingIcon name={item.name} src={item.iconUrl} size={32} />
          <span {...stylex.props(styles.truncate, styles.name)}>
            {item.name}
          </span>
          <span {...stylex.props(styles.gain)}>
            <span {...stylex.props(styles.gainValue, styles.mono)}>
              <ArrowUpRight size={14} aria-hidden />+
              {number.format(item.current - item.previous)}
            </span>
            <span {...stylex.props(styles.from, styles.mono)}>
              {number.format(item.previous)} → {number.format(item.current)}
            </span>
          </span>
        </Link>
      ))}
    </div>
  );
}

function Breakdown({
  title,
  description,
  kind,
  rows,
  total,
}: {
  title: string;
  description: string;
  kind: "tags" | "data" | "has" | "rating";
  rows: Array<{ label: string; id: string; count: number }>;
  total: number;
}) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <section>
      <h3 {...stylex.props(styles.subheading)}>{title}</h3>
      <p {...stylex.props(styles.quiet, styles.subdesc)}>{description}</p>
      {rows.length === 0 && (
        <p {...stylex.props(styles.quiet)}>No matching listings.</p>
      )}
      {rows.map((row) => {
        const contents = (
          <>
            <span {...stylex.props(styles.truncate)}>
              {row.label}
              {kind !== "rating" && (
                <ArrowUpRight
                  size={12}
                  aria-hidden
                  {...stylex.props(styles.arrow)}
                />
              )}
            </span>
            <span {...stylex.props(styles.track)}>
              <span
                {...stylex.props(
                  styles.fill(
                    (row.count * 100) /
                      (kind === "has" ? Math.max(1, total) : max) +
                      "%",
                  ),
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
              has: kind === "has" ? row.id : undefined,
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
    <ShelfSection>
      <SectionHeader
        title="New listings by month"
        description="Across the whole store, grouped by month added. Features reflect current settings. The final month is in progress."
        action={
          <SegmentedControl
            aria-label="Show cohorts as"
            selectedKeys={[percent ? "share" : "count"]}
            onSelectionChange={(keys) => {
              const [key] = keys;
              setPercent(key === "share");
            }}
          >
            <SegmentedControlItem id="share">Share</SegmentedControlItem>
            <SegmentedControlItem id="count">Count</SegmentedControlItem>
          </SegmentedControl>
        }
      />
      <table
        aria-label="Current features of new listings by month"
        {...stylex.props(styles.table)}
      >
        <thead>
          <tr>
            <th scope="col" {...stylex.props(styles.feature, styles.head)}>
              Added
            </th>
            {months.map((m) => (
              <th
                scope="col"
                key={m.month}
                {...stylex.props(styles.cell, styles.head)}
              >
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
              <td
                key={m.month}
                {...stylex.props(styles.cell, styles.strong, styles.totalCell)}
              >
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
    </ShelfSection>
  );
}

function Engagement({ data }: { data: StatsData }) {
  const { engagement, total } = data;
  const share = (n: number) =>
    total ? Math.round((100 * n) / total) + "%" : "—";
  const tiles = [
    {
      label: "Average rating",
      value:
        engagement.averageRating === null
          ? "—"
          : engagement.averageRating.toFixed(1) + " ★",
      note: `Across ${number.format(engagement.rated)} rated listings`,
    },
    {
      label: "Reviewed",
      value: share(engagement.reviewed),
      note: `${number.format(engagement.reviewed)} listings with a review`,
    },
    {
      label: "Favorited",
      value: share(engagement.favorited),
      note: `${number.format(engagement.favorited)} listings with a favorite`,
    },
    {
      label: "Official account",
      value: share(engagement.official),
      note: `${number.format(engagement.official)} listings linked to Bluesky`,
    },
  ];
  return (
    <div {...stylex.props(styles.stats)}>
      {tiles.map((tile) => (
        <div key={tile.label} {...stylex.props(styles.stat)}>
          <span {...stylex.props(styles.statLabel)}>{tile.label}</span>
          <span {...stylex.props(styles.statValue)}>{tile.value}</span>
          <span {...stylex.props(styles.statNote)}>{tile.note}</span>
        </div>
      ))}
    </div>
  );
}

function Stats() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const rated = data.ratings.reduce((sum, row) => sum + row.count, 0);
  const rising = data.metric !== "listings";
  return (
    <>
      <PageHero
        eyebrow="Stats"
        title="Store stats"
        description={
          <>
            <span {...stylex.props(styles.strong)}>
              {number.format(data.total)}
            </span>{" "}
            listings,{" "}
            <span {...stylex.props(styles.strong)}>
              {number.format(data.favorites)}
            </span>{" "}
            favorites and{" "}
            <span {...stylex.props(styles.strong)}>
              {number.format(data.reviews)}
            </span>{" "}
            reviews. Updated {date(data.asOf)}, {data.asOf.slice(11, 16)} UTC.
          </>
        }
        aside={<RangeControl range={data.range} search={search} />}
      />
      <div {...stylex.props(styles.activity)}>
        <Activity key={data.metric + data.range} data={data} search={search} />
      </div>
      <ShelfSection>
        <div {...stylex.props(styles.ranked, !rising && styles.rankedSingle)}>
          <Leaders data={data} search={search} />
          {rising && <Rising data={data} />}
        </div>
      </ShelfSection>
      <Cohorts months={data.months} />
      <ShelfSection>
        <SectionHeader
          title="Inside the catalog"
          description={`${number.format(data.total)} listings across all dates.`}
        />
        <Engagement data={data} />
        <div {...stylex.props(styles.breakdowns)}>
          <Breakdown
            title="Features"
            description="Listings with each feature. An app can have several."
            rows={data.extras}
            kind="has"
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
            total={data.total}
          />
          <Breakdown
            title="Top tags"
            description="Listings per tag"
            rows={data.tags}
            kind="tags"
            total={data.total}
          />
          <Breakdown
            title="Shared data"
            description="Listings requesting records from each namespace"
            rows={data.producers}
            kind="data"
            total={data.total}
          />
        </div>
      </ShelfSection>
      <ShelfSection>
        <details {...stylex.props(styles.note)}>
          <summary {...stylex.props(styles.summary)}>
            How these numbers are counted
          </summary>
          <p>
            <a href="/api/stats.json" {...stylex.props(styles.textLink)}>
              Download app activity as JSON
            </a>{" "}
            for listings added in the last 30 days. The feed compares the last
            24 complete hours with the previous 24.
          </p>
          <p>
            Stats cover verified listings in Browse apps. New listings use their
            store creation date. Spaces uses current OAuth permissions, and open
            source uses the current source link. Both are current attributes of
            a listing.
          </p>
          <p>
            Favorites and reviews use the creation dates of records still in the
            store. Mentions count indexed Bluesky posts once per matched
            listing. Deleted records can change historical totals. Weeks begin
            Monday UTC.
          </p>
        </details>
      </ShelfSection>
    </>
  );
}
