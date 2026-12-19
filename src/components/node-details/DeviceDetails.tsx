import { agentVersionNote } from '@/lib/node-features';
import { cn } from '@/lib/utils';
import type { LanDevice, LanNetwork } from '@/types/lan';
import { WOL_LABEL, nameSource, since, type PresenceCell } from './device-display';
import { HIDDEN } from './format';
import { Chip, DetailRow, DetailSection } from './parts';

/** The last 24 hours, an hour a cell, oldest on the left. */
export function PresenceStrip({ cells, className }: { cells: PresenceCell[]; className?: string }) {
    const live = cells.filter((c) => c === 'live').length;
    return (
        <div
            role="img"
            aria-label={`Online in ${live} of the last ${cells.length} hours`}
            className={cn('flex h-2 items-stretch gap-px', className)}
        >
            {cells.map((cell, i) => (
                <span
                    key={i}
                    className={cn(
                        'flex-1 rounded-[1px]',
                        cell === 'live' ? 'bg-success/80' : cell === 'gone' ? 'bg-foreground/[0.12]' : 'bg-foreground/[0.04]',
                    )}
                />
            ))}
        </div>
    );
}

const hourLabel = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

interface DeviceDetailsProps {
    device: LanDevice;
    network: LanNetwork | null;
    watched: boolean;
    cells: PresenceCell[];
    /** When the list was loaded, for the strip's hour labels. */
    loadedAt: number;
    blurred: boolean;
    serverVersion: string | null;
}

/** What is known about one device: where it is, what it is, and whether it wakes. */
export function DeviceDetails({ device, network, watched, cells, loadedAt, blurred, serverVersion }: DeviceDetailsProps) {
    const hide = (value: string) => (blurred ? HIDDEN : value);
    const live = device.status === 'live';
    const from = nameSource(device);
    const note = agentVersionNote(device.agent_version, serverVersion);
    const lastWake = device.last_wake_at
        ? `${since(device.last_wake_at)} · ${device.last_wake_result === 'woke' ? 'it woke' : device.last_wake_result === 'no_answer' ? 'no answer' : 'failed'}`
        : 'Never';
    const HOUR = 3_600_000;

    return (
        <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <div className="space-y-4">
                <DetailSection title="On the network">
                    <dl>
                        <DetailRow label="IP address" value={device.ip ? hide(device.ip) : 'Not known'} mono />
                        <DetailRow label="MAC address" value={hide(device.mac)} mono />
                        <DetailRow
                            label="Maker"
                            value={device.private_mac ? 'Unknown: a private address' : [device.vendor, device.model].filter(Boolean).join(' · ') || 'Unknown'}
                        />
                        {from ? <DetailRow label="Name from" value={from} title={from} /> : null}
                        <DetailRow label="First seen" value={device.source === 'manual' ? `Added by hand ${since(device.first_seen_at)}` : since(device.first_seen_at)} />
                    </dl>
                </DetailSection>
                {device.is_agent ? (
                    <DetailSection title="PhirePass">
                        <dl>
                            <DetailRow
                                label="Node"
                                value={device.is_this_node ? 'This node' : device.node_name ?? 'A node you cannot see'}
                            />
                            {device.agent_version ? (
                                <DetailRow
                                    label="Agent"
                                    mono
                                    value={(
                                        <>
                                            {device.agent_version}
                                            {note ? <Chip tone={note.tone} className="ml-1.5">{note.text}</Chip> : null}
                                        </>
                                    )}
                                />
                            ) : null}
                        </dl>
                    </DetailSection>
                ) : null}
            </div>
            <div className="space-y-4">
                <DetailSection title="Wake-on-LAN">
                    <dl>
                        <DetailRow label="Support" value={WOL_LABEL[device.wol]} />
                    </dl>
                    {device.wol_reason ? (
                        <p className="border-b border-hairline py-1.5 text-[12px] leading-[17px] text-muted-foreground">{device.wol_reason}</p>
                    ) : null}
                    <dl>
                        <DetailRow label="Last wake" value={lastWake} />
                    </dl>
                </DetailSection>
                <DetailSection title="Last 24 hours">
                    {watched ? (
                        <>
                            <PresenceStrip cells={cells} className="h-3" />
                            <div className="mt-1 flex justify-between font-mono text-[10.5px] text-muted-foreground">
                                <span>{hourLabel(loadedAt - 24 * HOUR)}</span>
                                <span>{hourLabel(loadedAt - 12 * HOUR)}</span>
                                <span>now</span>
                            </div>
                            <dl className="mt-2">
                                <DetailRow label={live ? 'Online since' : 'Offline since'} value={since(device.status_changed_at)} />
                                {!live ? <DetailRow label="Last seen" value={since(device.last_seen_at)} /> : null}
                                {network ? (
                                    <DetailRow
                                        label="Watched by"
                                        value={network.scanner_is_this_node ? 'This node' : network.scanner_name ?? 'Another node'}
                                    />
                                ) : null}
                            </dl>
                        </>
                    ) : (
                        <p className="text-[12px] leading-[17px] text-muted-foreground">
                            No node watches this network, so there is no record of when it was online. Switch on
                            device discovery on a node here to keep one.
                        </p>
                    )}
                </DetailSection>
            </div>
        </div>
    );
}
