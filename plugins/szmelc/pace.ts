/*
 * Sernicord shared request pacing (FullCyberJacket, LocalArchive) (pure, no Discord imports; testable in node)
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Every request goes through Pacer.request():
 * - before it: wait while paused, then wait a random delay drawn from [delay.min, delay.max]
 * - on a rate limit (HTTP 429, including Discord's own queued rejection without headers): the whole job stops
 *   at once for a random cooldown drawn from [cooldown.min, cooldown.max] (never under COOLDOWN_FLOOR_MS and
 *   never under the retry_after Discord asked for), then the SAME request is sent again, so page cursors survive
 * - consecutive rate limits raise the lower end of the cooldown draw and widen the request delay for a while
 * - x-ratelimit-remaining: 0 on a success waits out x-ratelimit-reset-after before the next request
 * Every wait ticks every 250 ms, so Stop and Pause react immediately even inside a 5 minute cooldown.
 */

export const COOLDOWN_FLOOR_MS = 30_000;
const TICK_MS = 250;

export interface Range { min: number; max: number; }

/** Range from two numbers in any order; negatives and NaN become 0. */
export function rangeOf(a: number, b: number): Range {
    const x = Math.max(0, Number(a) || 0), y = Math.max(0, Number(b) || 0);
    return x <= y ? { min: x, max: y } : { min: y, max: x };
}

export const randIn = (r: Range, rnd: () => number = Math.random) => r.min + (r.max - r.min) * rnd();

export class Stopped extends Error {
    constructor() {
        super("stopped");
    }
}

/* ---------- reading Discord responses / rejections ---------- */

export function statusOf(e: any): number {
    const s = Number(e?.status ?? e?.statusCode ?? 0);
    return Number.isFinite(s) ? s : 0;
}

export function header(headers: any, name: string): string | undefined {
    if (headers == null) return undefined;
    const v = typeof headers.get === "function" ? headers.get(name) : headers[name] ?? headers[name.toLowerCase()];
    return v == null ? undefined : String(v);
}

const num = (v: unknown) => {
    if (v == null || v === "") return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
};

/** Seconds Discord asked to wait, when it said so. */
export function retryAfterOf(raw: any): number | undefined {
    const body = num(raw?.body?.retry_after);
    if (body != null && body >= 0) return body;
    return num(header(raw?.headers, "retry-after"));
}

export const isRateLimit = (raw: any) => statusOf(raw) === 429;
const isTransient = (raw: any) => {
    const s = statusOf(raw);
    return (s === 0 && !(raw instanceof Stopped)) || s >= 500;
};

/* ---------- pacer ---------- */

export type Phase = "idle" | "request" | "delay" | "cooldown" | "paused" | "retry";

export interface PacerState {
    phase: Phase;
    /** ms left in the current wait (0 outside waits) */
    left: number;
    requests: number;
    rateLimits: number;
    /** total ms spent in rate-limit cooldowns */
    cooldownMs: number;
    /** rate limits in a row without a success in between */
    streak: number;
}

export interface PacerOptions {
    delay: Range;
    cooldown: Range;
    /** lowest allowed cooldown; tests lower it, the plugin keeps COOLDOWN_FLOOR_MS */
    floorMs?: number;
    transientRetries?: number;
    random?: () => number;
    now?: () => number;
    /** wait primitive; tests swap in a fake clock */
    sleep?: (ms: number) => Promise<void>;
    onState?: (s: PacerState) => void;
}

export class Pacer {
    paused = false;
    aborted = false;
    readonly state: PacerState = { phase: "idle", left: 0, requests: 0, rateLimits: 0, cooldownMs: 0, streak: 0 };
    private nextAt = 0;
    /** request-delay multiplier, raised by rate limits and decaying back to 1 */
    private backoff = 1;
    private readonly o: Required<Omit<PacerOptions, "onState">> & Pick<PacerOptions, "onState">;

