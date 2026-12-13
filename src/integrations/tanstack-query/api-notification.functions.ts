import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import {
  getNotificationsSeenAt,
  loadProductNotifications,
  setNotificationsSeenAt,
} from "#/lib/notifications/product-notifications";
import { getAtprotoSessionForRequest } from "#/middleware/auth";
import { z } from "zod";

import { dbMiddleware } from "./db-middleware";

export type {
  ProductNotification,
  ProductNotificationType,
} from "#/lib/notifications/product-notifications";

const getProductNotificationsInput = z.object({
  limit: z.number().int().min(1).max(100).default(50),
});

const getProductNotifications = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .inputValidator(getProductNotificationsInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      return [];
    }
    const page = await loadProductNotifications({
      db: context.db,
      schema: context.schema,
      did: session.did,
      limit: data.limit,
    });
    return page.notifications;
  });

function getProductNotificationsQueryOptions({
  limit = 50,
}: {
  limit?: number;
} = {}) {
  return queryOptions({
    queryKey: ["notifications", "productEngagement", limit] as const,
    queryFn: async () => getProductNotifications({ data: { limit } }),
  });
}

const markNotificationsReadInput = z.object({
  readAtIso: z.string().min(1),
});

const getNotificationsReadAt = createServerFn({ method: "GET" })
  .middleware([dbMiddleware])
  .handler(async ({ context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      return { readAtIso: null as string | null };
    }

    const seenAt = await getNotificationsSeenAt({
      db: context.db,
      schema: context.schema,
      did: session.did,
    });
    return { readAtIso: seenAt?.toISOString() ?? null };
  });

const markNotificationsRead = createServerFn({ method: "POST" })
  .middleware([dbMiddleware])
  .inputValidator(markNotificationsReadInput)
  .handler(async ({ data, context }) => {
    const session = await getAtprotoSessionForRequest(getRequest());
    if (!session?.did) {
      return { ok: false as const };
    }

    const readAtMs = Date.parse(data.readAtIso);
    if (!Number.isFinite(readAtMs)) {
      throw new TypeError("Invalid readAtIso");
    }

    await setNotificationsSeenAt({
      db: context.db,
      schema: context.schema,
      did: session.did,
      seenAt: new Date(readAtMs),
    });

    return { ok: true as const };
  });

function getNotificationsReadAtQueryOptions() {
  return queryOptions({
    queryKey: ["notifications", "readAt"] as const,
    queryFn: async () => getNotificationsReadAt(),
  });
}

export const notificationApi = {
  getProductNotifications,
  getProductNotificationsQueryOptions,
  getNotificationsReadAt,
  getNotificationsReadAtQueryOptions,
  markNotificationsRead,
};
