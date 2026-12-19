import dynamic from 'next/dynamic';
import { Container as ContainerIcon, Loader2 } from 'lucide-react';
import type { TunnelNode } from '@/types/node';
import { flagFromCountryCode, hasCoordinates, locationLabel } from '@/lib/geo';
import { agentVersionNote } from '@/lib/node-features';
import { LocationDetails } from '../LocationDetails';
import { HIDDEN, formatDuration, serviceSummary, shortId } from './format';
import { Chip, DetailRow, DetailSection } from './parts';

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
        <dl>
            {publicIp ? <DetailRow label="Public address" value={hide(publicIp)} mono /> : null}
            {place ? <DetailRow label="Location" value={<>{flag ? <span aria-hidden="true">{flag} </span> : null}{place}</>} /> : null}
            {provider ? <DetailRow label="Provider" value={provider} /> : null}
            {seenIp ? (
                <DetailRow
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
            {localIp ? <DetailRow label="Local address" value={hide(localIp)} mono /> : null}
            {cidr ? <DetailRow label="Network" value={`${hide(cidr)}${iface ? ` on ${iface}` : ''}`} mono /> : null}
            {gatewayIp || gatewayMac ? (
                <DetailRow label="Gateway" value={[gatewayIp, gatewayMac].filter(Boolean).map(hide).join(' · ')} mono />
            ) : null}
            <DetailRow label="MAC address" value={hide(mac || 'Unknown')} mono />
        </dl>
    );

    return (
        <div className="space-y-5">
            {!live ? (
                <p className="rounded-md border border-hairline bg-secondary/50 px-3 py-2 text-[12px] text-muted-foreground">
                    {statusLabel}. Figures below are from the node&apos;s last report.
                </p>
            ) : null}

            <div className={plottable ? 'grid gap-4 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]' : undefined}>
                {plottable ? (
                    <div className="h-44 overflow-hidden rounded-lg border border-hairline sm:h-auto sm:min-h-[13rem]">
                        {/* Mounted only while Overview is open, which keeps MapLibre
                            to a single WebGL context. */}
                        <NodeLocationDetailMap
                            latitude={publicInfo.latitude}
                            longitude={publicInfo.longitude}
                            label={place || node.name}
                            className="h-full w-full"
                        />
                    </div>
                ) : null}
                <DetailSection title="Addresses">{addresses}</DetailSection>
            </div>

            {container ? (
                <p className="flex items-center gap-2 rounded-md border border-lime/35 bg-lime/10 px-3 py-2 text-xs text-lime">
                    <ContainerIcon className="h-3.5 w-3.5 shrink-0" />
                    The agent runs inside a container, so the local addresses are likely the container
                    network&apos;s rather than the host&apos;s.
                </p>
            ) : null}

            <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
                <DetailSection title="Agent and server">
                    <dl>
                        <DetailRow
                            label="Agent"
                            mono
                            value={(
                                <>
                                    {agentVersion || 'Unknown'}
                                    {note ? <Chip tone={note.tone} className="ml-1.5">{note.text}</Chip> : null}
                                </>
                            )}
                        />
                        <DetailRow
                            label="Connected to"
                            mono
                            title={server?.id ?? undefined}
                            value={server
                                ? [server.name ?? (server.id ? shortId(server.id) : null), server.version].filter(Boolean).join(' · ')
                                : node.is_online ? 'Unknown' : 'Not connected'}
                        />
                        {node.is_online ? <DetailRow label="Connected for" value={formatDuration(node.connected_for_secs)} /> : null}
                        <DetailRow label="Node ID" value={shortId(node.id)} mono title={node.id} />
                    </dl>
                </DetailSection>
                <DetailSection title="Machine">
                    <dl>
                        <DetailRow label="Uptime" value={formatDuration(node.stats.host_uptime_secs)} />
                        {container !== null ? <DetailRow label="Runs in a container" value={container ? 'Yes' : 'No'} /> : null}
                        <DetailRow label="Services" value={serviceSummary(node.services)} />
                        {node.monitor_count !== undefined ? (
                            <DetailRow label="Monitors on this node" value={String(node.monitor_count)} mono />
                        ) : null}
                    </dl>
                </DetailSection>
            </div>

            {publicInfo ? (
                <DetailSection title={`Public address${place ? ` · ${place}` : ''}`}>
                    <LocationDetails location={publicInfo} blurred={blurred} />
                </DetailSection>
            ) : null}
        </div>
    );
}
