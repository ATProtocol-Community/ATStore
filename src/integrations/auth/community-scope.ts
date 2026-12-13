import { communityAppRecordsEnabled } from "#/lib/atproto/community-listing-records";
import { COMMUNITY_APP_NSID } from "#/lib/atproto/nsids";

import { scope } from "./scope";

/**
 * Lets an app's owner publish their listing as Lexicon Community records. Only requested from
 * accounts that own listings (see `auth.authorize`). Permission sets can only cover their own NSID
 * authority, hence separate repo scopes.
 */
export const COMMUNITY_APP_SCOPES = [
  `repo:${COMMUNITY_APP_NSID.entry}`,
  `repo:${COMMUNITY_APP_NSID.profile}`,
];

/** Client metadata must declare every scope we may ever request. */
export function clientMetadataScope(): Array<string> {
  return communityAppRecordsEnabled()
    ? [...scope, ...COMMUNITY_APP_SCOPES]
    : scope;
}

/** A declared scope string without the community scopes, for everyone who doesn't need them. */
export function withoutCommunityScopes(declared: string): string {
  return declared
    .split(" ")
    .filter((token) => !COMMUNITY_APP_SCOPES.includes(token))
    .join(" ");
}

/** Whether a granted scope string allows every kind of write to `collection`. */
export function scopeAllowsRepoWrites(
  granted: string,
  collection: string,
): boolean {
  const actions = new Set<string>();
  for (const token of granted.split(" ")) {
    if (token === "transition:generic") return true;
    const match = /^repo(?::([^?]+))?(?:\?(.*))?$/.exec(token);
    if (!match) continue;
    const params = new URLSearchParams(match[2] ?? "");
    const collections = new Set([
      ...(match[1] ? [match[1]] : []),
      ...params.getAll("collection"),
    ]);
    if (!collections.has(collection) && !collections.has("*")) {
      continue;
    }
    const allowed = params.getAll("action");
    for (const action of allowed.length > 0
      ? allowed
      : ["create", "update", "delete"]) {
      actions.add(action);
    }
  }
  return ["create", "update", "delete"].every((action) => actions.has(action));
}

type SessionWithTokenInfo = {
  getTokenInfo: (refresh?: boolean) => Promise<{ scope: string }>;
};

/** Whether this OAuth session may write community records (and the feature is on). */
export async function sessionAllowsCommunityRecords(
  oauthSession: unknown,
): Promise<boolean> {
  if (!communityAppRecordsEnabled()) return false;
  try {
    const { scope: granted } = await (
      oauthSession as SessionWithTokenInfo
    ).getTokenInfo(false);
    return Object.values(COMMUNITY_APP_NSID).every((collection) =>
      scopeAllowsRepoWrites(granted, collection),
    );
  } catch (error) {
    console.warn(
      "[community-records] could not read the session scope:",
      error,
    );
    return false;
  }
}

/** Pages an account goes to in order to publish a listing it may not own yet. */
export function isListingOwnerPath(redirectTarget: string): boolean {
  const path = redirectTarget.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0];
  return (
    /^\/(products\/(create|manage)|product\/claim)\/?$/.test(path ?? "") ||
    /^\/products\/[^/]+\/edit\/?$/.test(path ?? "")
  );
}
