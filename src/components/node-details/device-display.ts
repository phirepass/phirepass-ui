/**
 * How a device row reads. Import-free so `node --test` can check it.
 */

export interface DisplayableDevice {
    mac: string;
    name: string | null;
    discovered_name: string | null;
    vendor: string | null;
    model: string | null;
    node_name: string | null;
    is_agent: boolean;
    is_gateway: boolean;
    is_this_node: boolean;
    private_mac: boolean;
    wol: 'works' | 'on' | 'off' | 'unknown' | 'unlikely';
}

/** What a person calls it: their name, the network's, the agent's, or what made it. Never an address. */
export function deviceTitle(d: DisplayableDevice): string {
    return d.name
        ?? d.discovered_name
        ?? d.node_name
        ?? (d.is_gateway ? 'Router' : null)
        ?? (d.model ?? (d.vendor ? `${d.vendor} device` : null))
        // Never the MAC: it is on the line below already, and that line is the
        // one "Hide addresses" masks.
        ?? (d.private_mac ? 'Device with a private address' : 'Unnamed device');
}

/** Maker and model, when they add something to the title. */
export function deviceMaker(d: DisplayableDevice): string | null {
    const named = d.name ?? d.discovered_name ?? d.node_name ?? (d.is_gateway ? 'Router' : null);
    if (named) {
        const parts = [...new Set([d.vendor, d.model].filter((p): p is string => Boolean(p)))];
        return parts.length ? parts.join(' · ') : null;
    }
    // The title is already the model or "<maker> device".
    return d.model && d.vendor && d.model !== d.vendor ? d.vendor : null;
}

/** The Wake-on-LAN chip: short, because it sits in a column of its own. */
export const WOL_LABEL: Record<DisplayableDevice['wol'], string> = {
    works: 'Works',
    on: 'On',
    off: 'Off',
    unknown: 'Unknown',
    unlikely: 'Unlikely',
};

/** What a device's icon draws. */
export type DeviceKind = 'phone' | 'laptop' | 'desktop' | 'tv' | 'printer' | 'nas' | 'router' | 'board' | 'plug' | 'other';

// First match wins, so the narrower words come before the broader ones.
const KIND_WORDS: [DeviceKind, RegExp][] = [
    ['phone', /iphone|ipad|pixel|galaxy|android|phone|\btab\b|-tab-|tablet|oneplus|xiaomi|redmi|huawei|oppo|motorola/],
    ['laptop', /macbook|laptop|notebook|thinkpad|latitude|xps|zenbook|vivobook|ideapad|surface/],
    ['tv', /\btv\b|-tv|tv-|webos|bravia|roku|chromecast|apple ?tv|fire ?tv|shield|sonos|kodi|androidtv/],
    ['printer', /printer|laserjet|officejet|deskjet|epson|brother|canon|\bhl-|\bmfc-/],
    ['nas', /synology|qnap|diskstation|\bnas\b|-nas|nas-|truenas|unraid|server/],
    ['router', /router|gateway|fritz|unifi|ubiquiti|eero|deco|mesh|access ?point|\bap\b|calix|mikrotik|openwrt|netgear|asus ?rt|tp-?link ?archer/],
    ['board', /raspberry|\brpi|\bpi-|-pi\b|nabu casa|home ?assistant|arduino|odroid|orange ?pi|jetson/],
    ['plug', /espressif|shelly|tasmota|sonoff|tuya|kasa|plug|bulb|lamp|light|switch|kickr|esp32|esp8266|wled/],
    ['desktop', /desktop|-pc\b|\bpc\b|imac|mac ?mini|mac ?studio|workstation|optiplex|nuc/],
];

/**
 * A guess at what a device is, from its name, its maker and what the network
 * said about it, for the icon beside it. Wrong guesses only cost an icon.
 */
