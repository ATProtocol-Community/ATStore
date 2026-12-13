import type { Client } from "@atcute/client";
import type { StoreListing } from "#/db/schema";

import { ClientResponseError } from "@atcute/client";
import {
  createListingRecords,
  publishOwnedListingDetail,
} from "#/lib/atproto/publish-directory-listing";
import {
  createListingDetailRecord,
  fetchListingDetailRecord,
  getRepoRecord,
  putListingDetailRecord,
} from "#/lib/atproto/repo-records";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#/lib/atproto/repo-records", () => ({
  createListingDetailRecord: vi.fn(),
  fetchListingDetailRecord: vi.fn(),
  putListingDetailRecord: vi.fn(),
  getRepoRecord: vi.fn(),
  deleteRecord: vi.fn(),
}));

vi.mock("#/lib/atproto/blob-upload", () => ({
  uploadImageBlob: vi.fn(async () => blob(NEW_ICON_CID)),
}));

const OWNER = "did:plc:owner";
const NEW_ICON_CID = "bafkreinewicon";
const OLD_ICON_CID = "bafkreioldicon";
const MISSING_HERO_CID = "bafkreimissinghero";
const SHOT_CID = "bafkreishot";

function blob(cid: string) {
  return {
    $type: "blob",
    ref: { $link: cid },
    mimeType: "image/jpeg",
    size: 1,
  } as never;
}

const row = {
  id: "00000000-0000-0000-0000-000000000000",
  repoDid: OWNER,
  rkey: "3mknwssundkoj",
  slug: "airglow",
  name: "Airglow",
  tagline: "Automations",
  externalUrl: "https://airglow.run",
  iconUrl: null,
  heroImageUrl: null,
  screenshotUrls: [],
  createdAt: new Date("2026-04-01T00:00:00Z"),
  updatedAt: new Date("2026-07-07T00:00:00Z"),
} as unknown as StoreListing;

describe("publishOwnedListingDetail", () => {
  beforeEach(() => {
    vi.mocked(fetchListingDetailRecord).mockResolvedValue({
      cid: "bafyprior",
      value: {
        icon: blob(OLD_ICON_CID),
        heroImage: blob(MISSING_HERO_CID),
        screenshots: [blob(SHOT_CID)],
      } as never,
    });
    vi.mocked(putListingDetailRecord).mockReset();
  });

  it("drops a prior blob ref the PDS no longer has and republishes", async () => {
    vi.mocked(putListingDetailRecord)
      .mockRejectedValueOnce(
        new ClientResponseError({
          status: 400,
          data: {
            error: "BlobNotFound",
            message: `Could not find blob: ${MISSING_HERO_CID}`,
          },
        }),
      )
      .mockResolvedValueOnce({ uri: "at://ok" });

    const { uri } = await publishOwnedListingDetail(
      {} as Client,
      OWNER,
      row,
      undefined,
      { icon: { bytes: new Uint8Array([1]), mimeType: "image/png" } },
    );

    expect(uri).toBe("at://ok");
    expect(putListingDetailRecord).toHaveBeenCalledTimes(2);
    const record = vi.mocked(putListingDetailRecord).mock.calls[1]?.[3];
    expect(record?.heroImage).toBeUndefined();
    expect(record?.icon).toEqual(blob(NEW_ICON_CID));
    expect(record?.screenshots).toEqual([blob(SHOT_CID)]);
  });

  it("rethrows BlobNotFound for a blob the prior record didn't reference", async () => {
    vi.mocked(putListingDetailRecord).mockRejectedValue(
      new ClientResponseError({
        status: 400,
        data: {
          error: "BlobNotFound",
          message: "Could not find blob: bafkreiunrelated",
        },
      }),
    );

    await expect(
      publishOwnedListingDetail({} as Client, OWNER, row),
    ).rejects.toThrow("BlobNotFound");
    expect(putListingDetailRecord).toHaveBeenCalledTimes(1);
  });
});

