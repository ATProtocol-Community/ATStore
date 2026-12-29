import type { SatoriOptions } from "satori";

/**
 * The site's own faces for the Satori OG cards: Bricolage Grotesque for display, Mona Sans for
 * text. Satori can't read the self-hosted woff2 files, so these come from Fontsource as `.woff`.
 *
 * Keep the versions exact: Fontsource 6 dropped `.woff`, so `@latest` URLs return 404 and every
 * card fails to render.
 */
const FONT_BASE = "https://cdn.jsdelivr.net/npm/@fontsource";
const FONTS = [
  {
    name: "Bricolage Grotesque",
    weight: 800,
    path: "bricolage-grotesque@5.3.2/files/bricolage-grotesque",
  },
  { name: "Mona Sans", weight: 400, path: "mona-sans@5.3.1/files/mona-sans" },
  { name: "Mona Sans", weight: 700, path: "mona-sans@5.3.1/files/mona-sans" },
] as const;

type OgFonts = SatoriOptions["fonts"];

let cached: Promise<OgFonts> | null = null;

async function loadFonts(): Promise<OgFonts> {
  return Promise.all(
    FONTS.map(async ({ name, weight, path }) => {
      const url = `${FONT_BASE}/${path}-latin-${weight}-normal.woff`;
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Could not load font (${response.status}) from ${url}`);
      }
      return {
        name,
        weight,
        style: "normal" as const,
        data: await response.arrayBuffer(),
      };
    }),
  );
}

/** Satori `fonts` for a card, kept in memory once loaded. */
export function getOgFonts(): Promise<OgFonts> {
  cached ??= loadFonts().catch((error: unknown) => {
    // Let the next request try again instead of failing until a restart.
    cached = null;
    throw error;
  });
  return cached;
}