    constructor(opts: PacerOptions) {
        this.o = {
            floorMs: COOLDOWN_FLOOR_MS,
            transientRetries: 3,
            random: Math.random,
            now: Date.now,
            sleep: ms => new Promise(r => setTimeout(r, ms)),
            ...opts
        };
        const floor = this.o.floorMs;
        this.o.cooldown = rangeOf(Math.max(floor, this.o.cooldown.min), Math.max(floor, this.o.cooldown.max));
        this.o.delay = rangeOf(this.o.delay.min, this.o.delay.max);
    }

    private set(phase: Phase, left = 0) {
        this.state.phase = phase;
        this.state.left = Math.max(0, Math.round(left));
        this.o.onState?.(this.state);
    }

    stop() {
        this.aborted = true;
        this.paused = false;
    }

    /** Blocks while paused; throws Stopped once the job is stopped. */
    async gate(): Promise<void> {
        while (this.paused && !this.aborted) {
            this.set("paused");
            await this.o.sleep(TICK_MS);
        }
        if (this.aborted) throw new Stopped();
    }

    /**
     * Waits `ms`, ticking so Stop / Pause react at once. A cooldown keeps counting down while paused;
     * the gate after it still holds the job until Resume.
     */
    async wait(ms: number, phase: Phase): Promise<void> {
        const end = this.o.now() + ms;
        for (let left = ms; left > 0; left = end - this.o.now()) {
            if (this.aborted) throw new Stopped();
            this.set(this.paused && phase !== "cooldown" ? "paused" : phase, left);
            if (this.paused && phase !== "cooldown") {
                await this.gate();
                return this.wait(Math.max(0, end - this.o.now()), phase);
            }
            await this.o.sleep(Math.min(TICK_MS, left));
        }
        if (this.aborted) throw new Stopped();
    }

    /** Cooldown after the n-th rate limit in a row: random, the floor of the draw rising with the streak. */
    cooldownFor(streak: number, retryAfterS?: number): number {
        const { min, max } = this.o.cooldown;
        const lo = min + (max - min) * Math.min(Math.max(streak - 1, 0), 3) / 4;
        const drawn = lo + (max - lo) * this.o.random();
        return Math.round(Math.max(drawn, (retryAfterS ?? 0) * 1000 + 500));
    }

    async request<T>(send: () => Promise<T>): Promise<T> {
        let transient = 0;
        for (; ;) {
            await this.gate();
            const gap = this.nextAt - this.o.now();
            if (gap > 0) await this.wait(gap, "delay");
            await this.gate();

            this.state.requests++;
            this.set("request");
            let res: any, failed = false;
            try {
                res = await send();
            } catch (e) {
                res = e;
                failed = true;
            }
            const now = this.o.now();

            if (isRateLimit(res)) {
                this.state.streak++;
                this.state.rateLimits++;
                this.backoff = Math.min(4, this.backoff * 1.5);
                const ms = this.cooldownFor(this.state.streak, retryAfterOf(res));
                this.state.cooldownMs += ms;
                await this.wait(ms, "cooldown");
                this.nextAt = 0;
                continue;
            }

            if (failed) {
                if (isTransient(res) && transient < this.o.transientRetries) {
                    await this.wait(1000 * 2 ** transient++, "retry");
                    continue;
                }
                this.schedule(now);
                throw res;
            }

            this.state.streak = 0;
            this.backoff = Math.max(1, this.backoff * 0.9);
            this.schedule(now);
            // Bucket empty: wait out its reset instead of walking into a 429.
            if (num(header(res?.headers, "x-ratelimit-remaining")) === 0) {
                const reset = num(header(res?.headers, "x-ratelimit-reset-after"));
                if (reset != null) this.nextAt = Math.max(this.nextAt, now + reset * 1000 + 250 + 500 * this.o.random());
            }
            this.set("idle");
            return res as T;
        }
    }

    private schedule(now: number) {
        this.nextAt = now + randIn(this.o.delay, this.o.random) * this.backoff;
    }
}

export function fmtMs(ms: number): string {
    const s = Math.ceil(ms / 1000);
    return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${s}s`;
}
