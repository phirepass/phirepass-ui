import { useId } from 'react';

import { trendRange, trendWindowMs, type CpuSample } from '@/lib/cpu-history';
import { cn } from '@/lib/utils';

import { severity } from './primitives';

/**
 * A CPU trend line ending at the latest sample.
 *
 * X is time, not sample index, so a hidden-tab gap shows as a straight
 * stretch. The window is what the samples cover (2–10 min, `trendWindowMs`),
 * which the caller states in its label. Y fits the readings but never spans
 * less than 20 points (`trendRange`), so a quiet machine reads as a quiet line
 * rather than having its noise blown up to fill the box.
 */
export function Sparkline({
    samples,
    height = 32,
    className,
}: {
    samples: readonly CpuSample[];
    height?: number;
    className?: string;
}) {
    const id = useId().replace(/:/g, '');

    if (samples.length < 2) {
        return (
            <div className={cn('relative flex items-end', className)} style={{ height }}>
                <div className="w-full border-t border-dashed border-foreground/15" />
            </div>
        );
    }

    const windowMs = trendWindowMs(samples);
    const end = samples[samples.length - 1][0];
    const start = end - windowMs;
    const visible = samples.filter(([t]) => t >= start);
    const [bottom, top] = trendRange(visible.map(([, cpu]) => cpu));
    const points = visible.map(([t, cpu]) => [
        ((t - start) / windowMs) * 100,
        100 - ((cpu - bottom) / (top - bottom)) * 100,
    ] as const);
    const line = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`).join('');
    const area = `${line}L${points[points.length - 1][0].toFixed(2)},100L${points[0][0].toFixed(2)},100Z`;
    const latest = visible[visible.length - 1][1];
    const level = severity(latest);
    const stroke = level === 'danger'
        ? 'hsl(var(--destructive))'
        : level === 'warn'
            ? 'hsl(var(--warning))'
            : `url(#line-${id})`;
    const fill = level === 'danger'
        ? 'hsl(var(--destructive))'
        : level === 'warn'
            ? 'hsl(var(--warning))'
            : 'hsl(var(--meter-to))';
    const [lastX, lastY] = points[points.length - 1];

    return (
        <div className={cn('relative', className)} style={{ height }}>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
                <defs>
                    <linearGradient id={`line-${id}`} x1="0" y1="0" x2="1" y2="0">
                        <stop offset="0" style={{ stopColor: 'hsl(var(--meter-from))' }} />
                        <stop offset="1" style={{ stopColor: 'hsl(var(--meter-to))' }} />
                    </linearGradient>
                    <linearGradient id={`fill-${id}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0" stopColor={fill} stopOpacity="0.22" />
                        <stop offset="1" stopColor={fill} stopOpacity="0" />
                    </linearGradient>
                </defs>
                <path d={area} fill={`url(#fill-${id})`} />
                <path
                    d={line}
                    fill="none"
                    stroke={stroke}
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                />
            </svg>
            {/* The latest reading, as a lit point (a circle in the stretched
                SVG would be an ellipse). */}
            <span
                aria-hidden
                className="absolute h-[5px] w-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full"
                style={{
                    left: `${lastX}%`,
                    top: `${lastY}%`,
                    background: level === 'normal' ? 'hsl(var(--meter-to))' : fill,
                    boxShadow: `0 0 8px ${level === 'normal' ? 'hsl(var(--meter-to))' : fill}`,
                }}
            />
        </div>
    );
}
