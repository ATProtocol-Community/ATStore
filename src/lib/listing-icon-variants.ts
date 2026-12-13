/**
 * Dark-mode versions of specific listing icons.
 *
 * Listing records carry one icon blob, which is what other clients, OG images
 * and Bluesky posts show. A few icons we control also ship a dark-mode version
 * here, keyed by the CID of the icon blob it pairs with. Matching on the CID
 * (not the listing) means the pairing drops off by itself if the record's icon
 * is ever replaced, rather than showing a stale dark icon.
 */
const DARK_ICON_BY_BLOB_CID: Record<string, string> = {
  // at-store: cobalt @ in light mode, periwinkle @ in dark mode.
  bafkreiftf6g4exzqplndiimku6ykrbds4b773n72bxfd4oz7wq64rszdve:
    "/brand/atstore-icon-dark.svg",
};

/** The dark-mode icon for a listing icon URL, if one exists. */
export function getDarkIconVariant(
  src: string | null | undefined,
): string | null {
  if (!src) return null;
  for (const [cid, darkSrc] of Object.entries(DARK_ICON_BY_BLOB_CID)) {
    if (src.includes(cid)) return darkSrc;
  }
  return null;
}
