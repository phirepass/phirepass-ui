import assert from 'node:assert/strict';
import { test } from 'node:test';

import { startVisibleInterval, type Timers, type VisibilitySource } from './visible-interval.ts';

/** A document whose visibility the test flips by hand. */
function fakeDocument(hidden: boolean) {
    const listeners = new Set<() => void>();
    const doc = {
        hidden,
        addEventListener: (_: 'visibilitychange', fn: () => void) => { listeners.add(fn); },
        removeEventListener: (_: 'visibilitychange', fn: () => void) => { listeners.delete(fn); },
    };
    return {
        doc: doc as VisibilitySource,
        listeners,
        set(next: boolean) {
            doc.hidden = next;
            for (const fn of [...listeners]) fn();
        },
    };
}

/** A clock and interval table the test advances by hand. */
function fakeTimers() {
    let now = 0;
    let nextId = 1;
    const live = new Map<number, { fn: () => void; ms: number; due: number }>();
    const timers: Timers = {
        setInterval: (fn, ms) => { const id = nextId++; live.set(id, { fn, ms, due: now + ms }); return id; },
        clearInterval: (handle) => { live.delete(handle as number); },
        now: () => now,
    };
    return {
        timers,
        live,
        advance(ms: number) {
            const end = now + ms;
            for (;;) {
                const next = [...live.values()].sort((a, b) => a.due - b.due)[0];
                if (!next || next.due > end) break;
                now = next.due;
                next.due += next.ms;
                next.fn();
            }
            now = end;
        },
    };
}

test('a visible page polls on the interval and not before', () => {
    const { doc } = fakeDocument(false);
    const clock = fakeTimers();
    let ticks = 0;

    startVisibleInterval(() => { ticks++; }, 15_000, doc, clock.timers);

    assert.equal(ticks, 0, 'the caller owns the first load');
    clock.advance(45_000);
    assert.equal(ticks, 3);
});

test('a hidden page does not poll at all', () => {
    const page = fakeDocument(false);
    const clock = fakeTimers();
    let ticks = 0;

    startVisibleInterval(() => { ticks++; }, 15_000, page.doc, clock.timers);
    clock.advance(15_000);
    page.set(true);
    clock.advance(8 * 60 * 60 * 1000);

    assert.equal(ticks, 1, 'an overnight background tab costs nothing');
    assert.equal(clock.live.size, 0);
});

test('showing the page again refreshes stale data at once, then resumes', () => {
    const page = fakeDocument(false);
    const clock = fakeTimers();
    let ticks = 0;

    startVisibleInterval(() => { ticks++; }, 15_000, page.doc, clock.timers);
    page.set(true);
    clock.advance(60_000);
    page.set(false);

    assert.equal(ticks, 1, 'one immediate refresh on return');
    clock.advance(15_000);
    assert.equal(ticks, 2, 'and the interval restarts from there');
});

test('flicking between tabs does not burst requests', () => {
    const page = fakeDocument(false);
    const clock = fakeTimers();
    let ticks = 0;

    startVisibleInterval(() => { ticks++; }, 15_000, page.doc, clock.timers);
    for (let i = 0; i < 10; i++) {
        clock.advance(500);
        page.set(true);
        clock.advance(500);
        page.set(false);
    }

    assert.equal(ticks, 0, 'data is still fresh, so nothing is refetched');
    assert.equal(clock.live.size, 1, 'and only one interval is ever live');
});

test('a page that starts hidden waits until it is shown', () => {
    const page = fakeDocument(true);
    const clock = fakeTimers();
    let ticks = 0;

    startVisibleInterval(() => { ticks++; }, 15_000, page.doc, clock.timers);
    clock.advance(60_000);
    assert.equal(ticks, 0);

    page.set(false);
    assert.equal(ticks, 1);
});

test('stopping clears the timer and the listener', () => {
    const page = fakeDocument(false);
    const clock = fakeTimers();

    const stop = startVisibleInterval(() => {}, 15_000, page.doc, clock.timers);
    stop();

    assert.equal(clock.live.size, 0);
    assert.equal(page.listeners.size, 0);
});

test('without a document it is a plain interval', () => {
    const clock = fakeTimers();
    let ticks = 0;

    const stop = startVisibleInterval(() => { ticks++; }, 1_000, undefined, clock.timers);
    clock.advance(3_000);
    stop();

    assert.equal(ticks, 3);
    assert.equal(clock.live.size, 0);
});
