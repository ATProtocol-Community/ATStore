/**
 * AT Protocol OAuth / permission discovery for storefront listing URLs (`external_url`).
 *
 * Implements RFC 9728 Protected Resource Metadata, RFC 8414 Authorization Server Metadata,
 * client-metadata probes, and `include` permission-set shorthand (`include:ns.id.bundle` or `include?nsid=…`) expansion.
 *
 * Permission-set lexicons are resolved per https://atproto.com/specs/lexicon (`_lexicon.*` DNS TXT → publishing DID →
 * `com.atproto.repo.getRecord`) when `{origin}/lexicons/...` guesses miss.
 *
 * @see https://github.com/ATProtocol-Community/ATStore/issues/19
 */
import { isOAuthScope } from "@atcute/oauth-types";
import { resolveTxt } from "node:dns/promises";
import { access, constants, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";

import type { PermissionGrantStructuredLine } from "./oauth-permission-grant-ui";
import type { ParsedSpaceScope } from "./oauth-space-scopes";

import {
  PERMISSION_GRANT_ACCOUNT_RELATED_HEADING,
  PERMISSION_GRANT_ALLOWED_VERBS_LIST_LABEL,
  PERMISSION_GRANT_BACKEND_CALLS_LIST_LABEL,
  PERMISSION_GRANT_FILE_UPLOADS_HEADING,
  PERMISSION_GRANT_IDENTITY_HEADING,
  PERMISSION_GRANT_OTHER_TECHNICAL_HEADING,
  PERMISSION_GRANT_POSTS_STORED_RECORDS_HEADING,
  PERMISSION_GRANT_RECORDS_LIST_LABEL,
  PERMISSION_GRANT_REMOTE_ACTIONS_HEADING,
  PERMISSION_GRANT_RPC_METHOD_EXPLAINER,
  PERMISSION_GRANT_SPACES_HEADING,
  PERMISSION_GRANT_SPACE_MANAGE_LIST_LABEL,
  PERMISSION_GRANT_SPACE_RECORDS_LIST_LABEL,
  PERMISSION_GRANT_UNRECOGNIZED_ENTRY_HEADING,
} from "./oauth-permission-grant-ui";
import {
  humanizeRpcAudienceForScope,
  parseIncludeScopeToken,
  parseRepoScopeForStorefront,
  parseRpcScopeForStorefront,
  scopeStringToTokens,
} from "./oauth-scope-include-parse";
import {
  describeSpaceAuthority,
  describeSpaceScope,
  describeSpaceType,
  parseSpacePermissionSetEntry,
  parseSpaceScopeToken,
} from "./oauth-space-scopes";

export { oauthClientDistinctTokensFromPublishedScopeLine } from "./oauth-scope-include-parse";

export type { PermissionGrantStructuredLine } from "./oauth-permission-grant-ui";

const FETCH_TIMEOUT_MS = 15_000;
/** Short timeout for {@link tryResolveOAuthClientMetadataUrlFast} (manual PDS login path, etc.). */
const CLIENT_METADATA_QUICK_TIMEOUT_MS = 7500;
const LEXICON_DNS_TIMEOUT_MS = 5 * 1000;
const LEXICON_SCHEMA_COLLECTION = "com.atproto.lexicon.schema";

const PLC_DIRECTORY_ORIGIN = "https://plc.directory";
const UA =
  "at-store-oauth-scope-probe/1.0 (+https://github.com/ATProtocol-Community/ATStore)";

type JsonRecord = Record<string, unknown>;

type AttemptResult<T> =
  | { ok: true; url: string; data: T }
  | { ok: false; url: string; status?: number; error: string };

export function normalizeOAuthProbeHref(raw: string): string {
  const t = raw.trim();
  if (!t) return t;
  if (!/^https?:\/\//i.test(t)) {
    return `https://${t}`;
  }
  return t;
}

/**
 * RFC 9728 §5: metadata URL inserts `/.well-known/oauth-protected-resource` between the origin
 * and the path component of the protected resource identifier.
 */
function protectedResourceMetadataUrlCandidates(
  resourceHref: string,
): Array<string> {
  const u = new URL(resourceHref);
  const path = u.pathname.replace(/\/+$/, "") || "";
  const origin = u.origin;

  const out: Array<string> = [];
  const withPath =
    path.length > 0
      ? `${origin}/.well-known/oauth-protected-resource${path}`
      : `${origin}/.well-known/oauth-protected-resource`;
  out.push(withPath);
  if (path.length > 0) {
    out.push(`${origin}/.well-known/oauth-protected-resource`);
  }
  return [...new Set(out)];
}

function authorizationServerMetadataUrl(issuer: string): string {
  const trimmed = issuer.replace(/\/+$/, "");
  const u = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
  const origin = u.origin;
  return `${origin}/.well-known/oauth-authorization-server`;
}

const CLIENT_METADATA_PATHS = [
  "/.well-known/oauth-client-metadata.json",
  "/.well-known/client-metadata.json",
  "/.well-known/client-metadata",
  "/client-metadata.json",
  "/api/auth/atproto/metadata.json",
  "/oauth-client-metadata.json",
  "/oauth/client-metadata.json",
  "/oauth/upstream/client-metadata.json",
  "/oauth/bluesky/client-metadata.json",
  "/api/oauth/client-metadata.json",
  "/api/oauth/metadata",
  "/oauth-client.json",
];

function clientMetadataCandidates(originHref: string): Array<string> {
  const origin = new URL(originHref).origin;
  return CLIENT_METADATA_PATHS.map((p) => `${origin}${p}`);
}

function looksLikeOAuthClientMetadataDoc(doc: JsonRecord): boolean {
  if (typeof doc.client_id !== "string" || !doc.client_id.trim()) {
    return false;
  }
  const cid = doc.client_id.trim();
  if (/^https?:\/\//iu.test(cid)) {
    return true;
  }
  if (Array.isArray(doc.redirect_uris)) {
    return doc.redirect_uris.every((x) => typeof x === "string");
  }
  return typeof doc.scope === "string" || typeof doc.client_uri === "string";
}

/**
 * Fast path: find a single OAuth client-metadata JSON URL (direct GET or well-known paths
 * on the resource origin, plus optional `api.` host). No PRM/AS fetches, no lexicon expansion.
 * Used for manual “PDS login page” triage where full {@link probeOAuthListingAuth} is too slow.
 */
export async function tryResolveOAuthClientMetadataUrlFast(
  rawHref: string,
  onProgress?: (event: string, data?: Record<string, unknown>) => void,
): Promise<{ url: string } | null> {
  let listingUrl: URL;
  try {
    listingUrl = new URL(normalizeOAuthProbeHref(rawHref));
  } catch {
    return null;
  }

  const href =
    listingUrl.href.replace(/#$/, "").split("#")[0] ?? listingUrl.href;

  onProgress?.("client_metadata_fast_start", { input: href });

  const tryCandidate = async (
    candidateUrl: string,
    kind: string,
  ): Promise<string | null> => {
    onProgress?.("client_metadata_fast_fetch", { kind, url: candidateUrl });
    const result = await fetchJson(
      candidateUrl,
      CLIENT_METADATA_QUICK_TIMEOUT_MS,
    );
    if (!result.ok) {
      onProgress?.("client_metadata_fast_fetch_miss", {
        kind,
        url: candidateUrl,
        error: result.error,
        status: result.status,
      });
      return null;
    }
    if (!looksLikeOAuthClientMetadataDoc(result.data)) {
      onProgress?.("client_metadata_fast_not_metadata_doc", {
        kind,
        url: candidateUrl,
      });
      return null;
    }
    onProgress?.("client_metadata_fast_hit", { kind, url: candidateUrl });
    return candidateUrl;
  };

  const direct = await tryCandidate(href, "direct_url");
  if (direct) return { url: direct };

  const storefrontUrl = new URL(`${listingUrl.origin}/`);
  for (const u of clientMetadataCandidates(storefrontUrl.href)) {
    const found = await tryCandidate(u, "origin_path");
    if (found) return { url: found };
  }

  const alt = tryAlternateApiHostnameOriginForOAuthProbe(storefrontUrl);
  if (alt) {
    onProgress?.("client_metadata_fast_alt_api_origin", { origin: alt });
    for (const u of clientMetadataCandidates(`${alt}/`)) {
      const found = await tryCandidate(u, "api_host_path");
      if (found) return { url: found };
    }
  }

  onProgress?.("client_metadata_fast_give_up", { input: href });
  return null;
}

/**
 * Many ATProto apps advertise OAuth client_metadata on an `api.` host while the storefront
 * `external_url` points at marketing apex (`semble.so` vs `api.semble.so`).
 */
export function tryAlternateApiHostnameOriginForOAuthProbe(
  storefrontUrl: URL,
): string | null {
  try {
    const hostname = storefrontUrl.hostname.toLowerCase();
    if (
      hostname.length === 0 ||
      hostname === "localhost" ||
      hostname.startsWith("api.") ||
      !hostname.includes(".")
    ) {
      return null;
    }
    const withoutWww = hostname.replace(/^www\./, "");
    const alternate = new URL(storefrontUrl.href);
    alternate.hostname = `api.${withoutWww}`;
    alternate.pathname = "";
    alternate.search = "";
    alternate.hash = "";
    if (alternate.origin === storefrontUrl.origin) {
      return null;
    }
    return alternate.origin;
  } catch {
    return null;
  }
}

async function fetchJson(
  url: string,
  timeoutMs: number = FETCH_TIMEOUT_MS,
): Promise<AttemptResult<JsonRecord>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: ctrl.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": UA,
      },
    });
    if (!res.ok) {
      return {
        ok: false,
        url,
        status: res.status,
        error: `HTTP ${String(res.status)}`,
      };
    }
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      return { ok: false, url, status: res.status, error: "invalid JSON body" };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        url,
        status: res.status,
        error: "JSON is not an object",
      };
    }
    return { ok: true, url, data: parsed as JsonRecord };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, url, error: message };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Builds `_lexicon.{reversedAuthority}` hostname for NSID `{authority}.{bundleName}` — see lexicon DNS publication.
 */
