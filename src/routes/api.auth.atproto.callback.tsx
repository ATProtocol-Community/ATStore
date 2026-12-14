import { Client } from "@atcute/client";
import { OAuthCallbackError } from "@atcute/oauth-node-client";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { db } from "#/db/index.server";
import * as schema from "#/db/schema";
import { atprotoOAuth } from "#/integrations/auth/atproto";
import { sessionAllowsCommunityRecords } from "#/integrations/auth/community-scope";
import { AUTH_SESSION_TOKEN_COOKIE } from "#/integrations/auth/constants";
import { convertOwnedListings } from "#/lib/atproto/community-owner-conversion";
import { ensureProfileSelfRecord } from "#/lib/atproto/repo-records";
import {
  fetchBlueskyPublicProfileFields,
  shouldApplyBlueskyAvatarFromPublicUrl,
} from "#/lib/bluesky-public-profile";
import {
  cookieHeaderSkipsProductClaim,
  countEligibleProductClaimsForDid,
} from "#/lib/product-claim-eligibility";
import { sanitizeAuthRedirectTarget } from "#/utils/auth-redirect";
import { and, eq } from "drizzle-orm";

/** Maps a callback failure to the `error` the login page explains to the person. */
function loginErrorCode(error: unknown): string {
  if (error instanceof OAuthCallbackError) {
    // We no longer have the sign-in they started: it expired or was already used.
    if (error.errorDescription === "unknown state") return "oauth_expired";
    if (error.error === "access_denied") return "oauth_denied";
  }
  return "oauth_failed";
}

export const Route = createFileRoute("/api/auth/atproto/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const callbackUrl = new URL(request.url);
          const callbackError = callbackUrl.searchParams.get("error");
          if (callbackError) {
            console.warn("OAuth callback error param:", callbackError);
          }

          const { session: oauthSession, state } = await atprotoOAuth.callback(
            callbackUrl.searchParams,
          );

          const did = oauthSession.did;
          const stateData = state as
            | { redirect?: string; returnTo?: string; handle?: string }
            | undefined;
          const requestedReturnTo = stateData?.redirect ?? stateData?.returnTo;
          let returnTo = sanitizeAuthRedirectTarget(
            requestedReturnTo,
            request.url,
          );

          const skipClaim = cookieHeaderSkipsProductClaim(
            request.headers.get("cookie"),
          );
          const defaultHome = returnTo === "/" || returnTo === "";
          if (!skipClaim && defaultHome) {
            try {
              const n = await countEligibleProductClaimsForDid(db, did);
              if (n > 0) {
                returnTo = "/product/claim";
              }
            } catch (error) {
              console.warn("Product claim eligibility check failed:", error);
            }
          }

          const [publicProfile, existingUserByDid, existingAccount] =
            await Promise.all([
              fetchBlueskyPublicProfileFields(did),
              db.query.user.findFirst({
                where: eq(schema.user.did, did),
              }),
              db.query.account.findFirst({
                where: and(
                  eq(schema.account.accountId, did),
                  eq(schema.account.providerId, "atproto"),
                ),
                with: { user: true },
              }),
            ]);

          const handle = stateData?.handle || publicProfile?.handle || "";
          const displayName = publicProfile?.displayName || handle || did;
          const blueskyAvatarUrl = publicProfile?.avatarUrl ?? null;

          let avatar: string | undefined = blueskyAvatarUrl ?? undefined;
          if (!avatar && existingUserByDid?.image) {
            avatar = existingUserByDid.image;
          } else if (!avatar && existingAccount?.user?.image) {
            avatar = existingAccount.user.image;
          }

          let userId: string;

          if (existingUserByDid) {
            userId = existingUserByDid.id;
          } else if (existingAccount) {
            userId = existingAccount.userId;
          } else {
            userId = crypto.randomUUID();
            await db.insert(schema.user).values({
              id: userId,
              name: displayName,
              did,
              emailVerified: true,
              image: avatar || undefined,
            });
          }

          const priorUser = existingUserByDid ?? existingAccount?.user ?? null;
          if (
            priorUser &&
            blueskyAvatarUrl &&
            shouldApplyBlueskyAvatarFromPublicUrl(
              priorUser.image,
              blueskyAvatarUrl,
            )
          ) {
            await db
              .update(schema.user)
              .set({ image: blueskyAvatarUrl })
              .where(eq(schema.user.id, userId));
          }

          if (!existingAccount) {
            await db.insert(schema.account).values({
              id: crypto.randomUUID(),
              accountId: did,
              providerId: "atproto",
              userId,
            });
          }

          const sessionToken = crypto.randomUUID();
          const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

          await db.insert(schema.session).values({
            id: crypto.randomUUID(),
            token: sessionToken,
            userId,
            expiresAt,
            ipAddress: request.headers.get("x-forwarded-for") || undefined,
            userAgent: request.headers.get("user-agent") || undefined,
          });

          try {
            const atprotoClient = new Client({ handler: oauthSession });
            await ensureProfileSelfRecord(atprotoClient, did, {
              displayName,
            });
          } catch (error) {
            console.warn("Failed to ensure fyi.atstore.profile record:", error);
          }

          /**
           * Signing in is all an owner has to do to move their listings to the community format.
           * Runs after we respond: it can upload images, and sign-in must not wait on or fail
           * with it. Anything left over is retried next time they sign in.
           */
          if (await sessionAllowsCommunityRecords(oauthSession)) {
            void convertOwnedListings(
              db,
              new Client({ handler: oauthSession }),
              did,
            ).catch((error: unknown) => {
              console.warn("Failed to convert owned listings:", error);
            });
          }

          const isSecure = request.url.startsWith("https://");
          const cookieAttributes = [
            `Path=/`,
            `HttpOnly`,
            `SameSite=Lax`,
            ...(isSecure ? ["Secure"] : []),
            `Max-Age=${30 * 24 * 60 * 60}`,
          ].join("; ");

          const headers = new Headers();
          const baseUrl = new URL(request.url);
          const redirectUrl = returnTo.startsWith("http")
            ? new URL(returnTo)
            : new URL(returnTo, `${baseUrl.protocol}//${baseUrl.host}`);

          redirectUrl.searchParams.set("loginSuccess", "true");
          if (handle) {
            redirectUrl.searchParams.set("handle", handle);
          }
          redirectUrl.searchParams.set("avatar", avatar || "");

          headers.set("Location", redirectUrl.toString());
          headers.append(
            "Set-Cookie",
            `${AUTH_SESSION_TOKEN_COOKIE}=${sessionToken}; ${cookieAttributes}`,
          );

          return new Response(null, {
            status: 302,
            headers,
          });
        } catch (error) {
          console.error("Atproto OAuth callback error:", error);
          throw redirect({
            href: `/login?error=${loginErrorCode(error)}`,
          });
        }
      },
    },
  },
});
