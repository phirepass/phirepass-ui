import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { DISK_DANGER_PERCENT, DISK_WARN_PERCENT } from '../disk-display';

/*
 * The popup's building blocks, drawn with the `nd-*` classes in index.css:
 * a small label over an inset grouped list of hairline rows.
 */

/** The small grey label above a list. */
export function ListLabel({ children, className }: { children: ReactNode; className?: string }) {
    return <h4 className={cn('nd-lbl', className)}>{children}</h4>;
}

/** An inset grouped list. Its children are `ListRow`s, `Meter`s or `Why`s. */
export function List({ children, className, as: Tag = 'dl' }: { children: ReactNode; className?: string; as?: 'dl' | 'div' }) {
    return <Tag className={cn('nd-list', className)}>{children}</Tag>;
}

/** A label on the left, its value on the right. */
export function ListRow({ label, value, mono = false, title }: { label: ReactNode; value: ReactNode; mono?: boolean; title?: string }) {
    return (
        <div className="nd-li">
            <dt>{label}</dt>
            <dd className={cn(mono && 'nd-mono')} title={title}>{value}</dd>
        </div>
    );
}

/** A sentence inside a list, between its rows. */
export function Why({ children }: { children: ReactNode }) {
    return <div className="nd-why">{children}</div>;
}

/** Percent → the bar's colour. */
function meterTone(percent: number): string | undefined {
    if (percent >= DISK_DANGER_PERCENT) return 'danger';
    if (percent >= DISK_WARN_PERCENT) return 'hot';
    return undefined;
}

/** A row with a bar under it. `tone` is the percent that colours it, when not `value`. */
export function Meter({ label, value, detail, tone, mono = false }: { label: ReactNode; value: number; detail: ReactNode; tone?: number; mono?: boolean }) {
    return (
        <div className="nd-meter">
            <div>
                <span className={cn('min-w-0 truncate', mono && 'nd-mono')}>{label}</span>
                <span>{detail}</span>
            </div>
            <div className="nd-bar">
                <i className={meterTone(tone ?? value)} style={{ width: `${Math.max(1, Math.min(100, value))}%` }} />
            </div>
        </div>
    );
}

export type ChipTone = 'ok' | 'warn' | 'vi' | 'works' | 'on' | 'off' | 'unknown' | 'unlikely';

/** A pill beside a value: a version's standing, a device's Wake-on-LAN support. */
export function Chip({ children, tone, className }: { children: ReactNode; tone?: ChipTone; className?: string }) {
    return <span className={cn('nd-chip', tone, className)}>{children}</span>;
}

/** A small square-cornered badge beside a device's name. */
export function Badge({ children, tone }: { children: ReactNode; tone?: 'vi' | 'warn' }) {
    return <span className={cn('nd-bd', tone)}>{children}</span>;
}
