import type { ActorIdentifier } from "@atcute/lexicons";
import type { SignInStart } from "#/utils/saved-handles";

import { isDid } from "@atcute/lexicons/syntax";
import { OAuthResolverError } from "@atcute/oauth-node-client";
import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { atprotoOAuth } from "#/integrations/auth/atproto";
import {
  isListingOwnerPath,
  withoutCommunityScopes,
} from "#/integrations/auth/community-scope";
import { communityAppRecordsEnabled } from "#/lib/atproto/community-listing-records";
import { resolveBlueskyHandleToDid } from "#/lib/bluesky-public-profile";
import { sanitizeAuthRedirectTarget } from "#/utils/auth-redirect";
import { getSavedHandles } from "#/utils/saved-handles";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

const authorizeInputSchema = z.object({
  handle: z.string().min(1, "Handle is required"),
  redirect: z.string().optional(),
});

/**
 * Whether to ask this account to let us publish community app records: it owns or can claim a
 * listing, or is on its way to make one. Everyone else keeps the shorter consent screen. A failed
 * lookup just leaves the permission out — they can still grant it from Manage listings.
 */
async function shouldRequestCommunityScopes(
  identifier: string,
  redirectTarget: string,
): Promise<boolean> {
  if (!communityAppRecordsEnabled()) return false;
  try {
    const did = isDid(identifier)
      ? identifier
      : await resolveBlueskyHandleToDid(identifier);
    if (!did) return isListingOwnerPath(redirectTarget);
    // The store's listings are published by `listing:community-sync`, never by signing in.
    const { isStoreAccount } =
      await import("#/lib/atproto/community-owner-conversion");
    if (await isStoreAccount(did)) return false;
    if (isListingOwnerPath(redirectTarget)) return true;
    const [{ db }, schema, { countEligibleProductClaimsForDid }] =
      await Promise.all([
        import("#/db/index.server"),
        import("#/db/schema"),
        import("#/lib/product-claim-eligibility"),
      ]);
    const [owned] = await db
      .select({ id: schema.storeListings.id })
      .from(schema.storeListings)
      .where(
        and(
          eq(schema.storeListings.repoDid, did),
          isNull(schema.storeListings.communityRemovedAt),
          // Apps listed from their own community record need nothing from us.
          sql`coalesce(${schema.storeListings.atUri}, '') NOT LIKE '%/community.lexicon.app.%'`,
        ),
      )
      .limit(1);
    return (
      Boolean(owned) || (await countEligibleProductClaimsForDid(db, did)) > 0
    );
  } catch (error) {
    console.warn("Could not check whether to request community scopes:", error);
    return false;
  }
}

/**
 * Starts a sign-in. Failures come back as a value rather than a throw: the login page starts one
 * for every saved account, and one that no longer works must not take the whole page down.
 */
const authorize = createServerFn({ method: "GET" })
  .inputValidator(authorizeInputSchema)
  .handler(async ({ data }): Promise<SignInStart> => {
    const request = getRequest();
    const handle = data.handle.replace(/^@/, "").trim() as ActorIdentifier;
    const redirectTarget = sanitizeAuthRedirectTarget(
      data.redirect,
      request.url,
    );

    const declaredScope = atprotoOAuth.metadata.scope;
    const withCommunity = await shouldRequestCommunityScopes(
      handle,
      redirectTarget,
    );

    try {
      const { url } = await atprotoOAuth.authorize({
        target: {
          type: "account",
          identifier: handle,
        },
        ...(declaredScope && !withCommunity
          ? { scope: withoutCommunityScopes(declaredScope) }
          : {}),
        state: {
          redirect: redirectTarget,
          handle,
        },
      });

      return { authorizationUrl: url.toString() };
    } catch (error) {
      console.warn("Could not start sign-in:", error);
      const unresolved =
        error instanceof OAuthResolverError &&
        error.message.startsWith("failed to resolve identity");
      return { error: unresolved ? "handle_unresolved" : "oauth_failed" };
    }
  });

const singupInputSchema = z.object({
  redirect: z.string().optional(),
});

const singup = createServerFn({ method: "GET" })
  .inputValidator(singupInputSchema)
  .handler(async ({ data }) => {
    const request = getRequest();
    const redirectTarget = sanitizeAuthRedirectTarget(
      data.redirect,
      request.url,
    );

    const { url } = await atprotoOAuth.authorize({
      prompt: "create",
      ...(atprotoOAuth.metadata.scope
        ? { scope: withoutCommunityScopes(atprotoOAuth.metadata.scope) }
        : {}),
      target: {
        type: "pds",
        serviceUrl: "https://selfhosted.social/",
      },
      state: {
        redirect: redirectTarget,
      },
    });

    return { authorizationUrl: url.toString() };
  });

const getSavedHandlesServer = createServerFn({ method: "GET" }).handler(() => {
  const request = getRequest();
  const cookieHeader = request.headers.get("cookie");
  return getSavedHandles(cookieHeader);
});

const getSavedHandlesQueryOptions = queryOptions({
  queryKey: ["savedHandles"],
  queryFn: async () => {
    return await getSavedHandlesServer();
  },
});

export const auth = {
  authorize,
  singup,
  getSavedHandles: getSavedHandlesServer,
  getSavedHandlesQueryOptions,
};