function lexiconDnsQueryName(nsid: string): string | null {
  const segs = nsid
    .split(".")
    .map((s) => s.trim())
    .filter(Boolean);
  if (segs.length < 2) return null;
  const authority = segs.slice(0, -1);
  const reversed = [...authority].toReversed().join(".");
  return `_lexicon.${reversed}`;
}

function parsePublishingDidFromLexiconTxt(
  txtEntries: ReadonlyArray<ReadonlyArray<string>>,
): string | null {
  for (const chunks of txtEntries) {
    const s = chunks.join("").trim();
    const didMatch = /^did\s*=\s*(did:[^\s]+)/iu.exec(s);
    const didVal = didMatch?.[1]?.trim();
    if (didVal) return didVal;
  }
  return null;
}

async function resolvePublishingDidViaLexiconDns(
  dnsName: string,
): Promise<string | null> {
  try {
    const entries = await Promise.race([
      resolveTxt(dnsName),
      new Promise<Array<Array<string>>>((_, rej) =>
        setTimeout(() => rej(new Error("DNS timeout")), LEXICON_DNS_TIMEOUT_MS),
      ),
    ]);
    return parsePublishingDidFromLexiconTxt(entries);
  } catch {
    return null;
  }
}

function didDocumentPdsOrigin(doc: JsonRecord): string | null {
  const services = doc.service;
  if (!Array.isArray(services)) return null;
  for (const ent of services) {
    if (!ent || typeof ent !== "object" || Array.isArray(ent)) continue;
    const rec = ent as JsonRecord;
    if (rec.type !== "AtprotoPersonalDataServer") continue;
    const ep = rec.serviceEndpoint;
    if (typeof ep !== "string" || !ep.trim()) continue;
    try {
      return new URL(ep.trim()).origin;
    } catch {
      continue;
    }
  }
  return null;
}

async function resolvePlcDidToPdsOrigin(did: string): Promise<string | null> {
  if (!did.startsWith("did:plc:")) return null;
  const url = `${PLC_DIRECTORY_ORIGIN}/${encodeURIComponent(did)}`;
  const res = await fetchJson(url);
  if (!res.ok) return null;
  return didDocumentPdsOrigin(res.data);
}

/**
 * Resolved permission-set document from authoritative lexicon repo (`com.atproto.lexicon.schema` record keyed by NSID).
 */
