import type { RedisClientType } from 'redis';
import { getRedisClient } from '@/app/lib/redis';
import { NODE_EVENTS_CHANNEL, parseNodeEvent, type NodeEvent } from '@/app/lib/node-event';

/**
 * One Redis subscription per process, shared by every open `/api/nodes/events`
 * stream.
 *
 * A connection in subscribe mode can do nothing else, so it is a `duplicate()`
 * of the shared client, made once and kept: a dashboard reconnects its stream
 * every few minutes, and tearing the subscription down whenever the last one
 * closed would only make the next one pay for it again. node-redis re-subscribes
 * on its own after a reconnect.
 */

type Listener = (event: NodeEvent) => void;

const listeners = new Set<Listener>();
let subscriber: RedisClientType | null = null;
let starting: Promise<boolean> | null = null;

function fanOut(message: string) {
    const event = parseNodeEvent(message);
    if (!event) return;
    for (const listener of listeners) {
        try {
            listener(event);
        } catch (error) {
            console.warn('[node-events] listener failed', error);
        }
    }
}

async function ensureSubscribed(): Promise<boolean> {
    if (subscriber) return true;
    starting ??= (async () => {
        const client = await getRedisClient();
        if (!client) return false;
        const sub = client.duplicate() as RedisClientType;
        sub.on('error', (error) => console.warn('[node-events] subscriber error', error));
        await sub.connect();
        await sub.subscribe(NODE_EVENTS_CHANNEL, fanOut);
        subscriber = sub;
        return true;
    })().catch((error) => {
        console.warn('[node-events] could not subscribe', error);
        return false;
    }).finally(() => {
        starting = null;
    });
    return starting;
}

/**
 * Calls `listener` for every node event until the returned function is
 * called. Resolves to null when Redis is not configured or unreachable, which
 * the caller reports so the browser falls back to polling alone.
 */
export async function onNodeEvent(listener: Listener): Promise<(() => void) | null> {
    if (!(await ensureSubscribed())) return null;
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
