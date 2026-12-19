/**
 * The SQL behind the Devices and Features tabs, and the checks on what a person
 * types into them. Import-free, so `lan.db.test.ts` runs these exact queries
 * against a migrated Postgres; `lan.ts` only adds the session, Redis and the
 * HTTP errors.
 *
 * Each query takes its access predicate as a `ScopeFor`, and chooses the alias
 * and the placeholder offset itself, so neither can drift from the SQL it sits
 * in. **Never alias a `nodes` join `s`**: `nodeScope`'s share arm reads
 * `node_shares s` in a subquery, and an outer `s` is shadowed there, so the
 * predicate would compare the share's columns with each other.
 */

import type { Scope } from './scope';

/** Builds the caller's predicate for `nodes` aliased `alias`, numbered after `offset` parameters. */
export type ScopeFor = (alias: string, offset: number) => Scope;

export interface Sql {
    text: string;
    values: unknown[];
}

/** The node, if the predicate (`nodeManageScope`) admits it. */
export function managedNodeSql(nodeId: string, manage: ScopeFor): Sql {
    const scope = manage('n', 1);
    return {
        text: `SELECT n.id, n.user_id, n.org_id, n.lan_network_id, n.agent_version
                 FROM nodes n
                WHERE n.id = $1 AND ${scope.sql}`,
        values: [nodeId, ...scope.params],
    };
}

export function featureSwitchesSql(nodeId: string): Sql {
    return {
        text: 'SELECT feature, enabled FROM node_features WHERE node_id = $1',
        values: [nodeId],
    };
}

/**
 * The node's network. `watched` is whether a node is sweeping it: without
 * one, nothing keeps a device's live/disconnected status current. Fifteen
 * minutes is the server's own rule for a scanner that has gone quiet
 * (`claim_network`, which lets another node take over after it). The scanning
 * node is named only where the predicate (`nodeScope`) would list it; a
 * colleague's machine stays "another node".
 */
export function networkSql(networkId: string, nodeId: string, see: ScopeFor): Sql {
    const scope = see('sc', 2);
    return {
        text: `SELECT net.id, net.cidr::text AS cidr, net.gateway_mac::text AS gateway_mac, net.scanned_at,
                      (net.scanner_node_id IS NOT NULL
                       AND net.scanned_at > now() - interval '15 minutes') AS watched,
                      COALESCE(net.scanner_node_id = $2, false) AS scanner_is_this_node,
                      CASE WHEN sc.id IS NULL THEN NULL
                           ELSE COALESCE(NULLIF(sc.name, ''), NULLIF(sc.hostname, '')) END AS scanner_name
                 FROM lan_networks net
                 LEFT JOIN nodes sc ON sc.id = net.scanner_node_id AND ${scope.sql}
                WHERE net.id = $1`,
        values: [networkId, nodeId, ...scope.params],
    };
}

/**
 * Every device on the network, online first, then by what a person calls it,
 * the unnamed last.
 * A device that is a PhirePass agent always says so; which node it is, only
 * where the predicate (`nodeScope`) would list that node.
 */
export function devicesSql(networkId: string, nodeId: string, see: ScopeFor): Sql {
    const scope = see('mn', 2);
    return {
        text: `SELECT d.id, d.mac::text AS mac, host(d.ip) AS ip, d.name, d.discovered_name, d.name_source,
                      d.vendor, d.model, d.private_mac, d.source, d.status, d.status_changed_at,
                      d.first_seen_at, d.last_seen_at, d.wol, d.wol_reason, d.last_wake_at,
                      d.last_wake_result, d.agent_version,
                      (d.node_id IS NOT NULL) AS is_agent,
                      mn.id AS node_id,
                      COALESCE(NULLIF(mn.name, ''), NULLIF(mn.hostname, '')) AS node_name,
                      (d.mac = net.gateway_mac) AS is_gateway,
                      COALESCE(d.node_id = $2, false) AS is_this_node,
                      -- Each flip in the last 24 hours, oldest first, for the
                      -- presence strip. One index range on the primary key.
                      COALESCE((SELECT json_agg(json_build_object('at', p.at, 'live', p.live) ORDER BY p.at)
                                  FROM lan_device_presence p
                                 WHERE p.device_id = d.id AND p.at > now() - interval '24 hours'),
                               '[]'::json) AS presence
                 FROM lan_devices d
                 JOIN lan_networks net ON net.id = d.network_id
                 LEFT JOIN nodes mn ON mn.id = d.node_id AND ${scope.sql}
                WHERE d.network_id = $1
                ORDER BY (d.status = 'live') DESC,
                         (COALESCE(d.name, d.discovered_name, d.model, d.vendor) IS NULL),
                         lower(COALESCE(d.name, d.discovered_name, d.model, d.vendor, '')),
                         d.mac
                LIMIT 2000`,
        values: [networkId, nodeId, ...scope.params],
    };
}

