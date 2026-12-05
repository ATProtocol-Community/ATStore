import { describe, expect, it } from "vitest";

import {
  describeSpaceScope,
  isSpaceScopeToken,
  parseSpacePermissionSetEntry,
  parseSpaceScopeToken,
  summarizeListingSpaces,
} from "./oauth-space-scopes";

describe("isSpaceScopeToken", () => {
  it("matches space: tokens only", () => {
    expect(isSpaceScopeToken("space:com.example.bookmarks")).toBe(true);
    expect(isSpaceScopeToken("space:*?authority=did:plc:abc123")).toBe(true);
    expect(isSpaceScopeToken("repo:com.example.space")).toBe(false);
    expect(isSpaceScopeToken("include:com.example.spacePerms")).toBe(false);
    expect(isSpaceScopeToken("atproto")).toBe(false);
  });
});

describe("parseSpaceScopeToken", () => {
  it("defaults authority to self", () => {
    expect(parseSpaceScopeToken("space:com.example.bookmarks")).toEqual({
      spaceType: "com.example.bookmarks",
      authority: "self",
      collections: [],
      actions: [],
      manage: [],
    });
  });

  it("reads repeated params", () => {
    expect(
      parseSpaceScopeToken(
        "space:com.atmoboards.forum?authority=did:plc:abc123&skey=default&collection=com.atmoboards.thread&action=create&action=update&manage=delete",
      ),
    ).toEqual({
      spaceType: "com.atmoboards.forum",
      authority: "did:plc:abc123",
      collections: ["com.atmoboards.thread"],
      actions: ["create", "update"],
      manage: ["delete"],
    });
  });

  it("rejects a token without a space type", () => {
    expect(parseSpaceScopeToken("space")).toBeNull();
  });
});

describe("parseSpacePermissionSetEntry", () => {
  it("reads a permission-set space entry", () => {
    expect(
      parseSpacePermissionSetEntry({
        type: "permission",
        resource: "space",
        spaceType: "com.atmoboards.forum",
        authority: "*",
        collection: ["com.atmoboards.thread", "com.atmoboards.reply"],
        action: ["read", "create"],
      }),
    ).toEqual({
      spaceType: "com.atmoboards.forum",
      authority: "*",
      collections: ["com.atmoboards.thread", "com.atmoboards.reply"],
      actions: ["read", "create"],
      manage: [],
    });
  });

  it("ignores other resources", () => {
    expect(
      parseSpacePermissionSetEntry({ type: "permission", resource: "repo" }),
    ).toBeNull();
  });
});

describe("describeSpaceScope", () => {
  it("summarizes a membership grant", () => {
    const parsed = parseSpaceScopeToken(
      "space:com.atmoboards.forum?authority=*&action=read_self&manage=update",
    );
    expect(parsed && describeSpaceScope(parsed)).toBe(
      "Permissioned space · com.atmoboards.forum · spaces you belong to · read own · manage update",
    );
  });
});

type ScopeRow = Parameters<
  typeof summarizeListingSpaces
>[0]["scopeHumanReadable"][number];

function resolvedSet(nsid: string, extra: Record<string, unknown>): ScopeRow {
  return {
    token: `include:${nsid}`,
    description: "",
    includePermissionSet: {
      resolved: true,
      nsid,
      sourceKind: "remote",
      sourceUrl: "https://example.com",
      structuredLines: [],
      ...extra,
    },
  };
}

describe("summarizeListingSpaces", () => {
  it("returns null when the client asks for no spaces", () => {
    expect(
      summarizeListingSpaces({
        oauthClientScopesDistinct: ["atproto", "repo:app.bsky.feed.post"],
        clientScopeRawLine: null,
        scopeHumanReadable: [],
      }),
    ).toBeNull();
  });

  it("collects direct tokens and permission-set grants, concrete types first", () => {
    const summary = summarizeListingSpaces({
      oauthClientScopesDistinct: [],
      clientScopeRawLine:
        "atproto space:*?action=read_self include:at.secretsky.permissions",
      scopeHumanReadable: [
        resolvedSet("at.secretsky.permissions", {
          spaceGrants: [
            {
              spaceType: "at.secretsky.feed",
              authority: "*",
              collections: ["at.secretsky.post"],
              actions: ["read", "create"],
              manage: [],
            },
          ],
        }),
      ],
    });
    expect(
      summary?.grants.map((g) => [g.spaceType, g.viaPermissionSet]),
    ).toEqual([
      ["at.secretsky.feed", "at.secretsky.permissions"],
      ["*", null],
    ]);
  });

  it("flags legacy bundles that use spaces without recorded grants", () => {
    const summary = summarizeListingSpaces({
      oauthClientScopesDistinct: ["atproto", "include:com.example.perms"],
      clientScopeRawLine: null,
      scopeHumanReadable: [
        resolvedSet("com.example.perms", {
          structuredLines: ["Technical permission", "resource: space."],
        }),
      ],
    });
    expect(summary).toEqual({
      grants: [],
      unspecifiedPermissionSets: ["com.example.perms"],
    });
  });
});
