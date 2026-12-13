import type { FyiAtstoreListingDetail } from "#/lib/atproto/listing-record";

import { blobLikeToBskyCdnUrl } from "#/lib/atproto/blob-cdn-url";
import {
  buildListingSidecar,
  communityRecordUri,
  communityTarget,
  communityTargetFromUri,
  currentListingBlobs,
  listingImageAlt,
  mergeCommunityRecord,
  shrinkImage,
} from "#/lib/atproto/community-listing-records";
import { chooseOwnerCommunityFormat } from "#/lib/atproto/community-owner-conversion";
import {
  communityAppToListingFields,
  findListingForCommunityApp,
} from "#/lib/atproto/tap-community-sync";
import { isCommunityOnlyListing } from "#/lib/community-listing";
import { describe, expect, it, vi } from "vitest";

vi.mock("#/lib/bluesky-public-profile", () => ({
  fetchBlueskyPublicProfileFields: vi.fn(),
}));

const DEFS = "community.lexicon.app.defs";
const DID = "did:plc:owner";
const ICON = "bafkreih24pzxubln3sjkfltnnemoopcpy6fs7jys7l3rgctslvpfnqsdhe";
const NEW_ICON = "bafkreidy6gy2ka6hycaxavyfpgek3czs7j6ttystyteiuvgrfvwm4ywhtq";
const SHOT = "bafkreig43q42ob4qyobrn3vqtfyzfl3gpzrbsoxw7go4g2x7l2zux2uxxe";
const blob = (cid: string) =>
  ({
    $type: "blob",
    ref: { $link: cid },
    mimeType: "image/png",
    size: 1000,
  }) as const;
const urlOf = (cid: string) => blobLikeToBskyCdnUrl(blob(cid), DID);

const detail: FyiAtstoreListingDetail = {
  $type: "fyi.atstore.listing.detail",
  slug: "airglow",
  name: "Airglow",
  tagline: "Automations",
  externalUrl: "https://airglow.run",
  icon: blob(ICON),
  screenshots: [blob(SHOT)],
  categorySlug: ["apps/tools"],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-02-01T00:00:00.000Z",
};

describe("community targets", () => {
  it("round-trips through a URI, and only in the repo it belongs to", () => {
    for (const target of [
      communityTarget("app.entry", "3abc"),
      communityTarget("app.profile", "3abc"),
    ]) {
      const uri = communityRecordUri(DID, target);
      expect(communityTargetFromUri(uri, DID)).toEqual(target);
      expect(communityTargetFromUri(uri, "did:plc:other")).toBeNull();
    }
    expect(communityTarget("app.profile", "3abc").rkey).toBe("self");
  });
});

describe("sidecar and alt text", () => {
  it("holds what the community schema can't, and nothing else", () => {
    expect(buildListingSidecar(detail)).toEqual({
      $type: "fyi.atstore.listing.sidecar",
      slug: "airglow",
      categorySlug: ["apps/tools"],
      createdAt: detail.createdAt,
      updatedAt: detail.updatedAt,
    });
  });

  it("keeps alt text written for the same image elsewhere", () => {
    const alt = listingImageAlt(detail, {
      images: [{ image: blob(SHOT), alt: "The timeline" }],
    });
    expect(alt.icon).toBe("Airglow icon");
    expect(alt.screenshots).toEqual(["The timeline"]);
  });
});

