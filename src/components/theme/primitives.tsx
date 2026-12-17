import { useId, type ReactNode } from 'react';

import { DISK_DANGER_PERCENT, DISK_WARN_PERCENT } from '@/components/disk-display';
import { cn } from '@/lib/utils';

/**
 * Small drawing pieces shared across the app. They take their colours from
 * tokens (`--meter-from`, `--meter-to`, status colours), so the same component
 * picks up the meter colours wherever the tokens change.
 */

export type StatusTone = 'ok' | 'warn' | 'bad' | 'idle' | 'pending' | 'paused';

const DOT: Record<StatusTone, string> = {
    ok: 'bg-success shadow-[0_0_0_3px_hsl(var(--success)/0.16),0_0_10px_hsl(var(--success)/0.6)]',
    warn: 'bg-warning shadow-[0_0_0_3px_hsl(var(--warning)/0.16),0_0_10px_hsl(var(--warning)/0.5)]',
    bad: 'bg-destructive shadow-[0_0_10px_hsl(var(--destructive)/0.7)]',
    idle: 'bg-muted-foreground/60',
    pending: 'pp-signal-pending border-[1.5px] border-warning bg-transparent',
    paused: 'rounded-[1.5px] bg-muted-foreground/50',
};

/** A status light. Only `bad` moves — motion means something is wrong. */
export function StatusDot({ tone, className }: { tone: StatusTone; className?: string }) {
    return (
        <span aria-hidden className={cn('relative inline-flex h-2 w-2 shrink-0', className)}>
            {tone === 'bad' ? <span className="pp-signal-ring absolute inset-0 rounded-full bg-destructive/60" /> : null}
            <span className={cn('relative h-2 w-2 rounded-full', DOT[tone])} />
        </span>
    );
}

/** Percent → severity, on the same thresholds as the disk alert. */
export function severity(percent: number | null | undefined): 'normal' | 'warn' | 'danger' {
    if (percent === null || percent === undefined) return 'normal';
    if (percent >= DISK_DANGER_PERCENT) return 'danger';
    if (percent >= DISK_WARN_PERCENT) return 'warn';
    return 'normal';
}

/**
 * A ring gauge: the reading as an arc, the number in the middle. Healthy arcs
 * use the theme's meter gradient; warn and danger switch to amber and red and
 * glow, so a hot machine is visible from across a grid.
 */
export function RingGauge({
    value,
    label,
    severityValue,
    size = 76,
}: {
    value: number | null;
    label: string;
    /** Colours the ring by a different number than it draws (disk: fullest mount). */
    severityValue?: number | null;
    size?: number;
}) {
    const id = useId();
    const r = 30;
    const circumference = 2 * Math.PI * r;
    const level = severity(severityValue ?? value);
    const stroke = level === 'danger'
        ? 'hsl(var(--destructive))'
        : level === 'warn'
            ? 'hsl(var(--warning))'
            : `url(#${id})`;
    const glow = level === 'danger'
        ? 'hsl(var(--destructive) / 0.6)'
        : level === 'warn'
            ? 'hsl(var(--warning) / 0.5)'
            : 'hsl(var(--meter-from) / 0.45)';

    return (
        <div className="flex flex-col items-center gap-1.5">
            <svg width={size} height={size} viewBox="0 0 76 76" role="img" aria-label={`${label} ${value === null ? 'unknown' : `${Math.round(value)}%`}`}>
                <defs>
                    <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0" style={{ stopColor: 'hsl(var(--meter-from))' }} />
                        <stop offset="1" style={{ stopColor: 'hsl(var(--meter-to))' }} />
                    </linearGradient>
                </defs>
                <circle cx="38" cy="38" r={r} fill="none" stroke="hsl(var(--foreground) / 0.07)" strokeWidth="6" />
                {value !== null ? (
                    <circle
                        cx="38"
                        cy="38"
                        r={r}
                        fill="none"
                        stroke={stroke}
                        strokeWidth="6"
                        strokeLinecap="round"
                        strokeDasharray={`${(circumference * Math.max(1, Math.min(100, value))) / 100} ${circumference}`}
                        transform="rotate(-90 38 38)"
                        style={{ filter: `drop-shadow(0 0 6px ${glow})`, transition: 'stroke-dasharray .6s var(--ease-mac)' }}
                    />
                ) : null}
                <text
                    x="38"
                    y="43"
                    textAnchor="middle"
                    fill="hsl(var(--foreground))"
                    fontSize="16"
                    fontWeight="500"
                    letterSpacing="-0.5"
                    style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums' }}
                >
                    {value === null ? '—' : `${Math.round(value)}%`}
                </text>
            </svg>
            <span className="text-[11.5px] text-muted-foreground">{label}</span>
        </div>
    );
}

/**
 * The operating system as a coloured monogram tile. Recognised families get
 * their own colour; anything else gets a neutral tile with its first letter.
 */
const OS_FAMILIES: Array<{ match: RegExp; letter: string; color: string }> = [
    { match: /ubuntu/i, letter: 'U', color: '#E95420' },
    { match: /debian/i, letter: 'D', color: '#D70A53' },
    { match: /raspbian|raspberry/i, letter: 'R', color: '#C51A4A' },
    { match: /alpine/i, letter: 'A', color: '#3E8ED0' },
    { match: /fedora/i, letter: 'F', color: '#51A2DA' },
    { match: /arch/i, letter: 'A', color: '#1793D1' },
    { match: /centos|rocky|alma|red ?hat|rhel/i, letter: 'R', color: '#EE0000' },
    { match: /nixos/i, letter: 'N', color: '#7EBAE4' },
    { match: /windows/i, letter: 'W', color: '#3A96DD' },
    { match: /mac ?os|darwin/i, letter: 'M', color: '#A2AAAD' },
    { match: /synology|dsm/i, letter: 'S', color: '#4A90E2' },
    { match: /home ?assistant/i, letter: 'H', color: '#41BDF5' },
];

export function OsBadge({ os, className }: { os: string; className?: string }) {
    const family = OS_FAMILIES.find((candidate) => candidate.match.test(os));
    const letter = family?.letter ?? (os.trim()[0]?.toUpperCase() || '?');
    return (
        <span
            aria-hidden
            className={cn(
                'flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-foreground/[0.06] text-[15px] font-bold shadow-[inset_0_1px_0_hsl(0_0%_100%/0.08)]',
                className,
            )}
            style={{ color: family?.color ?? 'hsl(var(--muted-foreground))' }}
        >
            {letter}
        </span>
    );
}

/** A large figure with a small unit, for stat tiles and readouts. */
export function Figure({
    value,
    unit,
    className,
    children,
}: {
    value: ReactNode;
    unit?: ReactNode;
    className?: string;
    children?: ReactNode;
}) {
    return (
        <div className={cn('flex items-baseline gap-1 whitespace-nowrap', className)}>
            <span className="font-medium tabular-nums tracking-[-0.04em]">{value}</span>
            {unit ? <span className="text-[0.45em] font-normal tracking-normal text-muted-foreground">{unit}</span> : null}
            {children}
        </div>
    );
}

/** A short kind label — HTTP, TLS, Domain — as a quiet chip. */
export function KindChip({ children, className }: { children: ReactNode; className?: string }) {
    return (
        <span className={cn('rounded-md bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[10.5px] font-medium uppercase leading-4 tracking-[0.06em]', className)}>
            {children}
        </span>
    );
}
