import { useId } from 'react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { DailyBucket } from '@/types/monitor';

import { dayTone, type DayTone } from './monitor-display';
import { DayReport } from './UptimeStrip';

/**
 * A monitor's history: the daily average latency as a smooth area, over one
 * bar per day coloured by that day's worst outcome.
 *
 * Two readings on one time axis — whether the target answered (the bars) and
 * how quickly (the area) — so a service slowing down shows as a rising curve
 * before the first red day. The area takes the monitor's current state colour,
 * which makes the whole card read at a glance. Every bar carries the same
 * hover report the detail dialog gives.
 */
const BAR_TONE: Record<DayTone, string> = {
    empty: 'bg-foreground/[0.06]',
    unknown: 'bg-warning/45',
    down: 'bg-destructive shadow-[0_0_10px_hsl(var(--destructive)/0.55)]',
    warn: 'bg-warning',
    partial: 'bg-success/25',
    up: 'bg-success/35',
};

export type ChartTone = 'ok' | 'warn' | 'bad' | 'idle';

const STROKE: Record<ChartTone, string> = {
    ok: 'hsl(var(--success))',
    warn: 'hsl(var(--warning))',
    bad: 'hsl(var(--destructive))',
    idle: 'hsl(var(--muted-foreground))',
};

/** Points to a smooth path: each segment a cubic with horizontal tangents. */
function smooth(points: Array<[number, number]>): string {
    return points
        .map(([x, y], i) => {
            if (i === 0) return `M${x.toFixed(2)},${y.toFixed(2)}`;
            const [px, py] = points[i - 1];
            const cx = (px + x) / 2;
            return `C${cx.toFixed(2)},${py.toFixed(2)} ${cx.toFixed(2)},${y.toFixed(2)} ${x.toFixed(2)},${y.toFixed(2)}`;
        })
        .join('');
}

export function HistoryChart({
    daily,
    tone = 'ok',
    degradedMs,
    height = 72,
    barHeight = 18,
    startLabel,
    endLabel = 'Today',
    className,
}: {
    daily: DailyBucket[];
    tone?: ChartTone;
    /** Draws the degraded threshold when the curve comes near it. */
    degradedMs?: number;
    height?: number;
    barHeight?: number;
    startLabel?: string;
    endLabel?: string;
    className?: string;
}) {
    const gradientId = useId().replace(/:/g, '');
    const count = daily.length;
    const latencies = daily.map((day) => day.avg_latency_ms);
    const peak = Math.max(0, ...latencies.map((value) => value ?? 0));
    const hasCurve = peak > 0;
    const showThreshold = !!degradedMs && hasCurve && peak >= degradedMs * 0.6;
    const ceiling = Math.max(peak * 1.25, showThreshold ? degradedMs! * 1.1 : 0, 1);
    const xOf = (i: number) => (count <= 1 ? 50 : (i / (count - 1)) * 100);
    const yOf = (ms: number) => 100 - (ms / ceiling) * 100;

    // Gaps in the data are drawn as gaps, not bridged.
    const segments: Array<Array<[number, number]>> = [];
    let current: Array<[number, number]> = [];
    latencies.forEach((ms, i) => {
        if (ms === null) {
            if (current.length) segments.push(current);
            current = [];
        } else {
            current.push([xOf(i), yOf(ms)]);
        }
    });
    if (current.length) segments.push(current);

    const stroke = STROKE[tone];

    return (
        <div className={className}>
            {hasCurve ? (
                <div className="relative -mx-[18px]" style={{ height }}>
                    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
                        <defs>
                            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
                                <stop offset="100%" stopColor={stroke} stopOpacity="0" />
                            </linearGradient>
                        </defs>
                        {showThreshold ? (
                            <line
                                x1="0"
                                x2="100"
                                y1={yOf(degradedMs!)}
                                y2={yOf(degradedMs!)}
                                stroke="hsl(var(--warning))"
                                strokeOpacity="0.5"
                                strokeWidth="1"
                                strokeDasharray="3 4"
                                vectorEffect="non-scaling-stroke"
                            />
                        ) : null}
                        {segments.filter((points) => points.length > 1).map((points, index) => (
                            <g key={index}>
                                <path
                                    d={`${smooth(points)}L${points[points.length - 1][0].toFixed(2)},100L${points[0][0].toFixed(2)},100Z`}
                                    fill={`url(#${gradientId})`}
                                />
                                <path
                                    d={smooth(points)}
                                    fill="none"
                                    stroke={stroke}
                                    strokeWidth="1.75"
                                    strokeLinejoin="round"
                                    strokeLinecap="round"
                                    vectorEffect="non-scaling-stroke"
                                />
                            </g>
                        ))}
                    </svg>
                </div>
            ) : null}

            <div className={cn('flex gap-[3px]', hasCurve ? 'mt-2' : '')}>
                {daily.map((day) => (
                    <Tooltip key={day.day}>
                        <TooltipTrigger asChild>
                            <div
                                className={cn('min-w-[3px] flex-1 rounded-[4px] transition-opacity hover:opacity-70', BAR_TONE[dayTone(day)])}
                                style={{ height: barHeight }}
                            />
                        </TooltipTrigger>
                        <TooltipContent>
                            <DayReport day={day} />
                        </TooltipContent>
                    </Tooltip>
                ))}
            </div>

            {startLabel ? (
                <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground/70">
                    <span>{startLabel}</span>
                    <span>{endLabel}</span>
                </div>
            ) : null}
        </div>
    );
}
