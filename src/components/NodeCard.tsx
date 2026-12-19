import { useState, type ReactNode } from 'react';
import { TunnelNode } from '@/types/node';
import { displayedFilesystem, percentUsed } from './disk-display';
import { flagFromCountryCode, locationLabel } from '@/lib/geo';
import { agentVersionNote } from '@/lib/node-features';
import { OsBadge, RingGauge, StatusDot, severity, type StatusTone } from './theme/primitives';
import { Sparkline } from './theme/Sparkline';
import { useCpuHistory } from '@/lib/use-cpu-history';
import { trendWindowLabel } from '@/lib/cpu-history';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from './ui/dialog';
import { NodeDetailsDialog, type DetailsTab } from './node-details/NodeDetailsDialog';
import { clampPercent, formatBytes, formatDuration } from './node-details/format';
import {
    Container as ContainerIcon,
    FolderOpen,
    Globe,
    Info,
    Lock,
    MonitorPlay,
    MoreVertical,
    Pencil,
    Plus,
    Terminal,
    Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { httpServiceUrl, shortServiceId } from '@/lib/http-service-url';
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuSeparator,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

const MIN_COMPATIBLE_AGENT_VERSION = '0.1.278';

function compareVersions(a: string, b: string): number {
    const partsA = a.split('.').map((part) => parseInt(part, 10) || 0);
    const partsB = b.split('.').map((part) => parseInt(part, 10) || 0);
    const length = Math.max(partsA.length, partsB.length);

    for (let i = 0; i < length; i++) {
        const diff = (partsA[i] ?? 0) - (partsB[i] ?? 0);
        if (diff !== 0) return diff;
    }

    return 0;
}

type ListedService = { id: string; name: string | null };

/**
 * One hue per service kind, so a card can be read at a glance without parsing
 * labels. Written out in full because Tailwind cannot resolve class names built
 * at runtime. Unconfigured kinds deliberately opt out of all of this and stay
 * muted — colour is what tells you a service actually exists.
 */
const SERVICE_TINTS = {
    SSH: { icon: 'text-accent' },
    SFTP: { icon: 'text-info' },
    RDP: { icon: 'text-violet' },
    HTTP: { icon: 'text-warning' },
} as const;

interface NodeCardProps {
    node: TunnelNode;
    onCreateTunnel: (node: TunnelNode, serviceId: string, serviceName?: string | null) => void;
    onOpenFiles: (node: TunnelNode, serviceId: string, serviceName?: string | null) => void;
    onOpenScreen: (node: TunnelNode, serviceId: string, serviceName?: string | null) => void;
    onReboot?: (node: TunnelNode) => void;
    onShutdown?: (node: TunnelNode) => void;
    onRefreshStats?: (node: TunnelNode) => void;
    onConfigure?: (node: TunnelNode) => void;
    onViewNodeId?: (node: TunnelNode) => void;
    onRename?: (node: TunnelNode) => void;
    onDelete?: (node: TunnelNode) => void;
    onEnableSsh?: () => void;
    onDisableSsh?: (serviceId: string) => void;
    onEditSsh?: (serviceId: string) => void;
    onEnableSftp?: () => void;
    onDisableSftp?: (serviceId: string) => void;
    onEditSftp?: (serviceId: string) => void;
    onEnableHttpProxy?: () => void;
    onDisableHttpProxy?: (serviceId: string) => void;
    onEditHttpProxy?: (serviceId: string) => void;
    onEnableRdp?: () => void;
    onDisableRdp?: (serviceId: string) => void;
    onEditRdp?: (serviceId: string) => void;
    // Fetches the real list of configured services for a kind (id, name),
    // used to populate the service instance picker with actual identifiable entries.
    onListServices?: (kind: 'ssh' | 'sftp' | 'http' | 'rdp') => Promise<ListedService[]>;
    isShared?: boolean;
    sharedBy?: string;
    /**
     * Whether this session may *configure* the node, as opposed to use it.
     *
     * The dashboard's copy of `nodeManageScope` — its owner, and whoever reaches
     * the whole workspace. It is not the negation of `isShared`: an organisation
     * admin looking at a colleague's machine sees the "Shared" badge and may
     * still rename, delete and edit it.
     *
     * Everything it gates would be refused anyway — by `nodeManageScope` on the
     * dashboard's routes and by `may_configure` on the server, which takes no
     * share argument at all. Offering the button regardless is what turns a
     * clear rule into a mysterious failure, so this hides or disables rather
     * than letting somebody find out by clicking.
     *
     * Defaults to `true` so a caller that has not been updated keeps today's
     * behaviour rather than silently losing its own controls.
     */
    canManage?: boolean;
    // True while the node's data may be stale (e.g. rendered from a local cache before
    // the first live API response of this page load). Keeps the action buttons from
    // acting on possibly-outdated service state.
    actionsDisabled?: boolean;
    // True before this page load's first response has landed, so the cached
    // `is_online` is a guess from a previous visit rather than an observation.
    // Held separately from `node.status` because it is about our knowledge, not
    // the node's state — but both render as "still resolving".
    statusPending?: boolean;
    /**
     * The channel endpoint, for the Features and Devices tabs, which switch
     * features and wake devices through the server. Without it neither tab is
     * offered.
     */
    wsEndpoint?: string;
}

export function NodeCard({
    node,
    onCreateTunnel,
    onOpenFiles,
    onOpenScreen,
    onReboot,
    onShutdown,
    onRefreshStats,
    onConfigure,
    onViewNodeId,
    onRename,
    onDelete,
    onEnableSsh,
    onDisableSsh,
    onEditSsh,
    onEnableSftp,
    onDisableSftp,
    onEditSftp,
    onEnableHttpProxy,
    onDisableHttpProxy,
    onEditHttpProxy,
    onEnableRdp,
    onDisableRdp,
    onEditRdp,
    onListServices,
    isShared = false,
    sharedBy,
    canManage = true,
    actionsDisabled = false,
    statusPending = false,
    wsEndpoint,
}: NodeCardProps) {
    // Unresolved either because this page load has not heard back yet, or because
    // the server itself has not: an agent that has authenticated but not yet
    // heartbeated has no metrics to show and is not offline either.
    const isResolving = statusPending || node.status === 'connecting';
    // Only an answered "not online" dims the card. While resolving, the card stays
    // live so it does not flash a veil and then remove it a moment later.
    const isConfirmedOffline = !isResolving && !node.is_online;
    const showConnectedLoader = node.is_online && node.connected_for_secs < 60;
    const memoryPercent = node.stats.host_mem_total_bytes
        ? clampPercent((node.stats.host_mem_used_bytes / node.stats.host_mem_total_bytes) * 100)
        : 0;
    const cpuPercent = clampPercent(node.stats.host_cpu);
    const loadAverageLabel = node.stats.host_load_average.map((value) => value.toFixed(2)).join(' / ');
    // Absent for agents older than the field, and for any node restored from the
    // localStorage cache before the first poll lands — so every consumer below
    // has to tolerate an empty list rather than assume at least one mount.
    const disks = node.stats.host_disks ?? [];
    const diskTotalBytes = node.stats.host_disk_total_bytes ?? 0;
    const diskUsedBytes = node.stats.host_disk_used_bytes ?? 0;
    const hasDiskStats = disks.length > 0 && diskTotalBytes > 0;
    const diskPercent = hasDiskStats ? clampPercent((diskUsedBytes / diskTotalBytes) * 100) : 0;
    // The bar shows the aggregate, but the aggregate is the reassuring number: a
    // host with a 4 TB array and a full 2 GB /boot reads as barely used. The
    // fullest single mount is what an operator actually needs, so it sets the
    // disk meter's colour — and it is the only mount the dashboard's disk alert is
    // allowed to fire on, which is why both read it from the same helper. Every
    // other mount stays behind the storage dialog, unalerted.
    const fullestDisk = displayedFilesystem(node.stats);
    const nodeVersion = node.stats.version?.trim();
    const isIncompatible = node.is_online
        && !!nodeVersion
        && compareVersions(nodeVersion, MIN_COMPATIBLE_AGENT_VERSION) < 0;
    // Resolved by the agent itself at login. The popup's Overview shows it beside
    // `node.ip`, the address the server saw the connection arrive from.
    const publicIpInfo = node.info?.public ?? null;
    // The LAN segment the node sits on, read from its own routing table at login.
    // Unlike the public lookup this costs no round trip, so it is present for any
    // host with a default route — but absent entirely for agents older than the
    // field, hence every consumer below tolerates `null`.
    const lan = node.info?.lan ?? null;
    // Tri-state on purpose: `null` means the agent never reported the field, and
    // that is not the same claim as `false`. Only a real boolean earns the row
    // and the header badge — an older agent shows neither rather than being
    // labelled bare-metal on no evidence.
    const isContainer = typeof lan?.container === 'boolean' ? lan.container : null;
    const nodeLocationLabel = locationLabel(publicIpInfo);
    const countryFlag = flagFromCountryCode(publicIpInfo?.country_code);
    const normalizeServiceName = (service: string) => service.trim().toUpperCase().replace(/[\s_-]+/g, '');

    const serviceCount = (kind: string) => Object.entries(node.services ?? {})
        .filter(([service]) => normalizeServiceName(service) === kind)
        .reduce((sum, [, count]) => sum + count, 0);
    // Every proxied HTTP request is authenticated, so there is no public state
    // left to signal — the padlock is now simply what an HTTP service is.
    const HttpProxyIcon = Lock;

    const [detailsOpen, setDetailsOpen] = useState(false);
    const [detailsTab, setDetailsTab] = useState<DetailsTab>('overview');
    // Devices and Features are the node's configuration: the owner's and an
    // administrator's (`nodeManageScope`), never a grantee's.
    const showLanTabs = canManage && Boolean(wsEndpoint);
    const openDetails = (tab: DetailsTab = 'overview') => {
        setDetailsTab(tab);
        setDetailsOpen(true);
    };

    // SSH Modal State
    const [sshDialogOpen, setSshDialogOpen] = useState(false);
    const [sshHost, setSshHost] = useState('0.0.0.0');
    const [sshPort, setSshPort] = useState('22');
    const [sshUsername, setSshUsername] = useState('');
    const [sshPassword, setSshPassword] = useState('');

    // Service instance picker — always shown when connecting/opening a service,
    // listing every real configured instance of that kind (fetched by id/name via
    // onListServices). The backend currently only supports a single instance per
    // kind per node, so today this always lists at most one entry, but it's
    // wired up with real ids/names for when multi-instance services land.
    const [serviceInstancePicker, setServiceInstancePicker] = useState<{
        kind: 'SSH' | 'SFTP' | 'HTTP' | 'RDP';
        loading: boolean;
        instances: ListedService[];
        /**
         * Why the list is empty, when it is empty for a reason.
         *
         * "Nothing configured" and "the server would not tell you" are different
         * answers and the dialog used to give the first for both — a node whose
         * share had been revoked, or one left over from another workspace,
         * opened a dialog that simply read as blank. The lookup throws now, and
         * this is what it throws into.
         */
        error: string | null;
    } | null>(null);

    const runOrPickInstance = async (kind: 'SSH' | 'SFTP' | 'HTTP' | 'RDP') => {
        setServiceInstancePicker({ kind, loading: true, instances: [], error: null });

        try {
            const instances = (await onListServices?.(kind.toLowerCase() as 'ssh' | 'sftp' | 'http' | 'rdp')) ?? [];
            setServiceInstancePicker({ kind, loading: false, instances, error: null });
        } catch (e) {
            setServiceInstancePicker({
                kind,
                loading: false,
                instances: [],
                error: e instanceof Error ? e.message : 'Could not load this node\u2019s services.',
            });
        }
    };

    const selectServiceInstance = (action: () => void) => {
        setServiceInstancePicker(null);
        action();
    };

    const serviceInstanceLabel = (kind: 'SSH' | 'SFTP' | 'HTTP' | 'RDP') => (
        kind === 'SSH' ? 'SSH session' : kind === 'SFTP' ? 'SFTP session' : kind === 'RDP' ? 'RDP screen' : 'HTTP service'
    );

    // Same icon as the SSH/Files/Screen/HTTP action buttons.
    const serviceInstanceIcon = (kind: 'SSH' | 'SFTP' | 'HTTP' | 'RDP') => (
        kind === 'SSH' ? Terminal : kind === 'SFTP' ? FolderOpen : kind === 'RDP' ? MonitorPlay : Lock
    );

    const triggerEnableService = (kind: 'SSH' | 'SFTP' | 'HTTP' | 'RDP') => {
        if (kind === 'SSH') onEnableSsh?.();
        else if (kind === 'SFTP') onEnableSftp?.();
        else if (kind === 'RDP') onEnableRdp?.();
        else onEnableHttpProxy?.();
    };

    const triggerDisableService = (kind: 'SSH' | 'SFTP' | 'HTTP' | 'RDP', serviceId: string) => {
        if (kind === 'SSH') onDisableSsh?.(serviceId);
        else if (kind === 'SFTP') onDisableSftp?.(serviceId);
        else if (kind === 'RDP') onDisableRdp?.(serviceId);
        else onDisableHttpProxy?.(serviceId);
    };

    const triggerEditService = (kind: 'SSH' | 'SFTP' | 'HTTP' | 'RDP', serviceId: string) => {
        if (kind === 'SSH') onEditSsh?.(serviceId);
        else if (kind === 'SFTP') onEditSftp?.(serviceId);
        else if (kind === 'RDP') onEditRdp?.(serviceId);
        else onEditHttpProxy?.(serviceId);
    };

    const isLive = !isConfirmedOffline && !isResolving && !isIncompatible && !showConnectedLoader;
    const statusLabel = isIncompatible
        ? 'Incompatible'
        : statusPending
            ? 'Checking'
            : isResolving || showConnectedLoader
                ? 'Connecting'
                : node.is_online ? 'Online' : 'Offline';
    const statusTone = isIncompatible
        ? 'text-warning'
        : isResolving || showConnectedLoader
            ? 'text-warning'
            : node.is_online ? 'text-success' : 'text-muted-foreground';
    const osLabel = node.stats.host_os_info?.trim() || 'Unknown OS';
    // The agent's version under the OS, amber when the server is newer: that
    // is the one figure here an operator acts on (update the agent).
    const agentVersion = node.stats.version?.trim() || '';
    const versionNote = agentVersionNote(agentVersion, node.server?.version);
    const agentBehind = versionNote?.tone === 'warn';
    // The pill is how long the agent has held its connection, which says more
    // about the link than the machine's uptime; that is in Details.
    const connectedFor = formatDuration(node.connected_for_secs);
    const machineUp = node.stats.host_uptime_secs > 0 ? formatDuration(node.stats.host_uptime_secs) : null;

    const services = [
        { kind: 'SSH' as const, label: 'SSH', Icon: Terminal },
        { kind: 'SFTP' as const, label: 'SFTP', Icon: FolderOpen },
        { kind: 'RDP' as const, label: 'RDP', Icon: MonitorPlay },
        { kind: 'HTTP' as const, label: 'HTTP', Icon: HttpProxyIcon },
    ];

    const isAcquiring = (isResolving || showConnectedLoader) && !isIncompatible;
    const dotTone: StatusTone = isIncompatible
        ? 'warn'
        : isAcquiring
            ? 'pending'
            : node.is_online ? 'ok' : 'idle';
    // The fullest mount, not the aggregate, decides whether the disk is a problem.
    const diskSeverityPercent = isLive && hasDiskStats
        ? (fullestDisk ? percentUsed(fullestDisk) : diskPercent)
        : null;
    const worstReading = isLive
        ? Math.max(cpuPercent, memoryPercent, diskSeverityPercent ?? 0)
        : 0;
    const worstLevel = severity(worstReading);
    const cardAlert: 'warn' | null = worstLevel === 'danger' ? 'warn' : null;
    // The light a card casts (Aurora): violet when healthy, red when a reading
    // pages someone, none when there is nothing live to report.
    const haloColour = !isLive
        ? 'transparent'
        : worstLevel === 'danger'
            ? 'hsl(var(--destructive))'
            : worstLevel === 'warn'
                ? 'hsl(var(--warning))'
                : 'hsl(var(--accent))';
    const nodeCity = publicIpInfo?.city?.trim() || '';
    const memoryHint = `${formatBytes(node.stats.host_mem_used_bytes)} of ${formatBytes(node.stats.host_mem_total_bytes)}`;
    const diskHint = hasDiskStats
        ? `${formatBytes(diskUsedBytes)} of ${formatBytes(diskTotalBytes)}${fullestDisk ? ` · fullest ${fullestDisk.mount} ${percentUsed(fullestDisk).toFixed(0)}%` : ''}`
        : 'No storage reported';

    return (
        <div className="relative h-full">
            {/*
             * The card answers three questions and nothing else: is it up, is it
             * healthy, how do I get in. Everything an operator reads less often —
             * addresses, mounts, the full map, process counts — lives behind
             * Details.
             *
             * A glass plate with ring gauges, and a status-coloured light in
             * its corner that turns red when a reading would page someone.
             */}
            <div
                className="pp-panel group flex h-full flex-col"
                data-dim={isConfirmedOffline ? 'true' : undefined}
                data-alert={isLive && cardAlert ? cardAlert : undefined}
            >
                <span
                    aria-hidden
                    className="pp-halo"
                    style={{ ['--halo' as string]: haloColour }}
                />

                {/* Header */}
                <div className="flex items-center gap-3 px-[18px] pt-[18px]">
                    <OsBadge os={osLabel} />
                    <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                            <button
                                type="button"
                                onClick={() => openDetails()}
                                className="min-w-0 truncate rounded-sm text-left text-[15px] font-semibold leading-5 tracking-[-0.015em] text-foreground transition-colors hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                aria-label={`View details for ${node.name}`}
                            >
                                {node.name}
                            </button>
                            {isShared ? (
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <span className="shrink-0 rounded-full bg-foreground/[0.07] px-1.5 text-[10.5px] font-medium leading-[18px] text-muted-foreground">
                                            Shared
                                        </span>
                                    </TooltipTrigger>
                                    <TooltipContent>{sharedBy ? `Shared with you by ${sharedBy}` : 'Shared with you'}</TooltipContent>
                                </Tooltip>
                            ) : null}
                        </div>
                        {/* One fact per line under the name: where it is, what it
                            runs, which agent. The location line is left out
                            when the node reported none. */}
                        {countryFlag || nodeCity ? (
                            <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12.5px] leading-4 text-muted-foreground">
                                {countryFlag ? (
                                    <span aria-hidden="true" className="shrink-0" title={nodeLocationLabel || undefined}>{countryFlag}</span>
                                ) : null}
                                <span className="truncate">{nodeCity || nodeLocationLabel}</span>
                            </p>
                        ) : null}
                        <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12.5px] leading-4 text-muted-foreground">
                            <span className="truncate">{osLabel}</span>
                            {isContainer ? (
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <ContainerIcon className="h-3.5 w-3.5 shrink-0 text-lime" aria-label="Runs in a container" />
                                    </TooltipTrigger>
                                    <TooltipContent>Agent runs inside a container</TooltipContent>
                                </Tooltip>
                            ) : null}
                        </p>
                        {agentVersion ? (
                            agentBehind && versionNote ? (
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <p className="mt-0.5 w-fit truncate font-mono text-[11.5px] leading-4 text-warning">
                                            Agent {agentVersion}
                                        </p>
                                    </TooltipTrigger>
                                    <TooltipContent>{versionNote.text}</TooltipContent>
                                </Tooltip>
                            ) : (
                                <p className="mt-0.5 truncate font-mono text-[11.5px] leading-4 text-muted-foreground">
                                    Agent {agentVersion}
                                </p>
                            )
                        ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                        {isLive ? (
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <span className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-hairline bg-foreground/[0.04] px-2.5 py-1 text-[12px]">
                                        <StatusDot tone={dotTone} />
                                        <span className="text-foreground">{connectedFor}</span>
                                    </span>
                                </TooltipTrigger>
                                <TooltipContent>
                                    Agent connected for {connectedFor}{machineUp ? ` · machine up ${machineUp}` : ''}
                                </TooltipContent>
                            </Tooltip>
                        ) : (
                            <span className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-hairline bg-foreground/[0.04] px-2.5 py-1 text-[12px]">
                                <StatusDot tone={dotTone} />
                                <span className={statusTone}>{statusLabel}</span>
                            </span>
                        )}
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="-mr-2 h-7 w-7 text-muted-foreground opacity-70 transition-opacity hover:text-foreground group-hover:opacity-100 data-[state=open]:opacity-100 md:h-7 md:w-7"
                                    aria-label={`Open actions for ${node.name}`}
                                >
                                    <MoreVertical className="h-4 w-4" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-52">
                                <DropdownMenuItem onClick={() => openDetails()}>
                                    <Info className="mr-2 h-4 w-4" />
                                    View details
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => onViewNodeId?.(node)}>
                                    <Globe className="mr-2 h-4 w-4" />
                                    View node ID
                                </DropdownMenuItem>
                                {/* Renaming and deleting are the node's
                                    configuration, so they are the owner's — and an
                                    administrator's. Omitted rather than shown disabled. */}
                                {canManage ? (
                                    <>
                                        <DropdownMenuItem onClick={() => onRename?.(node)}>
                                            <Pencil className="mr-2 h-4 w-4" />
                                            Rename node
                                        </DropdownMenuItem>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                            onClick={() => onDelete?.(node)}
                                            className="text-destructive focus:text-destructive"
                                        >
                                            <Trash2 className="mr-2 h-4 w-4" />
                                            Delete node
                                        </DropdownMenuItem>
                                    </>
                                ) : null}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                </div>

                {/* Resources. When the node is not live the numbers are from its
                    last report, so they are withheld rather than shown as current. */}
                <div className="grid grid-cols-3 px-[18px] pb-1 pt-4">
                    <ResourceTip hint={isLive ? `Load ${loadAverageLabel}` : undefined}>
                        <RingGauge label="CPU" value={isLive ? cpuPercent : null} />
                    </ResourceTip>
                    <ResourceTip hint={isLive ? memoryHint : undefined}>
                        <RingGauge label="Memory" value={isLive ? memoryPercent : null} />
                    </ResourceTip>
                    <ResourceTip hint={isLive ? diskHint : undefined}>
                        <RingGauge
                            label="Disk"
                            value={isLive && hasDiskStats ? diskPercent : null}
                            // The aggregate is the reassuring number; the fullest
                            // mount is the one that pages someone, so it sets the colour.
                            severityValue={diskSeverityPercent}
                        />
                    </ResourceTip>
                </div>

                {/* CPU over the last ten minutes, as this browser has seen it
                    (src/lib/cpu-history.ts). Only while live: an offline
                    node's last line is history, not a trend. */}
                {isLive ? <CpuTrend nodeId={node.id} cpu={cpuPercent} /> : null}

                {/* Services. */}
                <div className="mt-auto flex items-center gap-1.5 px-[18px] pb-4 pt-4">
                    {services.map(({ kind, label, Icon }) => {
                        const count = serviceCount(kind);
                        const configured = count > 0;
                        const tint = SERVICE_TINTS[kind];
                        const usable = isLive && !actionsDisabled;

                        return (
                            <Tooltip key={kind}>
                                <TooltipTrigger asChild>
                                    <button
                                        type="button"
                                        onClick={() => void runOrPickInstance(kind)}
                                        // An empty slot is an add button, which is
                                        // configuration — a grantee cannot use it.
                                        disabled={!usable || (!configured && !canManage)}
                                        aria-label={configured
                                            ? `Open ${label} on ${node.name}`
                                            : canManage
                                                ? `Add a ${label} service to ${node.name}`
                                                : `No ${label} service on ${node.name}`}
                                        className={cn(
                                            'flex h-[34px] min-w-0 items-center justify-center gap-1.5 rounded-[10px] text-[12.5px] font-medium transition-colors',
                                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                            'disabled:cursor-not-allowed',
                                            'flex-1',
                                            configured
                                                ? 'border border-hairline bg-foreground/[0.04] text-foreground enabled:hover:border-hairline-strong enabled:hover:bg-foreground/[0.08] disabled:opacity-50'
                                                : 'border border-dashed border-hairline text-muted-foreground/50 enabled:hover:border-hairline-strong enabled:hover:text-muted-foreground disabled:opacity-40',
                                        )}
                                    >
                                        {configured ? (
                                            <Icon className={cn('h-3.5 w-3.5 shrink-0', tint.icon)} />
                                        ) : (
                                            <Plus className="h-3.5 w-3.5 shrink-0" />
                                        )}
                                        <span className="truncate">{label}</span>
                                        {configured && count > 1 ? (
                                            <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{count}</span>
                                        ) : null}
                                    </button>
                                </TooltipTrigger>
                                <TooltipContent>
                                    {!isLive
                                        ? `${node.name} is ${statusLabel.toLowerCase()}`
                                        : configured
                                            ? `Open ${label}${count > 1 ? ` (${count} services)` : ''}`
                                            : canManage
                                                ? `No ${label} service yet — click to add one`
                                                : `No ${label} service. Only this node's owner can add one.`}
                                </TooltipContent>
                            </Tooltip>
                        );
                    })}
                </div>
            </div>

            {/* Service instance picker */}
            <Dialog open={!!serviceInstancePicker} onOpenChange={(open) => !open && setServiceInstancePicker(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            {serviceInstancePicker ? `Select ${serviceInstanceLabel(serviceInstancePicker.kind)}` : ''}
                        </DialogTitle>
                        <DialogDescription>
                            Choose which instance to connect to, edit, or delete.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-2">
                        {serviceInstancePicker?.loading ? (
                            <p className="text-sm text-muted-foreground">Loading...</p>
                        ) : null}
                        {serviceInstancePicker && !serviceInstancePicker.loading && serviceInstancePicker.error ? (
                            <p className="text-sm text-destructive">{serviceInstancePicker.error}</p>
                        ) : null}
                        {serviceInstancePicker && !serviceInstancePicker.loading && !serviceInstancePicker.error && serviceInstancePicker.instances.length === 0 ? (
                            <p className="text-sm text-muted-foreground">
                                {canManage
                                    ? `No ${serviceInstanceLabel(serviceInstancePicker.kind)} configured yet.`
                                    // A grantee is not being shown an empty list
                                    // of their own services — they are being shown
                                    // that this one was not lent to them.
                                    : `This node was not shared with you for ${serviceInstanceLabel(serviceInstancePicker.kind)}.`}
                            </p>
                        ) : null}
                        {!serviceInstancePicker?.loading && serviceInstancePicker?.instances.map((instance) => {
                            const InstanceIcon = serviceInstanceIcon(serviceInstancePicker.kind);
                            const displayName = instance.name?.trim() || `${serviceInstanceLabel(serviceInstancePicker.kind)} ${instance.id.slice(0, 8)}`;
                            return (
                            <div key={instance.id} className="flex items-center gap-2">
                                <Button
                                    variant="outline"
                                    className="flex-1 justify-between"
                                    onClick={() => selectServiceInstance(() => {
                                        const kind = serviceInstancePicker.kind;
                                        if (kind === 'SSH') onCreateTunnel(node, instance.id, instance.name);
                                        else if (kind === 'SFTP') onOpenFiles(node, instance.id, instance.name);
                                        else if (kind === 'RDP') onOpenScreen(node, instance.id, instance.name);
                                        else window.open(httpServiceUrl(instance.id), '_blank', 'noopener');
                                    })}
                                >
                                    <span className="flex min-w-0 items-center gap-2">
                                        <InstanceIcon className="w-4 h-4 shrink-0" />
                                        <span className="truncate">{displayName}</span>
                                    </span>
                                    {/* Each HTTP service has its own address; showing it is
                                        what tells two of them apart at a glance. */}
                                    {serviceInstancePicker.kind === 'HTTP' ? (
                                        <span className="ml-3 truncate font-mono text-[11px] text-muted-foreground">
                                            {shortServiceId(instance.id)}
                                        </span>
                                    ) : null}
                                </Button>
                                {/* Editing a service reads its credentials back, which is
                                    exactly what the settings path stays owner-gated for while
                                    they are stored in the clear. Deleting it is configuration
                                    by any reading. Both are dropped rather than disabled: the
                                    row then reads as one wide "open this" button, which is all
                                    a grantee can do with it. */}
                                {canManage ? (
                                    <>
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            aria-label={`Edit ${displayName}`}
                                            onClick={() => selectServiceInstance(() => triggerEditService(serviceInstancePicker.kind, instance.id))}
                                        >
                                            <Pencil className="w-4 h-4" />
                                        </Button>
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="text-destructive hover:text-destructive hover:bg-destructive/10"
                                            aria-label={`Delete ${displayName}`}
                                            onClick={() => selectServiceInstance(() => triggerDisableService(serviceInstancePicker.kind, instance.id))}
                                        >
                                            <Trash2 className="w-4 h-4" />
                                        </Button>
                                    </>
                                ) : null}
                            </div>
                            );
                        })}
                    </div>
                    <DialogFooter className="flex-col items-stretch gap-1.5 sm:flex-col">
                        {canManage ? (
                            <>
                                <Button
                                    variant="outline"
                                    className="w-full gap-2"
                                    onClick={() => selectServiceInstance(() => triggerEnableService(serviceInstancePicker!.kind))}
                                >
                                    <Plus className="w-4 h-4" />
                                    Add {serviceInstancePicker ? serviceInstanceLabel(serviceInstancePicker.kind) : ''}
                                </Button>
                            </>
                        ) : (
                            // Said once, plainly, rather than left for somebody to infer from
                            // three missing buttons.
                            <p className="text-xs text-muted-foreground text-center">
                                Shared with you — only this node&apos;s owner can change its services.
                            </p>
                        )}
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Node details: everything the card leaves out. */}
            <NodeDetailsDialog
                node={node}
                open={detailsOpen}
                onOpenChange={setDetailsOpen}
                tab={detailsTab}
                onTabChange={setDetailsTab}
                status={{ label: statusLabel, tone: statusTone, pending: isResolving || showConnectedLoader, live: isLive }}
                canManage={canManage}
                wsEndpoint={wsEndpoint}
            />
        </div>
    );
}

/** The CPU sparkline row: label, window, and the line. */
function CpuTrend({ nodeId, cpu }: { nodeId: string; cpu: number }) {
    const samples = useCpuHistory(nodeId);
    const values = samples.map(([, value]) => value);
    const peak = values.length ? Math.max(...values) : null;

    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <div className="mx-[18px] mt-4 cursor-default">
                    <div className="mb-1.5 flex items-baseline justify-between text-[11px] text-muted-foreground/80">
                        <span>CPU · {samples.length > 1 ? `last ${trendWindowLabel(samples)}` : 'trend'}</span>
                        <span className="font-mono tabular-nums">
                            {samples.length > 1 ? `peak ${Math.round(peak ?? cpu)}%` : 'collecting…'}
                        </span>
                    </div>
                    <Sparkline samples={samples} height={30} />
                </div>
            </TooltipTrigger>
            <TooltipContent>
                {samples.length > 1
                    ? `${samples.length} readings over the last ${trendWindowLabel(samples)}, seen by this browser. The server keeps no CPU history, so the line restarts in a new tab.`
                    : 'Recorded by this browser on each refresh (every 15s). The line fills in as readings arrive.'}
            </TooltipContent>
        </Tooltip>
    );
}

/** Puts the precise figures behind a reading on hover. */
function ResourceTip({ hint, children }: { hint?: string; children: ReactNode }) {
    if (!hint) return <div>{children}</div>;
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <div className="cursor-default">{children}</div>
            </TooltipTrigger>
            <TooltipContent>{hint}</TooltipContent>
        </Tooltip>
    );
}
