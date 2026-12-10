import {
  isListingOwnerPath,
  scopeAllowsRepoWrites,
  sessionAllowsCommunityRecords,
  withoutCommunityScopes,
} from "#/integrations/auth/community-scope";
import { afterEach, describe, expect, it, vi } from "vitest";

const ENTRY = "community.lexicon.app.entry";
const PROFILE = "community.lexicon.app.profile";

describe("scopeAllowsRepoWrites", () => {
  it("needs create, update and delete", () => {
    expect(scopeAllowsRepoWrites(`atproto repo:${ENTRY}`, ENTRY)).toBe(true);
    expect(scopeAllowsRepoWrites("atproto repo:*", ENTRY)).toBe(true);
    expect(scopeAllowsRepoWrites("atproto transition:generic", ENTRY)).toBe(
      true,
    );
    expect(
      scopeAllowsRepoWrites(`repo?collection=${ENTRY}&collection=x.y`, ENTRY),
    ).toBe(true);
    expect(scopeAllowsRepoWrites(`repo:${ENTRY}?action=create`, ENTRY)).toBe(
      false,
    );
    expect(scopeAllowsRepoWrites(`atproto repo:${PROFILE}`, ENTRY)).toBe(false);
  });
});

const session = (scope: string) => ({
  getTokenInfo: async () => ({ scope }),
});

describe("sessionAllowsCommunityRecords", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("needs the feature on and both permissions granted", async () => {
    const both = session(`atproto repo:${ENTRY} repo:${PROFILE}`);
    expect(await sessionAllowsCommunityRecords(both)).toBe(false);
    vi.stubEnv("COMMUNITY_APP_RECORDS", "1");
    expect(await sessionAllowsCommunityRecords(both)).toBe(true);
    expect(await sessionAllowsCommunityRecords(session(`repo:${ENTRY}`))).toBe(
      false,
    );
    expect(await sessionAllowsCommunityRecords({})).toBe(false);
  });
});

describe("asking for the permission", () => {
  it("strips it for everyone who doesn't need it", () => {
    expect(
      withoutCommunityScopes(`atproto repo:${ENTRY} repo:${PROFILE} blob:*/*`),
    ).toBe("atproto blob:*/*");
  });

  it("recognizes pages that lead to publishing a listing", () => {
    expect(isListingOwnerPath("/products/manage?x=1")).toBe(true);
    expect(isListingOwnerPath("/products/airglow/edit")).toBe(true);
    expect(isListingOwnerPath("/products/airglow")).toBe(false);
    expect(isListingOwnerPath("/")).toBe(false);
  });
});
