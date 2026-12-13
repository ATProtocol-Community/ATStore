#!/usr/bin/env node
/**
 * Check which listings are installable web apps (the product page's Install button).
 * New listings are checked on ingest and all of them by `listing:oauth-probes-sync`;
 * run this to fill in or refresh the answers right away.
 *
 *   pnpm listing:web-apps-sync
 *   pnpm listing:web-apps-sync -- --slug=deck-blue
 */
import "dotenv/config";
import * as schema from "#/db/schema";
import { syncListingWebAppAndPage } from "#/lib/listing-web-app-sync";
import { asc, eq } from "drizzle-orm";

const CONCURRENCY = 8;

async function main() {
  const { db, dbClient } = await import("#/db/index.server");
  const slug = process.argv
    .find((arg) => arg.startsWith("--slug="))
    ?.slice("--slug=".length);

  const listings = schema.storeListings;
  const rows = await db
    .select({
      id: listings.id,
      slug: listings.slug,
      externalUrl: listings.externalUrl,
    })
    .from(listings)
    .where(slug ? eq(listings.slug, slug) : undefined)
    .orderBy(asc(listings.slug));

  let next = 0;
  let changed = 0;
  let failed = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let row = rows[next++]; row; row = rows[next++]) {
        try {
          if (await syncListingWebAppAndPage(db, row)) {
            changed++;
            console.log(`[web-apps] changed ${row.slug}`);
          }
        } catch (error) {
          failed++;
          console.warn(`[web-apps] failed ${row.slug}`, error);
        }
      }
    }),
  );

  const webApps = schema.storeListingWebApps;
  const installable = await db.$count(
    webApps,
    eq(webApps.status, "installable"),
  );
  console.log(
    `[web-apps] done checked=${rows.length} changed=${changed} failed=${failed} installable=${installable}`,
  );
  await dbClient.end({ timeout: 5 }).catch(() => {});
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error("[web-apps] fatal", error);
  process.exit(1);
});
