import { createFileRoute } from "@tanstack/react-router";
import {
  ATSTORE_SERVICE_ID,
  ATSTORE_SERVICE_TYPE,
  getAtstoreServiceDid,
  getAtstoreServiceEndpoint,
} from "#/server/atproto-xrpc/service-auth.server";

/**
 * did:web document for the AT Store service, so a PDS can proxy authenticated XRPC calls
 * (`atproto-proxy: did:web:atstore.fyi#atstore_appview`) and mint service-auth JWTs for it.
 */
export const Route = createFileRoute("/.well-known/did.json")({
  server: {
    handlers: {
      GET: () => {
        const did = getAtstoreServiceDid();
        const endpoint = getAtstoreServiceEndpoint();
        if (!did?.startsWith("did:web:") || !endpoint) {
          return new Response("Not Found", { status: 404 });
        }
        const doc = {
          "@context": ["https://www.w3.org/ns/did/v1"],
          id: did,
          service: [
            {
              id: `#${ATSTORE_SERVICE_ID}`,
              type: ATSTORE_SERVICE_TYPE,
              serviceEndpoint: endpoint,
            },
          ],
        };
        return new Response(JSON.stringify(doc), {
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "public, max-age=3600",
          },
        });
      },
    },
  },
});
