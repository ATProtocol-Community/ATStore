/**
 * Browser client for an AtmoMetrics node (`com.atmometrics.events.record`).
 *
 * The node gives a copy of an event to every account whose DID, or `at://` URI, is the whole
 * value of any field. Listing events use that on purpose, to reach the listing's developer.
 * Never put the viewer's DID or handle in an event.
 */

const RECORD_NSID = "com.atmometrics.events.record";

const ANONYMOUS_ID_KEY = "atmo-metrics:anonymous-id";
const SESSION_KEY = "atmo-metrics:session";
const SESSION_IDLE_MS = 30 * 60_000;
const SESSION_MAX_MS = 24 * 60 * 60_000;

const FLUSH_DELAY_MS = 2000;
/** Small enough for a `keepalive` request, which browsers cap at 64 KiB. */
const MAX_BATCH = 20;
/** Oldest events are dropped past this, e.g. while the node is down. */
const MAX_QUEUE = 200;
const MAX_RETRY_DELAY_MS = 5 * 60_000;
const MAX_FIELD_LENGTH = 1024;

export interface MetricsConfig {
  /** Base URL of the node, or of another domain that points at it. */
  url: string;
  /** Public, write-only client token. */
  token: string;
  /** The store's DID, which owns every event. */
  targetDid: string;
}

export type MetricsFields = Record<string, string | null | undefined>;

interface Session {
  id: string;
  startedAt: number;
  lastSeenAt: number;
}

/** Null unless all three settings are present, which turns capture off. */
export function readMetricsConfig(
  env: Record<string, unknown>,
): MetricsConfig | null {
  const read = (key: string) => {
    const value = env[key];
    return typeof value === "string" ? value.trim() : "";
  };
  const url = read("VITE_ATMOMETRICS_URL").replace(/\/+$/, "");
  const token = read("VITE_ATMOMETRICS_TOKEN");
  const targetDid = read("VITE_ATMOMETRICS_TARGET_DID");
  return url && token && targetDid ? { url, token, targetDid } : null;
}

/** Fields that send a listing event to the listing's developer too. */
export function listingMetricsFields(listing: {
  atUri: string | null;
  productAccountDid: string | null;
}): MetricsFields {
  return { listing: listing.atUri, product: listing.productAccountDid };
}

/**
 * A link without its query and hash, which can identify the viewer (Germ chat links carry
 * their DID). Null for anything but http(s).
 */
export function getTrackedUrl(href: string): string | null {
  try {
    const url = new URL(href);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin + url.pathname;
  } catch {
    return null;
  }
}

export function createMetricsClient(config: MetricsConfig) {
  let queue: Array<Record<string, string>> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  // Used when the browser blocks storage: the ids then last as long as the page.
  const memory = new Map<string, string>();

  function read(key: string) {
    try {
      return localStorage.getItem(key) ?? memory.get(key) ?? null;
    } catch {
      return memory.get(key) ?? null;
    }
  }

  function write(key: string, value: string) {
    memory.set(key, value);
    try {
      localStorage.setItem(key, value);
    } catch {
      // Blocked or full; `memory` has it.
    }
  }

  function getAnonymousId() {
    const saved = read(ANONYMOUS_ID_KEY);
    if (saved) return saved;
    const id = createId();
    write(ANONYMOUS_ID_KEY, id);
    return id;
  }

  function getSessionId(now: number) {
    let session: Session | null = null;
    try {
      session = JSON.parse(read(SESSION_KEY) ?? "null") as Session | null;
    } catch {
      // Not ours; start a new session.
    }
    const isCurrent =
      typeof session?.id === "string" &&
      now - session.lastSeenAt < SESSION_IDLE_MS &&
      now - session.startedAt < SESSION_MAX_MS;
    const next: Session =
      session && isCurrent
        ? { ...session, lastSeenAt: now }
        : { id: createId(), startedAt: now, lastSeenAt: now };
    write(SESSION_KEY, JSON.stringify(next));
    return next.id;
  }

  function schedule(delay: number) {
    timer ??= setTimeout(() => {
      timer = undefined;
      void flush();
    }, delay);
  }

  /** Doesn't wait for requests in flight, as the page may be about to close. */
  async function flush() {
    clearTimeout(timer);
    timer = undefined;
    const batches: Array<typeof queue> = [];
    for (let i = 0; i < queue.length; i += MAX_BATCH) {
      batches.push(queue.slice(i, i + MAX_BATCH));
    }
    if (batches.length === 0) return;
    queue = [];

    const results = await Promise.all(
      batches.map(async (batch) => ({ batch, ...(await send(config, batch)) })),
    );
    const failed = results.filter((result) => result.retry);
    if (failed.length === 0) {
      failures = 0;
      return;
    }
    // Same event ids, so the node drops any it already has.
    queue = [...failed.flatMap((result) => result.batch), ...queue].slice(
      -MAX_QUEUE,
    );
    failures += 1;
    clearTimeout(timer);
    timer = undefined;
    schedule(
      Math.max(
        ...failed.map((result) => result.retryAfterMs),
        Math.min(FLUSH_DELAY_MS * 2 ** failures, MAX_RETRY_DELAY_MS),
      ),
    );
  }

  function track(eventType: string, fields: MetricsFields = {}) {
    const now = Date.now();
    const event: Record<string, string> = {};
    for (const [key, value] of Object.entries(fields)) {
      const trimmed = value?.trim();
      if (trimmed) event[key] = trimmed.slice(0, MAX_FIELD_LENGTH);
    }
    queue.push({
      ...event,
      eventId: createId(),
      eventType,
      timestamp: new Date(now).toISOString(),
      targetDid: config.targetDid,
      anonymousId: getAnonymousId(),
      sessionId: getSessionId(now),
    });
    queue = queue.slice(-MAX_QUEUE);
    if (queue.length >= MAX_BATCH && failures === 0) void flush();
    else schedule(FLUSH_DELAY_MS);
  }

  return { track, flush };
}

async function send(
  config: MetricsConfig,
  events: Array<Record<string, string>>,
): Promise<{ retry: boolean; retryAfterMs: number }> {
  try {
    const response = await fetch(`${config.url}/xrpc/${RECORD_NSID}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ $type: `${RECORD_NSID}#rawEvents`, events }),
      credentials: "omit",
      // Lets the request finish after the page closes.
      keepalive: true,
    });
    if (import.meta.env.DEV) await warnAboutRejections(response);
    // Other 4xx responses would fail the same way again.
    const retry = response.status === 429 || response.status >= 500;
    const retryAfter = Number(response.headers.get("retry-after"));
    return {
      retry,
      retryAfterMs: Number.isFinite(retryAfter) ? retryAfter * 1000 : 0,
    };
  } catch {
    return { retry: true, retryAfterMs: 0 };
  }
}

async function warnAboutRejections(response: Response) {
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { rejected?: Array<unknown> } | null;
  if (!response.ok || body?.rejected?.length) {
    console.warn("[metrics] events refused:", response.status, body);
  }
}

function createId() {
  // `randomUUID` needs HTTPS or localhost, so it is missing on a LAN dev server.
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

const config = readMetricsConfig(import.meta.env);
const client =
  config && globalThis.window !== undefined
    ? createMetricsClient(config)
    : null;

/** Whether this build sends events from this environment (never on the server). */
export const isMetricsEnabled = client !== null;

export function trackMetric(eventType: string, fields?: MetricsFields) {
  client?.track(eventType, fields);
}

export function flushMetrics() {
  void client?.flush();
}
