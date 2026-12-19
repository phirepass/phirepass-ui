/**
 * Per-node features the Features tab can switch on, and the first agent that
 * understands each. Import-free, so `node --test` can load it.
 *
 * This is the dashboard's copy of `CATALOGUE` in
 * `phirepass-rs/common/src/protocol/features.rs`; `node-features.test.ts`
 * reads that file and fails if the keys or versions drift apart. The server
 * refuses to switch a feature on for an older agent whatever this says, so a
 * stale copy costs an unhelpful button, never a wrong answer.
 */

export const LAN_DISCOVERY = 'lan.discovery';
export const LAN_WAKE = 'lan.wake';

export interface NodeFeatureSpec {
    key: string;
    title: string;
    description: string;
    minAgentVersion: string;
}

export const NODE_FEATURES: readonly NodeFeatureSpec[] = [
    {
        key: LAN_DISCOVERY,
        title: 'Device discovery',
        description:
            'Finds the devices on this node’s network and watches whether they are online. '
            + 'Every few minutes the node pokes each address on its subnet and reads who answered; '
            + 'one node per network does it.',
        minAgentVersion: '0.1.387',
    },
    {
        key: LAN_WAKE,
        title: 'Wake-on-LAN',
        description:
            'Lets this node send the magic packet that wakes a sleeping computer on its network, '
            + 'from the Devices tab.',
        minAgentVersion: '0.1.387',
    },
];

/** Numeric `MAJOR.MINOR.PATCH` comparison, ignoring a leading `v` and suffixes. */
export function compareAgentVersions(a: string, b: string): number {
    const parts = (v: string) =>
        v.trim().replace(/^v/, '').split(/[-+]/)[0].split('.').map((p) => parseInt(p, 10) || 0);
    const [x, y] = [parts(a), parts(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const diff = (x[i] ?? 0) - (y[i] ?? 0);
        if (diff !== 0) return diff;
    }
    return 0;
}

/** Whether `agentVersion` understands `spec`. An unknown version is let through, as the server does. */
export function agentSupports(spec: NodeFeatureSpec, agentVersion: string | null | undefined): boolean {
    if (!agentVersion || !/\d+\.\d+\.\d+/.test(agentVersion)) return true;
    return compareAgentVersions(agentVersion, spec.minAgentVersion) >= 0;
}

/** One feature as `GET /api/nodes/{id}/features` reports it. */
export interface NodeFeatureState {
    key: string;
    enabled: boolean;
    /** What the agent said at its last sign-in; null when it has not said (offline, or too old). */
    available: boolean | null;
    reason: string | null;
    min_agent_version: string;
    agent_supports: boolean;
}

export interface NodeFeaturesResponse {
    online: boolean;
    agent_version: string | null;
    features: NodeFeatureState[];
}

/**
 * How an agent's version reads beside its server's. Both are built from one
 * workspace version in phirepass-rs, so an agent older than the server it is
 * connected to has missed at least one release. Null when either is unknown,
 * or when the agent is newer, which is nothing to act on.
 */
export function agentVersionNote(
    agent: string | null | undefined,
    server: string | null | undefined,
): { tone: 'ok' | 'warn'; text: string } | null {
    const valid = (v: string | null | undefined): v is string => !!v && /\d+\.\d+\.\d+/.test(v);
    if (!valid(agent) || !valid(server)) return null;
    const order = compareAgentVersions(agent, server);
    if (order === 0) return { tone: 'ok', text: 'Same as its server' };
    if (order < 0) return { tone: 'warn', text: `Older than the server (${server.trim()})` };
    return null;
}
