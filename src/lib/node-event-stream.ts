/**
 * Listens to `/api/nodes/events` and says when the node list is worth
 * fetching again: an agent signed in, came online or went.
 *
 * The events are a hint, not data. The caller answers one by refetching
 * `/api/nodes`, which still decides what is listed; its own poll carries on
 * underneath, so a missed event (a dropped stream, Redis down) costs only the
 * wait until the next poll.
 *
 * - A burst becomes one refetch: `connected` and `online` arrive a heartbeat
 *   apart, and a fleet restarting sends many at once.
 * - A hidden tab fetches nothing; it notes that something changed and fetches
 *   once when it is shown again, like `startVisibleInterval`.
 * - `EventSource` reconnects on its own after a drop, and the server ends each
 *   stream after a few minutes so the reconnect re-checks the session.
 *
 * Import-free and given its `EventSource`, document and timers, so `node --test`
 * can drive it.
 */

export interface EventSourceLike {
    addEventListener(type: string, listener: () => void): void;
    close(): void;
}

export interface VisibilityDoc {
    readonly hidden: boolean;
    addEventListener(type: 'visibilitychange', listener: () => void): void;
    removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface DebounceTimers {
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
}

/** Long enough to fold a burst into one request, short enough to feel instant. */
export const NODE_EVENT_DEBOUNCE_MS = 300;

export interface NodeEventStreamOptions {
    onChange: () => void;
    open?: (url: string) => EventSourceLike | null;
    doc?: VisibilityDoc;
    timers?: DebounceTimers;
}

const browserTimers: DebounceTimers = {
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function openBrowserEventSource(url: string): EventSourceLike | null {
    return typeof EventSource === 'undefined' ? null : new EventSource(url);
}

/** Starts listening; returns the function that stops it. */
export function watchNodeEvents({
    onChange,
    open = openBrowserEventSource,
    doc = typeof document === 'undefined' ? undefined : document,
    timers = browserTimers,
}: NodeEventStreamOptions): () => void {
    const source = open('/api/nodes/events');
    if (!source) return () => {};

    let pending: unknown = null;
    let changedWhileHidden = false;

    const fire = () => {
        pending = null;
        onChange();
    };

    const onNode = () => {
        if (doc?.hidden) {
            changedWhileHidden = true;
            return;
        }
        if (pending !== null) timers.clearTimeout(pending);
        pending = timers.setTimeout(fire, NODE_EVENT_DEBOUNCE_MS);
    };

    const onVisibility = () => {
        if (doc && !doc.hidden && changedWhileHidden) {
            changedWhileHidden = false;
            onChange();
        }
    };

    source.addEventListener('node', onNode);
    doc?.addEventListener('visibilitychange', onVisibility);

    return () => {
        if (pending !== null) timers.clearTimeout(pending);
        pending = null;
        doc?.removeEventListener('visibilitychange', onVisibility);
        source.close();
    };
}
