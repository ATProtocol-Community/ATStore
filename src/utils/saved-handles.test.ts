import { describe, expect, it } from "vitest";

import { savedAccountLinks } from "./saved-handles";

const saved = (handle: string) => ({ handle, avatar: null, lastUsed: 1 });

describe("savedAccountLinks", () => {
  it("drops a handle that no longer resolves and keeps the others", () => {
    const links = savedAccountLinks(
      [saved("old.example"), saved("new.example")],
      {
        "old.example": { error: "handle_unresolved" },
        "new.example": { authorizationUrl: "https://pds.example/authorize" },
      },
    );

    expect(links.map((l) => [l.handle, l.href])).toEqual([
      ["new.example", "https://pds.example/authorize"],
    ]);
  });

  it("starts the sign-in again for an account that failed some other way", () => {
    const [link] = savedAccountLinks(
      [saved("me.example")],
      { "me.example": { error: "oauth_failed" } },
      "/products/manage?a=1&b=2",
    );

    const url = new URL(link?.href ?? "", "https://atstore.fyi");
    expect(url.pathname).toBe("/api/auth/atproto/authorize");
    expect(url.searchParams.get("handle")).toBe("me.example");
    expect(url.searchParams.get("redirect")).toBe("/products/manage?a=1&b=2");
  });
});
