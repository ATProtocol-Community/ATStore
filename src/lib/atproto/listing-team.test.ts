import {
  LISTING_TEAM_MAX_COUNT,
  LISTING_TEAM_ROLE_MAX_LENGTH,
  normalizeListingTeam,
} from "#/lib/atproto/listing-record";
import { tryParseListingDetailRecord } from "#/lib/atproto/tap-listing-sync";
import { describe, expect, it } from "vitest";

const ALICE = "did:plc:alice";
const BOB = "did:web:bob.example.com";

describe("normalizeListingTeam", () => {
  it("keeps order, trims roles and drops empty ones", () => {
    expect(
      normalizeListingTeam([
        { did: ` ${ALICE} `, role: "  Lead   developer " },
        { did: BOB, role: "   " },
      ]),
    ).toEqual([{ did: ALICE, role: "Lead developer" }, { did: BOB }]);
  });

  it("drops invalid DIDs and duplicates (first wins)", () => {
    expect(
      normalizeListingTeam([
        { did: "alice.bsky.social" },
        { did: ALICE, role: "Design" },
        { did: ALICE, role: "Dev" },
        { did: "" },
      ]),
    ).toEqual([{ did: ALICE, role: "Design" }]);
  });

  it("caps the team size and role length", () => {
    const team = normalizeListingTeam(
      Array.from({ length: LISTING_TEAM_MAX_COUNT + 5 }, (_, i) => ({
        did: `did:plc:member${String(i)}`,
        role: "x".repeat(200),
      })),
    );
    expect(team).toHaveLength(LISTING_TEAM_MAX_COUNT);
    expect(team[0]?.role).toHaveLength(LISTING_TEAM_ROLE_MAX_LENGTH);
  });

  it("handles missing input", () => {
    expect(normalizeListingTeam(null)).toEqual([]);
  });
});

describe("tryParseListingDetailRecord team", () => {
  const base = {
    slug: "example",
    name: "Example",
    tagline: "An app",
    externalUrl: "https://example.com",
    icon: {
      $type: "blob",
      ref: {
        $link: "bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy",
      },
      mimeType: "image/png",
      size: 1024,
    },
    categorySlug: ["apps/example"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  it("reads the team from the record", () => {
    const result = tryParseListingDetailRecord({
      ...base,
      team: [{ did: ALICE, role: "Developer" }, { did: BOB }, { did: "nope" }],
    });
    expect(result.ok).toBe(true);
    expect(result.ok && result.record.team).toEqual([
      { did: ALICE, role: "Developer" },
      { did: BOB },
    ]);
  });

  it("omits the field when the record has no team", () => {
    const result = tryParseListingDetailRecord(base);
    expect(result.ok).toBe(true);
    expect(result.ok && result.record.team).toBeUndefined();
  });
});