async function fetchPermissionSetViaLexiconRegistry(
  nsid: string,
  attemptedUrls: Array<string>,
): Promise<{ lexiconDoc: JsonRecord; sourceUri: string } | null> {
  const dnsName = lexiconDnsQueryName(nsid);
  if (!dnsName) return null;

  const pubDid = await resolvePublishingDidViaLexiconDns(dnsName);
  if (!pubDid) return null;

  const pdsOrigin = pubDid.startsWith("did:plc:")
    ? await resolvePlcDidToPdsOrigin(pubDid)
    : null;
  if (!pdsOrigin) return null;

  const rpc = new URL(
    `${pdsOrigin.replace(/\/+$/, "")}/xrpc/com.atproto.repo.getRecord`,
  );
  rpc.searchParams.set("repo", pubDid);
  rpc.searchParams.set("collection", LEXICON_SCHEMA_COLLECTION);
  rpc.searchParams.set("rkey", nsid);
  attemptedUrls.push(rpc.href);

  const envelope = await fetchJson(rpc.href);
  if (!envelope.ok) return null;
  const value = envelope.data.value;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const rec = value as JsonRecord;
  if (typeof rec.id !== "string" || rec.id !== nsid) return null;

  const uriRaw = envelope.data.uri;
  const sourceUri =
    typeof uriRaw === "string" && uriRaw.startsWith("at://")
      ? uriRaw
      : `at://${pubDid}/${LEXICON_SCHEMA_COLLECTION}/${nsid}`;

  return { lexiconDoc: rec, sourceUri };
}

/** Authoritative lexicon JSON from `com.atproto.lexicon.schema` via `_lexicon.*` DNS + PDS getRecord. */
export async function fetchLexiconSchemaRecordValue(
  nsid: string,
): Promise<JsonRecord | null> {
  const attemptedUrls: Array<string> = [];
  const r = await fetchPermissionSetViaLexiconRegistry(nsid, attemptedUrls);
  return r?.lexiconDoc ?? null;
}

function extractResourceMetadataUrlFromWwwAuthenticate(
  raw: string | null,
): string | null {
  if (!raw) return null;
  const m = /resource_metadata\s*=\s*"([^"]+)"/i.exec(raw);
  return m?.[1]?.trim() || null;
}

async function peekWwwAuthenticateForResourceListing(
  pageUrl: string,
): Promise<Array<string>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(pageUrl, {
      method: "GET",
      redirect: "manual",
      signal: ctrl.signal,
      headers: { "User-Agent": UA, Accept: "*/*" },
    });
    const found: Array<string> = [];
    const h = res.headers.get("www-authenticate");
    const rm = extractResourceMetadataUrlFromWwwAuthenticate(h);
    if (rm) found.push(rm);

    const link = res.headers.get("link");
    if (link) {
      const relMatch =
        /<([^>]+)>\s*;\s*rel\s*=\s*"oauth-resource-metadata"/i.exec(
          link.replaceAll(/\s+/g, " "),
        );
      const href = relMatch?.[1]?.trim();
      if (href) found.push(href);
    }

    return [...new Set(found)];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function pickStringArray(
  doc: JsonRecord,
  keys: ReadonlyArray<string>,
): Array<string> | undefined {
  for (const k of keys) {
    const v = doc[k];
    if (
      Array.isArray(v) &&
      v.every((x): x is string => typeof x === "string")
    ) {
      return v as Array<string>;
    }
  }
  return undefined;
}

function pickAuthorizationServers(doc: JsonRecord): Array<string> | undefined {
  return pickStringArray(doc, ["authorization_servers"]);
}

function extractScopeHintsFromQuery(clientIdLike: string): string | undefined {
  try {
    const u = new URL(clientIdLike);
    return u.searchParams.get("scope") ?? undefined;
  } catch {
    return undefined;
  }
}

function normalizeScopeWhitespace(raw: string): string {
  return raw.replaceAll("\u00A0", " ").trim();
}

/**
 * Splits a permission scope token into `resource:positional?params`.
 * Multiple colons appear in collection NSIDs, so resource is **only** the first segment (`repo`, `blob`, …).
 */
function splitAtprotoPermissionScopeParts(token: string): {
  resource: string;
  positional: string | null;
  params: URLSearchParams;
} {
  const trimmed = token.trim();
  const qIdx = trimmed.indexOf("?");
  const beforeParams = qIdx === -1 ? trimmed : trimmed.slice(0, qIdx);
  const qs = qIdx === -1 ? "" : trimmed.slice(qIdx + 1);
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(qs);
  } catch {
    params = new URLSearchParams();
  }

  const colonIdx = beforeParams.indexOf(":");
  if (colonIdx === -1) {
    return {
      resource: beforeParams.trim().toLowerCase(),
      positional: null,
      params,
    };
  }

  const resource = beforeParams.slice(0, colonIdx).trim().toLowerCase();
  const positionalRaw = beforeParams.slice(colonIdx + 1).trim();

  return {
    resource,
    positional: positionalRaw.length > 0 ? positionalRaw : null,
    params,
  };
}

/** `app.bsky.authViewAll` → “Auth View All”. */
function humanizeDottedIdentifiersLastSegment(id: string): string {
  const segments = id
    .split(".")
    .map((s) => s.trim())
    .filter(Boolean);
  const last = segments.at(-1);
  if (!last) return id;
  const words = last
    .replaceAll("_", " ")
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return id;
  return words
    .map((w) =>
      w.length === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(),
    )
    .join(" ");
}

/**
 * Plain-language summaries for storefront UI; the monospace token stays in its own column.
 * Semantics align with https://atproto.com/specs/permission .
 */
