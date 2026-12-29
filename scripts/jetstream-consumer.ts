#!/usr/bin/env node
/**
 * Jetstream consumer: subscribes to `app.bsky.feed.post`, matches mentions against
 * `store_listings`, persists `store_listing_mentions`, and updates trending scores.
 *
 * Env:
 *   DATABASE_URL=…                    (required)
 *   JETSTREAM_URL=…                  (default: wss://jetstream2.us-east.bsky.network/subscribe)
 *   JETSTREAM_CURSOR_BUFFER_SEC=5     (subtract from saved cursor on reconnect for overlap)
 *   JETSTREAM_CURSOR_FLUSH_SEC=5      (how often the in-memory cursor is persisted)
 *   JETSTREAM_VERBOSE=1             (extra ingest_processed lines for debugging)
 *   JETSTREAM_STATS_INTERVAL_SEC=60 (periodic summary line; set 0 to disable)
 *   JETSTREAM_SILENCE_SEC=60        (reconnect if the socket delivers nothing for this long)
 *   JETSTREAM_STALL_SEC=300         (exit so the platform restarts us if no event finishes processing in this long)
 *   JETSTREAM_STATEMENT_TIMEOUT_MS=60000 (Postgres statement_timeout for this process)
 *
 * Every time a post is tied to at least one directory listing, an [MATCH] line is logged (not gated on VERBOSE).
 */
import "dotenv/config";

import type { JetstreamIngestResult } from "#/lib/trending/jetstream-ingest";

import {
  getJetstreamCursor,
  ingestJetstreamCommitLine,
  loadListingMentionIndex,
  saveJetstreamCursor,
} from "#/lib/trending/jetstream-ingest";
import { WebSocket } from "ws";

function verbose() {
  const v = process.env.JETSTREAM_VERBOSE?.trim().toLowerCase();
  return v === "1" || v === "true";
}

function statsIntervalSec(): number {
  const raw = process.env.JETSTREAM_STATS_INTERVAL_SEC?.trim();
  if (raw === "0") return 0;
  if (!raw) return 60;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : 60;
}

function cursorFlushSec(): number {
  const raw = process.env.JETSTREAM_CURSOR_FLUSH_SEC?.trim();
  if (!raw) return 5;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 5;
}

function positiveIntEnv(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name]?.trim() ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Backpressure bounds for the per-connection ingest queue. The firehose bursts
 * well past what a single ingest loop can chew through, so the socket is paused
 * once the backlog is this deep and resumed after it drains.
 */
const QUEUE_HIGH_WATER = 5000;
const QUEUE_LOW_WATER = 1000;

function rawDataToString(data: WebSocket.RawData): string {
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return Buffer.from(data).toString("utf8");
}

function ts(): string {
  return new Date().toISOString();
}

function log(
  level: "info" | "warn" | "error" | "debug",
  msg: string,
  extra?: Record<string, unknown>,
) {
  const base = `[jetstream] ${ts()} [${level}] ${msg}`;
  const out = extra && Object.keys(extra).length > 0 ? [base, extra] : [base];
  if (level === "error") console.error(...out);
  else if (level === "warn") console.warn(...out);
  else console.log(...out);
}

function parseJetstreamTimeUs(line: string): number | null {
  try {
    const o = JSON.parse(line) as { time_us?: unknown };
    return typeof o.time_us === "number" && Number.isFinite(o.time_us)
      ? o.time_us
      : null;
  } catch {
    return null;
  }
}

function buildJetstreamUrl(cursor?: number): string {
  const raw =
    process.env.JETSTREAM_URL?.trim() ||
    "wss://jetstream2.us-east.bsky.network/subscribe";
  const u = new URL(raw.includes("://") ? raw : `wss://${raw}`);
  u.searchParams.append("wantedCollections", "app.bsky.feed.post");
  if (cursor != null && Number.isFinite(cursor)) {
    const bufSec = Number(process.env.JETSTREAM_CURSOR_BUFFER_SEC ?? "5");
    const bufUs = (Number.isFinite(bufSec) ? bufSec : 5) * 1_000_000;
    const c = Math.max(0, Math.floor(cursor - bufUs));
    u.searchParams.set("cursor", String(c));
  }
  return u.toString();
}

