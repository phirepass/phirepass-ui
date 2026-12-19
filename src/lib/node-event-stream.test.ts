import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NODE_EVENT_DEBOUNCE_MS, watchNodeEvents, type DebounceTimers, type EventSourceLike, type VisibilityDoc } from './node-event-stream.ts';

function fakeSource() {
    const listeners = new Map<string, () => void>();
    const source: EventSourceLike & { emit(type: string): void; closed: boolean; url?: string } = {
        closed: false,
        addEventListener(type, listener) { listeners.set(type, listener); },
        close() { this.closed = true; },
        emit(type) { listeners.get(type)?.(); },
    };
    return source;
}

function fakeDoc(hidden = false) {
    let listener: (() => void) | null = null;
    const doc: VisibilityDoc & { hidden: boolean; show(): void; hide(): void; listening(): boolean } = {
        hidden,
        addEventListener(_type, l) { listener = l; },
        removeEventListener() { listener = null; },
        show() { this.hidden = false; listener?.(); },
        hide() { this.hidden = true; listener?.(); },
        listening: () => listener !== null,
    };
    return doc;
}

function fakeTimers() {
    let now = 0;
    const queue: { at: number; fn: () => void; id: number }[] = [];
    let nextId = 1;
    const timers: DebounceTimers & { advance(ms: number): void; pending(): number } = {
        setTimeout(fn, ms) { const id = nextId++; queue.push({ at: now + ms, fn, id }); return id; },
        clearTimeout(handle) { const i = queue.findIndex((t) => t.id === handle); if (i >= 0) queue.splice(i, 1); },
        advance(ms) {
            now += ms;
            for (const t of queue.filter((t) => t.at <= now)) {
                queue.splice(queue.indexOf(t), 1);
                t.fn();
            }
        },
        pending: () => queue.length,
    };
    return timers;
}

function setup(hidden = false) {
    const source = fakeSource();
    const doc = fakeDoc(hidden);
    const timers = fakeTimers();
    let changes = 0;
    const stop = watchNodeEvents({
        onChange: () => { changes += 1; },
        open: (url) => { source.url = url; return source; },
        doc,
        timers,
    });
    return { source, doc, timers, stop, changes: () => changes };
}

test('a node event refetches once the burst is over', () => {
    const t = setup();
    assert.equal(t.source.url, '/api/nodes/events');
    t.source.emit('node');
    t.timers.advance(NODE_EVENT_DEBOUNCE_MS - 1);
    assert.equal(t.changes(), 0);
    t.timers.advance(1);
    assert.equal(t.changes(), 1);
});

test('connected then online a moment later is one refetch, not two', () => {
    const t = setup();
    t.source.emit('node');
    t.timers.advance(100);
    t.source.emit('node');
    t.timers.advance(NODE_EVENT_DEBOUNCE_MS);
    assert.equal(t.changes(), 1);
});

test('the stream\'s own messages are not node changes', () => {
    const t = setup();
    t.source.emit('ready');
    t.source.emit('unavailable');
    t.timers.advance(10 * NODE_EVENT_DEBOUNCE_MS);
    assert.equal(t.changes(), 0);
});

test('a hidden tab fetches nothing, then once when shown', () => {
    const t = setup(true);
    t.source.emit('node');
    t.source.emit('node');
    t.timers.advance(10 * NODE_EVENT_DEBOUNCE_MS);
    assert.equal(t.changes(), 0);
    t.doc.show();
    assert.equal(t.changes(), 1);
    t.doc.hide();
    t.doc.show();
    assert.equal(t.changes(), 1, 'shown again with nothing new');
});

test('stopping closes the stream and drops a refetch still waiting', () => {
    const t = setup();
    t.source.emit('node');
    t.stop();
    t.timers.advance(10 * NODE_EVENT_DEBOUNCE_MS);
    assert.equal(t.changes(), 0);
    assert.equal(t.source.closed, true);
    assert.equal(t.doc.listening(), false);
});

test('without EventSource (server render, old browser) it does nothing', () => {
    let changes = 0;
    const stop = watchNodeEvents({ onChange: () => { changes += 1; }, open: () => null });
    stop();
    assert.equal(changes, 0);
});
