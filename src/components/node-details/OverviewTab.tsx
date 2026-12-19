import dynamic from 'next/dynamic';
import { Container as ContainerIcon, Loader2 } from 'lucide-react';
import type { TunnelNode } from '@/types/node';
import { flagFromCountryCode, hasCoordinates, locationLabel } from '@/lib/geo';
import { agentVersionNote } from '@/lib/node-features';
import { HIDDEN, formatDuration, noteTone, serviceSummary, shortId } from './format';
import { Chip, List, ListLabel, ListRow } from './parts';

/** "38.72° N, 9.14° W". */
function coordinates(latitude: number, longitude: number): string {
    const part = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;
    return `${part(latitude, 'N', 'S')}, ${part(longitude, 'E', 'W')}`;
}

/**
 * MapLibre is WebGL and ~250 KB gzipped, so it is loaded only when an Overview
 * is opened, and client-side only: it touches `window` on construction.
 */
const NodeLocationDetailMap = dynamic(
    () => import('../NodeLocationDetailMap').then((mod) => mod.NodeLocationDetailMap),
    {
        ssr: false,
        loading: () => (
            <div className="flex h-full w-full items-center justify-center bg-muted/30">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
        ),
    },
);

interface OverviewTabProps {
    node: TunnelNode;
    blurred: boolean;
    live: boolean;
    statusLabel: string;
}

/**
 * Where the node is and what it runs, before how busy it is: its addresses
 * and location, its agent and the server holding it, then the machine. The
 * old Network tab is folded in here; the meters moved to Resources.
 */