describe("a community record its owner deleted", () => {
  const entryUri = `at://${OWNER}/community.lexicon.app.entry/${row.rkey}`;
  const image = { icon: { bytes: new Uint8Array([1]), mimeType: "image/png" } };
  const save = async (patch: Partial<StoreListing>) => {
    const post = vi.fn(async () => ({ ok: true, data: {} }));
    await publishOwnedListingDetail(
      { post } as unknown as Client,
      OWNER,
      { ...row, ...patch },
      undefined,
      image,
      { community: true },
    );
    return post;
  };

  beforeEach(() => {
    vi.mocked(putListingDetailRecord)
      .mockReset()
      .mockResolvedValue({ uri: "at://plain" });
    vi.mocked(getRepoRecord).mockReset().mockResolvedValue(null);
  });

  it("isn't recreated by an edit once we know", async () => {
    const post = await save({ communityRemovedAt: new Date() });
    expect(post).not.toHaveBeenCalled();
    expect(putListingDetailRecord).toHaveBeenCalledTimes(1);
  });

  it.each(["community.lexicon.app.entry", "fyi.atstore.listing.sidecar"])(
    "isn't recreated before we hear that %s is gone",
    async (gone) => {
      vi.mocked(getRepoRecord).mockImplementation(async (_c, _r, collection) =>
        collection === gone ? null : { cid: "bafy", value: {} },
      );
      const post = await save({ communityAtUri: entryUri });
      expect(post).not.toHaveBeenCalled();
      expect(putListingDetailRecord).toHaveBeenCalledTimes(1);
    },
  );

  it("is still updated while it exists", async () => {
    vi.mocked(getRepoRecord).mockResolvedValue({ cid: "bafy", value: {} });
    const post = await save({ communityAtUri: entryUri });
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe("createListingRecords", () => {
  const detail = {
    $type: "fyi.atstore.listing.detail",
    slug: "airglow",
    name: "Airglow",
    tagline: "Automations",
    externalUrl: "https://airglow.run",
    icon: blob(OLD_ICON_CID),
    categorySlug: ["apps/tools"],
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
  } as const;

  beforeEach(() => {
    vi.mocked(getRepoRecord).mockReset().mockResolvedValue(null);
    vi.mocked(createListingDetailRecord)
      .mockReset()
      .mockResolvedValue({ uri: "at://plain", cid: "bafyplain" });
  });

  it("saves the listing and its community records in one commit", async () => {
    const post = vi.fn(async () => ({ ok: true, data: {} }));
    const { uri, communityAtUri } = await createListingRecords(
      { post } as unknown as Client,
      OWNER,
      detail as never,
      "app.entry",
    );
    const rkey = uri.split("/").pop();
    expect(communityAtUri).toBe(
      `at://${OWNER}/community.lexicon.app.entry/${rkey}`,
    );
    expect(post).toHaveBeenCalledTimes(1);
    const [, { input }] = post.mock.calls[0] as unknown as [
      string,
      { input: { writes: Array<{ collection: string; rkey: string }> } },
    ];
    expect(input.writes.map((w) => [w.collection, w.rkey])).toEqual([
      ["fyi.atstore.listing.detail", rkey],
      ["community.lexicon.app.entry", rkey],
      ["fyi.atstore.listing.sidecar", rkey],
    ]);
    expect(createListingDetailRecord).not.toHaveBeenCalled();
  });

  it("still saves the listing when the community records can't be", async () => {
    const post = vi.fn(async () => ({
      ok: false,
      status: 400,
      data: { error: "InvalidRequest" },
    }));
    const saved = await createListingRecords(
      { post } as unknown as Client,
      OWNER,
      detail as never,
      "app.entry",
    );
    expect(saved).toEqual({ uri: "at://plain", communityAtUri: null });
  });

  it("writes only the listing when the account hasn't allowed more", async () => {
    const post = vi.fn();
    await createListingRecords(
      { post } as unknown as Client,
      OWNER,
      detail as never,
      null,
    );
    expect(post).not.toHaveBeenCalled();
    expect(createListingDetailRecord).toHaveBeenCalledTimes(1);
  });
});
