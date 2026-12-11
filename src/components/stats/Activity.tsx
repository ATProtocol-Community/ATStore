import * as stylex from "@stylexjs/stylex";
import { Link } from "@tanstack/react-router";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
} from "lucide-react";
import { useId, useState } from "react";

import type { Metric, StatsData, StatsSearch } from "../../lib/store-stats";

import { animationDuration } from "../../design-system/theme/animations.stylex";
import { uiColor } from "../../design-system/theme/color.stylex";
import {
  breakpoints,
  mediaQueries,
} from "../../design-system/theme/media-queries.stylex";
import { shadow } from "../../design-system/theme/shadow.stylex";
import {
  fontFamily,
  fontWeight,
} from "../../design-system/theme/typography.stylex";
import { metrics } from "../../lib/store-stats";
import { ListingIcon } from "../shelf/ListingIcon";
import { chartColor } from "./chart.stylex";
import { areaPath, linePath } from "./curve";
import { date, names, number } from "./format";

// Draw the chart in from the left when the metric or range changes.
const reveal = stylex.keyframes({
  from: { clipPath: "inset(0 100% 0 0)" },
  to: { clipPath: "inset(0 0 0 0)" },
});

const styles = stylex.create({
  // Metric tabs: an underlined row, each with its current count.
  tabs: {
    alignItems: "center",
    columnGap: { default: 4, [breakpoints.md]: 32 },
    display: "flex",
    justifyContent: {
      default: "space-between",
      [breakpoints.md]: "flex-start",
    },
    borderBottomColor: uiColor.border2,
    borderBottomStyle: "solid",
    borderBottomWidth: 1,
  },
  tab: {
    paddingBlock: 14,
    textDecoration: "none",
    color: { default: uiColor.text1, ":hover": uiColor.text2 },
    fontSize: { default: 13, [breakpoints.sm]: 15 },
    fontWeight: fontWeight.semibold,
    transitionDuration: animationDuration.default,
    transitionProperty: "color",
  },
  tabValue: {
    display: { default: "none", [breakpoints.sm]: "inline" },
    fontFamily: fontFamily.mono,
    fontSize: 13,
    fontWeight: fontWeight.normal,
    marginLeft: 5,
  },
  selected: { boxShadow: "inset 0 -2px currentColor", color: uiColor.text2 },

  // Headline number for the selected metric.
  mast: {
    marginBlock: { default: 20, [breakpoints.md]: 28 },
    alignItems: "flex-end",
    columnGap: 12,
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 8,
  },
  hero: {
    margin: 0,
    alignItems: "baseline",
    color: uiColor.text2,
    columnGap: 12,
    display: "flex",
    flexWrap: "wrap",
    fontFamily: fontFamily.title,
    fontSize: { default: 21, [breakpoints.md]: 28 },
    fontWeight: fontWeight.bold,
    letterSpacing: "-0.03em",
    lineHeight: 1.1,
    marginBottom: 10,
  },
  total: {
    fontSize: { default: 46, [breakpoints.md]: 68 },
    letterSpacing: "-0.05em",
    lineHeight: 1,
  },
  summary: {
    alignItems: "center",
    color: uiColor.text1,
    columnGap: 6,
    display: "flex",
    flexWrap: "wrap",
    fontSize: 14,
    rowGap: 2,
  },
  delta: { alignItems: "center", columnGap: 2, display: "inline-flex" },
  up: { color: uiColor.text2, fontWeight: fontWeight.semibold },

  tool: {
    textDecoration: "none",
    alignItems: "center",
    color: { default: uiColor.text1, ":hover": uiColor.text2 },
    columnGap: 6,
    display: "inline-flex",
    fontSize: 13,
    minHeight: 36,
  },
  chart: {
    columnGap: 36,
    display: "grid",
    gridTemplateColumns: {
      default: "minmax(0,1fr)",
      [breakpoints.md]: "minmax(0,1fr) 240px",
    },
    rowGap: 12,
  },
  single: { gridTemplateColumns: "minmax(0,1fr)" },

  plot: {
    position: "relative",
    height: { default: 180, [breakpoints.md]: 260 },
    marginBottom: 8,
    marginLeft: 36,
    marginTop: 20,
  },
  grid: (bottom: string) => ({
    backgroundColor: uiColor.border1,
    position: "absolute",
    bottom,
    height: 1,
    left: 0,
    right: 0,
  }),
  baseline: { backgroundColor: uiColor.border2 },
  tick: {
    color: uiColor.text1,
    fontFamily: fontFamily.mono,
    fontSize: 11,
    fontVariantNumeric: "tabular-nums",
    position: "absolute",
    right: "calc(100% + 8px)",
    top: -7,
  },
  band: (left: string, width: string) => ({
    borderRadius: 4,
    backgroundColor: uiColor.component1,
    position: "absolute",
    bottom: 0,
    left,
    top: 0,
    width,
  }),
  drawing: {
    inset: 0,
    overflow: "visible",
    animationDuration: "900ms",
    animationName: { default: reveal, [mediaQueries.reducedMotion]: "none" },
    animationTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
    pointerEvents: "none",
    position: "absolute",
  },
  empty: {
    inset: 0,
    placeItems: "center",
    color: uiColor.text1,
    display: "grid",
    fontSize: 14,
    pointerEvents: "none",
    position: "absolute",
  },
  surface: { stroke: uiColor.bgSubtle },
  layer: {
    transitionDuration: animationDuration.default,
    transitionProperty: "opacity",
  },
  s1: { color: chartColor.series1 },
  s2: { color: chartColor.series2 },
  s3: { color: chartColor.series3 },
  s4: { color: chartColor.series4 },
  s5: { color: chartColor.series5 },
  other: { color: chartColor.other },
  previous: { color: uiColor.solid1 },
  ink: { color: uiColor.text2 },
  crosshair: (left: string) => ({
    backgroundColor: uiColor.text2,
    opacity: 0.5,
    pointerEvents: "none",
    position: "absolute",
    bottom: 0,
    left,
    top: 0,
    width: 1,
  }),
  dot: (left: string, bottom: string) => ({
    borderColor: uiColor.bgSubtle,
    borderRadius: "50%",
    borderStyle: "solid",
    borderWidth: 2,
    boxSizing: "content-box",
    pointerEvents: "none",
    position: "absolute",
    transform: "translate(-50%, 50%)",
    bottom,
    height: 8,
    left,
    width: 8,
  }),
  dotFill: { backgroundColor: "currentColor" },
  dotHollow: {
    backgroundColor: uiColor.bgSubtle,
    boxShadow: "inset 0 0 0 2px currentColor",
  },
  tooltip: {
    borderColor: uiColor.border1,
    borderRadius: 12,
    borderStyle: "solid",
    borderWidth: 1,
    paddingBlock: "10px",
    paddingInline: "12px",
    backgroundColor: uiColor.bg,
    boxShadow: shadow.md,
    color: uiColor.text2,
    fontSize: 12,
    pointerEvents: "none",
    position: "absolute",
    whiteSpace: "nowrap",
    zIndex: 1,
    top: 8,
  },
  tipLeft: (left: string) => ({ left: `calc(${left} + 14px)` }),
  tipRight: (right: string) => ({ right: `calc(${right} + 14px)` }),
  tipDate: { color: uiColor.text1, marginBottom: 6 },
  tipRow: {
    alignItems: "center",
    columnGap: 8,
    display: "flex",
    lineHeight: 1.7,
  },
  tipValue: {
    fontFamily: fontFamily.mono,
    fontSize: 13,
    fontVariantNumeric: "tabular-nums",
    fontWeight: fontWeight.semibold,
  },
  key: {
    borderRadius: 2,
    backgroundColor: "currentColor",
    flexShrink: 0,
    height: 2,
    width: 12,
  },
  keyDashed: {
    backgroundColor: "transparent",
    borderTopColor: "currentColor",
    borderTopStyle: "dashed",
    borderTopWidth: 2,
    height: 0,
  },

  overlay: { inset: 0, display: "flex", position: "absolute" },
  mark: {
    borderRadius: 4,
    flexBasis: "0%",
    flexGrow: "1",
    flexShrink: "1",
    outlineOffset: -2,
  },
  axis: {
    color: uiColor.text1,
    display: "flex",
    fontFamily: fontFamily.mono,
    fontSize: 11,
    justifyContent: "space-between",
    marginLeft: 36,
  },
  wide: { display: { default: "none", [breakpoints.sm]: "inline" } },

  legend: { minWidth: 0 },
  legendHead: {
    alignItems: "baseline",
    color: uiColor.text1,
    display: "flex",
    fontSize: 12,
    justifyContent: "space-between",
    marginBottom: 4,
  },
  app: {
    borderRadius: 10,
    borderWidth: 0,
    marginInline: -8,
    paddingInline: 8,
    alignItems: "center",
    backgroundColor: { default: "transparent", ":hover": uiColor.component1 },
    color: uiColor.text2,
    columnGap: 10,
    cursor: "pointer",
    display: "grid",
    fontSize: 14,
    fontWeight: fontWeight.medium,
    gridTemplateColumns: "10px 24px minmax(0,1fr) auto",
    textAlign: "left",
    transitionDuration: animationDuration.default,
    transitionProperty: "background-color, opacity",
    minHeight: 44,
    width: "calc(100% + 16px)",
  },
  appPinned: { backgroundColor: uiColor.component1 },
  faint: { opacity: 0.45 },
  swatch: {
    borderRadius: 3,
    backgroundColor: "currentColor",
    height: 10,
    width: 10,
  },
  appName: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  value: {
    fontFamily: fontFamily.mono,
    fontSize: 13,
    fontVariantNumeric: "tabular-nums",
  },

  foot: {
    alignItems: "center",
    columnGap: 12,
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 8,
    marginTop: 12,
    minHeight: 44,
  },
  keys: {
    alignItems: "center",
    columnGap: 16,
    display: "flex",
    flexWrap: "wrap",
    rowGap: 4,
  },
  footKey: {
    alignItems: "center",
    color: uiColor.text1,
    columnGap: 8,
    display: "inline-flex",
    fontSize: 12,
  },
  keyLine: { width: 16 },
  stepper: { alignItems: "center", columnGap: 6, display: "flex" },
  stepLink: {
    borderRadius: 999,
    alignItems: "center",
    backgroundColor: {
      default: uiColor.component1,
      ":hover": uiColor.component2,
    },
    color: uiColor.text2,
    display: "inline-flex",
    justifyContent: "center",
    height: 40,
    width: 40,
  },
});

