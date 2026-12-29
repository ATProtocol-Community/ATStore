import { createFileRoute } from "@tanstack/react-router";
import appWall from "#/assets/og-app-wall.jpg?inline";
import { handleOg, renderOgCard } from "#/lib/og-card.server";
import { OgAccent, OgWallCard, OgWallFade } from "#/lib/og-wall-card";
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from "#/lib/render-og.server";

/** `og-app-wall.jpg` is cropped from the hero on at-store's own listing; it fills the height. */
const WALL_WIDTH = 615;

const HOME_DESCRIPTION =
  "Hundreds of apps and games for the Atmosphere, all working with the one account you already have.";

function getQueryText(
  searchParams: URLSearchParams,
  key: string,
  maxLength: number,
) {
  // Mona Sans draws "★" (used for ratings in app titles) as the GitHub logo; the emoji is safe.
  const value = (searchParams.get(key)?.trim() ?? "").replaceAll("★", "⭐");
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
      GET: ({ request }) =>
        handleOg(async () => {
          const { searchParams } = new URL(request.url);
          const title = getPageTitle(getQueryText(searchParams, "title", 90));
          const description = title
            ? getQueryText(searchParams, "description", 150)
            : HOME_DESCRIPTION;

          return renderOgCard(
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
          );
        }),
    },
  },
});
