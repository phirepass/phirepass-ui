import type { TunnelNode } from '../types/node';

/**
 * A short CPU history per node, kept in the browser.
 *
 * The server stores no metric history — a node's stats are only ever its
 * latest heartbeat — so the trend on a card is built here, one sample per
 * `/api/nodes` poll (every 15s while the tab is visible). It covers what this
 * browser has seen: about ten minutes at most, and nothing for the time the
 * tab was hidden or closed. It lives in `sessionStorage`, so a reload keeps the
 * line but a new tab starts empty, and no sample is ever invented to fill it.
 *
 * Pure functions only; the React binding is `use-cpu-history.ts`.
 */

/** [epoch ms, CPU percent] */
export type CpuSample = readonly [number, number];
export type CpuHistory = Readonly<Record<string, readonly CpuSample[]>>;

/** Key under which the fleet's mean CPU (online nodes only) is kept. */
export const FLEET_KEY = '__fleet__';

/** 40 samples at the 15s poll is ten minutes. */
export const MAX_SAMPLES = 40;
/** Older than this, a sample says nothing about now; it is dropped. */
export const MAX_AGE_MS = 30 * 60_000;
/**
 * Two samples closer than this are the same reading arriving twice (a poll
 * and a manual refresh, or React re-running an effect); the second is skipped.
 */
export const MIN_GAP_MS = 5_000;

function clampPercent(value: number): number {
    return Math.max(0, Math.min(100, value));
}

function push(series: readonly CpuSample[] | undefined, sample: CpuSample, now: number): readonly CpuSample[] {
    const kept = (series ?? []).filter(([t]) => now - t <= MAX_AGE_MS && t <= now);
    const last = kept[kept.length - 1];
    if (last && sample[0] - last[0] < MIN_GAP_MS) {
        return kept.length === (series ?? []).length ? (series ?? kept) : kept;
    }
    const next = [...kept, sample];
    return next.length > MAX_SAMPLES ? next.slice(next.length - MAX_SAMPLES) : next;
}

/**
 * Folds one poll's nodes into the history. Offline nodes get no sample — their
 * stats are the last heartbeat, not a reading — so their line simply stops.
 * Nodes no longer in the list are dropped. Returns the same object when
 * nothing changed, so subscribers can compare by reference.
 */
export function appendSamples(history: CpuHistory, nodes: readonly TunnelNode[], now: number): CpuHistory {
    const next: Record<string, readonly CpuSample[]> = {};
    const online = nodes.filter((node) => node.is_online && Number.isFinite(node.stats?.host_cpu));
    const onlineIds = new Set(online.map((node) => node.id));

    for (const node of nodes) {
        const previous = history[node.id];
        if (onlineIds.has(node.id)) {
            next[node.id] = push(previous, [now, clampPercent(node.stats.host_cpu)], now);
        } else if (previous) {
            const kept = previous.filter(([t]) => now - t <= MAX_AGE_MS);
            if (kept.length) next[node.id] = kept.length === previous.length ? previous : kept;
        }
    }

    if (online.length) {
        const mean = online.reduce((sum, node) => sum + clampPercent(node.stats.host_cpu), 0) / online.length;
        next[FLEET_KEY] = push(history[FLEET_KEY], [now, mean], now);
    } else if (history[FLEET_KEY]) {
        next[FLEET_KEY] = history[FLEET_KEY];
    }

    const keys = Object.keys(next);
    const unchanged = keys.length === Object.keys(history).length
        && keys.every((key) => history[key] === next[key]);
    return unchanged ? history : next;
}

/** Reads a stored history, discarding anything malformed or stale. */
export function parseStoredHistory(raw: string | null, now: number): CpuHistory {
    if (!raw) return {};
    try {
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        const out: Record<string, readonly CpuSample[]> = {};
        for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
            if (!Array.isArray(value)) continue;
            const samples = value
                .filter((entry): entry is [number, number] =>
                    Array.isArray(entry)
                    && entry.length === 2
                    && Number.isFinite(entry[0])
                    && Number.isFinite(entry[1]))
                .filter(([t]) => now - t <= MAX_AGE_MS && t <= now)
                .map(([t, cpu]) => [t, clampPercent(cpu)] as const)
                .slice(-MAX_SAMPLES);
            if (samples.length) out[key] = samples;
        }
        return out;
    } catch {
        return {};
    }
}

/** The shortest window a trend is drawn over, so two samples are not a full-width line. */
export const MIN_WINDOW_MS = 2 * 60_000;
/** The longest: what the buffer holds at the 15s poll. */
export const MAX_WINDOW_MS = 10 * 60_000;

/**
 * The time a trend is drawn over: what the samples actually cover, within
 * [MIN_WINDOW_MS, MAX_WINDOW_MS]. The caller labels it, so the line can fill
 * the width without claiming more history than there is.
 */
export function trendWindowMs(samples: readonly CpuSample[]): number {
    if (samples.length < 2) return MIN_WINDOW_MS;
    const covered = samples[samples.length - 1][0] - samples[0][0];
    return Math.min(MAX_WINDOW_MS, Math.max(MIN_WINDOW_MS, covered));
}

/**
 * The vertical range: fitted to the readings, but never narrower than
 * `minSpan` percentage points, so a machine idling between 3% and 4% draws a
 * near-flat line rather than a mountain range.
 */
export function trendRange(values: readonly number[], minSpan = 20): [number, number] {
    if (!values.length) return [0, 100];
    const low = Math.min(...values);
    const high = Math.max(...values);
    const pad = Math.max(0, minSpan - (high - low)) / 2;
    let bottom = low - pad - 2;
    let top = high + pad + 2;
    if (bottom < 0) { top -= bottom; bottom = 0; }
    if (top > 100) { bottom = Math.max(0, bottom - (top - 100)); top = 100; }
    return [bottom, top];
}

/** "2 min", "7 min", "10 min" — the label for `trendWindowMs`. */
export function trendWindowLabel(samples: readonly CpuSample[]): string {
    return `${Math.round(trendWindowMs(samples) / 60_000)} min`;
}