function describeAtprotoScopeToken(token: string): string {
  const t = token.trim();
  if (!t) {
    return "No permission spelled out.";
  }

  if (t === "atproto") {
    return "Let the app know which Bluesky-linked account you're signing in as (basic sign-in).";
  }

  if (t.startsWith("transition:")) {
    if (t === "transition:generic") {
      return "Very broad compatibility access—posts, files, and preferences—similar to old “app passwords.” Not deleting your whole account.";
    }
    if (t === "transition:chat.bsky") {
      return "Access to Bluesky direct messages/chats.";
    }
    if (t === "transition:email") {
      return "Can read the email your Bluesky hosting provider exposes for your account (if any).";
    }
    const short = t.replace(/^transition:/u, "").replaceAll(".", " · ");
    return `Legacy-style extra access: ${short}.`;
  }

  const incl = parseIncludeScopeToken(t);
  if (incl) {
    const friendly = humanizeDottedIdentifiersLastSegment(incl.nsid);
    const checklist =
      friendly === incl.nsid ? incl.nsid : `${friendly} (${incl.nsid})`;
    const audience = incl.aud ? ` · aud ${incl.aud}` : "";
    return `Bundle ${checklist}${audience}`.trimEnd();
  }

  const {
    resource,
    positional,
    params: sp,
  } = splitAtprotoPermissionScopeParts(t);

  switch (resource) {
    case "blob": {
      const fromQuery = sp.getAll("accept");
      const types =
        positional === null ? fromQuery : [positional, ...fromQuery];
      return types.length > 0 ? `Upload · ${types.join(", ")}` : "Upload blobs";
    }
    case "repo": {
      const parsed = parseRepoScopeForStorefront(t);
      if (parsed === null) {
        return "Repo access · unspecified in summary";
      }

      const n = parsed.collectionsSorted.length;
      const hasActs =
        parsed.hasExplicitActions && parsed.explicitActionsSorted.length > 0;

      if (n === 0 && !hasActs) {
        return "Repo access · unspecified in summary";
      }

      if (!hasActs) {
        if (n === 1) return "";
        if (n > 1) return `${String(n)} collections · create · update · delete`;
        return "Repo access · unspecified in summary";
      }

      return parsed.explicitActionsSorted.join(" · ");
    }
    case "rpc": {
      const parsedRpc = parseRpcScopeForStorefront(t);
      if (parsedRpc === null) {
        return `Technical scope we didn’t summarize: ${token}`;
      }
      const { lxmsSorted, aud } = parsedRpc;
      if (lxmsSorted.length === 0) {
        if (aud === "*" || aud === null) {
          return "Backend RPC access—callable AT Protocol APIs on a delegated host when enumerated; this token doesn't list specific methods.";
        }
        const legible = humanizeRpcAudienceForScope(aud);
        return legible === aud
          ? `Backend RPC constrained to ${aud}; no specific methods listed in this token.`
          : `Backend RPC constrained to ${legible}; no methods listed in published client metadata for this OAuth scope.`;
      }
      if (lxmsSorted.length === 1) {
        return "AT Protocol RPC: the host may let this app invoke one documented API operation (listed below)—not unrestricted access to your data.";
      }
      return `AT Protocol RPC: the host may let this app invoke ${String(lxmsSorted.length)} documented API operations (listed below)—not unrestricted account access.`;
    }
    case "account": {
      const attr = (positional ?? sp.get("attr") ?? "").trim();
      const actionRaw = (sp.get("action") ?? "").trim().toLowerCase();

      const field =
        attr === "email"
          ? "your account email"
          : attr === "phone"
            ? "your phone number"
            : attr
              ? `the “${attr}” field`
              : "account fields";

      if (actionRaw === "read" || actionRaw === "") {
        if (attr === "email") {
          return "Read the email address on your account (as exposed by your host).";
        }
        return `Read-only access to ${field}.`;
      }
      if (actionRaw === "write" || actionRaw === "update") {
        if (attr === "email") return "Update your account email address.";
        if (attr === "phone") return "Update your phone number.";
        return attr
          ? `Update the “${attr}” account field.`
          : "Update account fields.";
      }
      if (actionRaw === "*") {
        if (attr === "email") {
          return "Full access to read and change your account email.";
        }
        if (attr === "phone") {
          return "Full access to read and change your phone number.";
        }
        return attr
          ? `Full read/write access to the “${attr}” account field.`
          : "Full access to account fields spelled out here.";
      }
      return `Account access (${actionRaw}) for ${field}.`;
    }
    case "identity": {
      const attr = positional ?? sp.get("attr");
      return attr ? `Reads identity · ${attr}` : "Reads identity-linked data.";
    }
    case "space": {
      const parsed = parseSpaceScopeToken(t);
      return parsed
        ? describeSpaceScope(parsed)
        : "Access to permissioned spaces.";
    }
    default: {
      return `Technical scope we didn’t summarize: ${token}`;
    }
  }
}

/** Last NSID segment `authBasic` -> path tail `auth/basic` (matches many repo `lexicons/` layouts). */
function splitCamelTailToPathPieces(segment: string): Array<string> {
  const spaced = segment
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .trim();
  const parts = spaced.toLowerCase().split(/\s+/).filter(Boolean);
  return parts.length > 0 ? parts : [segment.toLowerCase()];
}

/** `fyi.atstore.listing.detail` -> `fyi/atstore/listing/detail` */
function nsidToLexiconsPath(nsid: string): string | null {
  const segs = nsid
    .split(".")
    .map((s) => s.trim())
    .filter(Boolean);
  if (segs.length < 2) return null;
  const authority = segs.slice(0, -1).map((s) => s.toLowerCase());
  const lastSegment = segs.at(-1);
  if (!lastSegment) return null;
  const tail = splitCamelTailToPathPieces(lastSegment);
  return [...authority, ...tail].join("/");
}

/**
 * NSID naming often mirrors producer DNS in reverse (`fyi.atstore` hosted at `atstore.fyi`).
 * Best-effort; not guaranteed for every namespace.
 */
function nsidGuessOrigins(nsid: string): Array<string> {
  const dots = nsid.split(".").filter(Boolean);
  if (dots.length < 3) return [];
  const authority = dots.slice(0, -1);
  const host = authority.toReversed().join(".").toLowerCase();
  return [`https://${host}`];
}

export { parseIncludeScopeToken };

function extractIncludeNsidFromScopeToken(token: string): string | null {
  return parseIncludeScopeToken(token)?.nsid ?? null;
}

function safeCompactJson(input: unknown, maxLen = 220): string {
  try {
    const s = JSON.stringify(input);
    return s.length > maxLen ? `${s.slice(0, maxLen)}…` : s;
  } catch {
    return String(input);
  }
}

