/**
 * ATProto Spaces (permissioned data, proposals/0016-permissioned-data) as they show up in a
 * listing's OAuth scopes:
 *
 * - a direct scope token: `space:<spaceType>[?authority=…][&skey=…][&collection=…][&action=…][&manage=…]`
 * - an `include:` permission set whose `permissions` contain `{ "resource": "space", … }`
 *
 * Client-safe (no Node imports) so the browse filter, home page, and probe can share it.
 */

import type { SummaryScopeHumanRow } from "./oauth-listing-auth-probe";

import { PERMISSION_GRANT_SPACES_HEADING } from "./oauth-permission-grant-ui";
import {
  atprotoPermissionScopeResource,
  parseIncludeScopeToken,
} from "./oauth-scope-include-parse";

export const SPACE_SCOPE_RESOURCE = "space" as const;

export interface ParsedSpaceScope {
  /** Space type NSID, or `*` for every type. */
  spaceType: string;
  /** Space owner: `self` (default), `*`, or a DID. */
  authority: string;
  /** Record collections (empty = the type's declared collections). */
  collections: Array<string>;
  /** Record actions (empty = read/create/update/delete). */
  actions: Array<string>;
  /** Operations on the spaces themselves (`create` / `update` / `delete`). */
  manage: Array<string>;
}

/** True for `space:…` OAuth scope tokens. */
export function isSpaceScopeToken(token: string): boolean {
  return atprotoPermissionScopeResource(token) === SPACE_SCOPE_RESOURCE;
}

function distinct(values: Iterable<string>): Array<string> {
  return [...new Set([...values].map((v) => v.trim()).filter(Boolean))];
}

/** Values from a scope query param or a permission-set field (string, list, or comma list). */
function listValues(raw: unknown): Array<string> {
  if (Array.isArray(raw)) return distinct(raw.flatMap((v) => listValues(v)));
  if (typeof raw === "string") return distinct(raw.split(","));
  return [];
}

export function parseSpaceScopeToken(token: string): ParsedSpaceScope | null {
  if (!isSpaceScopeToken(token)) return null;
  const trimmed = token.trim();
  const qIdx = trimmed.indexOf("?");
  const beforeParams = qIdx === -1 ? trimmed : trimmed.slice(0, qIdx);
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(qIdx === -1 ? "" : trimmed.slice(qIdx + 1));
  } catch {
    params = new URLSearchParams();
  }
  const colonIdx = beforeParams.indexOf(":");
  const spaceType =
    (colonIdx === -1 ? "" : beforeParams.slice(colonIdx + 1).trim()) ||
    params.get("spaceType")?.trim() ||
    "";
  if (!spaceType) return null;

  return {
    spaceType,
    authority: params.get("authority")?.trim() || "self",
    collections: listValues(params.getAll("collection")),
    actions: listValues(params.getAll("action")),
    manage: listValues(params.getAll("manage")),
  };
}

/** A `{ type: "permission", resource: "space", … }` entry from a permission-set lexicon. */
export function parseSpacePermissionSetEntry(
  entry: Record<string, unknown>,
): ParsedSpaceScope | null {
  if (entry.resource !== SPACE_SCOPE_RESOURCE) return null;
  const spaceType =
    typeof entry.spaceType === "string" ? entry.spaceType.trim() : "";
  return {
    spaceType: spaceType || "*",
    authority:
      typeof entry.authority === "string" && entry.authority.trim()
        ? entry.authority.trim()
        : "self",
    collections: listValues(entry.collection),
    actions: listValues(entry.action),
    manage: listValues(entry.manage),
  };
}

/** `com.atmoboards.forum` → `com.atmoboards.forum`; `*` → `any kind of space`. */
export function describeSpaceType(spaceType: string): string {
  return spaceType === "*" ? "any kind of space" : spaceType;
}

