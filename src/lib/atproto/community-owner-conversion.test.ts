import type { Client } from "@atcute/client";
import type { Database } from "#/db/index.server";

import {
  convertOwnedListings,
  isStoreAccount,
} from "#/lib/atproto/community-owner-conversion";
import { getAtstoreRepoDid } from "#/lib/atproto/publish-directory-listing";
import { describe, expect, it, vi } from "vitest";

vi.mock("#/lib/atproto/publish-directory-listing", () => ({
  getAtstoreRepoDid: vi.fn(async () => "did:plc:store"),
}));
vi.mock("#/lib/bluesky-public-profile", () => ({
  fetchBlueskyPublicProfileFields: vi.fn(),
}));

const untouchable = new Proxy(
  {},
  {
    get() {
      throw new Error("must not be used");
    },
  },
);

describe("convertOwnedListings", () => {
  it("never converts the store account's listings at sign-in", async () => {
    await expect(
      convertOwnedListings(
        untouchable as Database,
        untouchable as Client,
        "did:plc:store",
      ),
    ).resolves.toEqual({ converted: 0, failed: 0 });
  });
});

describe("isStoreAccount", () => {
  it("assumes the store when it can't tell", async () => {
    expect(await isStoreAccount("did:plc:owner")).toBe(false);
    vi.mocked(getAtstoreRepoDid).mockRejectedValueOnce(new Error("no login"));
    expect(await isStoreAccount("did:plc:owner")).toBe(true);
  });
});
