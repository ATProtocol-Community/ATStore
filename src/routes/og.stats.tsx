import type { Metric, StatsSearch } from "#/lib/store-stats";

import { createFileRoute } from "@tanstack/react-router";
import { areaPath, linePath } from "#/components/stats/curve";
import { db } from "#/db/index.server";
import * as schema from "#/db/schema";
import { getStoreActivity } from "#/integrations/tanstack-query/api-directory-listings.functions";
import {
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  renderOg,
} from "#/lib/render-og.server";
import { storeStats, validateStatsSearch } from "#/lib/store-stats";
import satori from "satori";

const WIDTH = OG_IMAGE_WIDTH;
const HEIGHT = OG_IMAGE_HEIGHT;
const CHART_TOP = 318;
const CHART_HEIGHT = HEIGHT - CHART_TOP;

/** The site's own faces (Satori can't read the self-hosted woff2 files). */
const FONT_BASE = "https://cdn.jsdelivr.net/fontsource/fonts";
const FONT_URLS = {
  title: `${FONT_BASE}/bricolage-grotesque@latest/latin-800-normal.woff`,
  regular: `${FONT_BASE}/mona-sans@latest/latin-400-normal.woff`,
  bold: `${FONT_BASE}/mona-sans@latest/latin-700-normal.woff`,
};

/** Dark paper surface and the dark-mode chart steps from `chart.stylex.tsx`. */
const BG = "#14130f";
const INK = "#f6f4ef";
const MUTED = "#a8a196";
const SERIES = ["#6585ff", "#e76624", "#00a888", "#d28e05", "#e24d8b"];
const OTHER = "#3a3732";
/** Interpunct in the `AtStoreLogo` wordmark (dark-mode accent). */
const ACCENT = "#7b97ff";

const NOUN: Record<Metric, string> = {
  mentions: "Bluesky mentions",
  listings: "new listings",
  favorites: "favorites",
  reviews: "reviews",
};
const SPAN: Record<NonNullable<StatsSearch["range"]>, string> = {
  "24h": "24 hours",
  "7d": "7 days",
  "30d": "30 days",
  "12w": "12 weeks",
  "52w": "52 weeks",
};

type Fonts = Record<keyof typeof FONT_URLS, ArrayBuffer>;
let fontPromise: Promise<Fonts> | null = null;

