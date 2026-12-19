/**
 * The Devices and Features tabs: per-node feature switches, and the devices on
 * the node's network (`phirepass-migrations/migrations/013-…`).
 *
 * Everything here answers only a session that may *configure* the node
 * (`nodeManageScope`): its owner and whoever reaches the whole workspace. A
 * grantee is lent the machine's services, not a map of its owner's home
 * network, so a shared node answers 404 here exactly as it does for a rename.
 *
 * The writes are the dashboard's own: naming a device, adding one discovery
 * cannot see, removing one. Switching a feature and waking a device go through
 * the server instead (`lib/node-feature-mutations.ts`), because both have to
 * reach the agent.
 */

import { query } from './db';
import { AuthzError, nodeManageScope, nodeScope, scopeAt, type Session } from './authz';
import {
    addDeviceSql,
    checkIp,
    checkName,
    deleteDeviceSql,
    devicesSql,
    featureSwitchesSql,
    isUuid,
    managedDeviceSql,
    managedNodeSql,
    networkSql,
    normalizeMac,
    renameDeviceSql,
    type Checked,
    type ScopeFor,
    type Sql,
} from './lan-queries';
import { getRedisClient } from './redis';
import type { LanDevice, LanNetwork, NodeDevicesResponse } from '@/types/lan';
import {
    LAN_DISCOVERY,
    LAN_WAKE,
    NODE_FEATURES,
    agentSupports,
    type NodeFeaturesResponse,
} from '@/lib/node-features';

interface ManagedNode {
    id: string;
    user_id: string;
    org_id: string | null;
    lan_network_id: string | null;
    agent_version: string | null;
}

function run(sql: Sql) {
    return query(sql.text, sql.values);
}

/** `nodeManageScope`, with the alias and offset the query picks. */
function manageScope(session: Session): ScopeFor {
    return (alias, offset) => scopeAt(nodeManageScope(session, alias), offset);
}

/** `nodeScope` (shares included), the same way. */
function seeScope(session: Session): ScopeFor {
    return (alias, offset) => scopeAt(nodeScope(session, alias), offset);
}

function accept<T>(checked: Checked<T>): T {
    if (!checked.ok) throw new AuthzError(400, checked.error);
    return checked.value;
}

/** The node, if this session may configure it; 404 otherwise, as everywhere. */
async function managedNode(session: Session, nodeId: unknown): Promise<ManagedNode> {
    if (!isUuid(nodeId)) throw new AuthzError(400, 'That is not a valid node id');
    const result = await run(managedNodeSql(nodeId, manageScope(session)));
    const row = result.rows[0] as ManagedNode | undefined;
    if (!row) throw new AuthzError(404, 'Node not found');
    return row;
}

async function enabledFeatures(nodeId: string): Promise<Map<string, boolean>> {
    const result = await run(featureSwitchesSql(nodeId));
    return new Map(result.rows.map((r: { feature: string; enabled: boolean }) => [r.feature, r.enabled]));
}

async function liveNode(node: ManagedNode): Promise<{
    online: boolean;
    version: string | null;
    support: Map<string, { available: boolean; reason: string | null }> | null;
}> {
    const redis = await getRedisClient().catch(() => null);
    if (!redis) return { online: false, version: null, support: null };
    const hash = await redis
        .hGetAll(`phirepass:users:${node.user_id}:nodes:${node.id}`)
        .catch(() => ({}) as Record<string, string>);
    const online = Boolean(hash.server);
    const info = parseJson(hash.info) as { version?: unknown } | null;
    const version = typeof info?.version === 'string' ? info.version : null;
    const parsed = parseJson(hash.features);
    let support: Map<string, { available: boolean; reason: string | null }> | null = null;
    if (Array.isArray(parsed)) {
        support = new Map();
        for (const f of parsed as Array<{ key?: unknown; available?: unknown; reason?: unknown }>) {
            if (typeof f?.key === 'string') {
                support.set(f.key, {
                    available: f.available === true,
                    reason: typeof f.reason === 'string' ? f.reason : null,
                });
            }
        }
    }
    return { online, version, support };
}

function parseJson(value: string | undefined): unknown {
    if (!value) return null;
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

export async function nodeFeatures(session: Session, nodeId: unknown): Promise<NodeFeaturesResponse> {
    const node = await managedNode(session, nodeId);
    const [switches, live] = await Promise.all([enabledFeatures(node.id), liveNode(node)]);
    const version = live.version ?? node.agent_version;
    return {
        online: live.online,
        agent_version: version,
        features: NODE_FEATURES.map((spec) => {
            const said = live.online ? live.support?.get(spec.key) : undefined;
            return {
                key: spec.key,
                enabled: switches.get(spec.key) ?? false,
                available: said ? said.available : null,
                reason: said?.reason ?? null,
                min_agent_version: spec.minAgentVersion,
                agent_supports: agentSupports(spec, version),
            };
        }),
    };
}

export async function nodeDevices(session: Session, nodeId: unknown): Promise<NodeDevicesResponse> {
    const node = await managedNode(session, nodeId);
    const switches = await enabledFeatures(node.id);
    const base = {
        discovery_on: switches.get(LAN_DISCOVERY) ?? false,
        wake_on: switches.get(LAN_WAKE) ?? false,
    };
    if (!node.lan_network_id) {
        return { ...base, network: null, devices: [] };
    }

    const networkResult = await run(networkSql(node.lan_network_id, node.id, seeScope(session)));
    const network = (networkResult.rows[0] as LanNetwork | undefined) ?? null;
    if (!network) return { ...base, network: null, devices: [] };

    const devices = await run(devicesSql(network.id, node.id, seeScope(session)));
    return { ...base, network, devices: devices.rows as LanDevice[] };
}

/**
 * Adds a device discovery cannot see — a machine that is off, which is the
 * one you want to wake. Needs the node to be on a network, which switching
 * on either feature does.
 */
export async function addDevice(session: Session, nodeId: unknown, payload: {
    mac?: unknown; name?: unknown; ip?: unknown;
}): Promise<{ id: string }> {
    const node = await managedNode(session, nodeId);
    if (!node.lan_network_id) {
        throw new AuthzError(409, 'Switch on Wake-on-LAN or device discovery for this node first');
    }
    const mac = normalizeMac(payload.mac);
    if (!mac) throw new AuthzError(400, 'That is not a MAC address');
    const result = await run(addDeviceSql({
        networkId: node.lan_network_id,
        mac,
        ip: accept(checkIp(payload.ip)),
        name: accept(checkName(payload.name)),
        userId: session.userId,
    }));
    return { id: (result.rows[0] as { id: string }).id };
}

/** The device, if it is on a network one of this session's manageable nodes is on. */
async function managedDevice(session: Session, deviceId: unknown): Promise<{ id: string; source: string }> {
    if (!isUuid(deviceId)) throw new AuthzError(400, 'That is not a valid device id');
    const result = await run(managedDeviceSql(deviceId, manageScope(session)));
    const row = result.rows[0] as { id: string; source: string } | undefined;
    if (!row) throw new AuthzError(404, 'Device not found');
    return row;
}

/** Names a device; an empty name goes back to what the network calls it. */
export async function renameDevice(session: Session, deviceId: unknown, name: unknown): Promise<void> {
    const device = await managedDevice(session, deviceId);
    await run(renameDeviceSql(device.id, accept(checkName(name))));
}

/** Forgets a device. One discovery still sees comes back at its next sweep. */
export async function deleteDevice(session: Session, deviceId: unknown): Promise<void> {
    const device = await managedDevice(session, deviceId);
    await run(deleteDeviceSql(device.id));
}
