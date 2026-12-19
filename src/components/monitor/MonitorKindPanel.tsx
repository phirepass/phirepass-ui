'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { CornerMark } from '@/components/theme/CornerMark';
import { Figure, KindChip } from '@/components/theme/primitives';
import { cn } from '@/lib/utils';
import {
    MONITOR_KIND_HINTS,
    MONITOR_KIND_LABELS,
    type MonitorKindSummary,
    type MonitorStatusCounts,
} from '@/types/monitor';

import { StatusBar } from './StatusBar';
import { HistoryChart } from './HistoryChart';
import {
    KIND_ICONS,
    KIND_STYLES,
    STATUS_STYLES,
    formatRelativeTime,
    formatUptime,
} from './monitor-display';

interface MonitorKindPanelProps {
    summary: MonitorKindSummary;
    onAdd: () => void;
}

/** The one state a panel leads with: the worst thing in the group. */
function headline(counts: MonitorStatusCounts): { label: string; tone: string; dot: string } {
    if (counts.down > 0) {
        return { label: `${counts.down} down`, tone: STATUS_STYLES.down.text, dot: STATUS_STYLES.down.dot };
    }
    if (counts.degraded > 0) {
        return {
            label: `${counts.degraded} degraded`,
            tone: STATUS_STYLES.degraded.text,
            dot: STATUS_STYLES.degraded.dot,
        };
    }
    if (counts.unknown > 0) {
        return {
            label: `${counts.unknown} unknown`,
            tone: STATUS_STYLES.unknown.text,
            dot: STATUS_STYLES.unknown.dot,
        };
    }
    if (counts.up > 0) {
        return { label: 'All up', tone: STATUS_STYLES.up.text, dot: STATUS_STYLES.up.dot };
    }
    return { label: 'All paused', tone: STATUS_STYLES.paused.text, dot: STATUS_STYLES.paused.dot };
}

/**
 * One panel per probe kind: what it watches, how much of it there is, how that
 * splits across states, and how the last fortnight went.
 *
 * Three reads, deliberately in three different forms, because they answer three
 * different questions:
 *
 * - **the count** is a single number, so it is a figure and not a chart;
 * - **the split across states** is part-to-whole, so it is a stacked bar;
 * - **the fortnight** is change-over-time, so it is the same day-per-bar strip
 *   the detail dialog uses — one visual language for "history" across the app
 *   rather than a second one invented here.
 *
 * Everything arrives pre-aggregated from `/api/monitors/summary`; the panel
 * holds no monitors at all. That is the point of the split — the overview
 * answers "is anything wrong, and where" from a response whose size does not
 * grow with the fleet, and the per-kind page answers "which one".
 */
