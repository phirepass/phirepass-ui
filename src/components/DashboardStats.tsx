import { AlertTriangle, Cpu, Layers, Server } from 'lucide-react';

import { StatTiles } from './StatTiles';
import { FLEET_KEY } from '@/lib/cpu-history';
import { summarizeFleet } from '@/lib/fleet-summary';
import { useCpuHistory } from '@/lib/use-cpu-history';
import { TunnelNode } from '@/types/node';

interface DashboardStatsProps {
    nodes: TunnelNode[];
}

/**
 * The fleet's readings, through the shared `StatTiles`, from the same summary
 * the page's description line states (src/lib/fleet-summary.ts).
 */
export function DashboardStats({ nodes }: DashboardStatsProps) {
    const fleet = summarizeFleet(nodes);
    const fleetCpu = useCpuHistory(FLEET_KEY);

    return (
        <StatTiles
            tiles={[
                { label: 'Online', value: fleet.online, tone: 'success', of: fleet.total, icon: Server },
                {
                    label: 'Average CPU',
                    value: fleet.averageCpu === null ? '—' : `${Math.round(fleet.averageCpu)}%`,
                    hint: 'Across nodes that are online right now. The line is the last 10 minutes, as seen by this browser.',
                    trend: fleetCpu,
                    icon: Cpu,
                },
                { label: 'Active services', value: fleet.activeServices, hint: 'Services on nodes that are online right now', icon: Layers },
                {
                    label: 'Need attention',
                    value: fleet.needAttention,
                    tone: 'danger',
                    hint: 'Online nodes with CPU, memory or their fullest disk past 90%',
                    icon: AlertTriangle,
                },
            ]}
        />
    );
}
