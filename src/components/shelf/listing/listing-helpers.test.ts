import { describe, expect, it } from "vitest";

import {
  getAppStoreKind,
  getListingLinkLabel,
  getListingStoreLinks,
} from "./listing-helpers";

const APP_STORE = "https://apps.apple.com/us/app/example/id123";
const PLAY = "https://play.google.com/store/apps/details?id=fm.example";

describe("getAppStoreKind", () => {
  it("recognizes Apple and Google store pages", () => {
    expect(getAppStoreKind(APP_STORE)).toBe("appStore");
    expect(getAppStoreKind("https://itunes.apple.com/app/id123")).toBe(
      "appStore",
    );
    expect(getAppStoreKind(PLAY)).toBe("playStore");
    expect(getAppStoreKind("https://example.com")).toBeNull();
    expect(getAppStoreKind("not a url")).toBeNull();
  });
});

describe("getListingStoreLinks", () => {
  it("uses a store primary URL plus the other store from links", () => {
    expect(
      getListingStoreLinks(APP_STORE, [{ type: "playStore", url: PLAY }]),
    ).toEqual([
      { kind: "appStore", url: APP_STORE },
      { kind: "playStore", url: PLAY },
    ]);
  });

  it("orders App Store first and keeps one link per store", () => {
    expect(
      getListingStoreLinks("https://example.com", [
        { type: "playStore", url: PLAY },
        { type: "other", url: APP_STORE },
        { type: "appStore", url: "https://apps.apple.com/app/id999" },
      ]),
    ).toEqual([
      { kind: "appStore", url: APP_STORE },
      { kind: "playStore", url: PLAY },
    ]);
  });

  it("returns nothing for listings without store pages", () => {
    expect(
      getListingStoreLinks("https://example.com", [
        { type: "docs", url: "https://example.com/docs" },
      ]),
    ).toEqual([]);
  });
});

describe("getListingLinkLabel", () => {
  it("labels store links", () => {
    expect(getListingLinkLabel({ type: "appStore", url: APP_STORE })).toBe(
      "App Store",
    );
    expect(getListingLinkLabel({ type: "other", url: PLAY })).toBe(
      "Google Play",
    );
  });
});
