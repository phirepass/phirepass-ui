import { MoreVertical, Pause, Pencil, Play, RefreshCw, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Figure, KindChip, StatusDot, type StatusTone } from '@/components/theme/primitives';
import { cn } from '@/lib/utils';
import { flagFromCountryCode, hasCoordinates, locationLabel } from '@/lib/geo';
import { MONITOR_KIND_LABELS, type MonitorKind, type MonitorStatus, type MonitorSummary } from '@/types/monitor';

import { HistoryChart, type ChartTone } from './HistoryChart';
import {
    KIND_STYLES,
    STATUS_STYLES,
    effectiveStatus,
    expiryFor,
    formatDate,
    formatInterval,
    formatLatency,
    formatRelativeTime,
    formatUptime,
} from './monitor-display';

interface MonitorCardProps {
    monitor: MonitorSummary;
    onOpen: (monitor: MonitorSummary) => void;
    onCheckNow: (monitor: MonitorSummary) => void;
    onTogglePause: (monitor: MonitorSummary) => void;
    onEdit: (monitor: MonitorSummary) => void;
    onDelete: (monitor: MonitorSummary) => void;
    /** True while this specific monitor has a manual check in flight. */
    checking?: boolean;
}

export function MonitorCard({
    monitor,
    onOpen,
    onCheckNow,
    onTogglePause,
    onEdit,
    onDelete,
    checking = false,
}: MonitorCardProps) {
    const status = effectiveStatus(monitor);
    const statusStyle = STATUS_STYLES[status];
    const kindStyle = KIND_STYLES[monitor.kind];
    const expiry = expiryFor(monitor);
    const expirySoon = expiry !== null && expiry.days <= monitor.expiry_warn_days;

    const uptime24h = monitor.window_24h.uptime_pct;
    const latency = monitor.last_latency_ms ?? monitor.window_24h.avg_latency_ms;

    // Where the target resolves to, as a flag and a place name. The map itself
    // lives in the detail dialog: on a card it spent a fifth of the height on a
    // picture of a city the caption already named.
    const plottable = hasCoordinates(monitor.location);
    const targetLocation = locationLabel(monitor.location);
    const targetFlag = flagFromCountryCode(monitor.location?.country_code);

    const latencyTone = latency === null
        ? 'text-muted-foreground'
        : latency >= monitor.degraded_ms
            ? 'text-destructive'
            : latency >= monitor.degraded_ms * 0.7
                ? 'text-warning'
                : 'text-foreground';
    const uptimeTone = uptime24h === null
        ? 'text-muted-foreground'
        : uptime24h >= 99.9
            ? 'text-foreground'
            : uptime24h >= 99
                ? 'text-warning'
                : 'text-destructive';
    const uptime30 = monitor.window_30d.uptime_pct;

    // The uptime figure without its "%", so the unit can be set small.
    const [uptimeValue, uptimeUnit] = splitPercent(formatUptime(uptime24h));
    const [uptime30Value, uptime30Unit] = splitPercent(formatUptime(uptime30));
    const [latencyValue, latencyUnit] = splitLatency(latency);

    const isDown = status === 'down';
    const failing = status === 'down' || status === 'degraded';
    const footnote = monitor.open_incident_since
        ? `Down since ${formatRelativeTime(monitor.open_incident_since)}${monitor.last_error ? ` · ${monitor.last_error}` : ''}`
        : failing && monitor.last_error
            ? monitor.last_error
            : expirySoon && expiry
                ? `${expiry.kind === 'certificate' ? 'Certificate' : 'Domain'} expires in ${expiry.days}d`
                : monitor.last_checked_at
                    ? `Checked ${formatRelativeTime(monitor.last_checked_at)}`
                    : 'Awaiting first check';

    return (
        <div
            className="pp-panel group flex h-full flex-col p-[18px]"
            data-alert={isDown ? 'down' : status === 'degraded' ? 'warn' : undefined}
            data-dim={monitor.paused ? 'true' : undefined}
        >
            <span
                aria-hidden
                className="pp-halo"
                style={{ ['--halo' as string]: HALO[status], left: -80, right: 'auto', top: -100, opacity: status === 'up' ? 0.12 : 0.3 }}
            />

            {/* Header */}
            <div className="flex items-start gap-3">
                <StatusDot tone={DOTS[status]} className="mt-[7px]" />
                <div className="min-w-0 flex-1">
                    <button
                        type="button"
                        onClick={() => onOpen(monitor)}
                        className="block max-w-full truncate rounded-sm text-left text-[15px] font-semibold leading-5 tracking-[-0.015em] text-foreground transition-colors hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        {monitor.name}
                    </button>
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <p className="mt-0.5 truncate font-mono text-[12px] leading-4 text-muted-foreground">
                                {monitor.target}
                            </p>
                        </TooltipTrigger>
                        <TooltipContent>{monitor.target}</TooltipContent>
                    </Tooltip>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <span className="cursor-default">
                                <KindChip className={kindStyle.text}>{KIND_TAGS[monitor.kind]}</KindChip>
                            </span>
                        </TooltipTrigger>
                        <TooltipContent>{MONITOR_KIND_LABELS[monitor.kind]}</TooltipContent>
                    </Tooltip>
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button
                                variant="ghost"
                                size="icon"
                                className="-mr-2 h-7 w-7 text-muted-foreground opacity-70 transition-opacity hover:text-foreground group-hover:opacity-100 data-[state=open]:opacity-100 md:h-7 md:w-7"
                                aria-label={`Open actions for ${monitor.name}`}
                            >
                                <MoreVertical className="h-4 w-4" />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                            <DropdownMenuLabel className="px-2 py-1">
                                <div className="flex items-center justify-between">
                                    <span className="text-[11px] font-medium text-muted-foreground">Monitor</span>
                                    <span className={cn('text-[11px] font-medium', statusStyle.text)}>
                                        {statusStyle.label}
                                    </span>
                                </div>
                            </DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => onCheckNow(monitor)} disabled={checking}>
                                <RefreshCw className={cn('mr-2 h-4 w-4', checking && 'animate-spin')} />
                                {checking ? 'Checking...' : 'Check now'}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => onTogglePause(monitor)}>
                                {monitor.paused ? <Play className="mr-2 h-4 w-4" /> : <Pause className="mr-2 h-4 w-4" />}
                                {monitor.paused ? 'Resume checks' : 'Pause checks'}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => onEdit(monitor)}>
                                <Pencil className="mr-2 h-4 w-4" />
                                Edit monitor
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                                onClick={() => onDelete(monitor)}
                                className="text-destructive focus:text-destructive"
                            >
                                <Trash2 className="mr-2 h-4 w-4" />
                                Delete monitor
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            </div>

            {/* The figures. */}
            <div className="mt-4 flex items-end gap-6">
                <Tooltip>
                    <TooltipTrigger asChild>
                        <div className="cursor-default">
                            <Figure
                                value={uptimeValue}
                                unit={uptimeUnit}
                                className={cn('text-[30px] leading-8', uptimeTone)}
                            />
                            <div className="mt-1 text-[12px] text-muted-foreground">uptime · 24h</div>
                        </div>
                    </TooltipTrigger>
                    <TooltipContent>
                        {monitor.window_24h.checks} check{monitor.window_24h.checks === 1 ? '' : 's'} in 24h · {monitor.window_24h.down_checks} failed
                    </TooltipContent>
                </Tooltip>
                <Tooltip>
                    <TooltipTrigger asChild>
                        <div className="cursor-default">
                            <Figure value={latencyValue} unit={latencyUnit} className={cn('text-[30px] leading-8', latencyTone)} />
                            <div className="mt-1 text-[12px] text-muted-foreground">latency</div>
                        </div>
                    </TooltipTrigger>
                    <TooltipContent>
                        Last {formatLatency(monitor.last_latency_ms)} · degraded above {formatLatency(monitor.degraded_ms)}
                    </TooltipContent>
                </Tooltip>
                {expiry ? (
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <div className="ml-auto cursor-default text-right">
                                <Figure
                                    value={expiry.days < 0 ? 'lapsed' : expiry.days}
                                    unit={expiry.days < 0 ? undefined : 'days'}
                                    className={cn('justify-end text-[20px] leading-8', expiry.days <= 7 ? 'text-destructive' : expirySoon ? 'text-warning' : 'text-foreground')}
                                />
                                <div className="mt-1 text-[12px] text-muted-foreground">
                                    {expiry.kind === 'certificate' ? 'cert expires' : 'domain expires'}
                                </div>
                            </div>
                        </TooltipTrigger>
                        <TooltipContent>
                            {expiry.kind === 'certificate' ? 'Certificate' : 'Registration'} valid until {formatDate(expiry.at)}
                        </TooltipContent>
                    </Tooltip>
                ) : (
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <div className="ml-auto cursor-default text-right">
                                <Figure value={uptime30Value} unit={uptime30Unit} className="justify-end text-[20px] leading-8 text-foreground" />
                                <div className="mt-1 text-[12px] text-muted-foreground">30 days</div>
                            </div>
                        </TooltipTrigger>
                        <TooltipContent>
                            7d {formatUptime(monitor.window_7d.uptime_pct)} · 30d {formatUptime(monitor.window_30d.uptime_pct)} · {monitor.window_30d.checks} checks
                        </TooltipContent>
                    </Tooltip>
                )}
            </div>

            {/* History. */}
            <HistoryChart
                daily={monitor.daily}
                tone={CHART_TONES[status]}
                degradedMs={monitor.degraded_ms}
                className="mt-auto pt-4"
            />

            {/* Footer: the incident, or the last word from the probe, and where it
                was checked from. Only agent-run monitors name a vantage. */}
            <div className="mt-3.5 flex items-center justify-between gap-3 text-[12px] leading-4">
                <span
                    className={cn(
                        'min-w-0 truncate first-letter:uppercase',
                        monitor.open_incident_since || isDown
                            ? 'text-destructive'
                            : status === 'degraded' || (expirySoon && expiry)
                                ? 'text-warning'
                                : 'text-muted-foreground',
                    )}
                >
                    {footnote}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
                    {plottable ? (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <button
                                    type="button"
                                    onClick={() => onOpen(monitor)}
                                    className="rounded-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    aria-label={`Show ${targetLocation || monitor.name} on a map`}
                                >
                                    {targetFlag || '🌐'}
                                </button>
                            </TooltipTrigger>
                            <TooltipContent>
                                Target resolves to {targetLocation || 'an unknown location'}
                                {monitor.location?.asn_org ? <><br />Network: {monitor.location.asn_org}</> : null}
                                {monitor.location?.ip ? <><br />Address: {monitor.location.ip}</> : null}
                            </TooltipContent>
                        </Tooltip>
                    ) : null}
                    {monitor.node_id ? (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <span className="max-w-[10rem] truncate">via {monitor.node_name ?? 'agent'}</span>
                            </TooltipTrigger>
                            <TooltipContent>
                                Checked from {monitor.node_name ?? 'an agent'} every {formatInterval(monitor.interval_secs)}
                                {monitor.agent_offline_is_outage
                                    ? ' — reported down while that agent is offline'
                                    : ' — recorded as unknown while that agent is offline'}
                            </TooltipContent>
                        </Tooltip>
                    ) : (
                        <span>every {formatInterval(monitor.interval_secs)}</span>
                    )}
                </span>
            </div>
        </div>
    );
}

const HALO: Record<MonitorStatus, string> = {
    up: 'hsl(var(--success))',
    degraded: 'hsl(var(--warning))',
    down: 'hsl(var(--destructive))',
    unknown: 'transparent',
    paused: 'transparent',
};

const DOTS: Record<MonitorStatus, StatusTone> = {
    up: 'ok',
    degraded: 'warn',
    down: 'bad',
    unknown: 'idle',
    paused: 'paused',
};

const CHART_TONES: Record<MonitorStatus, ChartTone> = {
    up: 'ok',
    degraded: 'warn',
    down: 'bad',
    unknown: 'idle',
    paused: 'idle',
};

/** Short mono tags for the header; the full name is on hover. */
const KIND_TAGS: Record<MonitorKind, string> = {
    http: 'HTTP',
    ssl: 'TLS',
    domain: 'Domain',
};

function splitPercent(formatted: string): [string, string | undefined] {
    return formatted.endsWith('%') ? [formatted.slice(0, -1), '%'] : [formatted, undefined];
}

function splitLatency(ms: number | null): [string, string | undefined] {
    if (ms === null) return ['—', undefined];
    if (ms < 1000) return [String(Math.round(ms)), 'ms'];
    return [(ms / 1000).toFixed(2), 's'];
}
