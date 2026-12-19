import type { TunnelNode } from '@/types/node';
import { displayedFilesystem, percentUsed } from '../disk-display';
import { clampPercent, formatBytes } from './format';
import { DetailMeter, DetailRow, DetailSection } from './parts';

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
    const loadAverage = stats.host_load_average.map((value) => value.toFixed(2)).join(' / ');
    const agentMemory = stats.proc_mem_bytes ?? 0;

    return (
        <div className="space-y-5">
            {!live ? (
                <p className="rounded-md border border-hairline bg-secondary/50 px-3 py-2 text-[12px] text-muted-foreground">
                    {statusLabel}. Figures below are from the node&apos;s last report.
                </p>
            ) : null}
            <DetailSection title="Now" className="space-y-3 [&>h4]:mb-0">
                <DetailMeter label="CPU" value={cpuPercent} detail={`${stats.host_cpu.toFixed(1)}% · load ${loadAverage}`} />
                <DetailMeter
                    label="Memory"
                    value={memoryPercent}
                    detail={`${formatBytes(stats.host_mem_used_bytes)} of ${formatBytes(stats.host_mem_total_bytes)} · ${formatBytes(freeMemoryBytes)} free`}
                />
                {hasDiskStats ? (
                    <DetailMeter
                        label="Storage"
                        value={diskPercent}
                        tone={fullestDisk ? percentUsed(fullestDisk) : undefined}
                        detail={`${formatBytes(diskUsedBytes)} of ${formatBytes(diskTotalBytes)} · ${formatBytes(Math.max(0, diskTotalBytes - diskUsedBytes))} free${fullestDisk ? ` · fullest ${fullestDisk.mount} ${percentUsed(fullestDisk).toFixed(0)}%` : ''}`}
                    />
                ) : null}
            </DetailSection>
            <DetailSection title="System">
                <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                    <DetailRow label="Processes" value={String(stats.host_processes)} mono />
                    <DetailRow label="Open connections" value={String(stats.host_connections)} mono />
                    <DetailRow label="Load average" value={loadAverage} mono />
                    {agentMemory > 0 ? <DetailRow label="Agent memory" value={formatBytes(agentMemory)} mono /> : null}
                </dl>
            </DetailSection>
        </div>
    );
}
