import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { startVisibleInterval } from '@/lib/visible-interval';
import { setNodeFeature, wakeDevice, type WakePhase } from '@/lib/node-feature-mutations';
import { LAN_DISCOVERY, LAN_WAKE, agentVersionNote, type NodeFeaturesResponse } from '@/lib/node-features';
import type { MutationTarget } from '@/lib/service-mutations';
import type { LanDevice, NodeDevicesResponse } from '@/types/lan';
import { WOL_LABEL, deviceKind, deviceMaker, deviceTitle, matches, presenceCells, since, type PresenceCell } from './device-display';
import { DeviceDetails, PresenceStrip } from './DeviceDetails';
import { HIDDEN } from './format';
import { ChevronLeftIcon, DeviceKindIcon, RadarIcon } from './icons';
import { Badge, Chip } from './parts';
import type { Notify } from './popup-toast';

const POLL_MS = 30_000;
/** A search field appears once the list is longer than this. */
const SEARCH_FROM = 8;

interface DevicesTabProps {
    node: MutationTarget & { name: string; is_online: boolean };
    wsEndpoint: string;
    blurred?: boolean;
    onOpenFeatures: () => void;
    /** The count beside the tab's name, or null while nothing is listed. */
    onCount?: (count: number | null) => void;
    notify: Notify;
    /** Bumped by the Features tab when a switch changes. */
    reloadKey?: number;
    /** The version of the server holding this node, to tell which agents are behind it. */
    serverVersion?: string | null;
}

type Filter = 'all' | 'live' | 'gone';

type WakeState = { phase: WakePhase['phase'] | 'Starting' };

/**
 * The devices on the node's network: what they are, whether they are online,
 * and a button to wake the ones that are not. One node per network sweeps;
 * every node on it sees the same list.
 */
