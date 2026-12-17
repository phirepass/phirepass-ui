import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { TunnelNode } from '../types/node';

import {
    FLEET_KEY,
    MAX_AGE_MS,
    MAX_SAMPLES,
    MIN_GAP_MS,
    MAX_WINDOW_MS,
    MIN_WINDOW_MS,
    appendSamples,
    trendRange,
    trendWindowMs,
    parseStoredHistory,
    type CpuHistory,
} from './cpu-history.ts';

const T0 = Date.parse('2026-12-14T10:00:00Z');

function node(id: string, cpu: number, online = true): TunnelNode {
    return { id, is_online: online, stats: { host_cpu: cpu } } as unknown as TunnelNode;
}

test('an online node gains a sample per poll, and the fleet its mean', () => {
    let h: CpuHistory = {};
    h = appendSamples(h, [node('a', 10), node('b', 30)], T0);
    h = appendSamples(h, [node('a', 20), node('b', 40)], T0 + 15_000);
    assert.deepEqual(h.a, [[T0, 10], [T0 + 15_000, 20]]);
    assert.deepEqual(h[FLEET_KEY], [[T0, 20], [T0 + 15_000, 30]]);
});

test('an offline node gets no sample, and is left out of the fleet mean', () => {
    let h: CpuHistory = appendSamples({}, [node('a', 10), node('b', 90)], T0);
    h = appendSamples(h, [node('a', 12), node('b', 90, false)], T0 + 15_000);
    assert.deepEqual(h.b, [[T0, 90]]);
    const fleet = h[FLEET_KEY] ?? [];
    assert.deepEqual(fleet[fleet.length - 1], [T0 + 15_000, 12]);
});

test('a reading within the minimum gap is the same poll twice, and is skipped', () => {
    const h1 = appendSamples({}, [node('a', 10)], T0);
    const h2 = appendSamples(h1, [node('a', 50)], T0 + MIN_GAP_MS - 1);
    assert.equal(h2, h1, 'unchanged history is returned by reference');
});

test('the series is capped, oldest dropped first', () => {
    let h: CpuHistory = {};
    for (let i = 0; i < MAX_SAMPLES + 5; i += 1) {
        h = appendSamples(h, [node('a', i)], T0 + i * 15_000);
    }
    assert.equal(h.a.length, MAX_SAMPLES);
    assert.equal(h.a[0][1], 5);
});

test('samples older than the window are dropped', () => {
    const h1 = appendSamples({}, [node('a', 10)], T0);
    const h2 = appendSamples(h1, [node('a', 20)], T0 + MAX_AGE_MS + 1);
    assert.deepEqual(h2.a, [[T0 + MAX_AGE_MS + 1, 20]]);
});

test('a node removed from the list is forgotten', () => {
    const h1 = appendSamples({}, [node('a', 10), node('b', 20)], T0);
    const h2 = appendSamples(h1, [node('a', 11)], T0 + 15_000);
    assert.equal(h2.b, undefined);
});

test('readings are clamped to 0..100', () => {
    const h = appendSamples({}, [node('a', 140), node('b', -3)], T0);
    assert.equal(h.a[0][1], 100);
    assert.equal(h.b[0][1], 0);
});

test('stored history is parsed defensively', () => {
    assert.deepEqual(parseStoredHistory(null, T0), {});
    assert.deepEqual(parseStoredHistory('not json', T0), {});
    assert.deepEqual(parseStoredHistory('[1,2]', T0), {});
    const raw = JSON.stringify({
        a: [[T0 - 1000, 40], ['x', 1], [T0 - MAX_AGE_MS - 1, 5], [T0 + 60_000, 9]],
        b: 'nope',
        c: [],
    });
    assert.deepEqual(parseStoredHistory(raw, T0), { a: [[T0 - 1000, 40]] });
});

test('the trend window is what the samples cover, within 2–10 minutes', () => {
    assert.equal(trendWindowMs([]), MIN_WINDOW_MS);
    assert.equal(trendWindowMs([[T0, 1], [T0 + 30_000, 2]]), MIN_WINDOW_MS);
    assert.equal(trendWindowMs([[T0, 1], [T0 + 5 * 60_000, 2]]), 5 * 60_000);
    assert.equal(trendWindowMs([[T0, 1], [T0 + 25 * 60_000, 2]]), MAX_WINDOW_MS);
});

test('the trend range never spans less than the minimum, and stays within 0–100', () => {
    const [b1, t1] = trendRange([3, 4]);
    assert.ok(t1 - b1 >= 20);
    assert.ok(b1 >= 0);
    const [b2, t2] = trendRange([98, 99]);
    assert.ok(t2 <= 100 && t2 - b2 >= 20);
    const [b3, t3] = trendRange([10, 90]);
    assert.ok(b3 <= 10 && t3 >= 90);
});
