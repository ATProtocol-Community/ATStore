/**
 * Converts an owner's listings to the community format after they sign in and allow it. There is
 * nothing for them to fill in: see "Owners" in `docs/community-lexicon-plan.md`.
 */
import type { Client } from "@atcute/client";
import type { Database } from "#/db/index.server";
import type { StoreListing } from "#/db/schema";
import type { CommunityTarget } from "#/lib/atproto/community-listing-records";
import type { FyiAtstoreListingDetail } from "#/lib/atproto/listing-record";

import * as schema from "#/db/schema";
import {
  applyListingWrites,
  communityTarget,
  prepareCommunityWrites,
  shrinkListingBlobs,
} from "#/lib/atproto/community-listing-records";
import { COLLECTION, COMMUNITY_APP_NSID } from "#/lib/atproto/nsids";
import { getAtstoreRepoDid } from "#/lib/atproto/publish-directory-listing";
import {
  fetchListingDetailRecord,
  getRepoRecord,
} from "#/lib/atproto/repo-records";
import { fetchBlueskyPublicProfileFields } from "#/lib/bluesky-public-profile";
import { and, eq, isNull, ne } from "drizzle-orm";

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Whether `did` is the store's own account. When we can't tell, assume it is. */
export async function isStoreAccount(did: string): Promise<boolean> {
  try {
    return did === (await getAtstoreRepoDid());
  } catch (error) {
    console.warn(
      "[community-records] could not look up the store account:",
      error,
    );
    return true;
  }
}

/**
 * Profile or entry for an owner's listing. A profile says "this account is the app", so it needs
 * proof: the account's only listing, about itself, and its handle is the app's website domain.
 */
export function chooseOwnerCommunityFormat(input: {
  did: string;
  handle: string | null;
  isOnlyListing: boolean;
  detail: Pick<
    FyiAtstoreListingDetail,
    "name" | "tagline" | "externalUrl" | "productAccountDid"
  >;
  existingProfile: Record<string, unknown> | null;
}): CommunityTarget["format"] {
  const { detail, existingProfile } = input;
  const handle = input.handle?.trim().toLowerCase();
  if (
    !input.isOnlyListing ||
    detail.productAccountDid?.trim() !== input.did ||
    !handle ||
    handle !== hostOf(detail.externalUrl)
  ) {
    return "app.entry";
  }
  if (!existingProfile) return "app.profile";

  // Never make the owner's profile and their listing fight: only pair them up if they agree.
  return text(existingProfile.name) === detail.name.trim() &&
    text(existingProfile.description) === detail.tagline.trim()
    ? "app.profile"
    : "app.entry";
}

/** Where an owner's listing should go, looking up what {@link chooseOwnerCommunityFormat} needs. */
export async function resolveOwnerCommunityTarget(
  db: Database,
  client: Client,
  input: {
    did: string;
    rkey: string;
    /** Null for a listing that isn't in the directory yet. */
    listingId: string | null;
    detail: FyiAtstoreListingDetail;
  },
): Promise<CommunityTarget> {
  const t = schema.storeListings;
  const [publicProfile, others, existingProfile] = await Promise.all([
    fetchBlueskyPublicProfileFields(input.did),
    db
      .select({ id: t.id })
      .from(t)
      .where(
        and(
          eq(t.repoDid, input.did),
          input.listingId ? ne(t.id, input.listingId) : undefined,
        ),
      )
      .limit(1),
    getRepoRecord(client, input.did, COMMUNITY_APP_NSID.profile, "self"),
  ]);
  return communityTarget(
    chooseOwnerCommunityFormat({
      did: input.did,
      handle: publicProfile?.handle ?? null,
      isOnlyListing: others.length === 0,
      detail: input.detail,
      existingProfile: existingProfile?.value ?? null,
    }),
    input.rkey,
  );
}

async function convertOwnedListing(
  db: Database,
  client: Client,
  did: string,
  row: Pick<StoreListing, "id" | "rkey">,
): Promise<void> {
  const rkey = row.rkey?.trim();
  if (!rkey) return;
  const current = await fetchListingDetailRecord(client, did, rkey);
  if (!current) return;

  const now = new Date();
  const fitted = await shrinkListingBlobs(client, did, current.value);
  const detail = { ...fitted, updatedAt: now.toISOString() };
  const target = await resolveOwnerCommunityTarget(db, client, {
    did,
    rkey,
    listingId: row.id,
    detail,
  });
  const prepared = await prepareCommunityWrites(client, {
    repo: did,
    detail,
    target,
    keepExisting: target.format === "app.profile",
  });
  if (!prepared.ok) throw new Error(prepared.reason);

  await applyListingWrites(client, did, [
    ...prepared.writes,
    // Smaller images replace the old ones in the original record too, so there's one set.
    ...(fitted === current.value
      ? []
      : [
          {
            action: "update" as const,
            collection: COLLECTION.listingDetail,
            rkey,
            value: detail as unknown as Record<string, unknown>,
          },
        ]),
  ]);

  const t = schema.storeListings;
  await db
    .update(t)
    .set({ communityAtUri: prepared.uri, sourceUpdatedAt: now })
    .where(and(eq(t.id, row.id), eq(t.repoDid, did)));
}

/**
 * Convert the listings this account hosts that aren't converted yet, except ones whose community
 * record the owner deleted. Safe to repeat.
 */
export async function convertOwnedListings(
  db: Database,
  client: Client,
  did: string,
  /** Only this one. */
  listingId?: string,
): Promise<{ converted: number; failed: number }> {
  /**
   * The store's listings only go through `listing:community-sync`, which checks that their owners
   * haven't moved them and holds unclear ones for review. Converting them here would skip that.
   */
  if (await isStoreAccount(did)) {
    console.warn(
      `[community-records] not converting the store account's listings at sign-in`,
    );
    return { converted: 0, failed: 0 };
  }
  const t = schema.storeListings;
  const rows = await db
    .select({
      id: t.id,
      rkey: t.rkey,
      atUri: t.atUri,
      name: t.name,
    })
    .from(t)
    .where(
      and(
        eq(t.repoDid, did),
        isNull(t.communityAtUri),
        isNull(t.communityRemovedAt),
        listingId ? eq(t.id, listingId) : undefined,
        ne(t.verificationStatus, "rejected"),
      ),
    );

  let converted = 0;
  let failed = 0;
  // One at a time: whether a listing is the account's only one depends on the others.
  for (const row of rows) {
    // Games published from their own record have no AT Store listing to convert.
    if (!row.atUri?.includes(`/${COLLECTION.listingDetail}/`)) continue;
    try {
      await convertOwnedListing(db, client, did, row);
      converted++;
    } catch (error) {
      failed++;
      console.warn(
        `[community-records] could not convert "${row.name}" for ${did}:`,
        error,
      );
    }
  }
  return { converted, failed };
}
