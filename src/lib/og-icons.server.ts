import { httpsListingImageUrlOrNull } from "./listing-image-url";

const ICON_PX = 236;
/** Crawlers give up on slow images, so skip an icon rather than wait for it. */
const ICON_TIMEOUT_MS = 4000;
/** Bluesky's CDN drops requests from bigger bursts. */
const BATCH_SIZE = 16;
/** As many icons as `OgIconWall` can show at its smallest tile size. */
const MAX_WALL_ICONS = 30;
/** With this many square icons, the wall leaves out the ones that would need cropping. */
const MIN_SQUARE_ICONS = 12;
const MAX_CACHED_ICONS = 500;

type Icon = { src: string; square: boolean };
/** `null`: there is no usable image. `undefined`: it failed to load this time. */
type IconResult = Icon | null | undefined;

const cache = new Map<string, Promise<IconResult>>();

async function fetchIcon(url: string): Promise<IconResult> {
  try {
    const response = await fetch(
      // Bluesky's CDN also serves a smaller size, which is plenty here.
      url.replace(
        "//cdn.bsky.app/img/feed_fullsize/",
        "//cdn.bsky.app/img/feed_thumbnail/",
      ),
      { signal: AbortSignal.timeout(ICON_TIMEOUT_MS) },
    );
    if (response.status === 404 || response.status === 410) return null;
    if (!response.ok) return undefined;

    const { default: sharp } = await import("sharp");
    const image = sharp(Buffer.from(await response.arrayBuffer()), {
      failOn: "none",
    });
    const { width, height } = await image.metadata();
    const ratio = width / height;
    const jpeg = await image
      .resize(ICON_PX, ICON_PX, { fit: "cover" })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 84 })
      .toBuffer();
    return {
      src: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
      square: ratio > 0.9 && ratio < 1.1,
    };
  } catch {
    return undefined;
  }
}

function getIcon(url: string) {
  const cached = cache.get(url);
  if (cached) return cached;

  if (cache.size >= MAX_CACHED_ICONS) cache.clear();
  const icon = fetchIcon(url);
  cache.set(url, icon);
  void icon.then((result) => {
    if (result === undefined) cache.delete(url);
  });
  return icon;
}

/**
 * Icons for an `OgIconWall` as small JPEG data URLs, in the order given. Some listings (mostly
 * games) use a wide screenshot as their icon, which crops badly, so those only show up when
 * there are few square ones. `complete` is false when an icon failed to load.
 */
export async function loadOgIcons(
  urls: ReadonlyArray<string | null>,
): Promise<{ icons: Array<string>; complete: boolean }> {
  const queue = [
    ...new Set(urls.flatMap((url) => httpsListingImageUrlOrNull(url) ?? [])),
  ];
  const loaded: Array<Icon> = [];
  let complete = true;

  while (
    queue.length > 0 &&
    loaded.filter((icon) => icon.square).length < MAX_WALL_ICONS
  ) {
    const batch = queue.splice(0, BATCH_SIZE);
    for (const icon of await Promise.all(batch.map((url) => getIcon(url)))) {
      if (icon) loaded.push(icon);
      else if (icon === undefined) complete = false;
    }
  }

  const square = loaded.filter((icon) => icon.square);
  const shown = square.length >= MIN_SQUARE_ICONS ? square : loaded;
  return {
    icons: shown.slice(0, MAX_WALL_ICONS).map((icon) => icon.src),
    complete,
  };
}
