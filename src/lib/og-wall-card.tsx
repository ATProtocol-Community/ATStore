import type { ReactNode } from "react";

import { AtStoreWordmark } from "./og-brand-mark";
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from "./render-og.server";

/** Same look as the hero on at-store's own listing: dark paper, app icons on the right. */
const BG = "#12110f";
const BG_CLEAR = "rgba(18, 17, 15, 0)";
const INK = "#f2efe8";
const MUTED = "#a8a196";
const EMPTY_TILE = "#1d1b18";
const ACCENT = "#7b97ff";

const TEXT_WIDTH = 520;
const STAR_PATH =
  "M12 2.5l2.95 6.36 6.93.7-5.21 4.71 1.49 6.83L12 17.77 5.84 21.1l1.49-6.83L2.12 9.56l6.93-.7L12 2.5z";
const STAR = "#facc15";
const STAR_EMPTY = "#3a3732";

function titleFontSize(title: string) {
  if (title.length <= 12) return 104;
  if (title.length <= 24) return 76;
  if (title.length <= 44) return 60;
  return 46;
}

/** Text on the left, `wall` behind it on the right. Render with `renderOgCard`. */
export function OgWallCard({
  title,
  description,
  wall,
  lead,
  footer,
  textWidth = TEXT_WIDTH,
}: {
  /** A string is sized to fit; anything else is 76px display text unless it sets its own size. */
  title: ReactNode;
  description?: string;
  wall: ReactNode;
  /** Shown above the title. */
  lead?: ReactNode;
  /** Shown below the description. */
  footer?: ReactNode;
  textWidth?: number;
}) {
  return (
    <div
      style={{
        background: BG,
        color: INK,
        display: "flex",
        fontFamily: "Mona Sans",
        height: "100%",
        overflow: "hidden",
        position: "relative",
        width: "100%",
      }}
    >
      {wall}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100%",
          justifyContent: "center",
          marginLeft: 72,
          position: "relative",
          width: textWidth,
        }}
      >
        <AtStoreWordmark fontSize={40} accent={ACCENT} />
        {lead ? (
          <div style={{ display: "flex", marginTop: 36 }}>{lead}</div>
        ) : null}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            fontFamily: "Bricolage Grotesque",
            fontSize: typeof title === "string" ? titleFontSize(title) : 76,
            fontWeight: 800,
            letterSpacing: "-0.03em",
            lineHeight: 1,
            marginTop: lead ? 24 : 44,
            wordBreak: "break-word",
          }}
        >
          {title}
        </div>
        {description ? (
          <div
            style={{
              color: MUTED,
              display: "flex",
              flexWrap: "wrap",
              fontSize: 27,
              lineHeight: 1.4,
              marginTop: 24,
            }}
          >
            {description}
          </div>
        ) : null}
        {footer ? (
          <div style={{ display: "flex", marginTop: 36 }}>{footer}</div>
        ) : null}
      </div>
    </div>
  );
}

/** Filled stars out of five. */
export function OgStars({ rating, size }: { rating: number; size: number }) {
  return (
    <div style={{ display: "flex", gap: size * 0.12 }}>
      {[1, 2, 3, 4, 5].map((star) => (
        <svg key={star} width={size} height={size} viewBox="0 0 24 24">
          <path
            fill={star <= Math.round(rating) ? STAR : STAR_EMPTY}
            d={STAR_PATH}
          />
        </svg>
      ))}
    </div>
  );
}

/** A picture and up to two lines of text, e.g. who wrote a review. */
export function OgByline({
  image,
  name,
  detail,
}: {
  image: string | null;
  name: string;
  detail: string;
}) {
  return (
    <div style={{ alignItems: "center", display: "flex", gap: 18 }}>
      {image ? (
        <img
          alt=""
          src={image}
          width={64}
          height={64}
          style={{ borderRadius: 32 }}
        />
      ) : null}
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ display: "flex", fontSize: 28, fontWeight: 700 }}>
          {name}
        </div>
        <div style={{ color: MUTED, display: "flex", fontSize: 23 }}>
          {detail}
        </div>
      </div>
    </div>
  );
}

