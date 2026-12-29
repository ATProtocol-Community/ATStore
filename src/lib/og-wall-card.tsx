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

function titleFontSize(title: string) {
  if (title.length <= 12) return 104;
  if (title.length <= 24) return 76;
  if (title.length <= 44) return 60;
  return 46;
}

/** Text on the left, `wall` behind it on the right. Needs the "site" fonts. */
export function OgWallCard({
  title,
  description,
  wall,
}: {
  title: string | ReactNode;
  description: string;
  wall: ReactNode;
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
          width: TEXT_WIDTH,
        }}
      >
        <AtStoreWordmark fontSize={40} accent={ACCENT} />
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            fontFamily: "Bricolage Grotesque",
            fontSize: typeof title === "string" ? titleFontSize(title) : 76,
            fontWeight: 800,
            letterSpacing: "-0.03em",
            lineHeight: 1,
            marginTop: 44,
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
              marginTop: 32,
            }}
          >
            {description}
          </div>
        ) : null}
      </div>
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
/** Where the first icon goes; the rest fill outwards from here. */
const WALL_FOCUS = { x: 915, y: OG_IMAGE_HEIGHT / 2 };
function wallTileSize(iconCount: number) {
  if (iconCount <= 3) return 210;
  if (iconCount <= 9) return 160;
  if (iconCount <= 24) return 132;
  return 118;
}

/** Centers of the tilted grid's visible tiles, nearest the focus first. */
function wallSlots(tile: number) {
  const pitch = tile * 1.17;
  const angle = (WALL_TILT_DEG * Math.PI) / 180;
  const slots: Array<{ x: number; y: number; distance: number }> = [];
  for (let row = -5; row <= 5; row++) {
    for (let col = -5; col <= 5; col++) {
      const dx = (col * Math.cos(angle) - row * Math.sin(angle)) * pitch;
      const dy = (col * Math.sin(angle) + row * Math.cos(angle)) * pitch;
      const x = WALL_FOCUS.x + dx;
      const y = WALL_FOCUS.y + dy;
      const visible =
        x > WALL_LEFT + tile * 0.3 &&
        x < OG_IMAGE_WIDTH + tile * 0.6 &&
        y > -tile * 0.6 &&
        y < OG_IMAGE_HEIGHT + tile * 0.6;
      if (visible) slots.push({ x, y, distance: Math.hypot(dx, dy) });
    }
  }
  return slots.toSorted((a, b) => a.distance - b.distance);
}

/** Tilted wall of app icons (data URLs). Slots without an icon stay as blank tiles. */
export function OgIconWall({ icons }: { icons: ReadonlyArray<string> }) {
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
      {wallSlots(tile).map(({ x, y }, index) => {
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
      <OgWallFade left={WALL_LEFT - 60} width={240} />
    </div>
  );
}
