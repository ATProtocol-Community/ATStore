import type { SatoriOptions } from "satori";

import { loadAppleEmojiAsset } from "./og-emoji.server";

type Font = SatoriOptions["fonts"][number];

const TIMEOUT_MS = 3000;

/** Noto family for each script code Satori reports when the card's own fonts lack a glyph. */
const NOTO_FAMILIES: Record<string, string> = {
  "ja-JP": "Noto Sans JP",
  "ko-KR": "Noto Sans KR",
  "zh-CN": "Noto Sans SC",
  "zh-TW": "Noto Sans TC",
  "zh-HK": "Noto Sans HK",
  "th-TH": "Noto Sans Thai",
  "bn-IN": "Noto Sans Bengali",
  "ar-AR": "Noto Sans Arabic",
  "ta-IN": "Noto Sans Tamil",
  "ml-IN": "Noto Sans Malayalam",
  "he-IL": "Noto Sans Hebrew",
  "te-IN": "Noto Sans Telugu",
  devanagari: "Noto Sans Devanagari",
  kannada: "Noto Sans Kannada",
};
/** Single-weight families for the codes that aren't a script. */
const SYMBOL_FAMILIES: Record<string, string> = {
  symbol: "Noto Sans Symbols 2",
  math: "Noto Sans Math",
};

/** Google Fonts serves a TrueType subset with just the glyphs in `text`. */
async function loadNotoFonts(code: string, text: string): Promise<Array<Font>> {
  const symbols = SYMBOL_FAMILIES[code];
  const family = symbols ?? NOTO_FAMILIES[code] ?? "Noto Sans";
  const params = new URLSearchParams({
    family: symbols ? family : `${family}:wght@400;700`,
    text,
  });
  const response = await fetch(
    `https://fonts.googleapis.com/css2?${params.toString()}`,
    { signal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  if (!response.ok) return [];

  const css = await response.text();
  const faces = [
    ...css.matchAll(/font-weight: (400|700);[^}]*?src: url\((https:[^)]+)\)/g),
  ];
  return Promise.all(
    faces.map(async ([, weight, url]): Promise<Font> => {
      const font = await fetch(url ?? "", {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!font.ok) throw new Error(`Could not load font (${font.status})`);
      return {
        // Satori keeps one font per name and weight, and each subset has different glyphs.
        name: `${family} (${text})`,
        weight: weight === "700" ? 700 : 400,
        style: "normal",
        data: await font.arrayBuffer(),
      };
    }),
  );
}

const pending = new Map<
  string,
  { segments: Set<string>; fonts: Promise<Array<Font>> }
>();

/** Satori asks for one word or character at a time, all at once; fetch them as one subset. */
function loadNotoFontsBatched(code: string, segment: string) {
  const batch = pending.get(code);
  if (batch) {
    batch.segments.add(segment);
    return batch.fonts;
  }

  const segments = new Set([segment]);
  const fonts = new Promise((resolve) => setTimeout(resolve, 0)).then(() => {
    pending.delete(code);
    const characters = new Set([...segments].flatMap((part) => [...part]));
    return loadNotoFonts(code, [...characters].join(""));
  });
  pending.set(code, { segments, fonts });
  return fonts;
}

/** Satori `loadAdditionalAsset`: Apple emoji, and Noto for text the site fonts don't cover. */
export async function loadOgAsset(
  code: string,
  segment: string,
): Promise<string | Array<Font>> {
  if (code === "emoji") {
    return (await loadAppleEmojiAsset(code, segment)) ?? [];
  }
  try {
    // Han text comes with every language it could be ("ja-JP|zh-CN|…").
    return await loadNotoFontsBatched(code.split("|")[0] ?? code, segment);
  } catch {
    return [];
  }
}