export function MonitorKindPanel({ summary, onAdd }: MonitorKindPanelProps) {
    const {
        kind,
        total,
        counts,
        worst,
        next_expiry: nextExpiry,
        uptime_24h_pct: uptime,
        daily,
    } = summary;

    const styles = KIND_STYLES[kind];
    const lead = headline(counts);
    const issues = counts.down + counts.degraded;
    const hasHistory = daily.some((day) => day.checks > 0);
    const [uptimeValue, uptimeUnit] = uptime === null
        ? ['—', undefined]
        : formatUptime(uptime).endsWith('%')
            ? [formatUptime(uptime).slice(0, -1), '%']
            : [formatUptime(uptime), undefined];

    return (
        <section
            className="pp-panel flex flex-col"
            data-alert={counts.down > 0 ? 'down' : undefined}
        >
            <span
                aria-hidden
                className="pp-halo"
                style={{
                    ['--halo' as string]: counts.down > 0 ? 'hsl(var(--destructive))' : issues > 0 ? 'hsl(var(--warning))' : 'hsl(var(--accent))',
                    opacity: counts.down > 0 ? 0.3 : 0.18,
                }}
            />
            {/* The kind's icon, large in the corner, in the kind's own colour. */}
            <CornerMark icon={KIND_ICONS[kind]} size="lg" tone={styles.text} opacity={0.13} />
            <div className="px-5 pt-5">
                <div className="flex items-center justify-between gap-3">
                    <KindChip className={styles.text}>{KIND_TAG[kind]}</KindChip>
                    {total > 0 ? (
                        <span className={cn('flex items-center gap-1.5 text-[12px] font-medium', lead.tone)}>
                            <span className={cn('h-1.5 w-1.5 rounded-full', lead.dot)} />
                            {lead.label}
                        </span>
                    ) : null}
                </div>
                <h2 className="mt-3 text-[17px] font-semibold tracking-[-0.02em] text-foreground">
                    {MONITOR_KIND_LABELS[kind]}
                </h2>
                <p className="mt-1 line-clamp-2 min-h-[38px] text-[12.5px] leading-[1.5] text-muted-foreground">
                    {MONITOR_KIND_HINTS[kind]}
                </p>
            </div>

            {total === 0 ? (
                <div className="flex flex-1 flex-col justify-end px-5 pb-5 pt-6">
                    <p className="mb-4 text-xs text-muted-foreground">
                        Nothing here yet. Add one and the scheduler starts checking it right away.
                    </p>
                    <Button size="sm" variant="outline" className="w-full" onClick={onAdd}>
                        Add {MONITOR_KIND_LABELS[kind].toLowerCase()} monitor
                    </Button>
                </div>
            ) : (
                <>
                    {/* The count is the group's identity, the issues its urgency,
                        the uptime its health. */}
                    <div className="mt-5 grid grid-cols-3 gap-4 px-5">
                        <div>
                            <Figure value={total} className="text-[30px] leading-8 text-foreground" />
                            <div className="mt-1 text-[12px] text-muted-foreground">monitors</div>
                        </div>
                        <div>
                            <Figure
                                value={issues}
                                className={cn('text-[30px] leading-8', counts.down > 0 ? 'text-destructive' : issues > 0 ? 'text-warning' : 'text-muted-foreground/60')}
                            />
                            <div className="mt-1 text-[12px] text-muted-foreground">issues</div>
                        </div>
                        <div className="text-right">
                            <Figure
                                value={uptimeValue}
                                unit={uptimeUnit}
                                className={cn('justify-end text-[30px] leading-8', uptime === null ? 'text-muted-foreground' : uptime >= 99.9 ? 'text-foreground' : uptime >= 99 ? 'text-warning' : 'text-destructive')}
                            />
                            <div className="mt-1 text-[12px] text-muted-foreground">uptime · 24h</div>
                        </div>
                    </div>

                    {/* Part-to-whole. */}
                    <div className="mt-5 px-5">
                        <StatusBar counts={counts} total={total} />
                    </div>

                    {/* Change over time. */}
                    <div className="mt-5 px-5">
                        <div className="mb-2 text-[12px] text-muted-foreground">
                            Last 14 days{!hasHistory ? ' · no history yet' : ''}
                        </div>
                        <HistoryChart
                            daily={daily}
                            tone={counts.down > 0 ? 'bad' : issues > 0 ? 'warn' : 'ok'}
                            height={64}
                            startLabel="14 days ago"
                            className="[&>div:first-child]:mx-[-20px]"
                        />
                    </div>

                    {/* The one line worth acting on. */}
                    <div className="mt-4 flex-1 space-y-1 px-5 text-[12.5px] leading-5">
                        {worst ? (
                            <p className="truncate">
                                <span className={cn('font-medium', STATUS_STYLES[worst.status].text)}>
                                    {STATUS_STYLES[worst.status].label}
                                </span>{' '}
                                <span className="text-foreground">{worst.name}</span>
                                <span className="text-muted-foreground">
                                    {' '}· checked {formatRelativeTime(worst.last_checked_at)}
                                </span>
                            </p>
                        ) : null}

                        {nextExpiry ? (
                            <p className="flex items-center gap-1.5 truncate text-muted-foreground">
                                <span className="truncate text-foreground">{nextExpiry.name}</span>
                                <span
                                    className={cn(
                                        'shrink-0 tabular-nums',
                                        nextExpiry.days <= 7 ? 'text-destructive' : 'text-muted-foreground',
                                    )}
                                >
                                    · {nextExpiry.days < 0 ? 'expired' : `expires in ${nextExpiry.days}d`}
                                </span>
                            </p>
                        ) : null}
                    </div>

                    <Link
                        href={`/dashboard/monitors/${kind}`}
                        className="group/link mt-4 flex items-center justify-between border-t border-hairline px-5 py-3.5 text-[13px] font-medium text-foreground transition-colors hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                        View all {total}
                        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground transition-transform group-hover/link:translate-x-0.5 group-hover/link:text-foreground" />
                    </Link>
                </>
            )}
        </section>
    );
}

const KIND_TAG: Record<MonitorKindSummary['kind'], string> = {
    http: 'HTTP',
    ssl: 'TLS',
    domain: 'Domain',
};
