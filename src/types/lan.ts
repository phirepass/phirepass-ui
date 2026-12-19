/** The Devices tab's data, as `GET /api/nodes/{id}/devices` returns it. */

export interface LanNetwork {
    id: string;
    cidr: string | null;
    gateway_mac: string;
    scanned_at: string | null;
    /** Whether any node sweeps this network. Without one, a device's status is not kept current. */
    watched: boolean;
    scanner_is_this_node: boolean;
    scanner_name: string | null;
}

export interface LanDevice {
    id: string;
    mac: string;
    ip: string | null;
    name: string | null;
    discovered_name: string | null;
    name_source: string | null;
    vendor: string | null;
    model: string | null;
    private_mac: boolean;
    source: 'scan' | 'manual';
    status: 'live' | 'disconnected';
    status_changed_at: string;
    first_seen_at: string;
    last_seen_at: string;
    wol: 'works' | 'on' | 'off' | 'unknown' | 'unlikely';
    wol_reason: string | null;
    last_wake_at: string | null;
    last_wake_result: 'woke' | 'no_answer' | 'failed' | null;
    is_agent: boolean;
    /** The node it is, when this session may see that node; otherwise null. */
    node_id: string | null;
    node_name: string | null;
    agent_version: string | null;
    is_gateway: boolean;
    is_this_node: boolean;
    /** Each time its status flipped in the last 24 hours, oldest first. */
    presence: PresenceFlip[];
}

/** One status flip: from `at` on, the device was live or not. */
export interface PresenceFlip {
    at: string;
    live: boolean;
}

export interface NodeDevicesResponse {
    discovery_on: boolean;
    wake_on: boolean;
    network: LanNetwork | null;
    devices: LanDevice[];
}
