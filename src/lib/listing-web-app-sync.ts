import type { Database } from "#/db/index.server";

import * as schema from "#/db/schema";
import { refreshListingPageSnapshot } from "#/lib/listing-page-snapshot";
import { probeWebApp } from "#/lib/web-app-manifest";
import { eq } from "drizzle-orm";

const table = schema.storeListingWebApps;

type ListingUrl = { id: string; externalUrl: string | null };

/**
 * Checks whether the listing's site is an installable web app and stores the
 * answer. Returns whether what the product page shows may have changed.
 */
export async function syncListingWebApp(
  db: Database,
  listing: ListingUrl,
  options?: {
    /** Skip sites already checked (listing records are re-ingested often). */
    onlyIfUrlChanged?: boolean;
  },
): Promise<boolean> {
  const probedUrl = listing.externalUrl?.trim();
  const [previous] = await db
    .select()
    .from(table)
    .where(eq(table.storeListingId, listing.id))
    .limit(1);

  if (!probedUrl) {
    if (previous) {
      await db.delete(table).where(eq(table.storeListingId, listing.id));
    }
    return previous?.status === "installable";
  }

  const sameUrl = previous?.probedUrl === probedUrl;
  if (sameUrl && options?.onlyIfUrlChanged) return false;

  const result = await probeWebApp(probedUrl);
  // The site being down for a moment doesn't mean its app went away.
  if (
    result.status === "error" &&
    sameUrl &&
    previous?.status === "installable"
  ) {
    return false;
  }

  const installable = result.status === "installable" ? result : null;
  const values = {
    probedUrl,
    status: result.status,
    reason: result.status === "installable" ? null : result.reason,
    manifestUrl: installable?.manifestUrl ?? null,
    manifestId: installable?.manifestId ?? null,
    probedAt: new Date(),
  };
  await db
    .insert(table)
    .values({ storeListingId: listing.id, ...values })
    .onConflictDoUpdate({ target: table.storeListingId, set: values });

  return (
    (previous?.manifestUrl ?? null) !== values.manifestUrl ||
    (previous?.manifestId ?? null) !== values.manifestId ||
    (!sameUrl && installable != null)
  );
}

/** {@link syncListingWebApp}, then rebuilds the listing's page if the answer changed. */
export async function syncListingWebAppAndPage(
  db: Database,
  listing: ListingUrl,
): Promise<boolean> {
  const changed = await syncListingWebApp(db, listing);
  if (changed) await refreshListingPageSnapshot(db, listing.id);
  return changed;
}