export function OverviewTab({ node, blurred, live, statusLabel }: OverviewTabProps) {
    const hide = (value: string) => (blurred ? HIDDEN : value);
    const info = node.info ?? null;
    const publicInfo = info?.public ?? null;
    const lan = info?.lan ?? null;
    const plottable = hasCoordinates(publicInfo);
    const place = locationLabel(publicInfo);
    const flag = flagFromCountryCode(publicInfo?.country_code);

    const publicIp = (publicInfo?.ip ?? '').trim();
    // The address the server saw the socket arrive from. It differs from the
    // agent's own lookup when something sits between them.
    const seenIp = (node.ip || node.stats.ip || node.stats.host_ip || '').trim();
    const localIp = (node.stats.host_local_ip || '').trim();
    const cidr = (lan?.cidr ?? '').trim();
    const iface = (lan?.iface ?? '').trim();
    const gatewayIp = (lan?.gateway_ip ?? '').trim();
    const gatewayMac = (lan?.gateway_mac ?? '').trim();
    // The card on the network, as the agent reported it, before the first
    // card found, which on a laptop with an unused wired port is the wrong one.
    const mac = (node.lan_mac || node.stats.host_mac || '').trim();
    const container = typeof lan?.container === 'boolean' ? lan.container : null;
    const provider = [publicInfo?.asn_org, publicInfo?.asn].filter(Boolean).join(' · ');

    const agentVersion = (node.stats.version ?? '').trim();
    const server = node.server ?? null;
    const note = agentVersionNote(agentVersion, server?.version);

    const addresses = (
        <List>
            {publicIp ? <ListRow label="Public address" value={hide(publicIp)} mono /> : null}
            {/* With a map the place is on it; without one it is a row. */}
            {place && !plottable ? <ListRow label="Location" value={<>{flag ? <span aria-hidden="true">{flag} </span> : null}{place}</>} /> : null}
            {provider ? <ListRow label="Provider" value={provider} /> : null}
            {seenIp ? (
                <ListRow
                    label="Seen by the server"
                    mono
                    value={(
                        <>
                            {hide(seenIp)}
                            {publicIp && seenIp === publicIp ? <Chip tone="ok" className="ml-1.5">matches</Chip> : null}
                        </>
                    )}
                />
            ) : null}
            {localIp ? <ListRow label="Local address" value={hide(localIp)} mono /> : null}
            {cidr ? <ListRow label="Network" value={`${hide(cidr)}${iface ? ` on ${iface}` : ''}`} mono /> : null}
            {gatewayIp || gatewayMac ? (
                <ListRow label="Gateway" value={[gatewayIp, gatewayMac].filter(Boolean).map(hide).join(' · ')} mono />
            ) : null}
            <ListRow label="MAC address" value={hide(mac || 'Unknown')} mono />
        </List>
    );

    return (
        <div>
            {!live ? (
                <div className="nd-banner border-[var(--nd-h)] bg-white/[0.03]">
                    <span>{statusLabel}. Figures below are from the node&apos;s last report.</span>
                </div>
            ) : null}

            <div className={plottable ? 'nd-ov' : undefined}>
                {plottable ? (
                    <div className="nd-map">
                        {/* Mounted only while Overview is open, which keeps MapLibre
                            to a single WebGL context. The wrapper is ours, not the
                            map's: MapLibre's stylesheet sets `position: relative` on
                            its container outside any cascade layer, so a Tailwind
                            `absolute` there loses and the map collapses to 0px. */}
                        <div className="absolute inset-0">
                            <NodeLocationDetailMap
                                latitude={publicInfo.latitude}
                                longitude={publicInfo.longitude}
                                label={place || node.name}
                                className="h-full w-full"
                            />
                        </div>
                        <div className="nd-maplbl">
                            <span>{flag ? <span aria-hidden="true">{flag} </span> : null}{place || 'Approximate location'}</span>
                            <span className="max-sm:hidden">{blurred ? HIDDEN : coordinates(publicInfo.latitude, publicInfo.longitude)}</span>
                        </div>
                    </div>
                ) : null}
                <div>
                    <ListLabel>Addresses</ListLabel>
                    {addresses}
                </div>
            </div>

            {container ? (
                <div className="nd-banner mb-0 mt-4 border-[rgba(251,191,36,0.4)] bg-[rgba(251,191,36,0.06)]">
                    <span className="flex items-center gap-2">
                        <ContainerIcon className="h-3.5 w-3.5 shrink-0 text-[var(--nd-am)]" />
                        The agent runs inside a container, so the local addresses are likely the container
                        network&apos;s rather than the host&apos;s.
                    </span>
                </div>
            ) : null}

            <div className="nd-two">
                <div>
                    <ListLabel>Agent and server</ListLabel>
                    <List>
                        <ListRow
                            label="Agent"
                            value={(
                                <>
                                    <span className="nd-mono">{agentVersion || 'Unknown'}</span>
                                    {note ? <Chip tone={noteTone(note.tone)} className="ml-1.5">{note.text}</Chip> : null}
                                </>
                            )}
                        />
                        <ListRow
                            label="Connected to"
                            mono
                            title={server?.id ?? undefined}
                            value={server
                                ? [server.name ?? (server.id ? shortId(server.id) : null), server.version].filter(Boolean).join(' · ')
                                : node.is_online ? 'Unknown' : 'Not connected'}
                        />
                        {node.is_online ? <ListRow label="Connected for" value={formatDuration(node.connected_for_secs)} /> : null}
                        <ListRow label="Node ID" value={shortId(node.id)} mono title={node.id} />
                    </List>
                </div>
                <div>
                    <ListLabel>Machine</ListLabel>
                    <List>
                        <ListRow label="Uptime" value={formatDuration(node.stats.host_uptime_secs)} />
                        {container !== null ? <ListRow label="Runs in a container" value={container ? 'Yes' : 'No'} /> : null}
                        <ListRow label="Services" value={serviceSummary(node.services)} />
                        {node.monitor_count !== undefined ? (
                            <ListRow label="Monitors on this node" value={String(node.monitor_count)} />
                        ) : null}
                    </List>
                </div>
            </div>
        </div>
    );
}
