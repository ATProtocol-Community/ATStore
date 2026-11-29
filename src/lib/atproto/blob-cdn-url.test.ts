import { blobLikeToBskyCdnUrl } from "#/lib/atproto/blob-cdn-url";
import { describe, expect, it } from "vitest";

const DID = "did:plc:ofrbh253gwicbkc5nktqepol";
const CID = "bafkreihi2vx2uti77j7lybkz2bu7wl7s5ovll66zpnrz5dvko245hfa2wa";

function urlFor(mimeType: string) {
  return blobLikeToBskyCdnUrl(
    { $type: "blob", ref: { $link: CID }, mimeType, size: 1 },
    DID,
  );
}

describe("blobLikeToBskyCdnUrl", () => {
  it.each([
    ["image/png", "png"],
    ["image/jpeg", "jpeg"],
    ["image/webp", "webp"],
    ["image/avif", "avif"],
    // The CDN answers 400 for `@svg` / `@gif`; it rasterizes them as `@png`.
    ["image/svg+xml", "png"],
    ["image/gif", "png"],
    ["image/xml", "jpeg"],
    ["image/heic", "jpeg"],
  ])("serves %s as @%s", (mimeType, ext) => {
    expect(urlFor(mimeType)).toBe(
      `https://cdn.bsky.app/img/feed_fullsize/plain/${DID}/${CID}@${ext}`,
    );
  });
});