/**
 * A device added by its MAC address. One already known keeps what discovery
 * found and takes the name, if one was given.
 */
export function addDeviceSql(input: {
    networkId: string;
    mac: string;
    ip: string | null;
    name: string | null;
    userId: string;
}): Sql {
    return {
        text: `INSERT INTO lan_devices
                   (network_id, mac, ip, name, source, added_by, status, private_mac, wol, wol_reason)
               VALUES ($1, $2::macaddr, $3::inet, $4, 'manual', $5, 'disconnected', $6, 'unknown', 'Not tried yet')
               ON CONFLICT (network_id, mac) DO UPDATE
                  SET name = COALESCE(EXCLUDED.name, lan_devices.name),
                      ip = COALESCE(lan_devices.ip, EXCLUDED.ip)
               RETURNING id`,
        values: [input.networkId, input.mac, input.ip, input.name, input.userId, isPrivateMac(input.mac)],
    };
}

/** The device, if a node the predicate (`nodeManageScope`) admits is on its network. */
export function managedDeviceSql(deviceId: string, manage: ScopeFor): Sql {
    const scope = manage('mg', 1);
    return {
        text: `SELECT d.id, d.source FROM lan_devices d
                WHERE d.id = $1
                  AND EXISTS (SELECT 1 FROM nodes mg
                               WHERE mg.lan_network_id = d.network_id AND ${scope.sql})`,
        values: [deviceId, ...scope.params],
    };
}

export function renameDeviceSql(deviceId: string, name: string | null): Sql {
    return { text: 'UPDATE lan_devices SET name = $2 WHERE id = $1', values: [deviceId, name] };
}

export function deleteDeviceSql(deviceId: string): Sql {
    return { text: 'DELETE FROM lan_devices WHERE id = $1', values: [deviceId] };
}

// ── What a person types ───────────────────────────────────────────────────────

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
    return typeof value === 'string' && UUID.test(value);
}

/** `aa:bb:cc:dd:ee:ff` from any common spelling; null for anything that is not one device's address. */
export function normalizeMac(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const hex = value.trim().toLowerCase().replace(/[:\-.\s]/g, '');
    if (!/^[0-9a-f]{12}$/.test(hex)) return null;
    if (hex === '000000000000') return null;
    const bytes = hex.match(/../g)!;
    // A group (multicast or broadcast) address names no one device.
    if (parseInt(bytes[0], 16) & 1) return null;
    return bytes.join(':');
}

/** The locally administered bit: a phone's per-network private address, or a VM's. */
export function isPrivateMac(mac: string): boolean {
    return (parseInt(mac.slice(0, 2), 16) & 2) !== 0;
}

/** A name, trimmed and stripped of control characters; empty means "no name". */
export function checkName(value: unknown): Checked<string | null> {
    if (value === undefined || value === null) return { ok: true, value: null };
    if (typeof value !== 'string') return { ok: false, error: 'A name must be text' };
    const name = value.replace(/\p{Cc}/gu, '').trim();
    if (!name) return { ok: true, value: null };
    if ([...name].length > 80) return { ok: false, error: 'Keep the name to 80 characters' };
    return { ok: true, value: name };
}

export function checkIp(value: unknown): Checked<string | null> {
    if (value === undefined || value === null || value === '') return { ok: true, value: null };
    const text = typeof value === 'string' ? value.trim() : '';
    const parts = text.split('.');
    const valid = parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
    return valid ? { ok: true, value: text } : { ok: false, error: 'That is not an IPv4 address' };
}
