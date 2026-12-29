import { createFileRoute } from "@tanstack/react-router";
import { db } from "#/db/index.server";
import * as schema from "#/db/schema";
import { directoryListingXrpcHelpers } from "#/integrations/tanstack-query/api-directory-listings.functions";
import {
  handleOg,
  ogError,
  renderOgCard,
  truncateOgText,
} from "#/lib/og-card.server";
import { loadOgIcon } from "#/lib/og-icons.server";
import { OgIconWall, OgStars, OgWallCard } from "#/lib/og-wall-card";
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from "#/lib/render-og.server";
import { eq } from "drizzle-orm";
import { z } from "zod";

/** From this shape up, an icon is really a banner. */
const BANNER_MIN_RATIO = 1.3;

/** The image itself, cropped to the card. Null when it can't be fetched. */
async function renderBanner(url: string): Promise<Response | null> {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  const { default: sharp } = await import("sharp");
  const jpeg = await sharp(Buffer.from(await response.arrayBuffer()), {
    failOn: "none",
  })
    .resize(OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT, { fit: "cover" })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 86 })
    .toBuffer();
  return new Response(new Uint8Array(jpeg), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=3600",
    },
  });
}

/** Card for a listing without its own banner (`getListingOgImage`): its name and icon. */
export const Route = createFileRoute("/og/app")({
  server: {
    handlers: {
      GET: ({ request }) =>
        handleOg(async () => {
          const id = z
            .uuid()
            .safeParse(new URL(request.url).searchParams.get("id"));
          if (!id.success) return ogError("Invalid listing id.", 400);

          const table = schema.storeListings;
          const [listing] = await db
            .select({
              name: table.name,
              tagline: table.tagline,
              iconUrl: table.iconUrl,
              heroImageUrl: table.heroImageUrl,
              averageRating: table.averageRating,
              reviewCount: table.reviewCount,
            })
            .from(table)
            .where(
              directoryListingXrpcHelpers.listingPublicWhere(
                table,
                eq(table.id, id.data),
              ),
            )
            .limit(1);
          if (!listing) return ogError("Listing not found.", 404);

          const icon = await loadOgIcon(listing.iconUrl);
          // Many games use one wide screenshot as both icon and banner; that works as is.
          if (
            icon &&
            icon.ratio >= BANNER_MIN_RATIO &&
            listing.iconUrl &&
            listing.iconUrl === listing.heroImageUrl
          ) {
            const banner = await renderBanner(listing.iconUrl);
            if (banner) return banner;
          }

          const rating = Number(listing.averageRating ?? 0);
          const reviews = `${listing.reviewCount} ${listing.reviewCount === 1 ? "review" : "reviews"}`;
          return renderOgCard(
            <OgWallCard
              title={truncateOgText(listing.name, 60)}
              description={truncateOgText(listing.tagline ?? "", 130)}
              footer={
                rating > 0 && listing.reviewCount > 0 ? (
                  <div
                    style={{ alignItems: "center", display: "flex", gap: 16 }}
                  >
                    <OgStars rating={rating} size={32} />
                    <div style={{ display: "flex", fontSize: 25 }}>
                      {`${rating.toFixed(1)} · ${reviews}`}
                    </div>
                  </div>
                ) : null
              }
              wall={<OgIconWall icons={icon ? [icon.src] : []} />}
            />,
            { complete: Boolean(icon) || !listing.iconUrl },
          );
        }),
    },
  },
});