export function Sparkline({
  values,
  width = "38%",
}: {
  width?: string;
  values: Array<number>;
}) {
  const max = Math.max(1, ...values);
  const line = values.map(
    (v, i) => [(i * 78) / (values.length - 1), 26 - (24 * v) / max] as const,
  );
  const base = line.map(([x]) => [x, 27] as const);
  return (
    <svg
      width={width}
      height="28"
      viewBox="0 0 78 28"
      preserveAspectRatio="none"
      aria-hidden
      {...stylex.props(styles.s1)}
    >
      <path d={areaPath(line, base)} fill="currentColor" opacity=".1" />
      <path
        d={linePath(line)}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function csv(data: StatsData) {
  const rows = [
    [
      "start_utc",
      ...metrics,
      "previous_start_utc",
      ...metrics.map((key) => "previous_" + key),
    ],
    ...data.buckets.map((b) => [
      b.date,
      ...metrics.map((key) => b.current[key]),
      b.priorDate,
      ...metrics.map((key) => b.previous[key]),
    ]),
  ];
  return (
    "data:text/csv;charset=utf-8," +
    encodeURIComponent(rows.map((row) => row.join(",")).join("\r\n"))
  );
}

function Delta({
  current,
  previous,
  span,
}: {
  current: number;
  previous: number;
  span: string;
}) {
  if (current === previous)
    return <span>Unchanged vs the previous {span}</span>;
  if (previous === 0) return <span>None in the previous {span}</span>;
  const change = (current - previous) / previous;
  const Icon = change > 0 ? ArrowUpRight : ArrowDownRight;
  const percent = Math.abs(Math.round(change * 100));
  return (
    <span>
      <span {...stylex.props(styles.delta, change > 0 && styles.up)}>
        <Icon size={14} aria-hidden />
        <span>
          {change > 0 ? "Up " : "Down "}
          {percent}%
        </span>
      </span>{" "}
      vs the previous {span}
    </span>
  );
}

function MetricTabs({
  data,
  search,
}: {
  data: StatsData;
  search: StatsSearch;
}) {
  return (
    <nav aria-label="Activity metric" {...stylex.props(styles.tabs)}>
      {metrics.map((key) => (
        <Link
          key={key}
          to="/stats"
          search={{ ...search, metric: key, page: undefined }}
          resetScroll={false}
          aria-current={data.metric === key ? "page" : undefined}
          {...stylex.props(styles.tab, data.metric === key && styles.selected)}
        >
          {label(key)}{" "}
          <span {...stylex.props(styles.tabValue)}>
            {number.format(data.current[key])}
          </span>
        </Link>
      ))}
    </nav>
  );
}

function label(key: Metric) {
  return key === "mentions" ? "Mentions" : names[key];
}

const seriesColors = [styles.s1, styles.s2, styles.s3, styles.s4, styles.s5];

export function Activity({
  data,
  search,
}: {
  data: StatsData;
  search: StatsSearch;
}) {
  const { buckets, metric } = data;
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const selected = buckets.findIndex((b) => b.date === data.selected);
  const index = hover ?? selected;
  const active = buckets[index];
  const max = Math.max(
    1,
    ...buckets.flatMap((b) => [b.current[metric], b.previous[metric]]),
  );
  const stride = 10 ** Math.max(0, Math.floor(Math.log10(max)) - 1);
  const ceiling = Math.ceil(max / (4 * stride)) * 4 * stride;
  const step = 1000 / buckets.length;
  const y = (v: number) => 200 - (200 * v) / ceiling;
  const pct = (v: number) => (100 * v) / ceiling + "%";
  const x = (i: number) => ((i + 0.5) * 100) / buckets.length + "%";
  const start = buckets[0];
  const tickLabel = (value: string) =>
    data.hourly ? value.slice(11, 16) : date(value);
  const unit = data.weekly ? "Week of " : "";
  const interval = data.hourly ? "hour" : data.weekly ? "week" : "day";
  const priorLabel = (value: string) =>
    date(value, data.hourly) +
    (value.slice(0, 4) === data.asOf.slice(0, 4)
      ? ""
      : ", " + value.slice(0, 4));
  const hint = (b: StatsData["buckets"][number]) =>
    `${unit}${date(b.date, data.hourly)} · ${b.current[metric]} ${caption} · ${b.previous[metric]} previously`;

  const totals = buckets.map((b) => b.current[metric]);
  const rest = totals.map(
    (total, i) =>
      total - data.series.reduce((sum, app) => sum + app.trend[i], 0),
  );
  const layers = data.series.map((app, i) => ({
    ...app,
    color: seriesColors[i],
  }));
  if (rest.some((v) => v > 0)) {
    layers.push({
      name: metric === "listings" ? "New listings" : "Other apps",
      iconUrl: null,
      slug: "",
      trend: rest,
      total: rest.reduce((a, b) => a + b, 0),
      color: metric === "listings" ? styles.s1 : styles.other,
    });
  }
  // One series reads better as a line over a wash than as a solid block.
  const lone = layers.length === 1;
  const stackBase = buckets.map(() => 0);
  const uid = useId();
  const points = (values: Array<number>) =>
    values.map((v, i) => [(i + 0.5) * step, y(v)] as const);
  const caption =
    metric === "mentions" ? "Bluesky mentions" : names[metric].toLowerCase();
  const showLegend = metric !== "listings" && layers.length > 0;
  const tipOnLeft = index >= 0 && index < buckets.length / 2;
  const empty = buckets.every(
    (b) => b.current[metric] === 0 && b.previous[metric] === 0,
  );

  return (
    <section aria-label="Activity">
      <MetricTabs data={data} search={search} />
      <div {...stylex.props(styles.mast)}>
        <div>
          <h2 {...stylex.props(styles.hero)}>
            <span {...stylex.props(styles.total)}>
              {number.format(data.current[metric])}
            </span>{" "}
            {caption}
          </h2>
          <div {...stylex.props(styles.summary)}>
            <span>
              {date(start.date)} – {date(data.asOf)} ·
            </span>
            <Delta
              current={data.current[metric]}
              previous={data.previous[metric]}
              span={buckets.length + " " + interval + "s"}
            />
            {metric !== "listings" && data.reach[metric] > 0 && (
              <span>
                {"· " +
                  number.format(data.reach[metric]) +
                  (data.reach[metric] === 1 ? " app" : " apps")}
              </span>
            )}
          </div>
        </div>
        <a
          aria-label="Download activity CSV"
          download={`atstore-${data.range}-${start.date}.csv`}
          href={csv(data)}
          {...stylex.props(styles.tool)}
        >
          <Download size={15} aria-hidden /> CSV
        </a>
      </div>
      <div>
        <div {...stylex.props(styles.chart, !showLegend && styles.single)}>
          <div>
            <div {...stylex.props(styles.plot)}>
              {selected !== -1 && (
                <div
                  aria-hidden
                  {...stylex.props(
                    styles.band(
                      (selected * 100) / buckets.length + "%",
                      100 / buckets.length + "%",
                    ),
                  )}
                />
              )}
              {[0, 1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  aria-hidden
                  {...stylex.props(
                    styles.grid(i * 25 + "%"),
                    i === 0 && styles.baseline,
                  )}
                >
                  <span {...stylex.props(styles.tick)}>
                    {number.format((i * ceiling) / 4)}
                  </span>
                </div>
              ))}
              {empty && (
                <div {...stylex.props(styles.empty)}>
                  No {caption} in this period or the one before
                </div>
              )}
              <svg
                viewBox="0 0 1000 200"
                width="100%"
                height="100%"
                preserveAspectRatio="none"
                aria-hidden
                {...stylex.props(styles.drawing)}
              >
                {layers.map((layer, k) => {
                  const lower = points(stackBase);
                  for (const [i, v] of layer.trend.entries()) stackBase[i] += v;
                  const upper = points(stackBase);
                  const faded = pinned !== null && pinned !== k;
                  const fill = `${uid}-fill-${k}`;
                  return (
                    <g
                      key={layer.slug}
                      opacity={faded ? 0.15 : 1}
                      {...stylex.props(styles.layer, layer.color)}
                    >
                      <defs>
                        <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
                          <stop
                            offset="0"
                            stopColor="currentColor"
                            stopOpacity={lone ? 0.3 : 1}
                          />
                          <stop
                            offset="1"
                            stopColor="currentColor"
                            stopOpacity={lone ? 0 : 0.62}
                          />
                        </linearGradient>
                      </defs>
                      <path d={areaPath(upper, lower)} fill={`url(#${fill})`} />
                      {/* A surface-coloured edge on top of each layer keeps neighbours apart. */}
                      <path
                        d={linePath(upper)}
                        fill="none"
                        stroke={lone ? "currentColor" : undefined}
                        strokeWidth={lone ? 2.5 : 2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                        {...stylex.props(!lone && styles.surface)}
                      />
                    </g>
                  );
                })}
                <path
                  d={linePath(points(buckets.map((b) => b.previous[metric])))}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeDasharray="3 5"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                  {...stylex.props(styles.previous)}
                />
              </svg>
              {active && (
                <>
                  <div
                    aria-hidden
                    {...stylex.props(styles.crosshair(x(index)))}
                  />
                  <span
                    aria-hidden
                    {...stylex.props(
                      styles.dot(x(index), pct(active.previous[metric])),
                      styles.dotHollow,
                      styles.previous,
                    )}
                  />
                  <span
                    aria-hidden
                    {...stylex.props(
                      styles.dot(x(index), pct(active.current[metric])),
                      styles.dotFill,
                      lone ? styles.s1 : styles.ink,
                    )}
                  />
                  <div
                    aria-hidden
                    {...stylex.props(
                      styles.tooltip,
                      tipOnLeft
                        ? styles.tipLeft(x(index))
                        : styles.tipRight(
                            ((buckets.length - index - 0.5) * 100) /
                              buckets.length +
                              "%",
                          ),
                    )}
                  >
                    <div {...stylex.props(styles.tipDate)}>
                      {unit}
                      {date(active.date, data.hourly)}
                    </div>
                    <div {...stylex.props(styles.tipRow)}>
                      <span
                        {...stylex.props(
                          styles.key,
                          lone ? styles.s1 : styles.ink,
                        )}
                      />
                      <span {...stylex.props(styles.tipValue)}>
                        {number.format(active.current[metric])}
                      </span>
                      {caption}
                    </div>
                    <div {...stylex.props(styles.tipRow)}>
                      <span
                        {...stylex.props(
                          styles.key,
                          styles.keyDashed,
                          styles.previous,
                        )}
                      />
                      <span {...stylex.props(styles.tipValue)}>
                        {number.format(active.previous[metric])}
                      </span>
                      {priorLabel(active.priorDate)}
                    </div>
                  </div>
                </>
              )}
              <div
                {...stylex.props(styles.overlay)}
                onPointerLeave={() => setHover(null)}
              >
                {buckets.map((b, i) => (
                  <Link
                    key={b.date}
                    to="/stats"
                    preload={false}
                    search={{
                      ...search,
                      date: selected === i ? undefined : b.date,
                      page: undefined,
                    }}
                    resetScroll={false}
                    aria-label={
                      hint(b) + (selected === i ? " · Clear selection" : "")
                    }
                    tabIndex={i === Math.max(0, selected) ? 0 : -1}
                    onPointerEnter={(event) => {
                      if (event.pointerType === "mouse") setHover(i);
                    }}
                    onFocus={(event) => {
                      if (event.currentTarget.matches(":focus-visible"))
                        setHover(i);
                    }}
                    onBlur={() => setHover(null)}
                    onKeyDown={(event) => {
                      const next =
                        event.key === "ArrowLeft"
                          ? event.currentTarget.previousElementSibling
                          : event.key === "ArrowRight"
                            ? event.currentTarget.nextElementSibling
                            : null;
                      if (next instanceof HTMLElement) {
                        event.preventDefault();
                        next.focus();
                      }
                    }}
                    {...stylex.props(styles.mark)}
                  />
                ))}
              </div>
            </div>
            <div {...stylex.props(styles.axis)}>
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i} {...stylex.props(i % 2 === 1 && styles.wide)}>
                  {tickLabel(
                    buckets[Math.round((i * (buckets.length - 1)) / 4)].date,
                  )}
                </span>
              ))}
            </div>
          </div>
          {showLegend && (
            <div {...stylex.props(styles.legend)}>
              <div {...stylex.props(styles.legendHead)}>
                <span>By app</span>
                <span>{active ? unit + tickLabel(active.date) : "Total"}</span>
              </div>
              {layers.map((item, i) => (
                <button
                  type="button"
                  key={item.slug}
                  aria-pressed={pinned === i}
                  onClick={() => setPinned(pinned === i ? null : i)}
                  {...stylex.props(
                    styles.app,
                    pinned === i && styles.appPinned,
                    pinned !== null && pinned !== i && styles.faint,
                  )}
                >
                  <span {...stylex.props(styles.swatch, item.color)} />
                  {item.slug ? (
                    <ListingIcon
                      src={item.iconUrl}
                      name={item.name}
                      size={24}
                    />
                  ) : (
                    <span />
                  )}
                  <span {...stylex.props(styles.appName)}>{item.name}</span>
                  <span {...stylex.props(styles.value)}>
                    {number.format(active ? item.trend[index] : item.total)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div {...stylex.props(styles.foot)}>
          {selected === -1 ? (
            <>
              <span {...stylex.props(styles.keys)}>
                <span {...stylex.props(styles.footKey)}>
                  <span
                    {...stylex.props(
                      styles.key,
                      styles.keyLine,
                      lone ? styles.s1 : styles.ink,
                    )}
                  />
                  This period
                </span>
                <span {...stylex.props(styles.footKey)}>
                  <span
                    {...stylex.props(
                      styles.key,
                      styles.keyDashed,
                      styles.keyLine,
                      styles.previous,
                    )}
                  />
                  Previous {buckets.length} {interval}s
                </span>
                <span {...stylex.props(styles.footKey)}>
                  UTC · the current {interval} is in progress
                </span>
              </span>
              <span {...stylex.props(styles.footKey)}>
                Select {data.hourly ? "an hour" : `a ${interval}`} to see its
                apps
              </span>
            </>
          ) : (
            <>
              <span {...stylex.props(styles.footKey)}>
                Showing {unit.toLowerCase()}
                {date(buckets[selected].date, data.hourly)}
              </span>
              <div {...stylex.props(styles.stepper)}>
                {([-1, 1] as const).map(
                  (dir) =>
                    buckets[selected + dir] && (
                      <Link
                        key={dir}
                        to="/stats"
                        resetScroll={false}
                        search={{
                          ...search,
                          date: buckets[selected + dir].date,
                          page: undefined,
                        }}
                        aria-label={
                          (dir === 1 ? "Next " : "Previous ") + interval
                        }
                        {...stylex.props(styles.stepLink)}
                      >
                        {dir === 1 ? (
                          <ChevronRight size={16} />
                        ) : (
                          <ChevronLeft size={16} />
                        )}
                      </Link>
                    ),
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
