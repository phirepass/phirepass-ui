import type { TunnelNode } from '@/types/node';
import { DiskDetails } from '../DiskDetails';
import { formatBytes } from './format';

/** Every filesystem the node reported. */
export function StorageTab({ node }: { node: TunnelNode }) {
    const disks = node.stats.host_disks ?? [];
    if (disks.length === 0 || !(node.stats.host_disk_total_bytes ?? 0)) {
        return (
            <p className="text-[13px] text-muted-foreground">
                This node has not reported any storage. Agents older than the disk report show nothing here.
            </p>
        );
    }
    return (
        <>
            <p className="mb-3 text-[12px] text-muted-foreground">
                Every filesystem this node reported, largest first. Bind mounts and subvolumes of one
                device are counted once.
            </p>
            <DiskDetails disks={disks} formatBytes={formatBytes} />
        </>
    );
}
