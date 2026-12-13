import { describe, expect, it } from "vitest";

import {
  compareNotificationsNewestFirst,
  decodeNotificationCursor,
  encodeNotificationCursor,
  isAfterNotificationCursor,
  isNotificationRead,
} from "./product-notifications";

const T1 = "2026-12-10T10:00:00.000Z";
const T2 = "2026-12-11T10:00:00.000Z";

describe("notification cursor", () => {
  it("round-trips", () => {
    const cursor = { createdAtMs: Date.parse(T1), id: "review:abc" };
    expect(decodeNotificationCursor(encodeNotificationCursor(cursor))).toEqual(
      cursor,
    );
  });

  it("rejects garbage", () => {
    expect(decodeNotificationCursor("nope")).toBeUndefined();
    expect(
      decodeNotificationCursor(
        Buffer.from(JSON.stringify({ t: "x", i: "a" })).toString("base64url"),
      ),
    ).toBeUndefined();
    expect(decodeNotificationCursor("")).toBeUndefined();
    expect(decodeNotificationCursor(null)).toBeUndefined();
  });

  it("pages through items that share a timestamp without skipping or repeating", () => {
    const items = [
      { id: "favorite:1", createdAt: T2 },
      { id: "review:b", createdAt: T1 },
      { id: "review:a", createdAt: T1 },
      { id: "claim:z", createdAt: T1 },
    ].toSorted(compareNotificationsNewestFirst);

    expect(items.map((i) => i.id)).toEqual([
      "favorite:1",
      "review:b",
      "review:a",
      "claim:z",
    ]);

    const seen: Array<string> = [];
    let cursor: { createdAtMs: number; id: string } | undefined;
    for (;;) {
      const after = cursor;
      const remaining = after
        ? items.filter((i) => isAfterNotificationCursor(i, after))
        : items;
      const page = remaining.slice(0, 2);
      seen.push(...page.map((i) => i.id));
      const last = page.at(-1);
      if (remaining.length <= 2 || !last) break;
      cursor = { createdAtMs: Date.parse(last.createdAt), id: last.id };
    }
    expect(seen).toEqual(items.map((i) => i.id));
  });
});

describe("isNotificationRead", () => {
  it("is unread when never seen, read at or before seenAt", () => {
    expect(isNotificationRead({ createdAt: T1 }, null)).toBe(false);
    expect(isNotificationRead({ createdAt: T1 }, new Date(T1))).toBe(true);
    expect(isNotificationRead({ createdAt: T2 }, new Date(T1))).toBe(false);
  });
});
