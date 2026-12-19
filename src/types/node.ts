import type { PublicIpLocation } from './geo';

/**
 * Geolocation of the node's public address, resolved once by the agent at
 * login. An alias of the shared {@link PublicIpLocation}: uptime monitors carry
 * the same shape for the address they probe, and both render through the same
 * components.
 */
export type NodePublicIpInfo = PublicIpLocation;

/**
 * Identity of the LAN segment the node sits on, read by the agent from its own
 * routing table at login. Costs no network round trip, so unlike
 * {@link NodePublicIpInfo} it is present whenever the host has a default route.
 *
 * Every field is optional: a host may legitimately have no default route, and
 * agents built before the field existed send no `lan` at all.
 */
export interface NodeLanFingerprint {
    /** Default gateway's link-layer address, lowercase hex, colon separated. */
    gateway_mac?: string;
    gateway_ip?: string;
    /** The interface's network in CIDR form, e.g. `192.168.1.0/24`. */
    cidr?: string;
    /** Interface carrying the default route, e.g. `eth0`. */
    iface?: string;
    /** Whether the agent runs inside a container — explains a `172.17.x` local IP. */
    container?: boolean;
}

/**
 * The half of a node's telemetry that cannot change while the agent runs. Sent
 * once with the agent's auth frame, so it is present even between heartbeats.
 * `null` for a node that has never connected.
 *
 * Its static fields are also merged into {@link NodeStats} for the components
 * that already read them there; use this type when you want the public address
 * or want to distinguish "never reported" from "reported as empty".
 */
export interface NodeInfo {
    proc_id?: string;
    version?: string;
    host_name?: string;
    host_ip?: string;
    host_local_ip?: string;
    host_mac?: string;
    host_os_info?: string;
    public?: NodePublicIpInfo | null;
    lan?: NodeLanFingerprint | null;
    created_at?: number;
}

/**
 * The flat view the dashboard renders: live metrics from the agent's latest
 * heartbeat, merged with the static fields from {@link NodeInfo}.
 */
/** One mounted filesystem on the node, as reported with the heartbeat. */
export interface NodeFilesystem {
    /** Mount point — a path on unix, a drive root such as `C:\` on Windows. */
    mount: string;
    fs_type: string;
    total_bytes: number;
    /**
    * Free space the platform reports. Not `total - used`: on unix the two
    * differ by the root-reserved blocks, and this is the number that says
    * whether an ordinary service can still write.
    */
    available_bytes: number;
}

export interface NodeStats {
    ip: string;
    /** Open network connections on the host, sampled per heartbeat. */
    host_connections: number;
    host_cpu: number;
    /**
    * Real mounted filesystems, largest first, deduped and capped by the agent.
    *
    * Optional because nodes hydrate from `localStorage` before the first poll
    * lands (see `src/lib/nodesCache.ts`), so a cached node written before this
    * field existed has none — the same reason `monitor_count` is optional.
    * Absent and empty both mean "nothing to show", never "no disks".
    */
    host_disks?: NodeFilesystem[];
    host_disk_total_bytes?: number;
    host_disk_used_bytes?: number;
    host_ip: string;
    host_local_ip: string;
    host_load_average: [number, number, number];
    host_mac: string;
    host_mem_total_bytes: number;
    host_mem_used_bytes: number;
    host_name: string;
    host_os_info: string;
    host_processes: number;
    host_uptime_secs: number;
    // last_refreshed_secs: number; // unused by frontend
    // proc_cpu: number; // unused by frontend
    // proc_id: string; // unused by frontend
    /** The agent's own memory. Optional: a node restored from an older local cache has none. */
    proc_mem_bytes?: number;
    // proc_threads: number; // unused by frontend
    // proc_uptime_secs: number; // unused by frontend
    version?: string;
}

/**
 * What the server could tell us about a node, which is not always a yes or a no:
 *
 * - `online`     — heartbeat seen; everything on the card is live.
 * - `connecting` — the agent authenticated but has not heartbeated yet, so its
 *                  metrics do not exist. Shown as still-resolving rather than
 *                  offline, because it is on its way up, not down.
 * - `offline`    — no registry entry at all.
 *
 * A fourth, purely client-side state exists before the first response of a page
 * load lands: see `NodeCard`'s `statusPending`.
 */
export type NodeStatus = 'online' | 'connecting' | 'offline';

/** The server instance holding a node's socket, as it describes itself. */
export interface NodeServer {
    id: string | null;
    /** Its public name (`fqdn`), when it has one. */
    name: string | null;
    version: string | null;
}

export interface TunnelNode {
    connected_for_secs: number;
    id: string;
    /**
     * Which account enrolled this node.
     *
     * The list stopped being "your nodes" when organisations landed and stopped
     * again when sharing did, so a card has to be able to say whose machine it
     * is. Optional so nodes restored from an older local cache still typecheck;
     * absent means the same thing as "we do not know", not "yours".
     */
    owner_id?: string;
    /** What to call that account. Null if it has since been deleted. */
    owner_name?: string | null;
    ip: string;
    is_online: boolean;
    /** Optional so nodes restored from an older local cache still typecheck. */
    status?: NodeStatus;
    name: string;
    server_id: string;
    // since_last_heartbeat_secs: number; // unused by frontend
    stats: NodeStats;
    info?: NodeInfo | null;
    /** Which server holds the node's socket; null while offline or from an older cache. */
    server?: NodeServer | null;
    /**
     * The MAC of the card the node is on its network with, as its agent last
     * reported (`LanSelf`). Not `stats.host_mac`, which is the first card found
     * and often not the one in use: a laptop on Wi-Fi with a wired port.
     */
    lan_mac?: string | null;
    /**
     * Count of configured services per kind, e.g. `{ SSH: 1, HTTP: 2 }`.
     *
     * For a node reached through a share this is **narrowed to what the share
     * opens** — a machine lent for its file browser reports only `SFTP`, and the
     * card therefore offers only that. It used to report everything the node
     * ran, so the card offered a shell whose picker `/api/nodes/services` had
     * already, correctly, emptied.
     */
    services: Record<string, number>;
    /**
     * Whether this session may configure the node, as opposed to merely use it.
     *
     * Optional so nodes restored from an older local cache still typecheck;
     * treat absent as unknown and fall back to the owner check.
     */
    can_manage?: boolean;
    /**
    * Uptime monitors that run their checks from this node. Optional so nodes
    * restored from an older local cache still typecheck; treat absent as
    * unknown rather than zero.
    */
    monitor_count?: number;
}

/**
 * The three panels' tab shapes used to live here, one per protocol, and they
 * disagreed about what a tab was. They are now one `Session` in
 * `@/lib/sessions` — see that module for why three copies of "what is open" was
 * the problem rather than a detail.
 */
export interface TerminalTab {
    id: string;
    nodeId: string;
    nodeName: string;
    isConnected: boolean;
    history: string[];
}

export interface FileItem {
    name: string;
    type: "file" | "directory";
    size?: number;
    modified: string;
    permissions: string;
}

export interface FileTransfer {
    id: string;
    sourceNode: string;
    destNode: string;
    sourcePath: string;
    destPath: string;
    progress: number;
    status: "pending" | "transferring" | "completed" | "failed";
}
