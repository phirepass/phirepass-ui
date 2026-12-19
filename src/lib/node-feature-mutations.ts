import initChannel, { Channel } from 'phirepass-channel';
import { fetchWebSocketToken, type MutationTarget } from './service-mutations';

/**
 * Switching a per-node feature and waking a device both run over the channel,
 * like service changes: the server checks `may_configure` and the agent's
 * version and availability, and tells the agent at once.
 *
 * `set_node_feature` and `wake_device` arrived in the channel with these
 * frames. The interface below names them until the pinned `phirepass-channel`
 * declares them; an older channel build fails loudly here rather than sending
 * nothing.
 */
interface LanChannel {
    set_node_feature(nodeId: string, key: string, enabled: boolean, msgId: number | null): void;
    wake_device(nodeId: string, deviceId: string, msgId: number | null): void;
}

const FEATURE_TIMEOUT_MS = 35_000;
/**
 * A wake keeps its channel open for minutes, and the server drops a browser
 * connection that has said nothing for 120 s — the verdict would then have
 * nobody to go to. The widgets beat at the same rate.
 */
const HEARTBEAT_MS = 30_000;
/** The agent watches for three minutes; the server gives up at 200 s. */
const WAKE_TIMEOUT_MS = 215_000;

/** Where a wake has got to, as `WakeDeviceProgress.phase` carries it. */
export type WakePhase =
    | { phase: 'Sent' }
    | { phase: 'Woke'; after_secs: number; ip: string | null }
    | { phase: 'NoAnswer' }
    | { phase: 'Failed'; error: string }
    /** It answered before the packet went out: awake already. */
    | { phase: 'AlreadyAwake' }
    | { phase: 'Unknown' };

export function isFinalPhase(phase: WakePhase): boolean {
    return phase.phase === 'Woke'
        || phase.phase === 'NoAnswer'
        || phase.phase === 'Failed'
        || phase.phase === 'AlreadyAwake';
}

function lan(channel: Channel): LanChannel {
    const candidate = channel as unknown as Partial<LanChannel>;
    if (typeof candidate.set_node_feature !== 'function' || typeof candidate.wake_device !== 'function') {
        throw new Error('This dashboard’s channel is too old for node features; reload the page.');
    }
    return candidate as LanChannel;
}

/**
 * Opens an authenticated channel to the node's server, runs `start`, and
 * resolves with whatever `listen` settles on.
 */
async function onChannel<T>(
    endpoint: string,
    node: MutationTarget,
    timeoutMs: number,
    start: (channel: LanChannel, nodeId: string) => void,
    listen: (channel: Channel, settle: (outcome: () => T | never) => void) => void,
): Promise<T> {
    const token = await fetchWebSocketToken();
    await initChannel();
    const channel = new Channel(endpoint, node.id, node.server_id ?? null);
    const methods = lan(channel);

    return new Promise<T>((resolve, reject) => {
        let settled = false;
        const settle = (outcome: () => T | never) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            channel.stop_heartbeat();
            try {
                resolve(outcome());
            } catch (err) {
                reject(err);
            }
            channel.disconnect();
        };
        const timer = setTimeout(() => settle(() => { throw new Error('The node did not answer in time.'); }), timeoutMs);

        channel.on_connection_error(() => settle(() => { throw new Error('Could not reach the server.'); }));
        channel.on_connection_close(() => settle(() => { throw new Error('The connection closed unexpectedly.'); }));
        channel.on_connection_open(() => channel.authenticate(token, node.id));
        channel.on_protocol_message_type('AuthSuccess', () => {
            channel.start_heartbeat(HEARTBEAT_MS);
            start(methods, node.id);
        });
        channel.on_protocol_message_type('Error', (data: { message?: string }) =>
            settle(() => { throw new Error(data.message ?? 'The server returned an error.'); }));
        listen(channel, settle);
        channel.connect();
    });
}

/** Switches `key` on or off for the node; rejects with the server's reason when refused. */
export async function setNodeFeature(
    endpoint: string,
    node: MutationTarget,
    key: string,
    enabled: boolean,
): Promise<void> {
    await onChannel<void>(
        endpoint,
        node,
        FEATURE_TIMEOUT_MS,
        (channel, nodeId) => channel.set_node_feature(nodeId, key, enabled, null),
        (channel, settle) => {
            channel.on_protocol_message_type(
                'SetNodeFeatureResponse',
                (data: { key?: string; error?: string | null }) => {
                    if (data.key !== key) return;
                    settle(() => {
                        if (data.error) throw new Error(data.error);
                    });
                },
            );
        },
    );
}

/**
 * Wakes `deviceId` through the node. `onPhase` hears every phase; the promise
 * settles with the final one (`Woke`, `NoAnswer`, `Failed` or `AlreadyAwake`).
 */
export async function wakeDevice(
    endpoint: string,
    node: MutationTarget,
    deviceId: string,
    onPhase?: (phase: WakePhase) => void,
): Promise<WakePhase> {
    return onChannel<WakePhase>(
        endpoint,
        node,
        WAKE_TIMEOUT_MS,
        (channel, nodeId) => channel.wake_device(nodeId, deviceId, null),
        (channel, settle) => {
            channel.on_protocol_message_type(
                'WakeDeviceProgress',
                (data: { device_id?: string; phase?: WakePhase }) => {
                    if (data.device_id !== deviceId || !data.phase) return;
                    const phase = data.phase;
                    onPhase?.(phase);
                    if (isFinalPhase(phase)) settle(() => phase);
                },
            );
        },
    );
}
