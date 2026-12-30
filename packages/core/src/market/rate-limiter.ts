/**
 * Header-driven rate limiting for GGG's APIs, so PoEToolkit never trips a 429 penalty.
 *
 * @module
 */
import type { FetchLike, FetchResponseLike } from './poe-ninja.js';

/** One rule from an `X-Rate-Limit-<Rule>` header: at most `maxHits` per `periodSeconds`, else a penalty. */
export interface RateLimitRule {
  maxHits: number;
  periodSeconds: number;
  penaltySeconds: number;
}

/** One entry from an `X-Rate-Limit-<Rule>-State` header. */
export interface RateLimitState {
  currentHits: number;
  periodSeconds: number;
  activePenaltySeconds: number;
}

/** Live status of one rate-limit window, for display in the Price Check panel. */
export interface RateLimitWindowStatus {
  policy: string;
  ruleName: string;
  currentHits: number;
  maxHits: number;
  periodSeconds: number;
  activePenaltySeconds: number;
}

/** All rate-limit windows plus when the next request may be sent. */
export interface RateLimitSnapshot {
  windows: RateLimitWindowStatus[];
  nextAllowedAtMs: number;
  isThrottled: boolean;
  waitMs: number;
}

/** Minimal `Headers` surface (case-insensitive `get`). */
export interface HeaderMapLike {
  /** Returns a header value, or `null`/`undefined` when absent. */
  get(name: string): string | null | undefined;
}

/** How {@link GggDynamicRateLimiter.request} classifies one request and bounds its wait. */
export interface RateLimitedRequestOptions {
  /** Endpoint family, for example `search` or `fetch`. GGG limits each one under its own policy. */
  scope: string;
  /** Longest total rate-limit wait in ms. When it would take longer, the request is not sent. */
  maxWaitMs: number;
}

/** Policy name used when a response carries no `X-Rate-Limit-Policy`; its blocks apply to every request. */
const UNNAMED_POLICY = 'default';

/** Aborts a stalled request (including its body) so it cannot hold the queue forever. */
const REQUEST_TIMEOUT_MS = 20_000;

function parseTriples(raw: string | null | undefined): Array<[number, number, number]> {
  if (!raw) return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [a, b, c] = part.split(':').map((n) => Number(n.trim()));
      return [a, b, c] as [number, number, number];
    })
    .filter(([a, b, c]) => Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c));
}

/**
 * Dynamic header-aware rate limiter for Grinding Gear Games' Trade2 API.
 * Parses `X-Rate-Limit-Rules`, `X-Rate-Limit-{Rule}`, `X-Rate-Limit-{Rule}-State`,
 * and `Retry-After` on every response to avoid triggering 429 penalties.
 *
 * GGG counts requests per IP address, so share one limiter between all clients of its API.
 */
export class GggDynamicRateLimiter {
  /** `hits` holds the time each counted request was first seen, oldest first. */
  private windows = new Map<string, RateLimitWindowStatus & { updatedAtMs: number; hits: number[] }>();
  private blockedUntilByPolicy = new Map<string, number>();
  private policyByScope = new Map<string, string>();
  private queue: Promise<void> = Promise.resolve();
  private readonly safetyBufferMs: number;

  /** @param options - `safetyBufferMs` added to every computed wait (default 250 ms). */
  constructor(options?: { safetyBufferMs?: number }) {
    this.safetyBufferMs = options?.safetyBufferMs ?? 250;
  }

  /**
   * Serializes access and waits if any GGG rate-limit window is near exhaustion
   * or an active penalty/Retry-After cooldown is in effect.
   */
  async schedule<T>(task: () => Promise<T>): Promise<T> {
    return (await this.runWhenAllowed(task, Infinity))!.value;
  }

