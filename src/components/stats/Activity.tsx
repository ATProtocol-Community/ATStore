import * as stylex from "@stylexjs/stylex";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { useState } from "react";

import type { Metric, StatsData, StatsSearch } from "../../lib/store-stats";

import { uiColor } from "../../design-system/theme/color.stylex";
import { blue } from "../../design-system/theme/colors/blue.stylex";
import { iris } from "../../design-system/theme/colors/iris.stylex";
import { jade } from "../../design-system/theme/colors/jade.stylex";
import { orange } from "../../design-system/theme/colors/orange.stylex";
import { breakpoints } from "../../design-system/theme/media-queries.stylex";
import { fontFamily } from "../../design-system/theme/typography.stylex";
import { metrics } from "../../lib/store-stats";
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
  panel: {
    borderColor: uiColor.border2,
    borderRadius: 20,
    borderStyle: "solid",
    borderWidth: 1,
    overflow: "hidden",
    backgroundColor: uiColor.bgSubtle,
  },
  tabs: {
    backgroundColor: uiColor.border1,
    columnGap: 1,
    display: "grid",
    gridTemplateColumns: {
      default: "repeat(2,minmax(0,1fr))",
      [breakpoints.md]: "repeat(4,minmax(0,1fr))",
    },
    rowGap: 1,
    borderBottomColor: uiColor.border1,
    borderBottomStyle: "solid",
    borderBottomWidth: 1,
  },
  tab: {
    padding: { default: 14, [breakpoints.md]: 20 },
    textDecoration: "none",
    backgroundColor: {
      default: uiColor.bgSubtle,
      ":hover": uiColor.component1,
    },
    display: "grid",
    rowGap: 7,
  },
  selected: {
    backgroundColor: uiColor.bg,
    boxShadow: "inset 0 3px currentColor",
  },
  listings: { color: blue.text1 },
  favorites: { color: iris.text1 },
  reviews: { color: orange.text1 },
  mentions: { color: jade.text1 },
  label: { color: uiColor.text2, fontSize: 14, fontWeight: 600 },
  total: {
    color: uiColor.text2,
    fontFamily: fontFamily.title,
    fontSize: { default: 29, [breakpoints.md]: 36 },
    fontWeight: 700,
    lineHeight: 1,
  },
  split: {
    alignItems: "center",
    columnGap: 8,
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 8,
  },
  small: {
    color: uiColor.text1,
    fontFamily: fontFamily.mono,
    fontSize: 12,
    fontVariantNumeric: "tabular-nums",
  },
  chart: { padding: { default: 14, [breakpoints.md]: 24 } },
  plot: {
    position: "relative",
    height: 210,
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
    backgroundColor: { default: "transparent", ":hover": uiColor.component1 },
    flexBasis: "0%",
    flexGrow: "1",
    flexShrink: "1",
    outlineOffset: -2,
  },
  hot: { backgroundColor: uiColor.component2 },
  drawing: { inset: 0, pointerEvents: "none", position: "absolute" },
  prior: { color: uiColor.text1 },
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

  dot: {
    borderRadius: 5,
    backgroundColor: "currentColor",
    display: "inline-block",
    height: 9,
    marginRight: 7,
    width: 9,
  },
  row: {
    alignItems: "center",
    columnGap: 16,
    display: "flex",
    flexWrap: "wrap",
    fontSize: 14,
    rowGap: 6,
  },
  legend: {
    display: "inline-block",
    verticalAlign: "middle",
    borderTopColor: uiColor.text1,
    borderTopStyle: "dashed",
    borderTopWidth: 2,
    marginRight: 6,
    width: 18,
  },
  wide: { display: { default: "none", [breakpoints.sm]: "inline" } },
  focus: {
    color: uiColor.text2,
    fontFamily: fontFamily.mono,
    fontSize: 13,
    fontVariantNumeric: "tabular-nums",
  },
});