type Stats = {
  startedAt: number;
  messages: number;
  /** `ingestJetstreamCommitLine` returned null (invalid JSON / schema) */
  ingestParseFailures: number;
  nonCommitEvents: number;
  collectionFiltered: number;
  operationFiltered: number;
  unparsedPost: number;
  noListingMatch: number;
  /** create/update that wrote ≥1 mention row */
  upsertsWithMatches: number;
  deletesProcessed: number;
  cursorSaves: number;
  cursorSaveErrors: number;
  ingestErrors: number;
  /** Deepest ingest backlog seen since startup. */
  maxQueueDepth: number;
  /** Times the socket was paused because the backlog hit the high-water mark. */
  backpressurePauses: number;
  /** Times a connection was dropped because it stopped delivering. */
  silentReconnects: number;
};

function createStats(): Stats {
  return {
    startedAt: Date.now(),
    messages: 0,
    ingestParseFailures: 0,
    nonCommitEvents: 0,
    collectionFiltered: 0,
    operationFiltered: 0,
    unparsedPost: 0,
    noListingMatch: 0,
    upsertsWithMatches: 0,
    deletesProcessed: 0,
    cursorSaves: 0,
    cursorSaveErrors: 0,
    ingestErrors: 0,
    maxQueueDepth: 0,
    backpressurePauses: 0,
    silentReconnects: 0,
  };
}

function applyIngestStats(stats: Stats, result: JetstreamIngestResult | null) {
  if (result === null) {
    stats.ingestParseFailures += 1;
    return;
  }
  const m = result.meta;
  const sr = m?.skipReason;
  if (sr === "non_commit_event") stats.nonCommitEvents += 1;
  else if (sr === "collection_filtered") stats.collectionFiltered += 1;
  else if (sr === "operation_filtered") stats.operationFiltered += 1;
  else if (sr === "unparsed_post") stats.unparsedPost += 1;
  else if (sr === "no_listing_match") stats.noListingMatch += 1;

  if (result.processed) {
    if (m?.operation === "delete") {
      stats.deletesProcessed += 1;
    } else if (
      (m?.operation === "create" || m?.operation === "update") &&
      (m?.listingMatches ?? 0) > 0
    ) {
      stats.upsertsWithMatches += 1;
    }
  }
}

/** Always-on when a post affects stored mentions — easy to grep (`MATCH`). */
function logDirectoryListingMatch(result: JetstreamIngestResult) {
  const m = result.meta;
  const n = m?.listingMatches ?? 0;
  if (!result.processed || n <= 0) return;
  const op =
    m?.operation === "delete"
      ? "removed mention row(s) (post deleted)"
      : "stored mention row(s) (post matched)";
  log("info", `MATCH · ${op} · ${String(n)} listing(s)`, {
    postUri: m?.postUri,
    operation: m?.operation,
    repoDid: m?.repoDid,
    listingCount: n,
    time_us: result.time_us,
  });
}

/** Verbose-only: processed events that did not emit a MATCH line (e.g. delete with no prior rows). */
function logVerboseIngest(result: JetstreamIngestResult) {
  if (!verbose() || !result.processed) return;
  const n = result.meta?.listingMatches ?? 0;
  if (n > 0) return;
  const m = result.meta;
  log("info", "ingest_processed_verbose", {
    time_us: result.time_us,
    postUri: m?.postUri,
    operation: m?.operation,
    repoDid: m?.repoDid,
    listingMatches: m?.listingMatches,
  });
}

function logStatsSummary(stats: Stats) {
  const elapsedSec = Math.max(
    1,
    Math.round((Date.now() - stats.startedAt) / 1000),
  );
  log("info", "stats", {
    elapsedSec,
    messages: stats.messages,
    msgsPerSec: Number((stats.messages / elapsedSec).toFixed(2)),
    ingestParseFailures: stats.ingestParseFailures,
    nonCommitEvents: stats.nonCommitEvents,
    collectionFiltered: stats.collectionFiltered,
    operationFiltered: stats.operationFiltered,
    unparsedPost: stats.unparsedPost,
    noListingMatch: stats.noListingMatch,
    upsertsWithMatches: stats.upsertsWithMatches,
    deletesProcessed: stats.deletesProcessed,
    cursorSaves: stats.cursorSaves,
    cursorSaveErrors: stats.cursorSaveErrors,
    ingestErrors: stats.ingestErrors,
    maxQueueDepth: stats.maxQueueDepth,
    backpressurePauses: stats.backpressurePauses,
    silentReconnects: stats.silentReconnects,
    rssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    heapUsedMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
  });
}

