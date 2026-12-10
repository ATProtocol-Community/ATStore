import { describe, expect, it } from "vitest";

import {
  evaluateWebAppManifest,
  findManifestUrl,
  isPublicWebUrl,
  isWebAppForPage,
} from "./web-app-manifest";

const PAGE = new URL("https://example.com/");
const MANIFEST_URL = new URL("https://example.com/manifest.json");
const MANIFEST = {
  id: "/",
  name: "Example",
  start_url: "/home#top",
  display: "standalone",
  icons: [{ src: "/icon.png" }],
};

function evaluate(overrides: Record<string, unknown>, page = PAGE) {
  return evaluateWebAppManifest({ ...MANIFEST, ...overrides }, MANIFEST_URL, [
    page,
  ]);
}

describe("findManifestUrl", () => {
  it("resolves the link against the page", () => {
    expect(
      findManifestUrl(
        `<link rel="manifest" href="../site.webmanifest">`,
        new URL("https://example.com/app/"),
      )?.href,
    ).toBe("https://example.com/site.webmanifest");
  });

  it("honors <base>", () => {
    expect(
      findManifestUrl(
        `<base href="/app/"><link rel="manifest" href="m.json">`,
        PAGE,
      )?.href,
    ).toBe("https://example.com/app/m.json");
  });

  it("returns null without a manifest", () => {
    expect(findManifestUrl(`<link rel="icon" href="/x.png">`, PAGE)).toBeNull();
  });
});

describe("evaluateWebAppManifest", () => {
  it("accepts a complete manifest", () => {
    expect(evaluate({})).toEqual({
      status: "installable",
      manifestUrl: MANIFEST_URL.href,
      manifestId: null,
    });
  });

  it("computes the id from start_url when the manifest has none", () => {
    expect(evaluate({ id: undefined })).toMatchObject({
      status: "installable",
      manifestId: "https://example.com/home",
    });
  });

  it("accepts app-like display_override modes", () => {
    expect(
      evaluate({ display: "browser", display_override: ["minimal-ui"] }).status,
    ).toBe("installable");
  });

  it.each([
    ["no name", { name: " " }],
    ["no start_url", { start_url: undefined }],
    ["start_url elsewhere", { start_url: "https://other.example/" }],
    ["no display", { display: undefined }],
    ["no icons", { icons: [] }],
    [
      "maskable icons only",
      { icons: [{ src: "/i.png", purpose: "maskable" }] },
    ],
  ])("rejects %s", (_label, overrides) => {
    expect(evaluate(overrides).status).toBe("not_installable");
  });

  it("rejects a listing for one page of a bigger site", () => {
    expect(
      evaluate({}, new URL("https://example.com/someone/tool")).status,
    ).toBe("not_installable");
  });
});

describe("isWebAppForPage", () => {
  const start = new URL("https://example.com/app?source=pwa");

  it("matches the app's own page or a parent", () => {
    for (const path of ["/", "/app", "/app/"]) {
      expect(isWebAppForPage(start, new URL(path, PAGE))).toBe(true);
    }
  });

  it("doesn't match other paths or origins", () => {
    for (const url of ["/ap", "/app/sub", "https://www.example.com/"]) {
      expect(isWebAppForPage(start, new URL(url, PAGE))).toBe(false);
    }
  });
});

describe("isPublicWebUrl", () => {
  it.each(["https://example.com/", "http://sub.example.co.uk/x"])(
    "allows %s",
    (url) => expect(isPublicWebUrl(new URL(url))).toBe(true),
  );

  it.each([
    "http://localhost/",
    "http://127.0.0.1/",
    "http://2130706433/",
    "http://[::1]/",
    "http://db.railway.internal/",
    "https://example.com:5432/",
    "https://user:pass@example.com/",
    "ftp://example.com/",
  ])("refuses %s", (url) => expect(isPublicWebUrl(new URL(url))).toBe(false));
});