export function DevicesTab({ node, wsEndpoint, blurred = false, onOpenFeatures, onCount, notify, reloadKey = 0, serverVersion = null }: DevicesTabProps) {
    const [data, setData] = useState<NodeDevicesResponse | null>(null);
    // Read only while a switch is off, for why it is and whether it can go on.
    const [features, setFeatures] = useState<NodeFeaturesResponse | null>(null);
    // When `data` arrived: the presence strips are drawn up to this moment.
    const [loadedAt, setLoadedAt] = useState(0);
    const [filter, setFilter] = useState<Filter>('all');
    // The device whose details are open: inline from `sm` up, a view of its own on a phone.
    const [openId, setOpenId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [wakes, setWakes] = useState<Record<string, WakeState>>({});
    const [adding, setAdding] = useState<{ mac: string; name: string; ip: string } | null>(null);
    const [switching, setSwitching] = useState<string | null>(null);
    // Bumped to fetch again after a change made here.
    const [tick, setTick] = useState(0);
    const load = useCallback(() => setTick((t) => t + 1), []);

    useEffect(() => {
        let disposed = false;
        const fetchDevices = async () => {
            try {
                const response = await fetch(`/api/nodes/${node.id}/devices`, { cache: 'no-store' });
                const body = await response.json();
                if (disposed) return;
                if (!response.ok) throw new Error(body.error ?? 'Could not load the devices');
                const devices = body as NodeDevicesResponse;
                if (!devices.discovery_on || !devices.wake_on) {
                    const answer = await fetch(`/api/nodes/${node.id}/features`, { cache: 'no-store' });
                    if (disposed) return;
                    setFeatures(answer.ok ? (await answer.json()) as NodeFeaturesResponse : null);
                }
                if (disposed) return;
                setData(devices);
                setLoadedAt(Date.now());
                setError(null);
            } catch (e) {
                if (!disposed) setError(e instanceof Error ? e.message : String(e));
            }
        };
        void fetchDevices();
        // Paused while the tab is hidden.
        const stop = startVisibleInterval(() => void fetchDevices(), POLL_MS);
        return () => {
            disposed = true;
            stop();
        };
    }, [node.id, reloadKey, tick]);

    const listing = Boolean(data?.network) && (data?.devices.length ?? 0) > 0;
    useEffect(() => {
        onCount?.(listing ? data!.devices.length : null);
    }, [listing, data, onCount]);

    // Without a node sweeping the network nothing keeps a device's status
    // current: a device woken once would read "live" for ever, and lose its
    // Wake button. So an unwatched network shows no status at all, and no filter.
    const watched = data?.network?.watched ?? false;
    const shown = useMemo(
        () => (data?.devices ?? []).filter((d) => matches(d, query)
            && (!watched || filter === 'all' || (filter === 'live') === (d.status === 'live'))),
        [data, query, filter, watched],
    );
    const liveCount = (data?.devices ?? []).filter((d) => d.status === 'live').length;
    const cells = useMemo(() => {
        const byId = new Map<string, PresenceCell[]>();
        for (const d of data?.devices ?? []) byId.set(d.id, presenceCells({ ...d, presence: d.presence ?? [] }, loadedAt));
        return byId;
    }, [data, loadedAt]);
    // Disconnected first: they are what there is to do.
    const groups = useMemo(() => {
        if (!watched) return [{ title: null, devices: shown }];
        return [
            { title: 'Disconnected', devices: shown.filter((d) => d.status !== 'live') },
            { title: 'Live', devices: shown.filter((d) => d.status === 'live') },
        ].filter((g) => g.devices.length > 0);
    }, [shown, watched]);
    const openDevice = (data?.devices ?? []).find((d) => d.id === openId) ?? null;

    const wake = async (device: LanDevice) => {
        const title = deviceTitle(device);
        setWakes((w) => ({ ...w, [device.id]: { phase: 'Starting' } }));
        notify(`Sending wake packet to ${title} from ${node.name}…`, { busy: true });
        try {
            const final = await wakeDevice(wsEndpoint, node, device.id, (phase) => {
                setWakes((w) => ({ ...w, [device.id]: { phase: phase.phase } }));
                // The packet is out: the pill counts the wait from here.
                if (phase.phase === 'Sent') notify(`Waiting for ${title} to come back`, { busy: true, since: Date.now() });
            });
            if (final.phase === 'Woke') notify(`${title} is back after ${final.after_secs} s. Marked as Works.`);
            else if (final.phase === 'AlreadyAwake') notify(`${title} was already awake.`);
            else if (final.phase === 'NoAnswer') {
                notify(device.ip
                    ? `No answer from ${title} after 3 minutes. It may be unplugged, or Wake-on-LAN may be off in its BIOS.`
                    : `No sign of ${title} after 3 minutes. Without its address the node only notices it if it announces itself; add the address to be sure.`);
            } else if (final.phase === 'Failed') notify(final.error, { tone: 'error' });
        } catch (e) {
            setWakes((w) => ({ ...w, [device.id]: { phase: 'Failed' } }));
            notify(e instanceof Error ? e.message : String(e), { tone: 'error' });
        } finally {
            setWakes((w) => {
                const next = { ...w };
                delete next[device.id];
                return next;
            });
            load();
        }
    };

    const turnOn = async (key: string, title: string) => {
        setSwitching(key);
        try {
            await setNodeFeature(wsEndpoint, node, key, true);
            notify(`${title} is on for ${node.name}.`);
        } catch (e) {
            notify(e instanceof Error ? e.message : String(e), { tone: 'error' });
        } finally {
            setSwitching(null);
            load();
        }
    };

    const rename = async (device: LanDevice, value: string) => {
        const response = await fetch(`/api/lan/devices/${device.id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: value }),
        });
        if (!response.ok) notify((await response.json().catch(() => ({}))).error ?? 'Could not rename it', { tone: 'error' });
        else notify(value ? `Renamed to ${value}.` : `${deviceTitle({ ...device, name: null })} has its found name again.`);
        load();
    };

    const forget = async (device: LanDevice) => {
        setOpenId(null);
        const response = await fetch(`/api/lan/devices/${device.id}`, { method: 'DELETE' });
        if (!response.ok) notify((await response.json().catch(() => ({}))).error ?? 'Could not remove it', { tone: 'error' });
        else notify(`${deviceTitle(device)} removed${device.source === 'scan' ? '; discovery brings it back if it is still there' : ''}.`);
        load();
    };

    const add = async () => {
        if (!adding) return;
        const response = await fetch(`/api/nodes/${node.id}/devices`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mac: adding.mac, name: adding.name, ip: adding.ip }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
            notify(body.error ?? 'Could not add it', { tone: 'error' });
            return;
        }
        setAdding(null);
        load();
    };

    if (error) return <p className="text-[13px] text-destructive">{error}</p>;
    if (!data) {
        return (
            <div className="flex items-center gap-2 text-[13px] text-[var(--nd-m)]">
                <span className="nd-spin" aria-hidden="true" /> Loading devices…
            </div>
        );
    }

    const network = data.network;
    const cidr = network?.cidr ? (blurred ? HIDDEN : network.cidr) : null;
    const discovery = features?.features.find((f) => f.key === LAN_DISCOVERY);
    const wakeFeature = features?.features.find((f) => f.key === LAN_WAKE);
    // What stands in the way of switching a feature on from here.
    const blockerOf = (feature: typeof discovery) =>
        !feature ? null : !feature.agent_supports ? 'old' : feature.available === false ? 'unavailable' : null;

    const addForm = adding ? (
        <form
            className="nd-list mb-3 grid gap-2 p-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"
            onSubmit={(e) => { e.preventDefault(); void add(); }}
        >
            <label className="text-[12px] text-[var(--nd-m)]">
                MAC address
                <input autoFocus className="nd-field mt-1 font-mono" placeholder="3c:7c:3f:4a:10:20" value={adding.mac}
                    onChange={(e) => setAdding({ ...adding, mac: e.target.value })} />
            </label>
            <label className="text-[12px] text-[var(--nd-m)]">
                Name (optional)
                <input className="nd-field mt-1" placeholder="Office PC" maxLength={80} value={adding.name}
                    onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
            </label>
            <label className="text-[12px] text-[var(--nd-m)]">
                Address (optional)
                <input className="nd-field mt-1 font-mono" placeholder="192.168.1.20" inputMode="decimal" value={adding.ip}
                    onChange={(e) => setAdding({ ...adding, ip: e.target.value })} />
            </label>
            <div className="flex gap-2">
                <button type="submit" className="nd-btn cta py-[7px]">Add</button>
                <button type="button" className="nd-btn py-[7px]" onClick={() => setAdding(null)}>Cancel</button>
            </div>
        </form>
    ) : null;
    const openAdd = () => setAdding({ mac: '', name: '', ip: '' });

    // ── Nothing to list yet ──
    if (data.devices.length === 0) {
        const blocked = blockerOf(discovery);
        let empty: ReactNode;
        if (data.discovery_on && network?.scanned_at) {
            empty = (
                <Empty
                    icon={<RadarIcon />}
                    title={`Nothing found on ${cidr ?? 'the network'} yet`}
                    text={`The last sweep, ${since(network.scanned_at)}, found no other device. Devices that are on show up within a sweep or two.`}
                >
                    <button type="button" className="nd-btn" onClick={openAdd}>Add a device by MAC</button>
                </Empty>
            );
        } else if (data.discovery_on) {
            empty = node.is_online ? (
                <Empty
                    icon={<span className="nd-spin mb-1 h-[30px] w-[30px] border-[3px]" aria-hidden="true" />}
                    title={`First sweep of ${cidr ?? 'the network'}`}
                    text="This takes about 25 seconds. You can close the popup; the list will be here when you come back."
                />
            ) : (
                <Empty icon={<RadarIcon />} title="The first sweep is still to come" text="The node is offline. It looks at its network as soon as it is back." />
            );
        } else if (blocked === 'unavailable') {
            const reason = discovery?.reason ?? 'The agent cannot look at its network from where it runs.';
            empty = (
                <Empty
                    icon={<RadarIcon />}
                    title="Device discovery is not available here"
                    text={`${reason.replace(/\.?$/, '.')} ${/container/i.test(reason) ? 'Run it with host networking, or switch' : 'Switch'} on discovery on another node on this network.`}
                />
            );
        } else if (blocked === 'old') {
            empty = (
                <Empty
                    icon={<RadarIcon />}
                    title="Update the agent to use device discovery"
                    text={`This node’s agent${features?.agent_version ? ` (${features.agent_version})` : ''} is older than the version device discovery needs. Update it, and the switch in Features can be turned on.`}
                />
            );
        } else if (data.wake_on) {
            empty = (
                <Empty
                    icon={<RadarIcon />}
                    title="Wake-on-LAN is on, but nothing is listed yet"
                    text="Switch on device discovery here, or on another node on this network, to find the devices to wake. A machine that is always off while discovery runs can be added by its MAC address."
                >
                    <button type="button" className="nd-btn cta" disabled={!node.is_online || switching !== null}
                        onClick={() => void turnOn(LAN_DISCOVERY, 'Device discovery')}>
                        {switching === LAN_DISCOVERY ? <span className="nd-spin border-black/25 border-t-black" aria-hidden="true" /> : null}
                        Turn on device discovery
                    </button>
                    <button type="button" className="nd-btn" onClick={openAdd}>Add a device by MAC</button>
                </Empty>
            );
        } else {
            empty = (
                <Empty
                    icon={<RadarIcon />}
                    title="See every device on this network"
                    text={`Device discovery finds what is on ${cidr ?? 'this node’s network'}: names, addresses, and whether each device is online. It sends one small packet to each address every 5 minutes, and scans no ports.`}
                >
                    <button type="button" className="nd-btn cta" disabled={!node.is_online || switching !== null}
                        onClick={() => void turnOn(LAN_DISCOVERY, 'Device discovery')}>
                        {switching === LAN_DISCOVERY ? <span className="nd-spin border-black/25 border-t-black" aria-hidden="true" /> : null}
                        Turn on device discovery
                    </button>
                    <button type="button" className="nd-quiet" onClick={onOpenFeatures}>Manage in Features</button>
                </Empty>
            );
        }
        return (
            <div>
                {adding ? <div className="pt-1">{addForm}</div> : null}
                {empty}
            </div>
        );
    }

    const canWake = (device: LanDevice) =>
        data.wake_on && !device.is_this_node && !device.private_mac && (!watched || device.status !== 'live');

    /** Wake, Try anyway, or nothing; `big` is the device's own view. */
    const action = (device: LanDevice, big = false): ReactNode => {
        if (!data.wake_on || device.is_this_node || (watched && device.status === 'live')) return null;
        return <WakeAction device={device} big={big} waking={Boolean(wakes[device.id])} offline={!node.is_online} onWake={wake} />;
    };

    const badges = (device: LanDevice) => {
        const scanner = network && (
            (device.is_this_node && network.scanner_is_this_node)
            || (!device.is_this_node && device.node_name && device.node_name === network.scanner_name)
        );
        const behind = agentVersionNote(device.agent_version, serverVersion)?.tone === 'warn';
        return (
            <>
                {device.is_this_node ? <Badge>this node</Badge> : null}
                {scanner ? <Badge>scanner</Badge> : null}
                {device.is_gateway ? <Badge>gateway</Badge> : null}
                {device.is_agent ? (
                    <Badge tone={behind ? 'warn' : 'vi'}>
                        PhirePass{device.agent_version ? ` ${device.agent_version}` : ''}{behind ? ' · update' : ''}
                    </Badge>
                ) : null}
                {device.source === 'manual' ? <Badge>added by hand</Badge> : null}
            </>
        );
    };

    const icon = (device: LanDevice) => (
        <span className="nd-ico">
            <DeviceKindIcon kind={deviceKind(device)} />
            <i className={cn('nd-dot', !watched ? 'unknown' : device.status === 'live' && 'live')} />
        </span>
    );

    const details = (device: LanDevice, stacked = false) => (
        <DeviceDetails
            device={device}
            network={network}
            watched={watched}
            cells={cells.get(device.id) ?? []}
            loadedAt={loadedAt}
            blurred={blurred}
            serverVersion={serverVersion}
            stacked={stacked}
            onRename={(name) => void rename(device, name)}
            onRemove={() => void forget(device)}
        />
    );

    const toggle = (id: string) => setOpenId((open) => (open === id ? null : id));
    const onRowKey = (e: KeyboardEvent, id: string) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle(id);
        }
    };

    return (
        <div>
            {/* On a phone an open device takes the whole tab, with a way back. */}
            {openDevice ? (
                <div className="sm:hidden">
                    <button type="button" className="nd-back" onClick={() => setOpenId(null)}>
                        <span className="h-4 w-4"><ChevronLeftIcon /></span> Devices
                    </button>
                    <div className="nd-dt">
                        {icon(openDevice)}
                        <b>{deviceTitle(openDevice)}</b>
                        <small>
                            {watched
                                ? `${openDevice.status === 'live' ? 'Live' : 'Disconnected'} · since ${since(openDevice.status_changed_at)}`
                                : 'Not watched'}
                        </small>
                        <div className="mt-2 flex flex-wrap justify-center gap-1.5">{badges(openDevice)}</div>
                        {canWake(openDevice) || openDevice.private_mac ? <div className="mt-1 w-full">{action(openDevice, true)}</div> : null}
                    </div>
                    {details(openDevice, true)}
                </div>
            ) : null}

            <div className={cn(openDevice && 'max-sm:hidden')}>
                <div className="nd-dvh">
                    <p>
                        {network ? (
                            <>
                                <b className="nd-mono text-[13px]">{cidr ?? 'Local network'}</b>
                                {' · '}{data.devices.length} {data.devices.length === 1 ? 'device' : 'devices'}
                                {watched ? (
                                    <>
                                        {' · scanned by '}
                                        {network.scanner_is_this_node ? 'this node' : network.scanner_name ?? 'another node'}
                                        {network.scanned_at ? `, ${since(network.scanned_at)}` : ''}
                                    </>
                                ) : ' · no node is watching whether they are online'}
                            </>
                        ) : 'Devices added by their MAC address, to wake them.'}
                    </p>
                    {watched ? (
                        <div role="group" aria-label="Show" className="nd-seg shrink-0 max-sm:flex max-sm:w-full">
                            {([
                                ['all', 'All', data.devices.length],
                                ['live', 'Live', liveCount],
                                ['gone', 'Disconnected', data.devices.length - liveCount],
                            ] as const).map(([value, label, count]) => (
                                <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
                                    aria-label={`${label} ${count}`} className="max-sm:flex-1 max-sm:justify-center">
                                    {value === 'gone' ? <><span className="max-sm:hidden">{label}</span><span className="sm:hidden">Off</span></> : label}
                                    <b>{count}</b>
                                </button>
                            ))}
                        </div>
                    ) : null}
                </div>

                {!data.wake_on && blockerOf(wakeFeature) === null ? (
                    <div className="nd-banner max-sm:flex-col max-sm:items-stretch">
                        <span><b>Wake-on-LAN is off for this node.</b> Switch it on to wake disconnected devices from {node.name}.</span>
                        <button type="button" className="nd-btn shrink-0" disabled={!node.is_online || switching !== null}
                            onClick={() => void turnOn(LAN_WAKE, 'Wake-on-LAN')}>
                            {switching === LAN_WAKE ? <span className="nd-spin" aria-hidden="true" /> : null}
                            Turn on
                        </button>
                    </div>
                ) : null}

                {addForm}

                {data.devices.length > SEARCH_FROM ? (
                    <div className="relative mb-3">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--nd-m)]" />
                        <input className="nd-field pl-8" placeholder="Find a device" value={query}
                            onChange={(e) => setQuery(e.target.value)} aria-label="Find a device" />
                    </div>
                ) : null}

                {shown.length === 0 ? (
                    <p className="nd-note">
                        {query ? `No device matches “${query}”.` : filter === 'live' ? 'Nothing is live.' : 'Nothing is disconnected.'}
                    </p>
                ) : null}

                {groups.map((group) => (
                    <div key={group.title ?? 'all'}>
                        {group.title ? (
                            <div className="nd-gl">
                                <span>{group.title}</span>
                                <span className="tabular-nums">{group.devices.length}</span>
                            </div>
                        ) : null}
                        <ul className="nd-group">
                            {group.devices.map((device) => {
                                const open = openId === device.id;
                                const maker = device.private_mac ? 'Private address' : deviceMaker(device) ?? device.vendor;
                                const address = device.ip ? (blurred ? HIDDEN : device.ip) : 'no address';
                                const deviceCells = cells.get(device.id) ?? [];
                                return (
                                    <li key={device.id}>
                                        <div
                                            className="nd-row"
                                            role="button"
                                            tabIndex={0}
                                            aria-expanded={open}
                                            onClick={() => toggle(device.id)}
                                            onKeyDown={(e) => onRowKey(e, device.id)}
                                        >
                                            {icon(device)}
                                            <span className="nd-nm">
                                                <span className="top">
                                                    <b>{deviceTitle(device)}</b>
                                                    <span className="flex min-w-0 gap-1.5 overflow-hidden max-sm:hidden">{badges(device)}</span>
                                                </span>
                                                <small className="max-sm:hidden">
                                                    {maker ? `${maker} · ` : ''}<span className="ad">{address}</span>
                                                </small>
                                                {/* A phone: the strip and the chip move to the second line. */}
                                                <span className="nd-meta sm:hidden">
                                                    {watched ? <PresenceStrip cells={deviceCells.slice(-12)} /> : null}
                                                    <Chip tone={device.wol}>{WOL_LABEL[device.wol]}</Chip>
                                                </span>
                                            </span>
                                            {watched ? <PresenceStrip cells={deviceCells} className="max-sm:hidden" /> : <span className="max-sm:hidden" />}
                                            <span className="max-sm:hidden" title={device.wol_reason ?? undefined}>
                                                <Chip tone={device.wol}>{WOL_LABEL[device.wol]}</Chip>
                                            </span>
                                            {/* Open, the panel carries the action. */}
                                            <span className="nd-act">{open ? null : action(device)}</span>
                                        </div>
                                        {open ? (
                                            <div className="nd-exp max-sm:hidden">
                                                {canWake(device) || device.private_mac ? (
                                                    <div className="mt-2.5 flex items-center gap-2.5">{action(device, true)}</div>
                                                ) : null}
                                                <div className="mt-2.5">{details(device)}</div>
                                            </div>
                                        ) : null}
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                ))}

                {!adding ? (
                    <p className="nd-note">
                        A machine that is off whenever discovery runs is never found.{' '}
                        <button type="button" className="nd-quiet p-0" onClick={openAdd}>Add a device by its MAC address</button>
                    </p>
                ) : null}
            </div>
        </div>
    );
}

/** A tab with nothing to list: an icon, what would be here, and what to do. */
function Empty({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children?: ReactNode }) {
    return (
        <div className="nd-empty">
            {icon}
            <h4>{title}</h4>
            <p>{text}</p>
            {children ? <div className="mt-2 flex flex-wrap items-center justify-center gap-3">{children}</div> : null}
        </div>
    );
}

/** A device's Wake button: plain, white when it is known to work, a quiet link when it is unlikely to. */
function WakeAction({ device, big, waking, offline, onWake }: {
    device: LanDevice;
    big: boolean;
    waking: boolean;
    offline: boolean;
    onWake: (device: LanDevice) => Promise<void>;
}) {
    // A private address changes, so a packet sent to it reaches nothing.
    if (device.private_mac) {
        return big ? <span className="text-[13px] text-[var(--nd-m)]">Cannot be woken: private address</span> : null;
    }
    if (waking) return <button type="button" className={cn('nd-btn', big && 'cta')} disabled>Waking…</button>;
    const title = deviceTitle(device);
    const press = (e: MouseEvent) => {
        e.stopPropagation();
        void onWake(device);
    };
    if (device.wol === 'unlikely' && !big) {
        return (
            <button type="button" className="nd-quiet" aria-label={`Try to wake ${title} anyway`} disabled={offline} onClick={press}>
                Try anyway
            </button>
        );
    }
    return (
        <button type="button" className={cn('nd-btn', (big || device.wol === 'works') && 'cta')} aria-label={`Wake ${title}`}
            disabled={offline} title={offline ? 'The node is offline' : undefined} onClick={press}>
            {device.wol === 'unlikely' ? 'Try anyway' : 'Wake'}
        </button>
    );
}