async function main() {
  if (!process.env.DATABASE_URL?.trim()) {
    log("error", "DATABASE_URL is required.");
    process.exit(1);
  }

  // A query that never returns blocks the one-at-a-time ingest loop forever (this is how the
  // watcher sat idle from 2026-11-29 to 2026-12-05). Bound every statement for this process.
  const statementTimeoutMs = positiveIntEnv(
    "JETSTREAM_STATEMENT_TIMEOUT_MS",
    60_000,
  );
  if (!/[?&]statement_timeout=/.test(process.env.DATABASE_URL)) {
    const separator = process.env.DATABASE_URL.includes("?") ? "&" : "?";
    process.env.DATABASE_URL += `${separator}statement_timeout=${statementTimeoutMs}`;
  }

  const { db } = await import("#/db/index.server");

  let index = await loadListingMentionIndex(db, true);
  const initialCursor = await getJetstreamCursor(db);
  log("info", "startup", {
    listingIndexSize: index.listings.length,
    savedCursorTimeUs: initialCursor ?? null,
    statsIntervalSec: statsIntervalSec(),
    verbose: verbose(),
  });

  setInterval(
    () => {
      void loadListingMentionIndex(db, true).then((i) => {
        index = i;
        log("info", "mention_index_reloaded", {
          listingCount: i.listings.length,
        });
      });
    },
    5 * 60 * 1000,
  );

  let lastCursor = initialCursor;
  let savedCursor = initialCursor;
  let reconnectDelayMs = 2000;
  let shouldRun = true;
  const stats = createStats();
  /** Last time an event finished processing; the firehose never goes quiet for minutes. */
  let lastProgressAt = Date.now();

  /**
   * The cursor advances thousands of times a second, so it is held in memory and
   * written on a timer. Persisting per message queued a DB round-trip per event,
   * which outran the pool and grew the heap until the process was OOM-killed.
   * Anything not yet flushed is simply replayed from the last saved cursor.
   */
  const flushCursor = async () => {
    const cursor = lastCursor;
    if (cursor == null || cursor === savedCursor) return;
    try {
      await saveJetstreamCursor(db, cursor);
      savedCursor = cursor;
      stats.cursorSaves += 1;
    } catch (error) {
      stats.cursorSaveErrors += 1;
      log("warn", "cursor_save_failed", {
        err: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const cursorTimer = setInterval(() => {
    void flushCursor();
  }, cursorFlushSec() * 1000);
  cursorTimer.unref?.();

  const intervalSec = statsIntervalSec();
  let statsTimer: ReturnType<typeof setInterval> | undefined;
  if (intervalSec > 0) {
    statsTimer = setInterval(() => {
      logStatsSummary(stats);
    }, intervalSec * 1000);
    statsTimer.unref?.();
  }

  /**
   * The firehose never pauses for this long, so silence means the connection is dead. It can die
   * without a `close` event, and relying on the watchdog's exit instead kept the watcher down from
   * 2026-12-14 to 2026-12-27, when Railway stopped restarting it.
   */
  const silenceMs = positiveIntEnv("JETSTREAM_SILENCE_SEC", 60) * 1000;

  const connect = () => {
    const url = buildJetstreamUrl(lastCursor);
    log("info", "connecting", {
      url,
      resumeCursorTimeUs: lastCursor ?? null,
    });

    const ws = new WebSocket(url, { handshakeTimeout: 30_000 });

    /**
     * Events are drained one at a time rather than spawning a handler per frame:
     * `ws` does not await listeners, so a burst would otherwise park unbounded
     * in-flight work (and its post payloads) on the heap.
     */
    let queue: Array<string> = [];
    let head = 0;
    let draining = false;
    let paused = false;
    let closed = false;
    /** Last time the socket delivered something, or could start to. */
    let lastFrameAt = Date.now();
    const depth = () => queue.length - head;

    const processLine = async (line: string) => {
      const timeUs = parseJetstreamTimeUs(line);
      let result: JetstreamIngestResult | null = null;
      try {
        result = await ingestJetstreamCommitLine(db, line, index);
        applyIngestStats(stats, result);
        if (result) {
          logDirectoryListingMatch(result);
          logVerboseIngest(result);
        }
      } catch (error) {
        stats.ingestErrors += 1;
        log("error", "ingest_threw", {
          err: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined,
          linePreview: line.length > 200 ? `${line.slice(0, 200)}…` : line,
        });
      }
      lastProgressAt = Date.now();
      const cursorToSave = timeUs ?? result?.time_us ?? null;
      if (cursorToSave != null) {
        lastCursor = cursorToSave;
      } else if (result) {
        log("warn", "no_cursor_in_event", {
          processed: result.processed,
        });
      }
    };

    const drain = async () => {
      if (draining) return;
      draining = true;
      try {
        while (head < queue.length && !closed) {
          const line = queue[head];
          // Release the payload so a long backlog does not pin every string.
          queue[head] = "";
          head += 1;
          if (head >= 1024) {
            queue = queue.slice(head);
            head = 0;
          }
          await processLine(line);
          if (paused && !closed && depth() <= QUEUE_LOW_WATER) {
            paused = false;
            lastFrameAt = Date.now();
            ws.resume();
          }
        }
        queue = [];
        head = 0;
      } finally {
        draining = false;
      }
    };

    ws.on("open", () => {
      reconnectDelayMs = 2000;
      log("info", "websocket_open", {
        resumeCursorTimeUs: lastCursor ?? null,
      });
    });

    ws.on("message", (data: WebSocket.RawData) => {
      stats.messages += 1;
      lastFrameAt = Date.now();
      queue.push(rawDataToString(data));
      const pending = depth();
      if (pending > stats.maxQueueDepth) stats.maxQueueDepth = pending;
      if (!paused && pending >= QUEUE_HIGH_WATER) {
        paused = true;
        stats.backpressurePauses += 1;
        ws.pause();
        log("warn", "backpressure_pause", { queueDepth: pending });
      }
      void drain();
    });

    /** Drops this connection and schedules the next one; runs once per connection. */
    const reconnect = (msg: string, extra: Record<string, unknown>) => {
      if (closed) return;
      // Unprocessed lines never advanced the cursor, so they replay on reconnect.
      closed = true;
      clearInterval(silenceTimer);
      queue = [];
      head = 0;
      log("warn", msg, { ...extra, reconnectInMs: reconnectDelayMs });
      if (!shouldRun) return;
      setTimeout(() => {
        reconnectDelayMs = Math.min(reconnectDelayMs * 2, 120_000);
        connect();
      }, reconnectDelayMs);
    };

    const silenceTimer = setInterval(() => {
      const silentMs = Date.now() - lastFrameAt;
      // While paused, silence is our own doing.
      if (paused || silentMs < silenceMs) return;
      stats.silentReconnects += 1;
      reconnect("websocket_silent", {
        silentSec: Math.round(silentMs / 1000),
        readyState: ws.readyState,
      });
      ws.terminate();
    }, 5000);
    silenceTimer.unref?.();

    ws.on("close", (code, reason) => {
      reconnect("websocket_closed", {
        code,
        reason: reason.toString() || "(none)",
      });
    });

    ws.on("error", (err) => {
      log("error", "websocket_error", {
        message: err instanceof Error ? err.message : String(err),
      });
    });
  };

  connect();

  /**
   * Stall watchdog, for what reconnecting can't fix. If nothing has been processed for a while
   * (e.g. a hung query), exit non-zero so Railway's ON_FAILURE policy restarts
   * the service. Unprocessed events replay from the saved cursor, so nothing is lost as long as
   * the restart happens within Jetstream's ~1 day replay window.
   */
  const stallMs = positiveIntEnv("JETSTREAM_STALL_SEC", 300) * 1000;
  const watchdog = setInterval(() => {
    const idleMs = Date.now() - lastProgressAt;
    if (!shouldRun || idleMs < stallMs) return;
    shouldRun = false;
    log("error", "stalled", {
      idleSec: Math.round(idleMs / 1000),
      finalStats: { ...stats },
    });
    // The cursor only covers processed events; don't let a hung pool block the exit.
    void Promise.race([
      flushCursor(),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]).finally(() => process.exit(1));
  }, 30_000);
  watchdog.unref?.();

  const shutdown = () => {
    if (!shouldRun) return;
    shouldRun = false;
    clearInterval(watchdog);
    if (statsTimer) clearInterval(statsTimer);
    clearInterval(cursorTimer);
    void flushCursor().finally(() => {
      log("info", "shutdown", { finalStats: { ...stats } });
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  log("error", "fatal", {
    err: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  process.exit(1);
});
