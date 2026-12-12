import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createMetricsClient,
  getTrackedUrl,
  listingMetricsFields,
  readMetricsConfig,
} from "./metrics";

const CONFIG = {
  url: "https://metrics.example",
  token: "atm_test",
  targetDid: "did:plc:store",
};

type SentEvent = Record<string, string>;

const fetchMock = vi.fn<typeof fetch>();

const ok = () =>
  Response.json({ accepted: 1, duplicates: 0, rejected: [] }, { status: 200 });

function sentEvents(call: number): Array<SentEvent> {
  const body = fetchMock.mock.calls[call]?.[1]?.body as string;
  return (JSON.parse(body) as { events: Array<SentEvent> }).events;
}

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.useFakeTimers({ now: new Date("2026-12-12T10:00:00Z") });
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => Promise.resolve(ok()));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("readMetricsConfig", () => {
  it("is off unless every setting is present", () => {
    expect(readMetricsConfig({})).toBeNull();
    expect(
      readMetricsConfig({
        VITE_ATMOMETRICS_URL: "https://metrics.example",
        VITE_ATMOMETRICS_TOKEN: " ",
        VITE_ATMOMETRICS_TARGET_DID: "did:plc:store",
      }),
    ).toBeNull();
    expect(
      readMetricsConfig({
        VITE_ATMOMETRICS_URL: "https://metrics.example/",
        VITE_ATMOMETRICS_TOKEN: "atm_test",
        VITE_ATMOMETRICS_TARGET_DID: "did:plc:store",
      }),
    ).toEqual(CONFIG);
  });
});

describe("getTrackedUrl", () => {
  it("drops the query and hash, where Germ links carry the viewer's DID", () => {
    expect(
      getTrackedUrl("https://ger.mx/a/web#did:plc:app+did:plc:viewer"),
    ).toBe("https://ger.mx/a/web");
    expect(getTrackedUrl("https://app.example/x?user=did:plc:viewer")).toBe(
      "https://app.example/x",
    );
  });

  it("ignores links that don't open a site", () => {
    expect(getTrackedUrl("mailto:hi@example.com")).toBeNull();
    expect(getTrackedUrl("")).toBeNull();
  });
});

describe("createMetricsClient", () => {
  it("sends events in the node's format, without empty fields", async () => {
    const client = createMetricsClient(CONFIG);
    client.track(
      "listing_view",
      listingMetricsFields({
        atUri: "at://did:plc:dev/fyi.atstore.listing.detail/abc",
        productAccountDid: null,
      }),
    );
    await vi.advanceTimersByTimeAsync(2000);

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(
      "https://metrics.example/xrpc/com.atmometrics.events.record",
    );
    expect(init?.headers).toMatchObject({ authorization: "Bearer atm_test" });
    expect(JSON.parse(init?.body as string)).toEqual({
      $type: "com.atmometrics.events.record#rawEvents",
      events: [
        {
          eventId: expect.any(String),
          eventType: "listing_view",
          timestamp: "2026-12-12T10:00:00.000Z",
          targetDid: "did:plc:store",
          anonymousId: expect.any(String),
          sessionId: expect.any(String),
          listing: "at://did:plc:dev/fyi.atstore.listing.detail/abc",
        },
      ],
    });
  });

  it("starts a new session after 30 idle minutes, on the same device id", async () => {
    const client = createMetricsClient(CONFIG);
    client.track("page_view");
    vi.setSystemTime(Date.now() + 29 * 60_000);
    client.track("page_view");
    vi.setSystemTime(Date.now() + 31 * 60_000);
    client.track("page_view");
    await client.flush();

    const [first, second, third] = sentEvents(0);
    expect(second?.sessionId).toBe(first?.sessionId);
    expect(third?.sessionId).not.toBe(first?.sessionId);
    expect(third?.anonymousId).toBe(first?.anonymousId);
  });

  it("starts a new session after 24 hours of activity", async () => {
    const client = createMetricsClient(CONFIG);
    for (let i = 0; i <= 72; i += 1) {
      client.track("page_view");
      vi.setSystemTime(Date.now() + 20 * 60_000);
    }
    await client.flush();
    const all = fetchMock.mock.calls.flatMap((_, call) => sentEvents(call));
    expect(all).toHaveLength(73);
    expect(new Set(all.map((event) => event.sessionId)).size).toBe(2);
  });

  it("sends in batches of 20", async () => {
    const client = createMetricsClient(CONFIG);
    for (let i = 0; i < 45; i += 1) client.track("page_view");
    await client.flush();
    await vi.advanceTimersByTimeAsync(2000);
    expect(
      fetchMock.mock.calls.map((_, call) => sentEvents(call).length),
    ).toEqual([20, 20, 5]);
  });

  it("sends on flush even while another request is in flight", () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    const client = createMetricsClient(CONFIG);
    client.track("page_view");
    void client.flush();
    client.track("link_click");
    void client.flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentEvents(1)[0]?.eventType).toBe("link_click");
  });

  it("retries with the same event ids when the node is down", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const client = createMetricsClient(CONFIG);
    client.track("page_view");
    await client.flush();
    await vi.advanceTimersByTimeAsync(3999);
    expect(fetchMock).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentEvents(1)).toEqual(sentEvents(0));
  });

  it("waits as long as the node asks", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({}, { status: 429, headers: { "retry-after": "60" } }),
    );
    const client = createMetricsClient(CONFIG);
    client.track("page_view");
    await client.flush();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(fetchMock).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("drops events the node refuses for good", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: "InvalidToken" }, { status: 401 }),
    );
    const client = createMetricsClient(CONFIG);
    client.track("page_view");
    await client.flush();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