  /**
   * Sends one request when its policy allows it, applies a 20 s timeout that starts when the
   * request is sent, and reads the rate-limit headers before the next request may go. A waiting
   * request does not hold up others.
   *
   * @param fetcher - HTTP client.
   * @param url - Request URL.
   * @param init - Request options; `signal` is replaced by the timeout.
   * @param options - Endpoint family and longest acceptable wait.
   * @returns The response, or a local HTTP 429 when the waits would add up to more than `maxWaitMs`.
   */
  async request(
    fetcher: FetchLike,
    url: string,
    init: Parameters<FetchLike>[1],
    options: RateLimitedRequestOptions,
  ): Promise<FetchResponseLike> {
    const sent = await this.runWhenAllowed(
      async () => {
        const res = await fetcher(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        this.updateFromHeaders(res.headers, res.status, Date.now(), options.scope);
        return res;
      },
      options.maxWaitMs,
      options.scope,
    );
    return (
      sent?.value ?? {
        ok: false,
        status: 429,
        headers: { get: () => null },
        json: async () => ({}),
        text: async () => '',
      }
    );
  }

  /**
   * Runs the task in the queue once no wait is left. It sleeps outside the queue, so other requests
   * can go first; the wait is computed again afterwards because they may have used the free slot.
   * Returns `null` without running the task when the waits would exceed `maxWaitMs` in total.
   */
  private async runWhenAllowed<T>(
    task: () => Promise<T>,
    maxWaitMs: number,
    scope?: string,
  ): Promise<{ value: T } | null> {
    let remainingMs = maxWaitMs;
    for (;;) {
      let waitMs = 0;
      const done = await this.enqueue(async () => {
        waitMs = this.computeWaitMs(Date.now(), scope);
        return waitMs > 0 ? null : { value: await task() };
      });
      if (done) return done;
      if (waitMs > remainingMs) return null;
      remainingMs -= waitMs;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  private async enqueue<T>(task: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = this.queue;
    this.queue = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prev;
    try {
      return await task();
    } finally {
      release();
    }
  }

  /**
   * Updates internal rate-limit buckets from GGG HTTP response headers.
   *
   * @param headers - Response headers.
   * @param statusCode - HTTP status; `Retry-After` is honored on 429.
   * @param nowMs - Current time (injectable for tests).
   * @param scope - Endpoint family the response belongs to, so later requests of that family
   *   wait for this policy only.
   */
  updateFromHeaders(
    headers: HeaderMapLike,
    statusCode?: number,
    nowMs = Date.now(),
    scope?: string,
  ): void {
    const policy = headers.get('x-rate-limit-policy') ?? UNNAMED_POLICY;
    if (scope) this.policyByScope.set(scope, policy);
    const blockUntil = (untilMs: number) => {
      this.blockedUntilByPolicy.set(
        policy,
        Math.max(this.blockedUntilByPolicy.get(policy) ?? 0, untilMs),
      );
    };
    const retryAfterRaw = headers.get('retry-after');

    if (statusCode === 429 && retryAfterRaw) {
      const retrySec = Number(retryAfterRaw);
      if (Number.isFinite(retrySec) && retrySec > 0) {
        blockUntil(nowMs + retrySec * 1000 + this.safetyBufferMs);
      }
    }

    const rulesHeader = headers.get('x-rate-limit-rules');
    const ruleNames = rulesHeader
      ? rulesHeader
          .split(',')
          .map((r) => r.trim())
          .filter(Boolean)
      : ['Ip', 'Account', 'Client'];

    for (const ruleName of ruleNames) {
      const lower = ruleName.toLowerCase();
      const limitTriples = parseTriples(headers.get(`x-rate-limit-${lower}`));
      const stateTriples = parseTriples(headers.get(`x-rate-limit-${lower}-state`));

      const count = Math.min(limitTriples.length, stateTriples.length);
      for (let i = 0; i < count; i++) {
        const [maxHits, periodSeconds] = limitTriples[i];
        const [currentHits, _statePeriod, activePenaltySeconds] = stateTriples[i];
        const key = `${policy}:${lower}:${periodSeconds}`;

        // GGG's count is authoritative. Hits we did not see (browser, earlier run) count from now.
        const hits = (this.windows.get(key)?.hits ?? []).filter(
          (hitMs) => hitMs + periodSeconds * 1000 > nowMs,
        );
        hits.push(nowMs);
        while (hits.length < currentHits) hits.push(nowMs);
        hits.splice(0, hits.length - currentHits);

        this.windows.set(key, {
          policy,
          ruleName,
          currentHits,
          maxHits,
          periodSeconds,
          activePenaltySeconds,
          updatedAtMs: nowMs,
          hits,
        });

        if (activePenaltySeconds > 0) {
          blockUntil(nowMs + activePenaltySeconds * 1000 + this.safetyBufferMs);
        }
        if (currentHits >= maxHits) {
          // Full window: wait until enough of its oldest hits expire to leave one slot free
          const freesSlotMs = hits[currentHits - maxHits] ?? nowMs;
          blockUntil(freesSlotMs + periodSeconds * 1000 + this.safetyBufferMs);
        } else if (maxHits > 1 && currentHits === maxHits - 1) {
          // Gentle pacing when 1 hit remains in a tight burst window
          blockUntil(nowMs + Math.min(1200, Math.ceil((periodSeconds / maxHits) * 500)));
        }
      }
    }
  }

  /**
   * Milliseconds to wait before the next request is allowed.
   *
   * @param nowMs - Current time (injectable for tests).
   * @param scope - Endpoint family; omit it for the longest wait of any policy.
   */
  computeWaitMs(nowMs = Date.now(), scope?: string): number {
    const blocks = scope
      ? [UNNAMED_POLICY, this.policyByScope.get(scope) ?? UNNAMED_POLICY].map(
          (policy) => this.blockedUntilByPolicy.get(policy) ?? 0,
        )
      : [...this.blockedUntilByPolicy.values()];
    return Math.max(0, ...blocks.map((untilMs) => untilMs - nowMs));
  }

  /**
   * Describes the remaining wait for an error message, for example `45 s` or `5 min`.
   *
   * @param scope - Endpoint family.
   * @param nowMs - Current time (injectable for tests).
   */
  describeWait(scope: string, nowMs = Date.now()): string {
    const seconds = Math.ceil(this.computeWaitMs(nowMs, scope) / 1000);
    if (seconds === 0) return 'a few seconds';
    return seconds <= 90 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`;
  }

  /**
   * Returns every known window with hit counts decayed to `nowMs`.
   *
   * @param nowMs - Current time (injectable for tests).
   */
  getSnapshot(nowMs = Date.now()): RateLimitSnapshot {
    const waitMs = this.computeWaitMs(nowMs);
    const activeWindows: RateLimitWindowStatus[] = [];

    for (const win of this.windows.values()) {
      const elapsedSec = (nowMs - win.updatedAtMs) / 1000;
      const decayedHits = elapsedSec >= win.periodSeconds ? 0 : win.currentHits;
      activeWindows.push({
        policy: win.policy,
        ruleName: win.ruleName,
        currentHits: decayedHits,
        maxHits: win.maxHits,
        periodSeconds: win.periodSeconds,
        activePenaltySeconds: Math.max(0, Math.ceil(win.activePenaltySeconds - elapsedSec)),
      });
    }

    return {
      windows: activeWindows,
      nextAllowedAtMs: nowMs + waitMs,
      isThrottled: waitMs > 0,
      waitMs,
    };
  }
}
