import { publicMediaUrlOrNull } from "./listing-image-url";

type OgMetaInput = {
  title: string;
  description: string;
  image?: string | null;
  /** Shown as `og:image:alt` / `twitter:image:alt` when set (accessibility + some clients use it in previews). */
  imageAlt?: string | null;
  avatar?: string | null;
  ownedProducts?: number;
  reviews?: number;
};

const DEFAULT_OG_WIDTH = "1200";
const DEFAULT_OG_HEIGHT = "630";
/** Bump when a card design changes, so link-preview caches fetch the new one. */
const OG_DESIGN_VERSION = "3";
// Production only sets ATPROTO_BASE_URL, so relying on BETTER_AUTH_URL alone left og:image relative.
const SITE_ORIGIN = (
  process.env.BETTER_AUTH_URL?.trim() ||
  process.env.ATPROTO_BASE_URL?.trim() ||
  ""
).replace(/\/+$/, "");

function truncate(value: string, maxLength: number) {
  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

function toAbsoluteUrl(url: string) {
  if (/^https?:\/\//i.test(url) || !url.startsWith("/")) {
    return url;
  }

  if (!SITE_ORIGIN) {
    return url;
  }

  return `${SITE_ORIGIN}${url}`;
}

export function buildFallbackOgImageUrl(input: {
  title: string;
  description: string;
  avatar?: string | null;
  ownedProducts?: number;
  reviews?: number;
}) {
  const params = new URLSearchParams();
  params.set("title", truncate(input.title, 90));
  params.set("description", truncate(input.description, 220));

  if (input.avatar?.trim()) {
    params.set("avatar", input.avatar.trim());
  }

  if (
    typeof input.ownedProducts === "number" &&
    Number.isFinite(input.ownedProducts)
  ) {
    params.set(
      "ownedProducts",
      String(Math.max(0, Math.floor(input.ownedProducts))),
    );
  }

  if (typeof input.reviews === "number" && Number.isFinite(input.reviews)) {
    params.set("reviews", String(Math.max(0, Math.floor(input.reviews))));
  }

  params.set("v", OG_DESIGN_VERSION);
  return `/og?${params.toString()}`;
}

/**
 * Dynamic OG image for a single listing review (`/og/review` — server-rendered PNG via Satori).
 * Crawlers load this when the shared URL includes `?review=` on the reviews page.
 */
export function buildListingReviewOgImageUrl(input: {
  listingId: string;
  reviewId: string;
}) {
  const params = new URLSearchParams();
  params.set("listingId", input.listingId);
  params.set("reviewId", input.reviewId);
  params.set("v", OG_DESIGN_VERSION);
  return `/og/review?${params.toString()}`;
}

/** Stats chart card (`/og/stats`) for the range and metric being shared. */
export function buildStatsOgImageUrl(
  input: { range?: string; metric?: string } | undefined,
) {
  const params = new URLSearchParams();
  if (input?.range && input.range !== "30d") params.set("range", input.range);
  if (input?.metric && input.metric !== "mentions") {
    params.set("metric", input.metric);
  }
  const query = params.toString();
  return query ? `/og/stats?${query}` : "/og/stats";
}

/**
 * Dynamic OG image for a user profile (`/og/profile` — server-rendered PNG via Satori).
 * Crawlers load this when sharing a `/profile/<actor>` page; the route resolves the actor
 * to a DID server-side before passing it here.
 */
export function buildAppProfileOgImageUrl(input: { did: string }) {
  const params = new URLSearchParams();
  params.set("did", input.did);
  params.set("v", OG_DESIGN_VERSION);
  return `/og/profile?${params.toString()}`;
}

/**
 * OG image URL for a tag page or `/games` (`/og/tag`): the title next to a wall of that
 * section's app icons. `label` is the display name when it differs from the tag.
 */
export function buildAppTagOgImageUrl(input: {
  tag: string;
  label?: string;
  count?: number;
}) {
  const params = new URLSearchParams();
  params.set("tag", input.tag);
  if (input.label?.trim()) {
    params.set("label", truncate(input.label.trim(), 64));
  }
  if (typeof input.count === "number" && Number.isFinite(input.count)) {
    params.set("count", String(Math.max(0, Math.floor(input.count))));
  }
  params.set("v", OG_DESIGN_VERSION);
  return `/og/tag?${params.toString()}`;
}

/** Same card for a category or app ecosystem, e.g. `apps/bluesky/client`. */
export function buildCategoryOgImageUrl(input: {
  categoryId: string;
  label: string;
  count: number;
}) {
  const params = new URLSearchParams();
  params.set("category", input.categoryId);
  params.set("label", truncate(input.label, 64));
  params.set("count", String(input.count));
  params.set("v", OG_DESIGN_VERSION);
  return `/og/tag?${params.toString()}`;
}

/** Card with a listing's name and icon (`/og/app`). */
export function buildListingOgImageUrl(listingId: string) {
  const params = new URLSearchParams();
  params.set("id", listingId);
  params.set("v", OG_DESIGN_VERSION);
  return `/og/app?${params.toString()}`;
}

/**
 * A listing's preview image: its banner, or the `/og/app` card when it has none. Games often use
 * one image as both icon and banner, and `/og/app` decides whether that works as a banner.
 */
export function getListingOgImage(
  listing:
    | { id: string; heroImageUrl?: string | null; iconUrl?: string | null }
    | null
    | undefined,
): string | null {
  if (!listing) return null;
  const banner = publicMediaUrlOrNull(listing.heroImageUrl);
  return banner && banner !== listing.iconUrl?.trim()
    ? banner
    : buildListingOgImageUrl(listing.id);
}

export function buildRouteOgMeta(input: OgMetaInput) {
  const title = truncate(input.title.trim(), 90);
  const description = truncate(input.description.trim(), 220);
  const resolvedImage = publicMediaUrlOrNull(input.image);
  const ogImage = toAbsoluteUrl(
    resolvedImage ||
      buildFallbackOgImageUrl({
        title,
        description,
        avatar: input.avatar,
        ownedProducts: input.ownedProducts,
        reviews: input.reviews,
      }),
  );

  const imageAltRaw =
    typeof input.imageAlt === "string" ? input.imageAlt.trim() : "";
  const imageAlt = imageAltRaw ? truncate(imageAltRaw, 420) : "";

  const meta: Array<
    | { title: string }
    | { name: string; content: string }
    | { property: string; content: string }
  > = [
    { title },
    { name: "description", content: description },
    { property: "og:type", content: "website" },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:image", content: ogImage },
    { property: "og:image:width", content: DEFAULT_OG_WIDTH },
    { property: "og:image:height", content: DEFAULT_OG_HEIGHT },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: title },
    { name: "twitter:description", content: description },
    { name: "twitter:image", content: ogImage },
  ];

  if (imageAlt) {
    meta.push(
      { property: "og:image:alt", content: imageAlt },
      { name: "twitter:image:alt", content: imageAlt },
    );
  }

  return { meta };
}
