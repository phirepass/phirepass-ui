import { useState, type ReactNode } from 'react';
import { agentVersionNote } from '@/lib/node-features';
import { cn } from '@/lib/utils';
import type { LanDevice, LanNetwork } from '@/types/lan';
import { WOL_LABEL, nameSource, since, type PresenceCell } from './device-display';
import { HIDDEN, noteTone } from './format';
import { Chip, List, ListLabel, ListRow, Why } from './parts';

/** The last 24 hours, an hour a cell, oldest on the left. */
export function PresenceStrip({ cells, className, large = false }: { cells: PresenceCell[]; className?: string; large?: boolean }) {
    const live = cells.filter((c) => c === 'live').length;
    return (
        <span
            role="img"
            aria-label={`Online in ${live} of the last ${cells.length} hours`}
            className={cn(large ? 'nd-strip' : 'nd-pr', className)}
        >
            {cells.map((cell, i) => (
                <i key={i} className={cell === 'live' ? 'on' : cell === 'unseen' ? 'unseen' : undefined} />
            ))}
        </span>
    );
}

const hourLabel = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** "it woke", "no answer", "failed". */
function wakeResult(device: LanDevice): string {
    return device.last_wake_result === 'woke' ? 'it woke' : device.last_wake_result === 'no_answer' ? 'no answer' : 'failed';
}

interface DeviceDetailsProps {
    device: LanDevice;
    network: LanNetwork | null;
    watched: boolean;
    cells: PresenceCell[];
    /** When the list was loaded, for the strip's hour labels. */
    loadedAt: number;
    blurred: boolean;
    serverVersion: string | null;
    onRename: (name: string) => void;
    onRemove: () => void;
    /** Stacked in one column, for a phone's view of its own. */
    stacked?: boolean;
}

/** What is known about one device: where it is, what it is, whether it wakes, and when it was online. */
export function DeviceDetails({ device, network, watched, cells, loadedAt, blurred, serverVersion, onRename, onRemove, stacked = false }: DeviceDetailsProps) {
    const hide = (value: string) => (blurred ? HIDDEN : value);
    const live = device.status === 'live';
    const from = nameSource(device);
    const note = agentVersionNote(device.agent_version, serverVersion);
    const lastWake = device.last_wake_at ? `${since(device.last_wake_at)} · ${wakeResult(device)}` : 'Never';
    const HOUR = 3_600_000;
    const scanner = network ? (network.scanner_is_this_node ? 'This node' : network.scanner_name ?? 'Another node') : null;

    const phirepass: ReactNode = device.is_agent ? (
        <>
            <ListLabel className={cn(!stacked && 'mt-4')}>PhirePass</ListLabel>
            <List>
                <ListRow
                    label="Node"
                    value={device.is_this_node ? 'This node' : device.node_name ?? 'A node you cannot see'}
                />
                {device.agent_version ? (
                    <ListRow
                        label="Agent"
                        value={(
                            <>
                                <span className="nd-mono">{device.agent_version}</span>
                                {note ? <Chip tone={noteTone(note.tone)} className="ml-1.5">{note.text}</Chip> : null}
                            </>
                        )}
                    />
                ) : null}
            </List>
        </>
    ) : null;

    return (
        <div className={cn('grid gap-2.5', !stacked && 'sm:grid-cols-2')}>
            <div>
                {stacked ? phirepass : null}
                <ListLabel className={cn(stacked && device.is_agent && 'mt-4')}>Network</ListLabel>
                <List>
                    <ListRow label="Name" value={<NameInput key={device.name ?? ''} device={device} onRename={onRename} />} />
                    <ListRow label="IP address" value={device.ip ? hide(device.ip) : 'Not known'} mono />
                    <ListRow label="MAC address" value={hide(device.mac)} mono />
                    <ListRow
                        label="Manufacturer"
                        value={device.private_mac ? 'Unknown (private address)' : [device.vendor, device.model].filter(Boolean).join(' · ') || 'Unknown'}
                    />
                    {from ? <ListRow label="Name from" value={from} title={from} /> : null}
                </List>
                {stacked ? null : phirepass}
            </div>
            <div>
                <ListLabel className={cn(stacked && 'mt-4')}>Wake-on-LAN</ListLabel>
                <List>
                    <ListRow label="Support" value={<Chip tone={device.wol}>{WOL_LABEL[device.wol]}</Chip>} />
                    {device.wol_reason ? <Why>{device.wol_reason}</Why> : null}
                    <ListRow label="Last wake" value={lastWake} />
                </List>
                <ListLabel className="mt-4">
                    {watched ? `Last 24 hours · ${live ? 'Live' : 'Disconnected'} since ${since(device.status_changed_at)}` : 'Last 24 hours'}
                </ListLabel>
                <List as="div">
                    {watched ? (
                        <>
                            <PresenceStrip cells={cells} large />
                            <div className="nd-axis" aria-hidden="true">
                                {[24, 18, 12, 6].map((h) => <span key={h}>{hourLabel(loadedAt - h * HOUR)}</span>)}
                                <span>now</span>
                            </div>
                        </>
                    ) : (
                        <Why>
                            No node watches this network, so there is no record of when it was online. Switch on
                            device discovery on a node here to keep one.
                        </Why>
                    )}
                </List>
                <List className="mt-2.5">
                    <ListRow
                        label="First seen"
                        value={device.source === 'manual' ? `Added by hand ${since(device.first_seen_at)}` : since(device.first_seen_at)}
                    />
                    {!live && watched ? <ListRow label="Last seen" value={since(device.last_seen_at)} /> : null}
                    {scanner ? <ListRow label="Seen by" value={scanner} /> : null}
                </List>
                <div className="mt-2 text-right">
                    <button type="button" className="nd-quiet" onClick={onRemove}>
                        Remove from the list
                    </button>
                </div>
            </div>
        </div>
    );
}

/** The device's name, edited in place: saved on Enter or on leaving the field. Empty goes back to the found name. */
function NameInput({ device, onRename }: { device: LanDevice; onRename: (name: string) => void }) {
    // Keyed on the saved name by its parent, so a new name from a reload starts it afresh.
    const [value, setValue] = useState(device.name ?? '');
    const save = () => {
        const next = value.trim().slice(0, 80);
        if (next !== (device.name ?? '')) onRename(next);
    };
    return (
        <input
            className="nd-input"
            aria-label="Device name"
            maxLength={80}
            value={value}
            placeholder={device.discovered_name ?? device.node_name ?? 'Name'}
            onChange={(e) => setValue(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    e.currentTarget.blur();
                }
            }}
        />
    );
}
