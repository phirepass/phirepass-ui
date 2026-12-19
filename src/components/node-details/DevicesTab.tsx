import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, MoreHorizontal, Pencil, Plus, Power, Router, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatusDot } from '@/components/theme/primitives';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { startVisibleInterval } from '@/lib/visible-interval';
import { wakeDevice, type WakePhase } from '@/lib/node-feature-mutations';
import { agentVersionNote } from '@/lib/node-features';
import type { MutationTarget } from '@/lib/service-mutations';
import type { LanDevice, NodeDevicesResponse } from '@/types/lan';
import { WOL_LABEL, deviceMaker, deviceTitle, matches, presenceCells, since, type PresenceCell } from './device-display';
import { DeviceDetails, PresenceStrip } from './DeviceDetails';
import { Chip } from './parts';

const POLL_MS = 30_000;

interface DevicesTabProps {
    node: MutationTarget & { name: string; is_online: boolean };
    wsEndpoint: string;
    blurred?: boolean;
    onOpenFeatures: () => void;
    /** Bumped by the Features tab when a switch changes. */
    reloadKey?: number;
    /** The version of the server holding this node, to tell which agents are behind it. */
    serverVersion?: string | null;
}

type Filter = 'all' | 'live' | 'gone';

type WakeState = { phase: WakePhase['phase'] | 'Starting'; startedAt: number };

/**
 * The devices on the node's network: what they are, whether they are online,
 * and a button to wake the ones that are not. One node per network sweeps;
 * every node on it sees the same list.
 */
