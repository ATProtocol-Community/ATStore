import type { OtherAccountListing } from "#/lib/atproto/community-backfill";

import {
  comparableUrl,
  decideBackfill,
  decideCleanup,
} from "#/lib/atproto/community-backfill";
import { describe, expect, it } from "vitest";

const STORE = "did:plc:store";
const OWNER = "did:plc:owner";
const URI = `at://${STORE}/fyi.atstore.listing.detail/3abc`;
const listing = {
  slug: "airglow",
  atUri: URI,
  externalUrl: "https://airglow.run",
  productAccountDid: OWNER,
};
const other = (patch: Partial<OtherAccountListing>): OtherAccountListing => ({
  uri: `at://${OWNER}/fyi.atstore.listing.detail/3def`,
  did: OWNER,
  slug: "something-else",
  externalUrl: "https://example.com",
  migratedFromAtUri: null,
  ...patch,
});
const none = new Set<string>();

describe("comparableUrl", () => {
  it("ignores scheme, www and trailing slashes but not the path", () => {
    expect(comparableUrl("https://www.X.com/")).toBe(
      comparableUrl("http://x.com"),
    );
    expect(comparableUrl("https://github.com/a/b")).not.toBe(
      comparableUrl("https://github.com/a/c"),
    );
  });
});

describe("decideBackfill", () => {
  it("publishes a listing only the store has", () => {
    expect(decideBackfill(listing, [other({})], none)).toEqual({
      action: "publish",
    });
  });

  it("never publishes a listing its owner moved, even under a new slug and URL", () => {
    expect(
      decideBackfill(listing, [other({ migratedFromAtUri: URI })], none),
    ).toMatchObject({ action: "moved" });
  });

  it("leaves a matching slug or website to a person", () => {
    for (const patch of [
      { slug: "airglow" },
      { externalUrl: "http://www.airglow.run/" },
    ]) {
      expect(decideBackfill(listing, [other(patch)], none)).toMatchObject({
        action: "review",
      });
    }
  });

  it("doesn't publish when the app's own account couldn't be read", () => {
    expect(decideBackfill(listing, [], new Set([OWNER]))).toMatchObject({
      action: "review",
    });
  });
});

describe("decideCleanup", () => {
  const row = {
    slug: "airglow",
    repoDid: STORE,
    verificationStatus: "verified",
  };

  it("deletes the store's copy once the listing is verified at its owner's", () => {
    expect(
      decideCleanup(STORE, URI, { ...row, repoDid: OWNER }, []),
    ).toMatchObject({ action: "delete" });
  });

  it("never deletes on an unapproved or self-declared move", () => {
    expect(
      decideCleanup(
        STORE,
        URI,
        { ...row, repoDid: OWNER, verificationStatus: "unverified" },
        [],
      ),
    ).toMatchObject({ action: "review" });
    expect(
      decideCleanup(STORE, URI, row, [other({ migratedFromAtUri: URI })]),
    ).toMatchObject({ action: "review" });
    expect(decideCleanup(STORE, URI, null, [])).toMatchObject({
      action: "review",
    });
  });

  it("keeps the rest", () => {
    expect(decideCleanup(STORE, URI, row, [other({})])).toEqual({
      action: "keep",
    });
  });
});