/** Small figures in a row, e.g. "10 Favorites". */
export function OgStatRow({
  stats,
}: {
  stats: ReadonlyArray<{ value: string; label: string }>;
}) {
  return (
    <div style={{ display: "flex", gap: 44 }}>
      {stats.map(({ value, label }) => (
        <div
          key={label}
          style={{ display: "flex", flexDirection: "column", gap: 8 }}
        >
          <div
            style={{
              display: "flex",
              fontFamily: "Bricolage Grotesque",
              fontSize: 48,
              fontWeight: 800,
              lineHeight: 1,
            }}
          >
            {value}
          </div>
          <div style={{ color: MUTED, display: "flex", fontSize: 22 }}>
            {label}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Headline word in the accent color. */
export function OgAccent({ children }: { children: string }) {
  return <span style={{ color: ACCENT }}>{children}</span>;
}

/** Fades the wall's left edge into the card. */
export function OgWallFade({ left, width }: { left: number; width: number }) {
  return (
    <div
      style={{
        background: `linear-gradient(90deg, ${BG} 0%, ${BG_CLEAR} 100%)`,
        display: "flex",
        height: OG_IMAGE_HEIGHT,
        left,
        position: "absolute",
        top: 0,
        width,
      }}
    />
  );
}

const WALL_LEFT = 600;
const WALL_TILT_DEG = -12;
/** Center of the first icon; the rest fill outwards from here. */
const WALL_FOCUS_X = 915;
function wallTileSize(iconCount: number) {
  if (iconCount <= 1) return 270;
  if (iconCount <= 3) return 210;
  if (iconCount <= 9) return 160;
  if (iconCount <= 24) return 132;
  return 118;
}

/** Centers of the tilted grid's visible tiles, nearest the focus first. */
function wallSlots(tile: number, left: number, focusX: number) {
  const pitch = tile * 1.17;
  const angle = (WALL_TILT_DEG * Math.PI) / 180;
  const slots: Array<{ x: number; y: number; distance: number }> = [];
  for (let row = -5; row <= 5; row++) {
    for (let col = -5; col <= 5; col++) {
      const dx = (col * Math.cos(angle) - row * Math.sin(angle)) * pitch;
      const dy = (col * Math.sin(angle) + row * Math.cos(angle)) * pitch;
      const x = focusX + dx;
      const y = OG_IMAGE_HEIGHT / 2 + dy;
      const visible =
        x > left + tile * 0.6 &&
        x < OG_IMAGE_WIDTH + tile * 0.6 &&
        y > -tile * 0.6 &&
        y < OG_IMAGE_HEIGHT + tile * 0.6;
      if (visible) slots.push({ x, y, distance: Math.hypot(dx, dy) });
    }
  }
  return slots.toSorted((a, b) => a.distance - b.distance);
}

/** Tilted wall of app icons (data URLs). Slots without an icon stay as blank tiles. */
export function OgIconWall({
  icons,
  left = WALL_LEFT,
  focusX = WALL_FOCUS_X,
}: {
  icons: ReadonlyArray<string>;
  /** Where the wall starts. */
  left?: number;
  focusX?: number;
}) {
  const tile = wallTileSize(icons.length);
  return (
    <div
      style={{
        display: "flex",
        height: OG_IMAGE_HEIGHT,
        left: 0,
        position: "absolute",
        top: 0,
        width: OG_IMAGE_WIDTH,
      }}
    >
      {wallSlots(tile, left, focusX).map(({ x, y }, index) => {
        const style = {
          borderRadius: tile * 0.23,
          height: tile,
          left: x - tile / 2,
          position: "absolute" as const,
          top: y - tile / 2,
          transform: `rotate(${WALL_TILT_DEG}deg)`,
          width: tile,
        };
        const icon = icons[index];
        return icon ? (
          <img
            key={index}
            alt=""
            src={icon}
            width={tile}
            height={tile}
            style={style}
          />
        ) : (
          <div
            key={index}
            style={{ ...style, background: EMPTY_TILE, display: "flex" }}
          />
        );
      })}
      <OgWallFade left={left - 60} width={240} />
    </div>
  );
}
