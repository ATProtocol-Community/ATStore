/**
 * Finds the web app manifest behind a listing's URL and decides whether a
 * browser could install it as an app from our product page.
 *
 * The Web Install API (`navigator.install({ manifest, manifestId })`) takes the
 * other site's manifest URL and never loads its page, so the checks here follow
 * what the browser validates: https, no redirect, a JSON MIME type, an explicit
 * `start_url` on the manifest's own origin, a name and an icon.
 *
 * @see https://wicg.github.io/install-element/
 */
import * as cheerio from "cheerio";

/** For the whole probe, redirects included: it runs while ingesting a listing. */
const PROBE_TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 5;

/** Some sites serve bots an empty shell or a 403. */
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** Display modes that open in their own window. `browser` is just a bookmark. */
const APP_DISPLAY_MODES = new Set([
  "standalone",
  "fullscreen",
  "minimal-ui",
  "window-controls-overlay",
  "tabbed",
]);

/** What `navigator.install()` needs to install another site's app. */
export type InstallableWebApp = {
  manifestUrl: string;
  /** Set only when the manifest has no `id`: the browser then requires the computed one. */
  manifestId: string | null;
};

export type WebAppProbeResult =
  | ({ status: "installable" } & InstallableWebApp)
  | { status: "not_installable"; reason: string }
  /** The site couldn't be read (down, blocking us), so nothing is known. */
  | { status: "error"; reason: string };

/**
 * Listing URLs come from other people's records and we fetch them from our own
 * servers, so refuse anything that could name a host on our private network.
 */
export function isPublicWebUrl(url: URL): boolean {
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.port || url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".")) return false; // localhost, bare hosts, IPv6
  if (/^[\d.]+$/.test(host)) return false; // IPv4
  return !/\.(internal|local|localhost|lan|home|arpa)$/.test(host);
}

function notInstallable(reason: string): WebAppProbeResult {
  return { status: "not_installable", reason };
}

function parseUrl(value: string, base?: string | URL): URL | null {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** "/app" and "/app/" → "/app/", so that "/app" isn't a prefix of "/apple". */
function asDirectory(pathname: string): string {
  return pathname.endsWith("/") ? pathname : `${pathname}/`;
}

/**
 * Whether the app starting at `startUrl` is the one at `pageUrl`, rather than a
 * bigger site the page is only a part of: a listing for `github.com/me/tool` or
 * `bsky.app/profile/bot` must not offer to install GitHub or Bluesky.
 */
export function isWebAppForPage(startUrl: URL, pageUrl: URL): boolean {
  return (
    startUrl.origin === pageUrl.origin &&
    asDirectory(startUrl.pathname).startsWith(asDirectory(pageUrl.pathname))
  );
}

/** The manifest URL a page links, if any. */
export function findManifestUrl(html: string, pageUrl: URL): URL | null {
  const $ = cheerio.load(html);
  const href = $('link[rel~="manifest" i][href]').first().attr("href")?.trim();
  if (!href) return null;
  const base = parseUrl($("base[href]").first().attr("href") ?? "", pageUrl);
  return parseUrl(href, base ?? pageUrl);
}

/** Checks a fetched manifest the way the browser will when asked to install it. */
export function evaluateWebAppManifest(
  manifest: unknown,
  manifestUrl: URL,
  /** Where the listing's URL points, and where it ended up after redirects. */
  pageUrls: ReadonlyArray<URL>,
): WebAppProbeResult {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return notInstallable("manifest is not an object");
  }
  const doc = manifest as Record<string, unknown>;

  if (!text(doc.name) && !text(doc.short_name))
    return notInstallable("no name");

  const start = text(doc.start_url);
  const startUrl = start ? parseUrl(start, manifestUrl) : null;
  if (!startUrl) return notInstallable("no start_url");
  if (startUrl.origin !== manifestUrl.origin) {
    return notInstallable("start_url is on another origin");
  }
  if (!pageUrls.some((pageUrl) => isWebAppForPage(startUrl, pageUrl))) {
    return notInstallable("manifest is for a different app");
  }

  const displayModes = [
    doc.display,
    ...(Array.isArray(doc.display_override) ? doc.display_override : []),
  ];
  if (!displayModes.some((mode) => APP_DISPLAY_MODES.has(String(mode)))) {
    return notInstallable("opens in a browser tab");
  }

  const icons: Array<unknown> = Array.isArray(doc.icons) ? doc.icons : [];
  const hasIcon = icons.some((icon) => {
    if (!icon || typeof icon !== "object") return false;
    const { src, purpose } = icon as Record<string, unknown>;
    const purposes = (text(purpose) ?? "any").toLowerCase().split(/\s+/);
    return text(src) != null && purposes.includes("any");
  });
  if (!hasIcon) return notInstallable("no icon");

  let manifestId: string | null = null;
  if (!text(doc.id)) {
    const computed = new URL(startUrl);
    computed.hash = "";
    manifestId = computed.href;
  }
  return { status: "installable", manifestUrl: manifestUrl.href, manifestId };
}

async function fetchPublic(
  url: URL,
  accept: string,
  maxRedirects: number,
  signal: AbortSignal,
): Promise<{ response: Response; url: URL }> {
  let current = url;
  for (let hop = 0; ; hop++) {
    if (!isPublicWebUrl(current)) throw new Error("not a public web URL");
    const response = await fetch(current, {
      redirect: "manual",
      headers: { "user-agent": BROWSER_USER_AGENT, accept },
      signal,
    });
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) {
      return { response, url: current };
    }
    const next = hop < maxRedirects ? parseUrl(location, current) : null;
    if (!next) throw new Error("too many redirects");
    current = next;
  }
}

/** Looks for an installable web app at a listing's URL. Never throws. */
export async function probeWebApp(
  pageHref: string,
): Promise<WebAppProbeResult> {
  const listingUrl = parseUrl(pageHref.trim());
  if (!listingUrl || !isPublicWebUrl(listingUrl)) {
    return notInstallable("not a public web URL");
  }

  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  try {
    const page = await fetchPublic(
      listingUrl,
      "text/html",
      MAX_REDIRECTS,
      signal,
    );
    if (!page.response.ok) {
      return { status: "error", reason: `page: HTTP ${page.response.status}` };
    }
    if (!/html/i.test(page.response.headers.get("content-type") ?? "")) {
      return notInstallable("page is not HTML");
    }

    const manifestUrl = findManifestUrl(await page.response.text(), page.url);
    if (!manifestUrl) {
      return notInstallable("no manifest");
    }
    if (manifestUrl.protocol !== "https:") {
      return notInstallable("manifest is not https");
    }

    const { response } = await fetchPublic(
      manifestUrl,
      "application/manifest+json,application/json",
      0,
      signal,
    );
    if (response.status >= 500 || response.status === 429) {
      return { status: "error", reason: `manifest: HTTP ${response.status}` };
    }
    if (!response.ok) {
      return notInstallable(`manifest: HTTP ${response.status}`);
    }
    const type = response.headers.get("content-type")?.split(";")[0] ?? "";
    if (!/^(application|text)\/json$|\+json$/i.test(type.trim())) {
      return notInstallable("manifest is not JSON");
    }

    let manifest: unknown;
    try {
      manifest = await response.json();
    } catch {
      return notInstallable("manifest is not JSON");
    }
    return evaluateWebAppManifest(manifest, manifestUrl, [
      listingUrl,
      page.url,
    ]);
  } catch (error) {
    return {
      status: "error",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
