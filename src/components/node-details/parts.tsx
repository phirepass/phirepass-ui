import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { DISK_DANGER_PERCENT, DISK_WARN_PERCENT } from '../disk-display';

/** Percent → status colour. */
function meterTone(percent: number) {
    if (percent >= DISK_DANGER_PERCENT) return { bar: 'bg-destructive', text: 'text-destructive' };
    if (percent >= DISK_WARN_PERCENT) return { bar: 'bg-warning', text: 'text-warning' };
    return { bar: 'bg-accent', text: 'text-foreground' };
}

/** A titled block of the popup. */
export function DetailSection({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
    return (
        <section className={className}>
            <h4 className="mb-2 text-[13px] font-semibold text-foreground">{title}</h4>
            {children}
        </section>
    );
}

export function DetailMeter({ label, value, detail, tone }: { label: string; value: number; detail: string; tone?: number }) {
    const colour = meterTone(tone ?? value);
    return (
        <div>
            <div className="flex items-baseline justify-between gap-3 text-[12px]">
                <span className="font-medium text-foreground">{label}</span>
                <span className="truncate text-muted-foreground">{detail}</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                    className={cn('h-full rounded-full', colour.bar)}
                    style={{ width: `${Math.max(1, Math.min(100, value))}%` }}
                />
            </div>
        </div>
    );
}

export function DetailRow({ label, value, mono = false, title }: { label: string; value: ReactNode; mono?: boolean; title?: string }) {
    return (
        <div className="flex items-baseline justify-between gap-4 border-b border-hairline py-1.5 text-[12px]">
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className={cn('min-w-0 truncate text-right text-foreground', mono && 'font-mono')} title={title}>{value}</dd>
        </div>
    );
}

/** A small label beside a name or a value. */
export function Chip({ children, tone, className }: { children: ReactNode; tone?: 'accent' | 'ok' | 'warn'; className?: string }) {
    return (
        <span className={cn(
            'shrink-0 whitespace-nowrap rounded-full px-1.5 font-sans text-[10.5px] font-medium leading-[18px]',
            tone === 'accent' ? 'bg-accent/15 text-accent'
                : tone === 'ok' ? 'bg-success/15 text-success'
                    : tone === 'warn' ? 'bg-warning/15 text-warning'
                        : 'bg-foreground/[0.07] text-muted-foreground',
            className,
        )}>
            {children}
        </span>
    );
}
