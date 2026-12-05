/**
 * ATProto Spaces (permissioned data, proposals/0016-permissioned-data) as they show up in a
 * listing's OAuth scopes:
 *
 * - a direct scope token: `space:<spaceType>[?authority=…][&skey=…][&collection=…][&action=…][&manage=…]`
 * - an `include:` permission set whose `permissions` contain `{ "resource": "space", … }`
 *
 * Client-safe (no Node imports) so the browse filter, home page, and probe can share it.
 */

import { atprotoPermissionScopeResource } from "./oauth-scope-include-parse";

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
  const actions =
    scope.actions.length > 0
      ? scope.actions.map((a) => (a === "read_self" ? "read own" : a))
      : ["read", "create", "update", "delete"];
  const manage =
    scope.manage.length > 0 ? ` · manage ${scope.manage.join(", ")}` : "";
  return `Permissioned space · ${describeSpaceType(scope.spaceType)} · ${describeSpaceAuthority(scope.authority)} · ${actions.join(", ")}${manage}`;
}
