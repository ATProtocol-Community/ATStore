import * as stylex from "@stylexjs/stylex";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { useState } from "react";

import type { StatsData, StatsSearch } from "../../lib/store-stats";

import { uiColor } from "../../design-system/theme/color.stylex";
import { amber } from "../../design-system/theme/colors/amber.stylex";
import { blue } from "../../design-system/theme/colors/blue.stylex";
import { iris } from "../../design-system/theme/colors/iris.stylex";
import { jade } from "../../design-system/theme/colors/jade.stylex";
import { tomato } from "../../design-system/theme/colors/tomato.stylex";
import { breakpoints } from "../../design-system/theme/media-queries.stylex";
import { fontFamily } from "../../design-system/theme/typography.stylex";
import { metrics } from "../../lib/store-stats";
import { ListingIcon } from "../shelf/ListingIcon";
import { date, names, number } from "./format";
const styles = stylex.create({
  stepper: { alignItems: "center", columnGap: 6, display: "flex" },
  stepLink: {
    borderRadius: 24,
    alignItems: "center",
    backgroundColor: uiColor.component1,
    color: uiColor.text2,
    display: "inline-flex",
    justifyContent: "center",
    minHeight: 44,
    minWidth: 44,
  },
  ocean: { color: blue.solid2 },
  aqua: { color: jade.solid1 },
  gold: { color: amber.solid1 },
  coral: { color: tomato.solid1 },
  purple: { color: iris.solid1 },
  other: { color: uiColor.border3 },
  shape: { stroke: uiColor.bg },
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
    fontWeight: 600,
  },
  tabValue: {
    display: { default: "none", [breakpoints.sm]: "inline" },
    fontFamily: fontFamily.mono,
    fontSize: 13,
    fontWeight: 400,
    marginLeft: 5,
  },
  selected: { boxShadow: "inset 0 -2px currentColor", color: uiColor.text2 },
  mast: { marginBlock: 24 },
  hero: {
    margin: 0,
    alignItems: "baseline",
    columnGap: 12,
    display: "flex",
    flexWrap: "wrap",
    fontFamily: fontFamily.title,
    fontSize: { default: 21, [breakpoints.md]: 28 },
    letterSpacing: "-0.03em",
    lineHeight: 1.1,
    marginBottom: 10,
  },
  total: {
    fontSize: { default: 46, [breakpoints.md]: 68 },
    letterSpacing: "-0.05em",
    lineHeight: 1,
  },
  split: {
    alignItems: "center",
    columnGap: 8,
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 6,
  },
  small: { color: uiColor.text1, fontFamily: fontFamily.mono, fontSize: 12 },
  chart: {
    columnGap: 40,
    display: "grid",
    gridTemplateColumns: {
      default: "minmax(0,1fr)",
      [breakpoints.md]: "minmax(0,1fr) 240px",
    },
    rowGap: 14,
  },
  single: { gridTemplateColumns: "minmax(0,1fr)" },
  key: { minWidth: 0 },
  app: {
    padding: 0,
    borderWidth: 0,
    alignItems: "center",
    backgroundColor: { default: "transparent", ":hover": uiColor.component1 },
    color: uiColor.text2,
    columnGap: 10,
    cursor: "pointer",
    display: "grid",
    fontSize: 14,
    fontWeight: 600,
    gridTemplateColumns: "8px 24px minmax(0,1fr) auto",
    textAlign: "left",
    minHeight: 44,
    width: "100%",
  },
  appName: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  faint: { opacity: 0.55 },
  swatch: {
    borderRadius: 2,
    backgroundColor: "currentColor",
    height: 18,
    width: 5,
  },
  value: { fontFamily: fontFamily.mono, fontSize: 13, fontWeight: 500 },
  readout: { minHeight: 46 },
  plot: {
    position: "relative",
    height: { default: 166, [breakpoints.md]: 244 },
    marginBottom: 10,
    marginLeft: 38,
    marginTop: 22,
  },
  line: (bottom: string) => ({
    backgroundColor: uiColor.border1,
    position: "absolute",
    bottom,
    height: 1,
    left: 0,
    right: 0,
  }),
  tick: { position: "absolute", right: "calc(100% + 8px)", top: -8 },
  overlay: { inset: 0, display: "flex", position: "absolute" },
  mark: {
    flexBasis: "0%",
    flexGrow: "1",
    flexShrink: "1",
    outlineOffset: -2,
  },
  wide: { display: { default: "none", [breakpoints.sm]: "inline" } },
  drawing: { inset: 0, pointerEvents: "none", position: "absolute" },

  axis: {
    display: "flex",
    justifyContent: "space-between",
    marginBottom: 18,
    marginLeft: 38,
  },
  tool: {
    textDecoration: { default: "none", ":hover": "underline" },
    alignItems: "center",
    color: uiColor.text1,
    columnGap: 6,
    display: "inline-flex",
    fontSize: 13,
    minHeight: 36,
  },
  foot: { color: uiColor.text1, fontSize: 13, lineHeight: 1.6 },

  legend: {
    display: "inline-block",
    verticalAlign: "middle",
    borderTopColor: uiColor.text1,
    borderTopStyle: "dashed",
    borderTopWidth: 2,
    marginRight: 6,
    width: 18,
  },

  focus: {
    color: uiColor.text2,
    fontFamily: fontFamily.mono,
    fontSize: 13,
    fontVariantNumeric: "tabular-nums",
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
  const line = values
    .map((v, i) => `${(i * 78) / (values.length - 1)},${26 - (24 * v) / max}`)
    .join(" ");
  return (
    <svg
      width={width}
      height="28"
      viewBox="0 0 78 28"
      preserveAspectRatio="none"
      aria-hidden
    >
      <polygon points={`0,27 ${line} 78,27`} fill="currentColor" opacity=".1" />
      <polyline
        points={line}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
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

export function Activity({
  data,
  search,
}: {
  data: StatsData;
  search: StatsSearch;
}) {
  const { buckets, metric } = data;
  const [hover, setHover] = useState<number | null>(null);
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
  const start = buckets[0];
  const tickLabel = (value: string) =>
    data.hourly ? value.slice(11, 16) : date(value);
  const unit = data.weekly ? "Week of " : "";
  const priorLabel = (value: string) =>
    date(value, data.hourly) +
    (value.slice(0, 4) === data.asOf.slice(0, 4)
      ? ""
      : ", " + value.slice(0, 4));
  const hint = (b: StatsData["buckets"][number]) =>
    `${unit}${date(b.date, data.hourly)} · ${b.current[metric]} ${names[metric].toLowerCase()} · ${b.previous[metric]} previously`;
  const [pinned, setPinned] = useState<number | null>(null);
  const colors = [
    styles.ocean,
    styles.aqua,
    styles.gold,
    styles.coral,
    styles.purple,
  ];
  const totals = buckets.map((b) => b.current[metric]);
  const all = totals.map(
    (total, i) =>
      total - data.series.reduce((sum, app) => sum + app.trend[i], 0),
  );
  const layers = data.series.map((app, i) => ({ ...app, color: colors[i] }));
  if (all.some((v) => v > 0)) {
    layers.push({
      name: metric === "listings" ? "New listings" : "Other apps",
      iconUrl: null,
      slug: "",
      trend: all,
      total: all.reduce((a, b) => a + b, 0),
      color: metric === "listings" ? styles.ocean : styles.other,
    });
  }
  const baseline = buckets.map(() => 0);
  const path = (values: Array<number>) =>
    values.map((v, i) => `${(i + 0.5) * step},${y(v)}`);
  const diff = data.current[metric] - data.previous[metric];
  const caption =
    metric === "mentions" ? "Bluesky mentions" : names[metric].toLowerCase();
  return (
    <section aria-label="Activity">
      <nav aria-label="Activity metric" {...stylex.props(styles.tabs)}>
        {metrics.map((key) => (
          <Link
            key={key}
            to="/stats"
            search={{ ...search, metric: key, page: undefined }}
            resetScroll={false}
            aria-current={metric === key ? "page" : undefined}
            {...stylex.props(styles.tab, metric === key && styles.selected)}
          >
            {key === "mentions" ? "Mentions" : names[key]}{" "}
            <span {...stylex.props(styles.tabValue)}>
              {number.format(data.current[key])}
            </span>
          </Link>
        ))}
      </nav>
      <div {...stylex.props(styles.split, styles.mast)}>
        <div>
          <h2 {...stylex.props(styles.hero)}>
            <span {...stylex.props(styles.total)}>
              {number.format(data.current[metric])}
            </span>{" "}
            {caption}
          </h2>
          <div {...stylex.props(styles.foot)}>
            {date(start.date)} – {date(data.asOf)} ·{" "}
            {diff === 0
              ? "unchanged"
              : number.format(Math.abs(diff)) +
                (diff > 0 ? " more" : " fewer")}{" "}
            vs previous {buckets.length}{" "}
            {data.hourly ? "hours" : data.weekly ? "weeks" : "days"}
          </div>
        </div>
        <a
          aria-label="Download activity CSV"
          download={`atstore-${data.range}-${start.date}.csv`}
          href={csv(data)}
          {...stylex.props(styles.tool)}
        >
          <Download size={15} /> CSV
        </a>
      </div>
      <div
        {...stylex.props(
          styles.chart,
          (metric === "listings" || layers.length === 0) && styles.single,
        )}
      >
        <div>
          <div {...stylex.props(styles.plot)}>
            {[0, 1, 2, 3, 4].map((i) => (
              <div
                key={i}
                aria-hidden
                {...stylex.props(styles.line(i * 25 + "%"))}
              >
                <span {...stylex.props(styles.small, styles.tick)}>
                  {number.format((i * ceiling) / 4)}
                </span>
              </div>
            ))}
            <svg
              viewBox="0 0 1000 200"
              width="100%"
              height="100%"
              preserveAspectRatio="none"
              aria-hidden
              {...stylex.props(styles.drawing)}
            >
              {layers.map((layer, k) => {
                const lower = path(baseline).toReversed();
                for (const [i, v] of layer.trend.entries()) baseline[i] += v;
                return (
                  <polygon
                    key={layer.slug}
                    points={[...path(baseline), ...lower].join(" ")}
                    fill="currentColor"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                    opacity={pinned === null || pinned === k ? 1 : 0.16}
                    {...stylex.props(styles.shape, layer.color)}
                  />
                );
              })}
              <polyline
                points={path(buckets.map((b) => b.previous[metric])).join(" ")}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeDasharray="4 4"
                vectorEffect="non-scaling-stroke"
              />
              {active && (
                <line
                  x1={(index + 0.5) * step}
                  x2={(index + 0.5) * step}
                  y1={0}
                  y2={200}
                  stroke="currentColor"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>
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
          <div {...stylex.props(styles.axis, styles.small)}>
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} {...stylex.props(i % 2 === 1 && styles.wide)}>
                {tickLabel(
                  buckets[Math.round((i * (buckets.length - 1)) / 4)].date,
                )}
              </span>
            ))}
          </div>
        </div>
        {metric !== "listings" && layers.length > 0 && (
          <div {...stylex.props(styles.key)}>
            <div {...stylex.props(styles.split, styles.foot)}>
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
                  pinned !== null && pinned !== i && styles.faint,
                )}
              >
                <span {...stylex.props(styles.swatch, item.color)} />
                {item.slug ? (
                  <ListingIcon src={item.iconUrl} name={item.name} size={24} />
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
      <div {...stylex.props(styles.split, styles.readout)}>
        <span {...stylex.props(styles.focus)}>
          {active ? (
            `${unit}${date(active.date, data.hourly)} · ${number.format(active.current[metric])} vs ${number.format(active.previous[metric])} · ${priorLabel(active.priorDate)}`
          ) : (
            <>
              <span {...stylex.props(styles.legend)} /> Previous period ·{" "}
              {data.hourly ? "Hourly" : data.weekly ? "Weekly" : "Daily"} · UTC
            </>
          )}
        </span>
        {selected === -1 ? (
          <span {...stylex.props(styles.foot)}>
            Select {data.hourly ? "an hour" : data.weekly ? "a week" : "a day"}{" "}
            to see its apps
          </span>
        ) : (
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
                      (dir === 1 ? "Next " : "Previous ") +
                      (data.hourly ? "hour" : data.weekly ? "week" : "day")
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
        )}
      </div>
    </section>
  );
}
