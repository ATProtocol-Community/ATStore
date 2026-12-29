import type { SatoriOptions } from "satori";

/**
 * Fonts for the Satori OG cards. Satori can't read the self-hosted woff2 files, so these come
 * from Fontsource as `.woff`.
 *
 * Keep the versions exact: Fontsource 6 dropped `.woff`, so `@latest` URLs return 404 and every
 * card fails to render.
 */
const FONT_BASE = "https://cdn.jsdelivr.net/npm/@fontsource";

const FONTS = {
  inter: [
    { name: "Inter", weight: 400, path: "inter@5.3.2/files/inter" },
    { name: "Inter", weight: 700, path: "inter@5.3.2/files/inter" },
  ],
  /** The site's own faces: Bricolage Grotesque for display, Mona Sans for text. */
  site: [
    {
      name: "Bricolage Grotesque",
      weight: 800,
      path: "bricolage-grotesque@5.3.2/files/bricolage-grotesque",
    },
    {
      name: "Mona Sans",
      weight: 400,
      path: "mona-sans@5.3.1/files/mona-sans",
    },
    {
      name: "Mona Sans",
      weight: 700,
      path: "mona-sans@5.3.1/files/mona-sans",
    },
  ],
} as const;

type FontSet = keyof typeof FONTS;
type OgFonts = SatoriOptions["fonts"];

const cache = new Map<FontSet, Promise<OgFonts>>();

async function loadFonts(set: FontSet): Promise<OgFonts> {
  return Promise.all(
    FONTS[set].map(async ({ name, weight, path }) => {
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
export function getOgFonts(set: FontSet): Promise<OgFonts> {
  const cached = cache.get(set);
  if (cached) return cached;

  const fonts = loadFonts(set).catch((error: unknown) => {
    // Let the next request try again instead of failing until a restart.
    cache.delete(set);
    throw error;
  });
  cache.set(set, fonts);
  return fonts;
}
