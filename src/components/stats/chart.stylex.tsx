import * as stylex from "@stylexjs/stylex";

/**
 * Chart colors for /stats. Series 1 is the Shelf accent blue; the rest are
 * warm hues that sit on the paper surface. Light and dark steps were checked
 * with the dataviz palette validator (lightness band, chroma, CVD separation
 * for adjacent slots) against `paper.bg` / `paper.bgSubtle`. Keep the order:
 * stacked areas rely on neighbours staying distinct.
 */
export const chartColor = stylex.defineVars({
  series1: "light-dark(#1c4ef5, #6585ff)",
  series2: "light-dark(#f47230, #e76624)",
  series3: "light-dark(#00b894, #00a888)",
  series4: "light-dark(#f2a600, #d28e05)",
  series5: "light-dark(#ee7fac, #e24d8b)",
  /** "Other apps": recessive warm gray from the paper scale. */
  other: "light-dark(#d6cfc1, #3a3732)",
  /** Accent wash for single-series areas, meter tracks and heat cells. */
  wash: "light-dark(rgb(28 78 245 / 0.1), rgb(101 133 255 / 0.16))",
});
