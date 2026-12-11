/**
 * Smooth SVG paths through chart points using monotone cubic interpolation
 * (Fritsch–Carlson). Unlike a plain spline it never overshoots the data, so a
 * day with zero activity stays on the baseline and peaks aren't exaggerated.
 */
export type Point = readonly [number, number];

function tangents(points: ReadonlyArray<Point>) {
  const n = points.length;
  const secants = Array.from(
    { length: n - 1 },
    (_, i) =>
      (points[i + 1][1] - points[i][1]) / (points[i + 1][0] - points[i][0]),
  );
  const result = points.map((_, i) => {
    if (i === 0) return secants[0];
    if (i === n - 1) return secants[n - 2];
    const [before, after] = [secants[i - 1], secants[i]];
    return before * after <= 0 ? 0 : (before + after) / 2;
  });
  for (const [i, secant] of secants.entries()) {
    if (secant === 0) {
      result[i] = 0;
      result[i + 1] = 0;
      continue;
    }
    const a = result[i] / secant;
    const b = result[i + 1] / secant;
    const size = a * a + b * b;
    if (size > 9) {
      const scale = 3 / Math.sqrt(size);
      result[i] = scale * a * secant;
      result[i + 1] = scale * b * secant;
    }
  }
  return result;
}

const fmt = (x: number, y: number) => `${+x.toFixed(2)},${+y.toFixed(2)}`;

/** Cubic segments after the first point; `reverse` walks from the last point back to the first. */
function segments(points: ReadonlyArray<Point>, reverse = false) {
  if (points.length < 2) return "";
  const m = tangents(points);
  const parts = points.slice(1).map((end, k) => {
    const [x0, y0] = points[k];
    const [x1, y1] = end;
    const h = (x1 - x0) / 3;
    const c1 = fmt(x0 + h, y0 + m[k] * h);
    const c2 = fmt(x1 - h, y1 - m[k + 1] * h);
    return reverse
      ? `C${c2} ${c1} ${fmt(x0, y0)}`
      : `C${c1} ${c2} ${fmt(x1, y1)}`;
  });
  return (reverse ? parts.toReversed() : parts).join("");
}

export function linePath(points: ReadonlyArray<Point>) {
  if (points.length === 0) return "";
  return `M${fmt(...points[0])}${segments(points)}`;
}

/** Closed area between an upper and lower edge sharing the same x positions. */
export function areaPath(
  upper: ReadonlyArray<Point>,
  lower: ReadonlyArray<Point>,
) {
  const last = lower.at(-1);
  if (upper.length === 0 || !last) return "";
  return `${linePath(upper)}L${fmt(...last)}${segments(lower, true)}Z`;
}
