import { createFileRoute } from "@tanstack/react-router";
import { db } from "#/db/index.server";
import * as schema from "#/db/schema";
import { getStoreActivity } from "#/integrations/tanstack-query/api-directory-listings.functions";
import { appActivity, parseActivityParams } from "#/lib/app-activity";

const headers = { "Access-Control-Allow-Origin": "*" };

export const Route = createFileRoute("/api/stats.json")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const options = parseActivityParams(new URL(request.url).searchParams);
        if (!options)
          return Response.json(
            { error: "Use range=24h or 7d and maxAgeDays=1–9999 or all." },
            { status: 400, headers },
          );
        const { listings, activity } = await getStoreActivity({ db, schema });
        return Response.json(appActivity(listings, activity, options), {
          headers: { ...headers, "Cache-Control": "public, max-age=60" },
        });
      },
    },
  },
});
