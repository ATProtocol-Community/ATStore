import { describe, expect, it } from "vitest";

import { getHomeScreenSteps } from "./ios-home-screen";

const iphone = (rest: string) =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${rest}`;
const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15";

describe("getHomeScreenSteps", () => {
  it.each([
    [
      "Safari 27",
      iphone("Version/27.0 Mobile/15E148 Safari/604.1"),
      "pageMenu",
    ],
    [
      "Safari 26",
      iphone("Version/26.5 Mobile/15E148 Safari/604.1"),
      "moreMenu",
    ],
    ["Safari 18", iphone("Version/18.6 Mobile/15E148 Safari/604.1"), "share"],
    ["Chrome", iphone("CriOS/158.0.0.0 Mobile/15E148 Safari/604.1"), "share"],
    [
      "Edge",
      iphone("Version/27.0 EdgiOS/158.0.0.0 Mobile/15E148 Safari/604.1"),
      "share",
    ],
    ["an app's web view", iphone("Mobile/15E148"), "share"],
  ])("iPhone, %s", (_label, userAgent, steps) => {
    expect(getHomeScreenSteps({ userAgent, maxTouchPoints: 5 })).toBe(steps);
  });

  it("tells iPads from Macs by touch", () => {
    expect(getHomeScreenSteps({ userAgent: MAC, maxTouchPoints: 5 })).toBe(
      "share",
    );
    expect(
      getHomeScreenSteps({ userAgent: MAC, maxTouchPoints: 0 }),
    ).toBeNull();
  });

  it("is null elsewhere", () => {
    expect(
      getHomeScreenSteps({
        userAgent:
          "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36",
        maxTouchPoints: 5,
      }),
    ).toBeNull();
  });
});
