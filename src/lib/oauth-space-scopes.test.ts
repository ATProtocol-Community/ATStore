import { describe, expect, it } from "vitest";

import {
  describeSpaceScope,
  isSpaceScopeToken,
  parseSpacePermissionSetEntry,
  parseSpaceScopeToken,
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