describe("mergeCommunityRecord", () => {
  it("updates our fields and keeps what a listing can't express", () => {
    const merged = mergeCommunityRecord(
      {
        name: "Old",
        tags: ["gone"],
        status: "beta",
        createdAt: "2025-01-01T00:00:00.000Z",
        images: [
          { purpose: `${DEFS}#purposeIcon`, uri: "https://x.com/old.png" },
          { purpose: `${DEFS}#purposeLogo`, uri: "https://x.com/logo.svg" },
        ],
        links: [
          { uri: "https://old.example", role: `${DEFS}#linkRoleWebsite` },
          { uri: "https://x.com/m.json", role: `${DEFS}#linkRoleWebManifest` },
        ],
      },
      {
        name: "New",
        links: [
          { uri: "https://airglow.run", role: `${DEFS}#linkRoleWebsite` },
        ],
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    );
    expect(merged).toMatchObject({
      name: "New",
      status: "beta",
      createdAt: "2025-01-01T00:00:00.000Z",
      images: [{ uri: "https://x.com/logo.svg" }],
      links: [{ uri: "https://airglow.run" }, { uri: "https://x.com/m.json" }],
    });
    expect(merged).not.toHaveProperty("tags");
  });
});

describe("currentListingBlobs", () => {
  const row = {
    iconUrl: urlOf(NEW_ICON),
    heroImageUrl: null,
    screenshotUrls: [urlOf(SHOT) ?? ""],
  };

  it("uses an image changed in the community record", () => {
    const blobs = currentListingBlobs(row, DID, detail, {
      images: [{ purpose: `${DEFS}#purposeIcon`, image: blob(NEW_ICON) }],
    });
    expect(blobs.icon).toEqual(blob(NEW_ICON));
    expect(blobs.screenshots).toEqual([blob(SHOT)]);
  });

  it("otherwise keeps the listing's own", () => {
    const blobs = currentListingBlobs(
      { iconUrl: null, heroImageUrl: null, screenshotUrls: ["https://x/y"] },
      DID,
      detail,
      {},
    );
    expect(blobs.icon).toEqual(detail.icon);
    expect(blobs.screenshots).toEqual(detail.screenshots);
  });
});

describe("shrinkImage", () => {
  it("fits a large image into the community limit", async () => {
    const { default: sharp } = await import("sharp");
    const side = 1100;
    const bytes = await sharp(
      Buffer.from(
        Uint8Array.from(
          { length: side * side * 3 },
          (_, i) => (i * 7919) % 251,
        ),
      ),
      { raw: { width: side, height: side, channels: 3 } },
    )
      .png({ compressionLevel: 0 })
      .toBuffer();
    expect(bytes.byteLength).toBeGreaterThan(2_000_000);
    const out = await shrinkImage({ bytes, mimeType: "image/png" });
    expect(out.bytes.byteLength).toBeLessThanOrEqual(2_000_000);
    expect(out.mimeType).toBe("image/webp");
  });
});

describe("chooseOwnerCommunityFormat", () => {
  const own = {
    did: DID,
    handle: "airglow.run",
    isOnlyListing: true,
    detail: { ...detail, productAccountDid: DID },
    existingProfile: null,
  };

  it("picks a profile only when the account is clearly the app", () => {
    expect(chooseOwnerCommunityFormat(own)).toBe("app.profile");
    for (const patch of [
      { isOnlyListing: false },
      { handle: "someone.bsky.social" },
      { handle: null },
      { detail: { ...detail, productAccountDid: "did:plc:else" } },
    ]) {
      expect(chooseOwnerCommunityFormat({ ...own, ...patch })).toBe(
        "app.entry",
      );
    }
  });

  it("pairs with an existing profile only if it says the same thing", () => {
    const existingProfile = { name: "Airglow", description: "Automations" };
    expect(chooseOwnerCommunityFormat({ ...own, existingProfile })).toBe(
      "app.profile",
    );
    expect(
      chooseOwnerCommunityFormat({
        ...own,
        existingProfile: { ...existingProfile, description: "Different" },
      }),
    ).toBe("app.entry");
  });
});

describe("communityAppToListingFields", () => {
  const record = {
    name: "Airglow 2",
    description: "New tagline",
    links: [
      { uri: "https://airglow.app", role: `${DEFS}#linkRoleWebsite` },
      {
        uri: "https://airglow.app/m.json",
        role: `${DEFS}#linkRoleWebManifest`,
      },
      { uri: "https://airglow.app/p", role: `${DEFS}#linkRolePrivacyPolicy` },
    ],
  };
  const row = { categorySlugs: ["apps/tools"] };

  it("maps the record onto the listing", () => {
    const fields = communityAppToListingFields(
      {
        ...record,
        images: [{ purpose: `${DEFS}#purposeIcon`, image: blob(NEW_ICON) }],
      },
      DID,
      row,
    );
    expect(fields).toMatchObject({
      name: "Airglow 2",
      tagline: "New tagline",
      externalUrl: "https://airglow.app",
      sourceUrl: "https://airglow.app",
      iconUrl: urlOf(NEW_ICON),
    });
    expect(fields.links?.map((link) => link.url)).toEqual([
      "https://airglow.app/p",
    ]);
  });

  it("never takes a remote image or a non-web URL", () => {
    const fields = communityAppToListingFields(
      {
        ...record,
        links: [{ uri: "javascript:alert(1)" }],
        images: [
          {
            purpose: `${DEFS}#purposeIcon`,
            image: undefined,
            uri: "http://169.254.169.254/",
          },
        ],
      },
      DID,
      row,
    );
    expect(fields).not.toHaveProperty("iconUrl");
    expect(fields).not.toHaveProperty("externalUrl");
  });
});

describe("findListingForCommunityApp", () => {
  const rows = [
    {
      slug: "airglow",
      sourceUrl: "https://airglow.run",
      externalUrl: "https://www.airglow.run/",
      repoDid: "did:plc:store",
      productAccountDid: "did:plc:airglow",
    },
  ];
  const find = (app: { did: string; isProfile: boolean; url: string }) =>
    findListingForCommunityApp(rows, app)?.slug;

  it("matches the same website however it's written", () => {
    expect(
      find({ did: "did:plc:x", isProfile: false, url: "http://airglow.run" }),
    ).toBe("airglow");
  });

  it("matches a profile from or about the listing's account", () => {
    expect(
      find({
        did: "did:plc:airglow",
        isProfile: true,
        url: "https://new.example",
      }),
    ).toBe("airglow");
    expect(
      find({
        did: "did:plc:airglow",
        isProfile: false,
        url: "https://new.example",
      }),
    ).toBeUndefined();
  });

  it("leaves other apps unmatched", () => {
    expect(
      find({
        did: "did:plc:x",
        isProfile: true,
        url: "https://airglow.run/other",
      }),
    ).toBeUndefined();
  });
});

describe("isCommunityOnlyListing", () => {
  it("is true only for listings built from a community record", () => {
    expect(
      isCommunityOnlyListing({
        atUri: `at://${DID}/community.lexicon.app.profile/self`,
      }),
    ).toBe(true);
    expect(
      isCommunityOnlyListing({
        atUri: `at://${DID}/fyi.atstore.listing.detail/3abc`,
      }),
    ).toBe(false);
    expect(isCommunityOnlyListing({ atUri: null })).toBe(false);
  });
});
