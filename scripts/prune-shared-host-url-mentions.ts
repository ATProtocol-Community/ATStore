#!/usr/bin/env node
/**
 * One-off cleanup after the mention matcher stopped matching whole app-store hosts: drop stored
 * URL mentions of Steam / Chrome Web Store / Google Play (etc.) listings that only matched because
 * a post linked some *other* item on the same store. Dry run by default.
 *
 *   pnpm listing:prune-shared-host-url-mentions            # report
 *   pnpm listing:prune-shared-host-url-mentions -- --apply # delete, recompute trending + snapshots
 */
import "dotenv/config";
import { refreshListingPageSnapshot } from "#/lib/listing-page-snapshot";
import { pruneSharedHostUrlMentions } from "#/lib/trending/prune-shared-host-url-mentions";
import { recomputeListingTrending } from "#/lib/trending/recompute-listing-trending";

async function main() {
  if (!process.env.DATABASE_URL?.trim()) {
    console.error("[prune-shared-host-url-mentions] DATABASE_URL is required");
    process.exit(1);
  }
  const apply = process.argv.includes("--apply");
  const { db, dbClient } = await import("#/db/index.server");
  try {
    const results = await pruneSharedHostUrlMentions(db, { apply });
    console.table(
      results.map(({ slug, name, kept, dropped }) => ({
        slug,
        name,
        kept,
        dropped,
      })),
    );
    const dropped = results.reduce((sum, r) => sum + r.dropped, 0);
    if (apply) {
      for (const r of results.filter((row) => row.dropped > 0)) {
        await recomputeListingTrending(db, r.id);
        await refreshListingPageSnapshot(db, r.id);
      }
    }
    console.log(
      `[prune-shared-host-url-mentions] ${apply ? "dropped" : "would drop"} ${String(dropped)} mention(s) across ${String(results.filter((r) => r.dropped > 0).length)} listing(s)${apply ? "" : " (dry run; pass --apply to delete)"}`,
    );
  } finally {
    await dbClient.end({ timeout: 5 });
  }
}

void main();