export function Sparkline({
  values,
  metric,
  width = "38%",
}: {
  width?: string;
  values: Array<number>;
  metric: Metric;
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
      {...stylex.props(styles[metric])}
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
  const unit = data.weekly ? "Week of " : "";
  const priorLabel = (value: string) =>
    date(value) +
    (value.slice(0, 4) === data.asOf.slice(0, 4)
      ? ""
      : ", " + value.slice(0, 4));
  const hint = (b: StatsData["buckets"][number]) =>
    `${unit}${date(b.date)} · ${b.current[metric]} ${names[metric].toLowerCase()} · ${b.previous[metric]} previously`;
  return (
    <section aria-label="Activity" {...stylex.props(styles.panel)}>
      <nav aria-label="Activity metric" {...stylex.props(styles.tabs)}>
        {metrics.map((key) => {
          const diff = data.current[key] - data.previous[key];
          return (
            <Link
              key={key}
              to="/stats"
              search={{ ...search, metric: key, page: undefined }}
              resetScroll={false}
              aria-current={metric === key ? "true" : undefined}
              {...stylex.props(
                styles.tab,
                styles[key],
                metric === key && styles.selected,
              )}
            >
              <span>
                <span {...stylex.props(styles.dot)} />
                <span {...stylex.props(styles.label)}>{names[key]}</span>
              </span>
              <span {...stylex.props(styles.split)}>
                <span {...stylex.props(styles.total)}>
                  {number.format(data.current[key])}
                </span>
                <Sparkline
                  metric={key}
                  values={buckets.map((b) => b.current[key])}
                />
              </span>
              <span {...stylex.props(styles.small)}>
                {diff === 0
                  ? "No change"
                  : (diff > 0 ? "+" : "") + number.format(diff)}{" "}
                vs previous
              </span>
            </Link>
          );
        })}
      </nav>
      <div {...stylex.props(styles.chart, styles[metric])}>
        <div {...stylex.props(styles.split)}>
          <div {...stylex.props(styles.row)}>
            <span>
              <span {...stylex.props(styles.dot)} />
              <strong>{names[metric]}</strong>
            </span>
            <span {...stylex.props(styles.foot)}>
              <span {...stylex.props(styles.legend)} />
              Previous period
            </span>
          </div>
          <a
            aria-label="Download activity CSV"
            download={`atstore-${search.has ?? "all"}-${data.range}-${start.date}.csv`}
            href={csv(data)}
            {...stylex.props(styles.tool)}
          >
            <Download size={16} />
            <span {...stylex.props(styles.wide)}>CSV</span>
          </a>
        </div>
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
                {...stylex.props(styles.mark, i === index && styles.hot)}
              />
            ))}
          </div>
          <svg
            viewBox="0 0 1000 200"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            aria-hidden
            {...stylex.props(styles.drawing)}
          >
            {buckets.map((b, i) => (
              <rect
                key={b.date}
                x={(i + 0.13) * step}
                width={0.74 * step}
                rx={Math.min(4, step * 0.08)}
                y={y(b.current[metric])}
                height={200 - y(b.current[metric])}
                fill="currentColor"
                opacity={index < 0 || index === i ? 0.85 : 0.4}
              />
            ))}
            <polyline
              points={buckets
                .map((b, i) => `${(i + 0.5) * step},${y(b.previous[metric])}`)
                .join(" ")}
              fill="none"
              stroke="currentColor"
              strokeDasharray="4 4"
              strokeWidth="1.6"
              vectorEffect="non-scaling-stroke"
              {...stylex.props(styles.prior)}
            />
          </svg>
        </div>
        <div {...stylex.props(styles.axis, styles.small)}>
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} {...stylex.props(i % 2 === 1 && styles.wide)}>
              {date(buckets[Math.round((i * (buckets.length - 1)) / 4)].date)}
            </span>
          ))}
        </div>
        <div {...stylex.props(styles.split)}>
          <span {...stylex.props(styles.focus)}>
            {active
              ? `${unit}${date(active.date)} · ${active.current[metric]} vs ${active.previous[metric]} · ${priorLabel(active.priorDate)}`
              : `${date(start.date)} – ${date(data.asOf)} · ${data.weekly ? "Weekly" : "Daily"} · UTC`}
          </span>
          {selected === -1 ? (
            <span {...stylex.props(styles.foot)}>
              Select a bar to see listings below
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
                        (data.weekly ? "week" : "day")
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
      </div>
    </section>
  );
}
