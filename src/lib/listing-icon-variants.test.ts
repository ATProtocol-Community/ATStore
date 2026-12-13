import { describe, expect, it } from "vitest";

import { getDarkIconVariant } from "./listing-icon-variants";

describe("getDarkIconVariant", () => {
  it("pairs the at-store icon blob with its dark version", () => {
    expect(
      getDarkIconVariant(
        "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:dvy6bdnofdfc4php4s5b457d/bafkreiftf6g4exzqplndiimku6ykrbds4b773n72bxfd4oz7wq64rszdve@png",
      ),
    ).toBe("/brand/atstore-icon-dark.svg");
  });

  it("returns null for other icons and missing sources", () => {
    expect(
      getDarkIconVariant(
        "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:dvy6bdnofdfc4php4s5b457d/bafkreideurtg3zahpabj63sddl72mplg5vxeordqk2cdhygshu5bfw3nmi@webp",
      ),
    ).toBeNull();
    expect(getDarkIconVariant(null)).toBeNull();
  });
});
