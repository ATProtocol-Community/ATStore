import type { SatoriOptions } from "satori";

import { createFileRoute } from "@tanstack/react-router";
import appWall from "#/assets/og-app-wall.jpg?inline";
import { loadAppleEmojiAsset } from "#/lib/og-emoji.server";
import { getOgFonts } from "#/lib/og-fonts.server";
import { OgAccent, OgWallCard, OgWallFade } from "#/lib/og-wall-card";
import {
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  renderOg,
} from "#/lib/render-og.server";
import satori from "satori";

/** `og-app-wall.jpg` is cropped from the hero on at-store's own listing; it fills the height. */
const WALL_WIDTH = 615;

const HOME_DESCRIPTION =
  "Hundreds of apps and games for the Atmosphere, all working with the one account you already have.";

function getQueryText(
  searchParams: URLSearchParams,
  key: string,
  maxLength: number,
) {
  const value = searchParams.get(key)?.trim() ?? "";
  return value.length > maxLength
    ? `${value.slice(0, maxLength - 1).trimEnd()}…`
    : value;
}

/**
 * Page titles end in "| at-store", which the wordmark already says. Returns null for the
 * homepage ("at-store | …") and for a missing title, which get the store's own headline.
 */
function getPageTitle(title: string) {
  const page = title.replace(/\s*\|\s*at-?store$/i, "").trim();
  return !page || /^at-?store(\s*\||$)/i.test(page) ? null : page;
}

export const Route = createFileRoute("/og/")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { searchParams } = new URL(request.url);
          const title = getPageTitle(getQueryText(searchParams, "title", 90));
          const description = title
            ? getQueryText(searchParams, "description", 150)
            : HOME_DESCRIPTION;
          const fonts = await getOgFonts("site");

          const svg = await satori(
            <OgWallCard
              title={
                title ?? (
                  <div style={{ display: "flex", flexDirection: "column" }}>
                    <div style={{ display: "flex" }}>Find your next</div>
                    <div style={{ display: "flex", gap: 18 }}>
                      favorite
                      <OgAccent>app.</OgAccent>
                    </div>
                  </div>
                )
              }
              description={description}
              wall={
                <div style={{ display: "flex" }}>
                  <img
                    alt=""
                    src={appWall}
                    width={WALL_WIDTH}
                    height={OG_IMAGE_HEIGHT}
                    style={{
                      left: OG_IMAGE_WIDTH - WALL_WIDTH,
                      position: "absolute",
                      top: 0,
                    }}
                  />
                  <OgWallFade
                    left={OG_IMAGE_WIDTH - WALL_WIDTH - 1}
                    width={121}
                  />
                </div>
              }
            />,
            {
              width: OG_IMAGE_WIDTH,
              height: OG_IMAGE_HEIGHT,
              fonts,
              loadAdditionalAsset: loadAppleEmojiAsset as NonNullable<
                SatoriOptions["loadAdditionalAsset"]
              >,
            },
          );

          return renderOg(svg);
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : "Could not render OG image.";

          return new Response(message, {
            status: 500,
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
            },
          });
        }
      },
    },
  },
});
