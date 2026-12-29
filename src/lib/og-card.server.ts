import type { ReactNode } from "react";

import satori from "satori";

import { loadOgAsset } from "./og-fallback-fonts.server";
import { getOgFonts } from "./og-fonts.server";
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH, renderOg } from "./render-og.server";

/** Keeps a card with missing images out of caches for long. */
const INCOMPLETE_CACHE_CONTROL = "public, max-age=60";

/** Renders an `OgWallCard` to the PNG response for an `/og/*` route. */
export async function renderOgCard(
  card: ReactNode,
  { complete = true }: { complete?: boolean } = {},
): Promise<Response> {
  const svg = await satori(card, {
    width: OG_IMAGE_WIDTH,
    height: OG_IMAGE_HEIGHT,
    // Satori adds fallback fonts to the array it gets, and keeps them for that array's lifetime.
    fonts: [...(await getOgFonts())],
    loadAdditionalAsset: loadOgAsset,
  });
  return renderOg(
    svg,
    complete ? undefined : { cacheControl: INCOMPLETE_CACHE_CONTROL },
  );
}

export function ogError(message: string, status: number) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

/** Runs an `/og/*` handler, turning anything it throws into a plain-text 500. */
export async function handleOg(
  render: () => Promise<Response>,
): Promise<Response> {
  try {
    return await render();
  } catch (error) {
    return ogError(
      error instanceof Error ? error.message : "Could not render OG image.",
      500,
    );
  }
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Shortens by visible characters, so emoji aren't cut in half. */
export function truncateOgText(value: string, max: number) {
  const segments = [...graphemes.segment(value.trim())];
  if (segments.length <= max) return value.trim();
  const head = segments.slice(0, max - 1).map((part) => part.segment);
  return `${head.join("").trimEnd()}…`;
}
