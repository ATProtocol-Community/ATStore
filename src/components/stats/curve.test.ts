import { describe, expect, it } from "vitest";

import { areaPath, linePath } from "./curve";

function numbers(path: string) {
  return [...path.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
}

describe("chart curves", () => {
  it("keeps every control point inside its segment, so curves never overshoot", () => {
    const values = [0, 0, 40, 200, 10, 0, 0, 120, 120, 0];
    const points = values.map((v, i) => [i * 10, v] as const);
    const path = linePath(points);
    const segments = path.split("C").slice(1);
    expect(segments).toHaveLength(values.length - 1);
    for (const [i, segment] of segments.entries()) {
      const ys = numbers(segment).filter((_, k) => k % 2 === 1);
      const lo = Math.min(values[i], values[i + 1]);
      const hi = Math.max(values[i], values[i + 1]);
      for (const y of ys) {
        expect(y).toBeGreaterThanOrEqual(lo);
        expect(y).toBeLessThanOrEqual(hi);
      }
    }
  });

  it("closes an area along the lower edge in reverse", () => {
    const upper = [
      [0, 5],
      [10, 2],
      [20, 4],
    ] as const;
    const lower = [
      [0, 9],
      [10, 9],
      [20, 9],
    ] as const;
    const path = areaPath(upper, lower);
    expect(path.startsWith("M0,5C")).toBe(true);
    expect(path).toContain("L20,9C");
    expect(path.endsWith("0,9Z")).toBe(true);
    expect(areaPath([], [])).toBe("");
  });
});