export function DevicesTab({ node, wsEndpoint, blurred = false, onOpenFeatures, reloadKey = 0, serverVersion = null }: DevicesTabProps) {
    const [data, setData] = useState<NodeDevicesResponse | null>(null);
    // When `data` arrived: the presence strips are drawn up to this moment.
    const [loadedAt, setLoadedAt] = useState(0);
    const [filter, setFilter] = useState<Filter>('all');
    // The device whose details are open: inline from `sm` up, a view of its own on a phone.
    const [openId, setOpenId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [wakes, setWakes] = useState<Record<string, WakeState>>({});
    const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
    // A closing menu hands focus back to its trigger, which would take it from
    // the rename field that just opened. Set when Rename is chosen.
    const renameChosen = useRef(false);
    const renameInput = useRef<HTMLInputElement>(null);
    const [adding, setAdding] = useState<{ mac: string; name: string; ip: string } | null>(null);
    const [now, setNow] = useState(0);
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
                setData(body as NodeDevicesResponse);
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

    // A wake in progress shows its seconds.
    const waking = Object.values(wakes).some((w) => w.phase === 'Sent' || w.phase === 'Starting');
    useEffect(() => {
        if (!waking) return;
        const handle = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(handle);
    }, [waking]);

    // Without a node sweeping the network nothing keeps a device's status
    // current: a device woken once would read "online" for ever, and lose its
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
    // Asleep first when they can be woken from here: they are what there is to do.
    const groups = useMemo(() => {
        if (!watched || filter !== 'all') return [{ title: null, devices: shown }];
        const live = shown.filter((d) => d.status === 'live');
        const gone = shown.filter((d) => d.status !== 'live');
        const liveGroup = { title: 'Online', devices: live };
        const goneGroup = { title: 'Offline', devices: gone };
        return (data?.wake_on ? [goneGroup, liveGroup] : [liveGroup, goneGroup]).filter((g) => g.devices.length > 0);
    }, [shown, watched, filter, data?.wake_on]);
    const openDevice = (data?.devices ?? []).find((d) => d.id === openId) ?? null;

    const wake = async (device: LanDevice) => {
        setNow(Date.now());
        setWakes((w) => ({ ...w, [device.id]: { phase: 'Starting', startedAt: Date.now() } }));
        try {
            const final = await wakeDevice(wsEndpoint, node, device.id, (phase) => {
                setWakes((w) => ({ ...w, [device.id]: { phase: phase.phase, startedAt: w[device.id]?.startedAt ?? Date.now() } }));
            });
            const title = deviceTitle(device);
            if (final.phase === 'Woke') toast.success(`${title} woke up after ${final.after_secs}s`);
            else if (final.phase === 'AlreadyAwake') toast.info(`${title} was already awake`);
            else if (final.phase === 'NoAnswer') {
                toast.warning(`No sign of ${title} within three minutes`, {
                    description: device.ip
                        ? undefined
                        : 'Without its address the node can only notice it if it announces itself. Add the address to be sure.',
                });
            } else if (final.phase === 'Failed') toast.error(final.error);
        } catch (e) {
            setWakes((w) => ({ ...w, [device.id]: { phase: 'Failed', startedAt: Date.now() } }));
            toast.error(e instanceof Error ? e.message : String(e));
        } finally {
            load();
        }
    };

    const rename = async (id: string, value: string) => {
        setRenaming(null);
        const response = await fetch(`/api/lan/devices/${id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: value }),
        });
        if (!response.ok) toast.error((await response.json().catch(() => ({}))).error ?? 'Could not rename it');
        load();
    };

    const forget = async (device: LanDevice) => {
        const response = await fetch(`/api/lan/devices/${device.id}`, { method: 'DELETE' });
        if (!response.ok) toast.error((await response.json().catch(() => ({}))).error ?? 'Could not remove it');
        else toast.success(`${deviceTitle(device)} removed${device.source === 'scan' ? '; discovery brings it back if it is still there' : ''}`);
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
            toast.error(body.error ?? 'Could not add it');
            return;
        }
        setAdding(null);
        load();
    };

    if (error) return <p className="text-[13px] text-destructive">{error}</p>;
    if (!data) {
        return (
            <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading devices…
            </div>
        );
    }

    if (!data.discovery_on && !data.wake_on && data.devices.length === 0) {
        return (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-hairline px-4 py-5">
                <Router className="h-5 w-5 text-muted-foreground" />
                <div>
                    <p className="text-[13.5px] font-medium text-foreground">See what else is on this network</p>
                    <p className="mt-1 max-w-md text-[12px] leading-[17px] text-muted-foreground">
                        Switch on device discovery and this node lists the phones, computers, printers and
                        everything else on its network, and whether each is online. Wake-on-LAN adds a button
                        to wake the ones that are asleep.
                    </p>
                </div>
                <Button size="sm" onClick={onOpenFeatures}>Open Features</Button>
            </div>
        );
    }

    const network = data.network;

    const canWake = (device: LanDevice) =>
        data.wake_on && !device.is_this_node && (!watched || device.status !== 'live');

    const wakeButton = (device: LanDevice, wide = false) => canWake(device) ? (
        <WakeButton
            device={device}
            state={wakes[device.id]}
            now={now}
            wide={wide}
            disabled={!node.is_online}
            onWake={wake}
        />
    ) : null;

    const chips = (device: LanDevice) => (
        <>
            {device.is_this_node ? <Chip>This node</Chip> : null}
            {device.is_gateway ? <Chip>Router</Chip> : null}
            {device.is_agent && !device.is_this_node ? (() => {
                const behind = agentVersionNote(device.agent_version, serverVersion)?.tone === 'warn';
                return (
                    <Chip tone={behind ? 'warn' : 'accent'}>
                        PhirePass{device.agent_version ? ` ${device.agent_version}` : ''}{behind ? ' · update' : ''}
                    </Chip>
                );
            })() : null}
            {device.source === 'manual' ? <Chip>Added by hand</Chip> : null}
        </>
    );

    const menu = (device: LanDevice) => (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground md:h-7 md:w-7"
                    aria-label={`More for ${deviceTitle(device)}`}>
                    <MoreHorizontal className="h-4 w-4" />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
                align="end"
                onCloseAutoFocus={(event) => {
                    if (renameChosen.current) {
                        renameChosen.current = false;
                        event.preventDefault();
                        requestAnimationFrame(() => {
                            renameInput.current?.focus();
                            renameInput.current?.select();
                        });
                    }
                }}
            >
                <DropdownMenuItem onClick={() => {
                    renameChosen.current = true;
                    // Renaming happens in the list, so a phone leaves the device's own view.
                    setOpenId(null);
                    setRenaming({ id: device.id, value: device.name ?? '' });
                }}>
                    <Pencil className="mr-2 h-4 w-4" /> Rename
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => { setOpenId(null); void forget(device); }} className="text-destructive focus:text-destructive">
                    <Trash2 className="mr-2 h-4 w-4" /> Remove
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );

    const details = (device: LanDevice) => (
        <DeviceDetails
            device={device}
            network={network}
            watched={watched}
            cells={cells.get(device.id) ?? []}
            loadedAt={loadedAt}
            blurred={blurred}
            serverVersion={serverVersion}
        />
    );

    return (
        <div className="space-y-3">
            {/* On a phone an open device takes the whole tab, with a way back. */}
            {openDevice ? (
                <div className="space-y-4 sm:hidden">
                    <button type="button" onClick={() => setOpenId(null)}
                        className="-ml-1 flex items-center gap-0.5 rounded-md px-1 py-1 text-[13px] text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <ChevronLeft className="h-4 w-4" /> Devices
                    </button>
                    <div className="flex items-start gap-2.5">
                        <span className="mt-[6px]"><StatusDot tone={!watched ? 'paused' : openDevice.status === 'live' ? 'ok' : 'idle'} /></span>
                        <div className="min-w-0 flex-1">
                            <p className="truncate text-[16px] font-semibold text-foreground">{deviceTitle(openDevice)}</p>
                            <div className="mt-1 flex flex-wrap gap-1.5">{chips(openDevice)}</div>
                        </div>
                        {menu(openDevice)}
                    </div>
                    {wakeButton(openDevice, true)}
                    {details(openDevice)}
                </div>
            ) : null}

            <div className={cn('space-y-3', openDevice && 'max-sm:hidden')}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[12px] text-muted-foreground">
                        {network ? (
                            <>
                                <span className="font-mono text-foreground/80">{blurred ? '•••.•••.•••.0/••' : network.cidr ?? 'Local network'}</span>
                                {watched ? (
                                    <>
                                        {' · '}{liveCount} online of {data.devices.length}
                                        {' · '}
                                        {network.scanner_is_this_node
                                            ? 'this node looks'
                                            : network.scanner_name
                                                ? `${network.scanner_name} looks`
                                                : 'another node looks'}
                                        {network.scanned_at ? `, last ${since(network.scanned_at)}` : ''}
                                    </>
                                ) : (
                                    <>
                                        {' · '}{data.devices.length} {data.devices.length === 1 ? 'device' : 'devices'}
                                        {' · '}no node is watching whether they are online
                                    </>
                                )}
                            </>
                        ) : data.discovery_on ? (
                            node.is_online ? 'Looking at the network for the first time…' : 'The node is offline; its first look is still to come.'
                        ) : 'Add a device by its MAC address to wake it.'}
                    </p>
                    {network ? (
                        <Button variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-[12px] md:h-8"
                            onClick={() => setAdding(adding ? null : { mac: '', name: '', ip: '' })}>
                            <Plus className="h-3.5 w-3.5" /> Add device
                        </Button>
                    ) : null}
                </div>

                {data.discovery_on && !data.wake_on && data.devices.length > 0 ? (
                    <div className="flex flex-col gap-2 rounded-lg border border-hairline bg-foreground/[0.03] px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-[12px] leading-[17px] text-muted-foreground">
                            <span className="font-medium text-foreground">Wake-on-LAN is off for this node.</span>{' '}
                            Switch it on to wake the devices that are asleep from {node.name}.
                        </p>
                        <Button size="sm" variant="secondary" className="h-7 shrink-0 px-2.5 text-[12px] md:h-7" onClick={onOpenFeatures}>
                            Open Features
                        </Button>
                    </div>
                ) : null}

                {adding ? (
                    <form
                        className="flex flex-col gap-2 rounded-lg border border-hairline bg-foreground/[0.02] p-3 sm:flex-row sm:items-end"
                        onSubmit={(e) => { e.preventDefault(); void add(); }}
                    >
                        <label className="flex-1 text-[12px] text-muted-foreground">
                            MAC address
                            <Input autoFocus className="mt-1 font-mono" placeholder="3c:7c:3f:4a:10:20" value={adding.mac}
                                onChange={(e) => setAdding({ ...adding, mac: e.target.value })} />
                        </label>
                        <label className="flex-1 text-[12px] text-muted-foreground">
                            Name <span className="text-muted-foreground/70">(optional)</span>
                            <Input className="mt-1" placeholder="Office PC" maxLength={80} value={adding.name}
                                onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
                        </label>
                        <label className="flex-1 text-[12px] text-muted-foreground">
                            Address <span className="text-muted-foreground/70">(optional)</span>
                            <Input className="mt-1 font-mono" placeholder="192.168.1.20" inputMode="decimal" value={adding.ip}
                                onChange={(e) => setAdding({ ...adding, ip: e.target.value })} />
                        </label>
                        <div className="flex gap-2">
                            <Button type="submit" size="sm">Add</Button>
                            <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(null)}>Cancel</Button>
                        </div>
                    </form>
                ) : null}

                {watched || data.devices.length > 8 ? (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        {watched ? (
                            <div role="group" aria-label="Show" className="inline-flex shrink-0 self-start rounded-lg border border-hairline bg-foreground/[0.04] p-0.5">
                                {([
                                    ['all', 'All', data.devices.length],
                                    ['live', 'Online', liveCount],
                                    ['gone', 'Offline', data.devices.length - liveCount],
                                ] as const).map(([value, label, count]) => (
                                    <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
                                        className={cn(
                                            'rounded-md px-2.5 py-1 text-[12px] text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                            filter === value && 'bg-foreground/[0.1] text-foreground',
                                        )}>
                                        {label} <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{count}</span>
                                    </button>
                                ))}
                            </div>
                        ) : null}
                        {data.devices.length > 8 ? (
                            <div className="relative flex-1">
                                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                                <Input className="h-8 pl-8 text-[13px]" placeholder="Find a device" value={query}
                                    onChange={(e) => setQuery(e.target.value)} aria-label="Find a device" />
                            </div>
                        ) : null}
                    </div>
                ) : null}

                {shown.length === 0 && data.devices.length > 0 ? (
                    <p className="text-[13px] text-muted-foreground">
                        {query ? `No device matches “${query}”.` : filter === 'live' ? 'Nothing is online.' : 'Nothing is offline.'}
                    </p>
                ) : null}

                {groups.map((group) => (
                    <div key={group.title ?? 'all'} className="space-y-1.5">
                        {group.title ? (
                            <p className="flex justify-between px-1 text-[11.5px] font-medium text-muted-foreground">
                                <span>{group.title}</span>
                                <span className="font-mono tabular-nums">{group.devices.length}</span>
                            </p>
                        ) : null}
                        <ul className={cn(
                            'divide-y divide-hairline overflow-hidden rounded-lg border border-hairline',
                            group.devices.length === 0 && 'hidden',
                        )}>
                            {group.devices.map((device) => {
                                const live = device.status === 'live';
                                const maker = deviceMaker(device);
                                const open = openId === device.id;
                                return (
                                    <li key={device.id} className="bg-foreground/[0.02]">
                                        <div className="flex items-center gap-2 px-3 py-2.5 sm:gap-3">
                                            <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                                <Tooltip>
                                                    <TooltipTrigger asChild>
                                                        <span className="mt-[5px]"><StatusDot tone={!watched ? 'paused' : live ? 'ok' : 'idle'} /></span>
                                                    </TooltipTrigger>
                                                    <TooltipContent>
                                                        {!watched
                                                            ? 'Not watched: switch on device discovery to see whether it is online'
                                                            : `${live ? 'Online' : 'Offline'} since ${since(device.status_changed_at)}${live ? '' : ` · last seen ${since(device.last_seen_at)}`}`}
                                                    </TooltipContent>
                                                </Tooltip>
                                                {renaming?.id === device.id ? (
                                                    <form className="min-w-0 flex-1" onSubmit={(e) => { e.preventDefault(); void rename(device.id, renaming.value); }}>
                                                        <Input ref={renameInput} autoFocus className="h-7 text-[13px]" maxLength={80} value={renaming.value}
                                                            placeholder={device.discovered_name ?? 'Name'}
                                                            onChange={(e) => setRenaming({ id: device.id, value: e.target.value })}
                                                            onBlur={() => void rename(device.id, renaming.value)}
                                                            onKeyDown={(e) => { if (e.key === 'Escape') setRenaming(null); }} />
                                                    </form>
                                                ) : (
                                                    <button type="button" aria-expanded={open} onClick={() => setOpenId(open ? null : device.id)}
                                                        className="group/row min-w-0 flex-1 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                                        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                                                            <span className="truncate text-[13.5px] font-medium text-foreground group-hover/row:text-accent">{deviceTitle(device)}</span>
                                                            {chips(device)}
                                                            <ChevronRight className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform', open && 'sm:rotate-90')} />
                                                        </span>
                                                        <span className="mt-0.5 block truncate font-mono text-[11.5px] text-muted-foreground">
                                                            {device.ip ? (blurred ? '•••.•••.•••.•••' : device.ip) : 'no address'}
                                                            {' · '}{blurred ? '••:••:••:••:••:••' : device.mac}
                                                            {maker ? <span className="font-sans"> · {maker}</span> : null}
                                                        </span>
                                                    </button>
                                                )}
                                            </div>
                                            {watched ? (
                                                <PresenceStrip cells={cells.get(device.id) ?? []} className="hidden w-[4.5rem] shrink-0 sm:flex" />
                                            ) : null}
                                            <div className="flex shrink-0 items-center justify-end gap-1.5">
                                                <Tooltip>
                                                    <TooltipTrigger asChild>
                                                        <span className={cn(
                                                            // Fixed width from sm up, so the strips line up row to row. A phone
                                                            // keeps the row to one line: the device's own view shows its support.
                                                            'hidden whitespace-nowrap rounded-full px-2 text-center text-[11px] leading-[20px] sm:inline-block sm:min-w-[7.25rem]',
                                                            device.wol === 'works' ? 'bg-success/15 text-success'
                                                                : device.wol === 'on' ? 'bg-accent/15 text-accent'
                                                                    : 'bg-foreground/[0.06] text-muted-foreground',
                                                        )}>
                                                            {WOL_LABEL[device.wol]}
                                                        </span>
                                                    </TooltipTrigger>
                                                    <TooltipContent className="max-w-xs">
                                                        {device.wol_reason ?? WOL_LABEL[device.wol]}
                                                        {device.last_wake_at ? ` · last wake ${since(device.last_wake_at)}: ${device.last_wake_result === 'woke' ? 'it woke' : device.last_wake_result === 'no_answer' ? 'no answer' : 'failed'}` : ''}
                                                    </TooltipContent>
                                                </Tooltip>
                                                {/* The slot is kept when wakes are on, for the same reason. */}
                                                {data.wake_on ? (
                                                    <div className="flex justify-end sm:w-[7.5rem]">{wakeButton(device)}</div>
                                                ) : null}
                                                {menu(device)}
                                            </div>
                                        </div>
                                        {open ? (
                                            <div className="hidden border-t border-hairline px-3 pb-3 pt-3 sm:block">
                                                {details(device)}
                                            </div>
                                        ) : null}
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                ))}
            </div>
        </div>
    );
}

/** Wake, and while a wake runs, how long it has been waiting. */
function WakeButton({ device, state, now, wide, disabled, onWake }: {
    device: LanDevice;
    state: WakeState | undefined;
    now: number;
    wide: boolean;
    disabled: boolean;
    onWake: (device: LanDevice) => Promise<void>;
}) {
    const inFlight = state && (state.phase === 'Starting' || state.phase === 'Sent');
    const seconds = state ? Math.max(0, Math.round((now - state.startedAt) / 1000)) : 0;
    // A device that is unlikely to wake can still be tried; it just says so.
    const doubtful = device.wol === 'unlikely';
    return (
        <Button size="sm" variant={doubtful && !inFlight ? 'ghost' : 'secondary'}
            className={cn('h-7 gap-1.5 px-2.5 text-[12px] md:h-7', wide && 'h-9 w-full text-[13px] md:h-9')}
            disabled={Boolean(inFlight) || disabled}
            onClick={() => void onWake(device)}
            aria-label={`Wake ${deviceTitle(device)}`}>
            {inFlight ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className="h-3.5 w-3.5" />}
            {inFlight ? (state.phase === 'Sent' ? `Waiting ${seconds}s` : 'Sending') : doubtful ? 'Try anyway' : 'Wake'}
        </Button>
    );
}
