import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { DailyBucket } from '@/types/monitor';

import { dayTone, type DayTone } from './monitor-display';

/**
 * The 30-day bar every status page has. One bar per day, coloured by that day's
 * worst outcome.
 *
 * Four tones, not three. A day whose only checks were `unknown` — the agent
 * timed out, disconnected, or shed the probe — is drawn as a warning rather
 * than as empty. Without that it renders identically to a day the monitor did
 * not exist, which is the one reading that is definitely wrong: something was
 * scheduled, something went wrong, and the graph said nothing.
 *
 * `unknown` still never moves `uptime_pct` — the target was never judged, so it
 * cannot count for or against the score. It is visible without being blamed.
 * `degraded` is treated the same way for scoring (a slow success is a success)
 * but is drawn as a warning, so a service sliding toward failure shows on the
 * strip before it starts failing.
 */
export function UptimeStrip({
    daily,
    className,
    /**
    * Bar height. The default suits the detail dialog, where the strip sits in a
    * dense column of facts; the overview panels give it more room because there
    * it is one of only three things on the card and has to read from further
    * away.
    */
    barHeight = 'h-6',
}: {
    daily: DailyBucket[];
    className?: string;
    barHeight?: string;
}) {
    return (
        <div className={cn('flex items-end gap-[2px]', className)}>
            {daily.map((day) => {
                const tone = DAY_TONE_CLASS[dayTone(day)];

                return (
                    <Tooltip key={day.day}>
                        <TooltipTrigger asChild>
                            <div
                                className={cn(
                                    'min-w-[3px] flex-1 rounded-[3px] transition-opacity hover:opacity-70',
                                    barHeight,
                                    tone
                                )}
                            />
                        </TooltipTrigger>
                        <TooltipContent>
                            <DayReport day={day} />
                        </TooltipContent>
                    </Tooltip>
                );
            })}
        </div>
    );
}

const DAY_TONE_CLASS: Record<DayTone, string> = {
    empty: 'bg-muted/60',
    // Attempted all day, learned nothing.
    unknown: 'bg-warning/50',
    down: 'bg-destructive/80',
    warn: 'bg-warning/80',
    partial: 'bg-success/60',
    up: 'bg-success/80',
};

/** The hover report for one day, in words. */
export function DayReport({ day }: { day: DailyBucket }) {
    const hasUnknown = day.unknown_checks > 0;
    const hasVerdict = day.checks - day.unknown_checks > 0;

    return (
        <>
            <span className="font-mono text-xs">{day.day}</span>
            <br />
            {hasVerdict ? (
                <>
                    {day.uptime_pct?.toFixed(2)}% up · {day.checks} check{day.checks === 1 ? '' : 's'}
                    {day.down_checks > 0 ? ` · ${day.down_checks} failed` : ''}
                    {day.degraded_checks > 0 ? ` · ${day.degraded_checks} slow` : ''}
                    {day.avg_latency_ms !== null ? ` · ${day.avg_latency_ms}ms avg` : ''}
                </>
            ) : hasUnknown ? null : (
                'No checks recorded'
            )}
            {hasUnknown ? (
                <>
                    {hasVerdict ? <br /> : null}
                    <span className="text-warning">
                        {day.unknown_checks} check{day.unknown_checks === 1 ? '' : 's'} did not
                        complete — the agent did not answer
                    </span>
                </>
            ) : null}
        </>
    );
}
