/**
 * Where "Add to Home Screen" is in this visitor's browser. iOS has no way for a
 * page to install an app, so the product page shows these taps instead.
 *
 * - `pageMenu`: Safari 27 on iPhone, behind the lines left of the address
 * - `moreMenu`: Safari 26 on iPhone, behind the dots right of the address
 * - `share`: a Share button is on screen (iPad, older Safari, Chrome and others)
 */
export type HomeScreenSteps = "pageMenu" | "moreMenu" | "share";

/** Null when not on iOS or iPadOS. */
export function getHomeScreenSteps({
  userAgent,
  maxTouchPoints,
}: {
  userAgent: string;
  maxTouchPoints: number;
}): HomeScreenSteps | null {
  const isPhone = /\biP(hone|od)\b/.test(userAgent);
  // iPads ask for desktop sites, so they say they're a Mac. Macs have no touch.
  const isPad =
    /\biPad\b/.test(userAgent) ||
    (/\bMacintosh\b/.test(userAgent) && maxTouchPoints > 1);
  if (!isPhone && !isPad) return null;
  if (isPad) return "share";

  // Only Safari says "Version"; the OS version in the same string is frozen.
  const safari = Number(/\bVersion\/(\d+).*\bSafari\//.exec(userAgent)?.[1]);
  const isOtherBrowser = /\b(CriOS|FxiOS|EdgiOS|OPT|DuckDuckGo)\//.test(
    userAgent,
  );
  if (isOtherBrowser) return "share";
  if (safari >= 27) return "pageMenu";
  return safari >= 26 ? "moreMenu" : "share";
}
