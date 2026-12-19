import { json_response } from '@/app/lib/framework';
import { authzErrorStatus, nodeScope, requireSession, type Session } from '@/app/lib/authz';
import { query } from '@/app/lib/db';
import { mayConcern, sseMessage } from '@/app/lib/node-event';
import { onNodeEvent } from '@/app/lib/node-events';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** A comment line this often, so no proxy between here and the browser idles the stream out. */
const KEEPALIVE_MS = 25_000;
/**
 * The longest a stream lives. The browser reconnects on its own, and that
 * reconnect is a fresh `requireSession`, so a suspended member or a withdrawn
 * share stops receiving events within this, without the stream re-checking.
 */
const MAX_LIFETIME_MS = 10 * 60_000;
/** How soon after the last look a node this stream has not seen may cause another. */
const RESCOPE_MIN_GAP_MS = 5_000;
/** What `EventSource` waits before reconnecting: soon normally, slowly when there is nothing to hear. */
const RETRY_MS = 3_000;
const RETRY_UNAVAILABLE_MS = 5 * 60_000;

/** The nodes this session may see, by the same predicate as `/api/nodes`. */
async function visibleNodeIds(session: Session): Promise<Set<string>> {
    const scope = nodeScope(session, 'n');
    const result = await query(`SELECT n.id FROM nodes n WHERE ${scope.sql}`, scope.params);
    return new Set((result.rows as { id: string }[]).map((row) => row.id));
}

/**
 * Node arrivals and departures as Server-Sent Events: `event: node`,
 * `data: {"id","event"}` for a node this session can see. The browser answers
 * one by refetching `/api/nodes`, which stays the only thing that decides what
 * is listed.
 *
 * An event is sent only for a node in this session's `nodeScope`. Another
 * workspace's events are dropped by `mayConcern` without a query; a node in
 * this workspace that the stream has not seen (most likely one just enrolled)
 * makes it look again, at most once every `RESCOPE_MIN_GAP_MS`.
 */
export async function GET(req: Request) {
    let session: Session;
    let visible: Set<string>;
    try {
        session = await requireSession();
        visible = await visibleNodeIds(session);
    } catch (e) {
        const { status, body } = authzErrorStatus(e);
        return json_response(body, status);
    }

    const encoder = new TextEncoder();
    let close = () => {};

    const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
            let closed = false;
            // Set once the stream is open; cleared by `close`, which may run first.
            const timers: {
                keepalive?: ReturnType<typeof setInterval>;
                lifetime?: ReturnType<typeof setTimeout>;
            } = {};
            let unsubscribe: (() => void) | null = null;

            close = () => {
                if (closed) return;
                closed = true;
                clearInterval(timers.keepalive);
                clearTimeout(timers.lifetime);
                unsubscribe?.();
                req.signal.removeEventListener('abort', close);
                try {
                    controller.close();
                } catch {
                    // Already closed by the client going away.
                }
            };

            const send = (text: string) => {
                if (closed) return;
                try {
                    controller.enqueue(encoder.encode(text));
                } catch {
                    close();
                }
            };

            let lastRescope = Date.now();
            let rescoping = false;

            unsubscribe = await onNodeEvent((event) => {
                if (!mayConcern(event, session)) return;
                const forward = () => send(sseMessage('node', { id: event.nodeId, event: event.event }));
                if (visible.has(event.nodeId)) {
                    forward();
                    return;
                }
                if (rescoping || Date.now() - lastRescope < RESCOPE_MIN_GAP_MS) return;
                rescoping = true;
                lastRescope = Date.now();
                visibleNodeIds(session)
                    .then((ids) => {
                        visible = ids;
                        if (visible.has(event.nodeId)) forward();
                    })
                    .catch((error) => console.warn('[nodes/events] could not refresh the visible nodes', error))
                    .finally(() => {
                        rescoping = false;
                    });
            });

            if (closed) {
                unsubscribe?.();
                return;
            }

            if (!unsubscribe) {
                // No Redis to listen to. Say so, and ask the browser not to
                // retry for a while: its poll carries on regardless.
                send(`retry: ${RETRY_UNAVAILABLE_MS}\n\n`);
                send(sseMessage('unavailable', {}));
                close();
                return;
            }

            send(`retry: ${RETRY_MS}\n\n`);
            send(sseMessage('ready', {}));
            timers.keepalive = setInterval(() => send(': keepalive\n\n'), KEEPALIVE_MS);
            timers.lifetime = setTimeout(close, MAX_LIFETIME_MS);
            req.signal.addEventListener('abort', close);
        },
        cancel() {
            close();
        },
    });

    return new Response(stream, {
        headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            // `no-transform` keeps any compression layer from buffering it.
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
        },
    });
}
