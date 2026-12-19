/**
 * The node events `phirepass-server` publishes on Redis, and the rule that
 * decides which viewers might care about one.
 *
 * The server sends `{"v":1,"event","node_id","user_id","org_id"}` on
 * `phirepass:node-events` when an agent signs in (`connected`), sends its first
 * heartbeat (`online`), or goes (`offline`), each after the write it announces
 * (`phirepass-rs/server/src/db/redis.rs`). `/api/nodes/events` passes them on
 * to the browser, which refetches `/api/nodes` rather than trusting them: the
 * list is still decided by `nodeScope`, and an event only says when to ask.
 *
 * Import-free, so `node --test` can reach it.
 */

export const NODE_EVENTS_CHANNEL = 'phirepass:node-events';

export type NodeEventKind = 'connected' | 'online' | 'offline';

export interface NodeEvent {
    event: NodeEventKind;
    nodeId: string;
    userId: string;
    /** Null for a node the organisation backfill has not reached. */
    orgId: string | null;
}

const KINDS: ReadonlySet<string> = new Set(['connected', 'online', 'offline']);

/** The event, or null for anything this build does not understand. */
export function parseNodeEvent(raw: string): NodeEvent | null {
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!value || typeof value !== 'object') return null;
    const v = value as Record<string, unknown>;
    if (v.v !== 1) return null;
    if (typeof v.event !== 'string' || !KINDS.has(v.event)) return null;
    if (typeof v.node_id !== 'string' || !v.node_id) return null;
    if (typeof v.user_id !== 'string' || !v.user_id) return null;
    if (v.org_id !== null && typeof v.org_id !== 'string') return null;
    return {
        event: v.event as NodeEventKind,
        nodeId: v.node_id,
        userId: v.user_id,
        orgId: v.org_id,
    };
}

/**
 * Whether this viewer could possibly see the node, decided without a query.
 *
 * Only ever used to *discard*: an event that passes still has to name a node
 * in the viewer's `nodeScope` before it is sent. Every way a node reaches a
 * viewer is inside the viewer's current workspace — their own, a colleague's
 * the role covers, or a share, which `node_shares.org_id` ties to the
 * workspace that owns the node — so another workspace's events can be dropped
 * here. A node with no organisation is visible to its owner only, the same
 * NULL arm `scope.ts` keeps.
 */
export function mayConcern(event: NodeEvent, viewer: { userId: string; orgId: string }): boolean {
    return event.orgId === null ? event.userId === viewer.userId : event.orgId === viewer.orgId;
}

/** One Server-Sent Events message. */
export function sseMessage(event: string, data: unknown): string {
    return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
