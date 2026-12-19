import type { TunnelNode } from '@/types/node';
import { displayedFilesystem, percentUsed } from '../disk-display';
import { clampPercent, formatBytes } from './format';
import { List, ListLabel, ListRow, Meter } from './parts';

/** What the machine is using now: the meters, then the counts behind them. */
export function ResourcesTab({ node, live, statusLabel }: { node: TunnelNode; live: boolean; statusLabel: string }) {
    const stats = node.stats;
    const cpuPercent = clampPercent(stats.host_cpu);
    const memoryPercent = stats.host_mem_total_bytes
        ? clampPercent((stats.host_mem_used_bytes / stats.host_mem_total_bytes) * 100)
        : 0;
    const freeMemoryBytes = Math.max(0, stats.host_mem_total_bytes - stats.host_mem_used_bytes);
    const diskTotalBytes = stats.host_disk_total_bytes ?? 0;
    const diskUsedBytes = stats.host_disk_used_bytes ?? 0;
    const hasDiskStats = (stats.host_disks ?? []).length > 0 && diskTotalBytes > 0;
    const diskPercent = hasDiskStats ? clampPercent((diskUsedBytes / diskTotalBytes) * 100) : 0;
    // The fullest mount, not the aggregate, decides the colour: a 4 TB array
    // with a full /boot reads as barely used otherwise.
    const fullestDisk = displayedFilesystem(stats);
    const loadAverage = stats.host_load_average.map((value) => value.toFixed(2)).join(' ');
    const agentMemory = stats.proc_mem_bytes ?? 0;

    return (
        <div>
            {!live ? (
                <div className="nd-banner border-[var(--nd-h)] bg-white/[0.03]">
                    <span>{statusLabel}. Figures below are from the node&apos;s last report.</span>
                </div>
            ) : null}
            <ListLabel>Now</ListLabel>
            <List as="div">
                <Meter label="CPU" value={cpuPercent} detail={`${stats.host_cpu.toFixed(0)}% · load ${loadAverage}`} />
                <Meter
                    label="Memory"
                    value={memoryPercent}
                    detail={`${formatBytes(stats.host_mem_used_bytes)} of ${formatBytes(stats.host_mem_total_bytes)} · ${formatBytes(freeMemoryBytes)} free`}
                />
                {hasDiskStats ? (
                    <Meter
                        label="Storage"
                        value={diskPercent}
                        tone={fullestDisk ? percentUsed(fullestDisk) : undefined}
                        detail={`${formatBytes(diskUsedBytes)} of ${formatBytes(diskTotalBytes)}${fullestDisk ? ` · fullest ${fullestDisk.mount} ${percentUsed(fullestDisk).toFixed(0)}%` : ''}`}
                    />
                ) : null}
            </List>
            <ListLabel>System</ListLabel>
            <List>
                <ListRow label="Processes" value={String(stats.host_processes)} mono />
                <ListRow label="Open connections" value={String(stats.host_connections)} mono />
                {agentMemory > 0 ? <ListRow label="Agent memory" value={formatBytes(agentMemory)} mono /> : null}
            </List>
        </div>
    );
}