async function fetchArrayBuffer(url: string) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not load asset (${response.status}) from ${url}`);
  }
  return response.arrayBuffer();
}

function getFonts() {
  fontPromise ??= Promise.all([
    fetchArrayBuffer(FONT_URLS.title),
    fetchArrayBuffer(FONT_URLS.regular),
    fetchArrayBuffer(FONT_URLS.bold),
  ]).then(([title, regular, bold]) => ({ title, regular, bold }));
  return fontPromise;
}

/** Small JPEG data URL for an app icon, so Satori never fetches or decodes large images. */
async function iconDataUrl(url: string | null): Promise<string | null> {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  // Retry once: the first render after a cold start can be slow to fetch.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) continue;
      const { default: sharp } = await import("sharp");
      const jpeg = await sharp(Buffer.from(await response.arrayBuffer()), {
        failOn: "none",
      })
        .resize(96, 96, { fit: "cover" })
        .flatten({ background: BG })
        .jpeg({ quality: 82 })
        .toBuffer();
      return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
    } catch {
      // Try again, then fall back to the letter tile.
    }
  }
  return null;
}

function deltaText(current: number, previous: number, span: string) {
  // No comparison when there's nothing before (e.g. before the store existed).
  if (previous === 0) return null;
  const change = Math.round(((current - previous) / previous) * 100);
  if (change === 0) return `Unchanged vs the previous ${span}`;
  return `${change > 0 ? "Up" : "Down"} ${Math.abs(change).toLocaleString("en-US")}% vs the previous ${span}`;
}

/** Stacked layers (top apps, then everyone else) as smooth closed paths. */
function chartLayers(
  totals: ReadonlyArray<number>,
  series: ReadonlyArray<{ trend: ReadonlyArray<number> }>,
) {
  const n = totals.length;
  const max = Math.max(1, ...totals);
  const x = (i: number) => (n === 1 ? WIDTH / 2 : (i / (n - 1)) * WIDTH);
  const y = (value: number) =>
    CHART_HEIGHT - (value / max) * CHART_HEIGHT * 0.85;
  const rest = totals.map(
    (total, i) => total - series.reduce((sum, s) => sum + (s.trend[i] ?? 0), 0),
  );
  const values =
    series.length > 0 ? [...series.map((s) => s.trend), rest] : [totals];
  const colors =
    series.length > 0
      ? [...SERIES.slice(0, series.length), OTHER]
      : [SERIES[0]];
  let base = totals.map(() => 0);
  return values.map((layer, k) => {
    const lower = base.map((v, i) => [x(i), y(v)] as const);
    base = base.map((v, i) => v + Math.max(0, layer[i] ?? 0));
    const upper = base.map((v, i) => [x(i), y(v)] as const);
    return {
      color: colors[k] ?? OTHER,
      area: areaPath(upper, lower),
      edge: linePath(upper),
    };
  });
}

export const Route = createFileRoute("/og/stats")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const search = validateStatsSearch(
            Object.fromEntries(new URL(request.url).searchParams),
          );
          const [{ listings, activity }, fonts] = await Promise.all([
            getStoreActivity({ db, schema }),
            getFonts(),
          ]);
          const stats = storeStats(listings, activity, {
            range: search.range,
            metric: search.metric,
          });
          const span = SPAN[stats.range];
          const total = stats.current[stats.metric];
          const delta = deltaText(total, stats.previous[stats.metric], span);
          // The last bucket is still in progress; drawing it reads as a sudden drop.
          const complete = stats.buckets.length - 1;
          const totals = stats.buckets
            .slice(0, complete)
            .map((b) => b.current[stats.metric]);
          const layers = chartLayers(
            totals,
            stats.series.map((s) => ({ trend: s.trend.slice(0, complete) })),
          );
          const top = stats.series.slice(0, 3);
          const icons = await Promise.all(
            top.map((s) => iconDataUrl(s.iconUrl)),
          );

          const svg = await satori(
            <div
              style={{
                background: BG,
                color: INK,
                display: "flex",
                flexDirection: "column",
                fontFamily: "Mona Sans",
                height: "100%",
                position: "relative",
                width: "100%",
              }}
            >
              <svg
                width={WIDTH}
                height={CHART_HEIGHT}
                viewBox={`0 0 ${WIDTH} ${CHART_HEIGHT}`}
                style={{ position: "absolute", left: 0, top: CHART_TOP }}
              >
                <defs>
                  {layers.map((layer, k) => (
                    <linearGradient
                      key={k}
                      id={`fill${k}`}
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop
                        offset="0"
                        stopColor={layer.color}
                        stopOpacity={0.95}
                      />
                      <stop
                        offset="1"
                        stopColor={layer.color}
                        stopOpacity={0.35}
                      />
                    </linearGradient>
                  ))}
                </defs>
                {layers.map((layer, k) => (
                  <path key={`a${k}`} d={layer.area} fill={`url(#fill${k})`} />
                ))}
                {layers.map((layer, k) => (
                  <path
                    key={`e${k}`}
                    d={layer.edge}
                    fill="none"
                    stroke={BG}
                    strokeWidth={2}
                  />
                ))}
              </svg>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  padding: "56px 64px 0",
                  position: "relative",
                }}
              >
                <div style={{ alignItems: "center", display: "flex", gap: 18 }}>
                  {/* Matches `AtStoreLogo`: "at·store" in Bricolage ExtraBold, accent dot. */}
                  <div
                    style={{
                      display: "flex",
                      fontFamily: "Bricolage Grotesque",
                      fontSize: 38,
                      fontWeight: 800,
                      letterSpacing: "-0.025em",
                      lineHeight: 1,
                    }}
                  >
                    at
                    <span style={{ color: ACCENT, margin: "0 1px" }}>·</span>
                    store
                  </div>
                  <div style={{ color: MUTED, display: "flex", fontSize: 28 }}>
                    Stats
                  </div>
                  <div
                    style={{
                      border: `1.5px solid ${OTHER}`,
                      borderRadius: 999,
                      color: MUTED,
                      display: "flex",
                      fontSize: 20,
                      marginLeft: "auto",
                      padding: "8px 18px",
                    }}
                  >
                    {`Last ${span}`}
                  </div>
                </div>

                <div style={{ display: "flex", marginTop: 34 }}>
                  <div style={{ display: "flex", flexDirection: "column" }}>
                    <div
                      style={{
                        display: "flex",
                        fontFamily: "Bricolage Grotesque",
                        fontSize: 120,
                        fontWeight: 800,
                        letterSpacing: "-0.035em",
                        lineHeight: 1,
                      }}
                    >
                      {total.toLocaleString("en-US")}
                    </div>
                    <div
                      style={{
                        color: INK,
                        display: "flex",
                        fontSize: 32,
                        marginTop: 14,
                      }}
                    >
                      {NOUN[stats.metric]}
                    </div>
                    {delta ? (
                      <div
                        style={{
                          color: MUTED,
                          display: "flex",
                          fontSize: 22,
                          marginTop: 8,
                        }}
                      >
                        {delta}
                      </div>
                    ) : null}
                  </div>

                  {top.length > 0 ? (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 14,
                        marginLeft: "auto",
                        marginTop: 6,
                        width: 400,
                      }}
                    >
                      {top.map((app, k) => (
                        <div
                          key={app.slug}
                          style={{
                            alignItems: "center",
                            display: "flex",
                            gap: 14,
                          }}
                        >
                          <div
                            style={{
                              background: SERIES[k],
                              borderRadius: 3,
                              display: "flex",
                              height: 40,
                              width: 6,
                            }}
                          />
                          {icons[k] ? (
                            <img
                              alt=""
                              src={icons[k]}
                              width={40}
                              height={40}
                              style={{ borderRadius: 10 }}
                            />
                          ) : (
                            <div
                              style={{
                                alignItems: "center",
                                background: OTHER,
                                borderRadius: 10,
                                display: "flex",
                                fontSize: 20,
                                fontWeight: 700,
                                height: 40,
                                justifyContent: "center",
                                width: 40,
                              }}
                            >
                              {app.name.slice(0, 1).toUpperCase()}
                            </div>
                          )}
                          <div
                            style={{
                              display: "block",
                              flex: 1,
                              fontSize: 24,
                              fontWeight: 700,
                              minWidth: 0,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {app.name}
                          </div>
                          <div
                            style={{
                              color: MUTED,
                              display: "flex",
                              fontSize: 24,
                            }}
                          >
                            {app.total.toLocaleString("en-US")}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>,
            {
              width: WIDTH,
              height: HEIGHT,
              fonts: [
                {
                  name: "Bricolage Grotesque",
                  data: fonts.title,
                  weight: 800,
                  style: "normal",
                },
                {
                  name: "Mona Sans",
                  data: fonts.regular,
                  weight: 400,
                  style: "normal",
                },
                {
                  name: "Mona Sans",
                  data: fonts.bold,
                  weight: 700,
                  style: "normal",
                },
              ],
            },
          );

          return renderOg(svg, {
            width: WIDTH,
            height: HEIGHT,
            // Don't let a card with a missing icon stick around in caches.
            cacheControl: icons.every((icon, k) => icon || !top[k]?.iconUrl)
              ? "public, max-age=900"
              : "public, max-age=60",
          });
        } catch (error) {
          return new Response(
            error instanceof Error
              ? error.message
              : "Could not render stats image.",
            {
              status: 500,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            },
          );
        }
      },
    },
  },
});