function extractPermissionMainDef(
  doc: JsonRecord,
): { title?: string; detail?: string; permissions: unknown } | undefined {
  const defs = doc.defs;
  if (
    !defs ||
    typeof defs !== "object" ||
    Array.isArray(defs) ||
    defs === null
  ) {
    return undefined;
  }
  const main = defs as Record<string, unknown>;
  const m = main.main;
  if (!m || typeof m !== "object" || Array.isArray(m)) return undefined;
  const mainRec = m as JsonRecord;
  if (mainRec.type !== "permission-set") return undefined;
  return {
    title: typeof mainRec.title === "string" ? mainRec.title : undefined,
    detail: typeof mainRec.detail === "string" ? mainRec.detail : undefined,
    permissions: mainRec.permissions ?? [],
  };
}

/** Lexicon fields may be arrays or comma-separated strings. */
function normalizedCommaSeparatedLexiconList(raw: unknown): Array<string> {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (Array.isArray(raw)) {
    return raw.flatMap((x) => normalizedCommaSeparatedLexiconList(x));
  }
  if (typeof raw === "string") {
    return raw
      .split(/\s*,\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return [String(raw)];
  }
  return [];
}

function linesForPermissionGrant(
  p: JsonRecord,
): Array<PermissionGrantStructuredLine> {
  if (p.type !== "permission") {
    return [PERMISSION_GRANT_UNRECOGNIZED_ENTRY_HEADING, safeCompactJson(p)];
  }

  switch (p.resource) {
    case "repo": {
      const colTokens = normalizedCommaSeparatedLexiconList(p.collection);
      const actTokens = normalizedCommaSeparatedLexiconList(p.action);
      const colItems = colTokens.length > 0 ? colTokens : null;
      const actItems = actTokens.length > 0 ? actTokens : null;

      const out: Array<PermissionGrantStructuredLine> = [
        PERMISSION_GRANT_POSTS_STORED_RECORDS_HEADING,
      ];

      if (colItems) {
        out.push({
          kind: "unorderedList",
          label: PERMISSION_GRANT_RECORDS_LIST_LABEL,
          items: colItems,
        });
      } else {
        out.push("Records — not narrowed here.");
      }

      if (actItems) {
        out.push({
          kind: "unorderedList",
          label: PERMISSION_GRANT_ALLOWED_VERBS_LIST_LABEL,
          items: actItems,
        });
      } else {
        out.push("Allowed verbs — not narrowed here.");
      }

      return out;
    }
    case "blob": {
      const acc = Array.isArray(p.accept)
        ? p.accept.map(String).join(", ")
        : "";
      const types =
        typeof p.mediaTypePattern === "string" ? p.mediaTypePattern : "";
      const hints = [
        acc && `accepted types ${acc}`,
        types && `type pattern ${types}`,
      ].filter(Boolean);
      return [
        PERMISSION_GRANT_FILE_UPLOADS_HEADING,
        hints.length > 0
          ? `${hints.join("; ")}.`
          : "Bundled rules not summarized line-by-line here.",
      ];
    }
    case "rpc": {
      const lxmParts = normalizedCommaSeparatedLexiconList(p.lxm);
      const aud = typeof p.aud === "string" ? p.aud.trim() : "";

      const out: Array<PermissionGrantStructuredLine> = [
        PERMISSION_GRANT_REMOTE_ACTIONS_HEADING,
        PERMISSION_GRANT_RPC_METHOD_EXPLAINER,
      ];

      if (lxmParts.length > 0) {
        out.push({
          kind: "unorderedList",
          label: PERMISSION_GRANT_BACKEND_CALLS_LIST_LABEL,
          items: lxmParts,
        });
      }

      if (aud === "*") {
        out.push("Service audience: any delegated host (not narrowed).");
      } else if (aud.length > 0) {
        const legible = humanizeRpcAudienceForScope(aud);
        out.push(
          legible === aud ? `Service audience: ${aud}` : `Service: ${legible}`,
        );
      }

      if (lxmParts.length === 0 && aud.length === 0) {
        out.push("Details not spelled out here.");
      }

      return out;
    }
    case "account": {
      const attr = typeof p.attr === "string" ? p.attr : "account fields";
      const action =
        typeof p.action === "string" ? p.action : "read or manage as listed";
      return [PERMISSION_GRANT_ACCOUNT_RELATED_HEADING, `${attr}: ${action}.`];
    }
    case "identity": {
      const raw =
        typeof p.attr === "string" ? p.attr.trim() : "profile-related";
      const detail = raw.endsWith(".") ? raw : `${raw}.`;
      return [PERMISSION_GRANT_IDENTITY_HEADING, detail];
    }
    case "space": {
      const space = parseSpacePermissionSetEntry(p);
      if (!space) {
        return [
          PERMISSION_GRANT_SPACES_HEADING,
          "Details not spelled out here.",
        ];
      }
      const out: Array<PermissionGrantStructuredLine> = [
        PERMISSION_GRANT_SPACES_HEADING,
        `${describeSpaceType(space.spaceType)} · ${describeSpaceAuthority(space.authority)}.`,
      ];
      if (space.collections.length > 0) {
        out.push({
          kind: "unorderedList",
          label: PERMISSION_GRANT_SPACE_RECORDS_LIST_LABEL,
          items: space.collections,
        });
      }
      if (space.actions.length > 0) {
        out.push({
          kind: "unorderedList",
          label: PERMISSION_GRANT_ALLOWED_VERBS_LIST_LABEL,
          items: space.actions,
        });
      }
      if (space.manage.length > 0) {
        out.push({
          kind: "unorderedList",
          label: PERMISSION_GRANT_SPACE_MANAGE_LIST_LABEL,
          items: space.manage,
        });
      }
      return out;
    }
    default: {
      return [
        PERMISSION_GRANT_OTHER_TECHNICAL_HEADING,
        `resource: ${String(p.resource)}.`,
      ];
    }
  }
}

async function tryReadLexiconPermissionSetJson(
  nsid: string,
): Promise<JsonRecord | null> {
  const rel = nsidToLexiconsPath(nsid);
  if (!rel) return null;
  const abs = resolve(process.cwd(), "lexicons", `${rel}.json`);
  try {
    await access(abs, constants.R_OK);
    const text = await readFile(abs, "utf8");
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return null;
    const rec = parsed as JsonRecord;
    if (typeof rec.id !== "string" || rec.id !== nsid) return null;
    return rec;
  } catch {
    return null;
  }
}

export type PermissionLexiconLookup =
  | {
      resolved: true;
      nsid: string;
      sourceKind: "remote" | "workspace";
      sourceUrl: string;
      title?: string;
      detail?: string;
      structuredLines: Array<PermissionGrantStructuredLine>;
      /** `resource: "space"` entries in the bundle (absent on probes before Spaces support). */
      spaceGrants?: Array<ParsedSpaceScope>;
    }
  | {
      resolved: false;
      nsid: string;
      attemptedRemoteUrls: Array<string>;
      reason: string;
    };

/** One Summary row plus optional inlined `include` bundle resolution. */
export type SummaryScopeHumanRow =
  | { token: string; description: string }
  | {
      token: string;
      description: string;
      includePermissionSet: Extract<
        PermissionLexiconLookup,
        { resolved: true }
      >;
    }
  | {
      token: string;
      description: string;
      includePermissionSetUnresolved: Extract<
        PermissionLexiconLookup,
        { resolved: false }
      >;
    };

/** Result of probing one listing URL (`external_url`). Safe to stringify for `report_json`. */
export type OAuthAuthProbeReport = {
  inputUrl: string;
  notes: Array<string>;
  wwwAuthenticateHints: Array<string>;
  protectedResource: {
    attempted: Array<AttemptResult<JsonRecord>>;
    mergedScopes: Array<string>;
    authorizationServers: Array<string>;
    raw?: JsonRecord;
  };
  authorizationServersDetail: Array<{
    issuerInput: string;
    metadataUrl: string;
    result: AttemptResult<JsonRecord>;
    scopes_supported?: Array<string>;
  }>;
  clientMetadata: Array<{
    url: string;
    result: AttemptResult<JsonRecord>;
    scope_field?: string;
  }>;
  summary: {
    oauthScopesDistinct: Array<string>;
    /** Persisted since listing OAuth probes v2; absent on legacy `report_json`. */
    oauthClientScopesDistinct?: Array<string>;
    transitionalScopesPresent: Array<string>;
    publishesAtprotoAs: boolean | null;
    /** Full `scope` line from client metadata, if any (space-separated tokens). */
    clientScopeRawLine: string | null;
    /** Whether the full line matches draft OAuth 2.1 `scope` syntax (`@atcute/oauth-types`). */
    clientScopeSyntaxOk: boolean | null;
    /** Per-token descriptions for UI / listings; `include` pulls permission-set lexicon when available. */
    scopeHumanReadable: Array<SummaryScopeHumanRow>;
  };
  /** Tried listing origin AS metadata when Protected Resource Metadata had no authorization_servers. */
  authorizationServerOriginFallback?: AttemptResult<JsonRecord>;
};

async function resolveIncludedPermissionLexicon(
  nsid: string,
  listingOrigin: string,
  lookupCache: Map<string, PermissionLexiconLookup>,
): Promise<PermissionLexiconLookup> {
  const memo = lookupCache.get(nsid);
  if (memo) return memo;

  const rel = nsidToLexiconsPath(nsid);
  if (!rel) {
    const out: PermissionLexiconLookup = {
      resolved: false,
      nsid,
      attemptedRemoteUrls: [],
      reason:
        "The permission bundle reference looks malformed or incomplete, so we couldn’t look it up.",
    };
    lookupCache.set(nsid, out);
    return out;
  }

  const attemptedRemoteUrls: Array<string> = [];

  const localDoc = await tryReadLexiconPermissionSetJson(nsid);
  let doc = localDoc;

  let sourceKind: "remote" | "workspace" | null = localDoc ? "workspace" : null;
  let sourceUrl = localDoc
    ? resolve(process.cwd(), "lexicons", `${rel}.json`)
    : "";

  if (!doc) {
    const fromRegistry = await fetchPermissionSetViaLexiconRegistry(
      nsid,
      attemptedRemoteUrls,
    );
    if (fromRegistry) {
      doc = fromRegistry.lexiconDoc;
      sourceKind = "remote";
      sourceUrl = fromRegistry.sourceUri;
    }
  }

  if (!doc) {
    const originOrder = [
      ...new Set([listingOrigin, ...nsidGuessOrigins(nsid)]),
    ];
    outer: for (const o of originOrder) {
      let parsedOrigin: URL;
      try {
        parsedOrigin = new URL(o);
      } catch {
        continue;
      }
      const fetchUrl = `${parsedOrigin.origin}/lexicons/${rel}.json`;
      attemptedRemoteUrls.push(fetchUrl);
      const res = await fetchJson(fetchUrl);
      if (!res.ok) continue;
      const idField = res.data.id;
      if (typeof idField !== "string" || idField !== nsid) continue;
      doc = res.data;
      sourceKind = "remote";
      sourceUrl = res.url;
      break outer;
    }
  }

  if (!doc || !sourceKind) {
    const out: PermissionLexiconLookup = {
      resolved: false,
      nsid,
      attemptedRemoteUrls,
      reason:
        "We couldn’t fetch the expanded permission checklist (missing URL, unreachable host, or hidden file). Locally we also check your project’s lexicons folder when applicable.",
    };
    lookupCache.set(nsid, out);
    return out;
  }

  const bundleMain = extractPermissionMainDef(doc);
  if (!bundleMain) {
    const out: PermissionLexiconLookup = {
      resolved: false,
      nsid,
      attemptedRemoteUrls,
      reason:
        "The file we fetched isn’t laid out like a permission checklist we can summarize.",
    };
    lookupCache.set(nsid, out);
    return out;
  }

  const perms = bundleMain.permissions;
  const structuredLines = Array.isArray(perms)
    ? perms.flatMap((row, permIndex) => {
        const chunk =
          row && typeof row === "object" && !Array.isArray(row)
            ? linesForPermissionGrant(row as JsonRecord)
            : [safeCompactJson(row)];
        if (chunk.length === 0) return chunk;
        const gap =
          permIndex > 0
            ? ([
                { kind: "sectionGap" as const },
              ] satisfies Array<PermissionGrantStructuredLine>)
            : [];
        return [...gap, ...chunk];
      })
    : [
        "The permission checklist inside the bundle isn’t laid out how we expected.",
      ];

  const out: PermissionLexiconLookup = {
    resolved: true,
    nsid,
    sourceKind,
    sourceUrl,
    title: bundleMain.title,
    detail: bundleMain.detail,
    structuredLines,
    spaceGrants: Array.isArray(perms)
      ? perms.flatMap((row) =>
          row && typeof row === "object" && !Array.isArray(row)
            ? (parseSpacePermissionSetEntry(row as JsonRecord) ?? [])
            : [],
        )
      : [],
  };
  lookupCache.set(nsid, out);
  return out;
}

async function buildScopeHumanReadableRows(
  tokens: ReadonlyArray<string>,
  listingOrigin: string,
  lookupCache: Map<string, PermissionLexiconLookup>,
): Promise<Array<SummaryScopeHumanRow>> {
  return Promise.all(
    tokens.map(async (token): Promise<SummaryScopeHumanRow> => {
      const description = describeAtprotoScopeToken(token);
      const includeNsid = extractIncludeNsidFromScopeToken(token);
      if (!includeNsid) {
        return { token, description };
      }

      const pr = await resolveIncludedPermissionLexicon(
        includeNsid,
        listingOrigin,
        lookupCache,
      );
      if (pr.resolved) {
        return {
          token,
          description,
          includePermissionSet: pr,
        };
      }

      return {
        token,
        description,
        includePermissionSetUnresolved: pr,
      };
    }),
  );
}

async function probeAuthorizationServer(
  originOrIssuer: string,
): Promise<AttemptResult<JsonRecord>> {
  return fetchJson(authorizationServerMetadataUrl(originOrIssuer));
}

async function ingestOAuthClientMetadataAttemptsForOrigin(
  originHref: string,
  clientAttempts: OAuthAuthProbeReport["clientMetadata"],
): Promise<void> {
  for (const u of clientMetadataCandidates(originHref)) {
    const result = await fetchJson(u);
    let scope_field: string | undefined;
    if (result.ok) {
      const s = result.data.scope;
      if (typeof s === "string") scope_field = normalizeScopeWhitespace(s);
      const cid = result.data.client_id;
      if (!scope_field && typeof cid === "string") {
        const fromQ = extractScopeHintsFromQuery(cid);
        if (fromQ) scope_field = normalizeScopeWhitespace(fromQ);
      }
    }
    if (result.ok || result.status !== 404) {
      clientAttempts.push({ url: u, result, scope_field });
    }
    if (result.ok) return;
  }
}

/** When the probe input is a concrete path (e.g. discovery `client_metadata_url`), fetch it before well-known candidates on the origin. */
async function ingestOAuthClientMetadataAttemptsForExplicitInputPath(
  listingUrl: URL,
  href: string,
  clientAttempts: OAuthAuthProbeReport["clientMetadata"],
): Promise<void> {
  const path = listingUrl.pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return;

  const result = await fetchJson(href);
  let scope_field: string | undefined;
  if (result.ok) {
    const s = result.data.scope;
    if (typeof s === "string") scope_field = normalizeScopeWhitespace(s);
    const cid = result.data.client_id;
    if (!scope_field && typeof cid === "string") {
      const fromQ = extractScopeHintsFromQuery(cid);
      if (fromQ) scope_field = normalizeScopeWhitespace(fromQ);
    }
  }
  if (result.ok || result.status !== 404) {
    clientAttempts.push({ url: href, result, scope_field });
  }
}

export async function probeOAuthListingAuth(
  rawHref: string,
): Promise<OAuthAuthProbeReport> {
  let listingUrl: URL;
  try {
    listingUrl = new URL(normalizeOAuthProbeHref(rawHref));
  } catch {
    throw new Error(`Invalid listing URL: ${rawHref}`);
  }

  const href = listingUrl.href.replace(/#$/, "");

  const notes: Array<string> = [
    "Transitional scopes (e.g. `transition:generic`) mirror legacy app-password-style access; " +
      "see Authorization Scopes in https://atproto.com/specs/oauth",
  ];

  const wwwHints = await peekWwwAuthenticateForResourceListing(
    listingUrl.origin + "/",
  );

  const prAttempts: Array<AttemptResult<JsonRecord>> = [];

  const prUrls = new Set([
    ...protectedResourceMetadataUrlCandidates(href),
    ...wwwHints,
  ]);

  for (const u of prUrls) {
    prAttempts.push(await fetchJson(u));
  }

  const firstPr = prAttempts.find((x) => x.ok);
  let authServersFromPr: Array<string> = [];
  let prScopes: Array<string> = [];

  if (firstPr?.ok) {
    authServersFromPr = pickAuthorizationServers(firstPr.data) ?? [];
    prScopes =
      pickStringArray(firstPr.data, ["scopes_supported", "scopesSupported"]) ??
      ([] as Array<string>);
  }

  const asDetails: OAuthAuthProbeReport["authorizationServersDetail"] = [];
  const seenIssuer = new Set<string>();

  for (const issuer of authServersFromPr) {
    const key = issuer.replace(/\/+$/, "").toLowerCase();
    if (seenIssuer.has(key)) continue;
    seenIssuer.add(key);
    const metadata = await probeAuthorizationServer(issuer);
    const scopes = metadata.ok
      ? pickStringArray(metadata.data, ["scopes_supported", "scopesSupported"])
      : undefined;

    asDetails.push({
      issuerInput: issuer,
      metadataUrl: authorizationServerMetadataUrl(issuer),
      result: metadata,
      scopes_supported: scopes,
    });
  }

  let authorizationServerOriginFallback: AttemptResult<JsonRecord> | undefined;

  if (authServersFromPr.length === 0) {
    authorizationServerOriginFallback = await probeAuthorizationServer(
      listingUrl.origin,
    );
    if (authorizationServerOriginFallback.ok) {
      const scopes =
        pickStringArray(authorizationServerOriginFallback.data, [
          "scopes_supported",
          "scopesSupported",
        ]) ?? ([] as Array<string>);
      asDetails.push({
        issuerInput: listingUrl.origin,
        metadataUrl: authorizationServerMetadataUrl(listingUrl.origin),
        result: authorizationServerOriginFallback,
        scopes_supported: scopes,
      });
    }
  }

  const clientAttempts: OAuthAuthProbeReport["clientMetadata"] = [];

  await ingestOAuthClientMetadataAttemptsForExplicitInputPath(
    listingUrl,
    href,
    clientAttempts,
  );

  if (!clientAttempts.some((c) => c.result.ok)) {
    await ingestOAuthClientMetadataAttemptsForOrigin(
      listingUrl.origin + "/",
      clientAttempts,
    );
  }

  const storefrontHadReachableOAuthClientMetadata = clientAttempts.some(
    (c) => c.result.ok,
  );

  const alternateApiOrigin = storefrontHadReachableOAuthClientMetadata
    ? null
    : tryAlternateApiHostnameOriginForOAuthProbe(listingUrl);

  if (alternateApiOrigin !== null) {
    notes.push(
      "No reachable OAuth client metadata documents on `" +
        listingUrl.origin +
        "`; probing `" +
        alternateApiOrigin +
        "` — many ATProto integrations publish OAuth client metadata only on their `api.` host while the storefront link targets marketing HTTPS.",
    );

    await ingestOAuthClientMetadataAttemptsForOrigin(
      alternateApiOrigin,
      clientAttempts,
    );

    const altAuthorizationServerMetaUrl =
      authorizationServerMetadataUrl(alternateApiOrigin);

    const asAlt = await probeAuthorizationServer(alternateApiOrigin);

    if (asAlt.ok) {
      const altScopesSupported =
        pickStringArray(asAlt.data, ["scopes_supported", "scopesSupported"]) ??
        ([] as Array<string>);

      const duplicateAuthorizationServerRow = asDetails.some(
        (row) =>
          row.metadataUrl.replace(/\/+$/, "").toLowerCase() ===
          altAuthorizationServerMetaUrl.replace(/\/+$/, "").toLowerCase(),
      );

      if (!duplicateAuthorizationServerRow) {
        asDetails.push({
          issuerInput: alternateApiOrigin,
          metadataUrl: altAuthorizationServerMetaUrl,
          result: asAlt,
          scopes_supported: altScopesSupported,
        });
      }
    }
  }

  const oauthScopesDistinct = new Set<string>();
  const oauthClientScopesDistinct = new Set<string>();

  for (const s of prScopes) oauthScopesDistinct.add(s);
  for (const row of asDetails) {
    for (const s of row.scopes_supported ?? []) oauthScopesDistinct.add(s);
  }

  for (const c of clientAttempts) {
    const hint =
      c.scope_field ??
      (c.result.ok && typeof c.result.data.scope === "string"
        ? normalizeScopeWhitespace(c.result.data.scope)
        : undefined) ??
      (c.result.ok && typeof c.result.data.client_id === "string"
        ? extractScopeHintsFromQuery(c.result.data.client_id)
        : undefined);

    if (!hint) continue;
    for (const token of scopeStringToTokens(hint)) {
      oauthScopesDistinct.add(token);
      oauthClientScopesDistinct.add(token);
    }
  }

  let clientScopeRawLine: string | null = null;
  for (const c of clientAttempts) {
    if (c.result.ok && typeof c.result.data.scope === "string") {
      clientScopeRawLine = normalizeScopeWhitespace(c.result.data.scope);
      break;
    }
  }
  const clientScopeSyntaxOk =
    clientScopeRawLine === null ? null : isOAuthScope(clientScopeRawLine);

  const lexiconLookupCache = new Map<string, PermissionLexiconLookup>();
  const scopeHumanReadable = await buildScopeHumanReadableRows(
    [...oauthScopesDistinct].toSorted(),
    listingUrl.origin,
    lexiconLookupCache,
  );

  if (
    scopeHumanReadable.some(
      (r) =>
        "includePermissionSet" in r &&
        r.includePermissionSet.sourceKind === "workspace",
    )
  ) {
    notes.push(
      "Included permission-set lexicons were read from ./lexicons/ under the cwd (authoritative when you're developing this repo; production apps should serve equivalent JSON publicly). See https://atproto.com/guides/permission-sets",
    );
  }

  const hadAuthorizationServerScopes = asDetails.some(
    (r) => r.result.ok && (r.scopes_supported?.length ?? 0) > 0,
  );
  const hadClientScopeHint = clientAttempts.some(
    (c) =>
      Boolean(c.scope_field) ||
      (c.result.ok && typeof c.result.data.scope === "string"),
  );

  if (oauthScopesDistinct.size === 0) {
    notes.push(
      "No OAuth scopes discovered. Storefront URLs are often marketing sites; try the account PDS " +
        "hostname from the user's DID document `service` endpoint, or a documented API base URL.",
    );
  } else {
    if (!firstPr?.ok) {
      notes.push(
        "Protected Resource Metadata (RFC 9728) was not found for this URL; scopes below combine " +
          "Authorization Server metadata (RFC 8414) and/or OAuth client metadata when present.",
      );
    }
    if (hadClientScopeHint && !hadAuthorizationServerScopes) {
      notes.push(
        "Scopes shown include values from the app's public client metadata — what the client may " +
          "request — not necessarily the full `scopes_supported` list of an Authorization Server.",
      );
    }
  }
  const transitional = [...oauthScopesDistinct].filter((s) =>
    s.startsWith("transition:"),
  );
  let publishesAtprotoAs: boolean | null = null;
  const asScopeRows = asDetails.filter(
    (r) => r.result.ok && r.scopes_supported,
  );
  if (asScopeRows.some((r) => r.scopes_supported?.includes("atproto"))) {
    publishesAtprotoAs = true;
  } else if (asScopeRows.length > 0) {
    publishesAtprotoAs = false;
  } else if (oauthScopesDistinct.has("atproto")) {
    publishesAtprotoAs = true;
  }

  const report: OAuthAuthProbeReport = {
    inputUrl: href,
    notes,
    wwwAuthenticateHints: wwwHints,
    protectedResource: {
      attempted: prAttempts,
      mergedScopes: [...prScopes],
      authorizationServers: [...authServersFromPr],
      raw: firstPr?.ok ? firstPr.data : undefined,
    },
    authorizationServersDetail: asDetails,
    clientMetadata: clientAttempts,
    summary: {
      oauthScopesDistinct: [...oauthScopesDistinct].toSorted(),
      oauthClientScopesDistinct: [...oauthClientScopesDistinct].toSorted(),
      transitionalScopesPresent: transitional.toSorted(),
      publishesAtprotoAs,
      clientScopeRawLine,
      clientScopeSyntaxOk,
      scopeHumanReadable,
    },
    authorizationServerOriginFallback,
  };

  return report;
}
