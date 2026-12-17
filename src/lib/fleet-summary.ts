import { DISK_DANGER_PERCENT, displayedFilesystem, percentUsed } from '@/components/disk-display';
import { hasCoordinates } from '@/lib/geo';
import type { TunnelNode } from '@/types/node';

/**
 * The handful of fleet-wide facts the Nodes header states. Computed once so the
 * description line and the stat tiles can never disagree about them.
 */
export interface FleetSummary {
    total: number;
    online: number;
    /** Distinct cities among nodes that reported a public location. */
    cities: number;
    /** Services on nodes that are online right now. */
    activeServices: number;
    /** Mean host CPU across online nodes, or null with none online. */
    averageCpu: number | null;
    /** Online nodes with a reading past the danger threshold. */
    needAttention: number;
}

export function summarizeFleet(nodes: TunnelNode[]): FleetSummary {
    const online = nodes.filter((node) => node.is_online);
    const cities = new Set(
        nodes
            .map((node) => node.info?.public)
            .filter(hasCoordinates)
            .map((place) => `${place.city ?? ''}|${place.country_code ?? ''}|${place.city ? '' : `${Math.round(place.latitude)},${Math.round(place.longitude)}`}`),
    );
    const activeServices = online.reduce(
        (sum, node) => sum + Object.values(node.services ?? {}).reduce<number>((s, count) => s + count, 0),
        0,
    );
    const needAttention = online.filter((node) => {
        const memory = node.stats.host_mem_total_bytes
            ? (node.stats.host_mem_used_bytes / node.stats.host_mem_total_bytes) * 100
            : 0;
        const fullest = displayedFilesystem(node.stats);
        const disk = fullest ? percentUsed(fullest) : 0;
        return Math.max(node.stats.host_cpu, memory, disk) >= DISK_DANGER_PERCENT;
    }).length;

    return {
        total: nodes.length,
        online: online.length,
        cities: cities.size,
        activeServices,
        averageCpu: online.length
            ? online.reduce((sum, node) => sum + node.stats.host_cpu, 0) / online.length
            : null,
        needAttention,
    };
}

/** "8 of 11 machines online across 6 cities · 19 services exposed" */
export function fleetSentence(summary: FleetSummary): string {
    if (summary.total === 0) return 'No machines enrolled yet';
    const machines = `${summary.online} of ${summary.total} ${summary.total === 1 ? 'machine' : 'machines'} online`;
    const where = summary.cities > 1 ? ` across ${summary.cities} cities` : summary.cities === 1 ? ' in 1 city' : '';
    const services = ` · ${summary.activeServices} ${summary.activeServices === 1 ? 'service' : 'services'} exposed`;
    return `${machines}${where}${services}`;
}
