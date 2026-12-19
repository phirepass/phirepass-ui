import { AlertTriangle } from 'lucide-react';
import type { TunnelNode } from '@/types/node';
import { DISK_DANGER_PERCENT, percentUsed } from '../disk-display';
import { formatBytes } from './format';
import { List, ListLabel, Meter } from './parts';

/**
 * Every filesystem the node reported, in the agent's order, which is largest
 * first; a list that reshuffled between polls would read as data changing.
 */
export function StorageTab({ node }: { node: TunnelNode }) {
    const disks = (node.stats.host_disks ?? []).filter((fs) => fs.total_bytes > 0);
    if (disks.length === 0 || !(node.stats.host_disk_total_bytes ?? 0)) {
        return (
            <p className="text-[13px] text-[var(--nd-m)]">
                This node has not reported any storage. Agents older than the disk report show nothing here.
            </p>
        );
    }
    const critical = disks.filter((fs) => percentUsed(fs) >= DISK_DANGER_PERCENT);
    return (
        <div>
            <ListLabel>Filesystems, largest first</ListLabel>
            <List as="div">
                {disks.map((fs) => (
                    <Meter
                        key={fs.mount}
                        mono
                        label={`${fs.mount}${fs.fs_type ? ` · ${fs.fs_type}` : ''}`}
                        value={percentUsed(fs)}
                        detail={`${formatBytes(fs.total_bytes - fs.available_bytes)} of ${formatBytes(fs.total_bytes)}`}
                    />
                ))}
            </List>
            {critical.length > 0 ? (
                <p className="nd-note flex items-center gap-2 text-destructive">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    {critical.length === 1
                        ? `${critical[0].mount} is over ${DISK_DANGER_PERCENT}% full.`
                        : `${critical.length} filesystems are over ${DISK_DANGER_PERCENT}% full.`}
                </p>
            ) : null}
        </div>
    );
}
