/**
 * `setInterval` that only runs while the page is visible.
 *
 * Every dashboard page polls every fifteen seconds, and a browser keeps firing
 * a background tab's interval (throttled to once a minute at most, which still
 * runs the whole query set). A tab left open on the monitor overview overnight
 * was ~5,800 overview aggregates against the database with nobody looking.
 *
 * Hidden: the timer is cleared, so nothing runs. Visible again: `tick` runs at
 * once — the data on screen may be minutes old — but only if a full interval
 * has passed since the last one, so flicking between tabs does not turn into a
 * burst of requests. Then the interval restarts from that moment.
 *
 * Import-free and given its document and clock, so `node --test` can drive it.
 */
export interface VisibilitySource {
    readonly hidden: boolean;
    addEventListener(type: 'visibilitychange', listener: () => void): void;
    removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface Timers {
    setInterval(fn: () => void, ms: number): unknown;
    clearInterval(handle: unknown): void;
    now(): number;
}

const browserTimers: Timers = {
    setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
    clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
    now: () => Date.now(),
};

/**
 * Starts polling; returns the function that stops it.
 *
 * Does **not** run `tick` immediately — callers already do their own first
 * load, with its own loading state. It only owns the repeats.
 */
export function startVisibleInterval(
    tick: () => void,
    intervalMs: number,
    doc: VisibilitySource | undefined = typeof document === 'undefined' ? undefined : document,
    timers: Timers = browserTimers,
): () => void {
    let handle: unknown = null;
    let lastRun = timers.now();

    const run = () => {
        lastRun = timers.now();
        tick();
    };

    const start = () => {
        if (handle === null) handle = timers.setInterval(run, intervalMs);
    };

    const stop = () => {
        if (handle !== null) {
            timers.clearInterval(handle);
            handle = null;
        }
    };

    // No document (tests, server render): behave like a plain interval.
    if (!doc) {
        start();
        return stop;
    }

    const onVisibility = () => {
        if (doc.hidden) {
            stop();
            return;
        }
        if (timers.now() - lastRun >= intervalMs) run();
        start();
    };

    if (!doc.hidden) start();
    doc.addEventListener('visibilitychange', onVisibility);

    return () => {
        stop();
        doc.removeEventListener('visibilitychange', onVisibility);
    };
}