export function deviceKind(d: DisplayableDevice & { discovered_name?: string | null }): DeviceKind {
    if (d.is_gateway) return 'router';
    const words = [d.name, d.discovered_name, d.node_name, d.model, d.vendor]
        .filter((w): w is string => Boolean(w))
        .join(' ')
        .toLowerCase();
    for (const [kind, pattern] of KIND_WORDS) {
        if (pattern.test(words)) return kind;
    }
    // A PhirePass agent runs on a computer of some kind, private address or not.
    if (d.is_agent) return 'desktop';
    // Otherwise phones and tablets are what use private addresses.
    if (d.private_mac) return 'phone';
    if (/intel|asustek|gigabyte|micro-star|msi|dell|lenovo|hewlett|\bhp\b|acer|realtek|apple/.test(words)) return 'desktop';
    return 'other';
}

/** "just now", "4 min ago", "3 h ago", "2 days ago". */
export function since(iso: string | null, now: number = Date.now()): string {
    if (!iso) return 'never';
    const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
    if (seconds < 45) return 'just now';
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 36) return `${hours} h ago`;
    const days = Math.round(hours / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
}

/** Whether `query` finds the device by any of what a row shows. */
export function matches(d: DisplayableDevice & { ip: string | null }, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [deviceTitle(d), d.ip, d.mac, d.vendor, d.model, d.node_name, d.discovered_name]
        .some((field) => field?.toLowerCase().includes(q));
}

/** One hour of the presence strip. */
export type PresenceCell = 'live' | 'gone' | 'unseen';

export interface PresenceHistory {
    status: 'live' | 'disconnected';
    first_seen_at: string;
    /** Each status flip in the window, as `GET /api/nodes/{id}/devices` returns them. */
    presence: { at: string; live: boolean }[];
}

/**
 * The last `hours` hours, oldest first, one cell an hour: live if the device
 * was online at any moment of that hour, gone if it was not, unseen before it
 * was first seen.
 *
 * Only flips are stored, so the state at the window's start is worked out
 * backwards: the opposite of the first flip inside it, or, with none, the
 * status the device has now.
 */
export function presenceCells(d: PresenceHistory, now: number, hours = 24): PresenceCell[] {
    const HOUR = 3_600_000;
    const start = now - hours * HOUR;
    const firstSeen = Date.parse(d.first_seen_at);
    const flips = d.presence
        .map((f) => ({ at: Date.parse(f.at), live: f.live }))
        .filter((f) => Number.isFinite(f.at))
        .sort((a, b) => a.at - b.at);
    // A flip from before the window (the browser's clock and the database's
    // disagree) sets the starting state rather than counting as a change.
    const before = flips.filter((f) => f.at <= start);
    const inside = flips.filter((f) => f.at > start && f.at <= now);

    let state = inside.length
        ? !inside[0].live
        : before.length ? before[before.length - 1].live : d.status === 'live';
    const live: [number, number][] = [];
    let from = start;
    for (const flip of inside) {
        if (state) live.push([from, flip.at]);
        state = flip.live;
        from = flip.at;
    }
    if (state) live.push([from, now]);

    return Array.from({ length: hours }, (_, i) => {
        const s = start + i * HOUR;
        const e = s + HOUR;
        if (Number.isFinite(firstSeen) && e <= firstSeen) return 'unseen';
        return live.some(([a, b]) => a < e && b > s) ? 'live' : 'gone';
    });
}

/** Where the title came from, in words, for the device's details. */
export function nameSource(d: DisplayableDevice & { name_source: string | null }): string | null {
    if (d.name) return 'You';
    if (d.discovered_name) {
        switch (d.name_source) {
            case 'mdns': return 'The device itself, over mDNS';
            case 'dns': return 'The network’s DNS';
            case 'netbios': return 'The device itself, over NetBIOS';
            case 'upnp': return 'The device itself, over UPnP';
            default: return 'The network';
        }
    }
    if (d.node_name) return 'Its PhirePass node';
    if (d.is_gateway) return 'It is this network’s router';
    if (d.model || d.vendor) return 'Its maker, from the MAC address';
    return null;
}