/** Whose spaces the grant covers, in plain language. */
export function describeSpaceAuthority(authority: string): string {
  if (authority === "self") return "spaces you own";
  if (authority === "*") return "spaces you belong to";
  return `spaces owned by ${authority}`;
}

/** One-line storefront summary for a `space:` token. */
export function describeSpaceScope(scope: ParsedSpaceScope): string {
  return `Permissioned space · ${describeSpaceType(scope.spaceType)} · ${describeSpaceAuthority(scope.authority)} · ${describeSpaceGrantAccess(scope)}`;
}

/** A space grant plus the `include:` permission set it came from (null = direct `space:` token). */
export interface ListingSpaceGrant extends ParsedSpaceScope {
  viaPermissionSet: string | null;
}

export interface ListingSpacesSummary {
  /** Concrete space types first, then `*` grants. */
  grants: Array<ListingSpaceGrant>;
  /** Permission sets that use spaces but were probed before we recorded which ones. */
  unspecifiedPermissionSets: Array<string>;
}

/** Bundle lines written before `spaceGrants` existed: our heading, or the generic fallback. */
const LEGACY_SPACE_BUNDLE_LINES: ReadonlySet<string> = new Set([
  PERMISSION_GRANT_SPACES_HEADING,
  "resource: space.",
]);

function clientScopeTokens(probe: {
  oauthClientScopesDistinct: ReadonlyArray<string>;
  clientScopeRawLine: string | null;
}): Array<string> {
  if (probe.oauthClientScopesDistinct.length > 0) {
    return [...probe.oauthClientScopesDistinct];
  }
  return (probe.clientScopeRawLine ?? "")
    .replaceAll("\u00A0", " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * How a listing's OAuth client uses ATProto Spaces, or null when it doesn't. Mirrors
 * `sqlProbeRequestsSpaces` (server): direct tokens come only from the app's own client
 * metadata — never the authorization server's `scopes_supported`.
 */
export function summarizeListingSpaces(probe: {
  oauthClientScopesDistinct: ReadonlyArray<string>;
  clientScopeRawLine: string | null;
  scopeHumanReadable: ReadonlyArray<SummaryScopeHumanRow>;
}): ListingSpacesSummary | null {
  const grants: Array<ListingSpaceGrant> = [];
  for (const token of clientScopeTokens(probe)) {
    const parsed = parseSpaceScopeToken(token);
    if (parsed) grants.push({ ...parsed, viaPermissionSet: null });
  }

  const unspecified = new Set<string>();
  for (const row of probe.scopeHumanReadable) {
    if (!("includePermissionSet" in row)) continue;
    const set = row.includePermissionSet;
    const nsid = parseIncludeScopeToken(row.token)?.nsid ?? set.nsid;
    if (set.spaceGrants) {
      for (const grant of set.spaceGrants) {
        grants.push({ ...grant, viaPermissionSet: nsid });
      }
    } else if (
      set.structuredLines.some(
        (line) =>
          typeof line === "string" && LEGACY_SPACE_BUNDLE_LINES.has(line),
      )
    ) {
      unspecified.add(nsid);
    }
  }

  if (grants.length === 0 && unspecified.size === 0) return null;

  const seen = new Set<string>();
  const unique = grants.filter((grant) => {
    const key = JSON.stringify(grant);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    grants: unique.toSorted(
      (a, b) =>
        Number(a.spaceType === "*") - Number(b.spaceType === "*") ||
        a.spaceType.localeCompare(b.spaceType),
    ),
    unspecifiedPermissionSets: [...unspecified].toSorted(),
  };
}

/** `read`, `create`… for display; empty `actions` means all four. */
export function describeSpaceGrantAccess(grant: ParsedSpaceScope): string {
  const actions =
    grant.actions.length > 0
      ? grant.actions.map((a) => (a === "read_self" ? "read own" : a))
      : ["read", "create", "update", "delete"];
  const manage =
    grant.manage.length > 0 ? ` · manage ${grant.manage.join(", ")}` : "";
  return `${actions.join(", ")}${manage}`;
}
