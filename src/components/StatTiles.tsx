import { LucideIcon } from 'lucide-react';

import { CornerMark } from '@/components/theme/CornerMark';
import { Figure } from '@/components/theme/primitives';
import { Sparkline } from '@/components/theme/Sparkline';
import type { CpuSample } from '@/lib/cpu-history';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export type StatTone =
    | 'neutral'
    | 'primary'
    | 'accent'
    | 'success'
    | 'danger'
    | 'warning'
    | 'info'
    | 'violet';

/**
 * Only the three status tones colour anything — green, amber and red say
 * something about the number. The rest are identity and stay neutral.
 */
const TONE: Partial<Record<StatTone, { figure: string; dot: string; halo: string; bar: string; mark: string }>> = {
    success: {
        figure: 'text-foreground',
        mark: 'text-success',
        dot: 'bg-success shadow-[0_0_8px_hsl(var(--success)/0.7)]',
        halo: 'hsl(var(--success))',
        bar: 'linear-gradient(90deg, hsl(var(--success) / 0.7), hsl(var(--success)))',
    },
    danger: {
        figure: 'text-destructive',
        mark: 'text-destructive',
        dot: 'bg-destructive shadow-[0_0_8px_hsl(var(--destructive)/0.7)]',
        halo: 'hsl(var(--destructive))',
        bar: 'linear-gradient(90deg, hsl(var(--destructive) / 0.7), hsl(var(--destructive)))',
    },
    warning: {
        figure: 'text-warning',
        mark: 'text-warning',
        dot: 'bg-warning shadow-[0_0_8px_hsl(var(--warning)/0.7)]',
        halo: 'hsl(var(--warning))',
        bar: 'linear-gradient(90deg, hsl(var(--warning) / 0.7), hsl(var(--warning)))',
    },
};

export interface StatTile {
    label: string;
    value: number | string;
    /** Drawn large and faint behind the tile, cut off by its bottom-right corner. */
    icon?: LucideIcon;
    tone?: StatTone;
    /** Extra context, on hover. */
    hint?: string;
    /** The whole this reading is part of: draws "/ N" and a share bar. */
    of?: number;
    /** A trend drawn under the figure (in place of the share bar). */
    trend?: readonly CpuSample[];
}

interface StatTilesProps {
    tiles: StatTile[];
    className?: string;
    /** Column count at the `md` breakpoint. Two columns on mobile either way. */
    columns?: 3 | 4 | 5;
}

const COLUMN_CLASSES: Record<NonNullable<StatTilesProps['columns']>, string> = {
    3: 'md:grid-cols-3',
    4: 'md:grid-cols-4',
    5: 'md:grid-cols-5',
};

/**
 * The readings under a page header: one plate per reading, a quiet label, a
 * large figure. A status tone lights the tile (a dot, the figure, and on Aurora
 * a glow in its corner) only when the reading is non-zero — "0 down" is not an
 * alarm, so it is drawn quiet whatever its tone.
 */
export function StatTiles({ tiles, className, columns = 4 }: StatTilesProps) {
    return (
        <div className={cn('grid grid-cols-2 gap-3 md:gap-4', COLUMN_CLASSES[columns], className)}>
            {tiles.map((tile) => {
                const numeric = typeof tile.value === 'number' ? tile.value : Number.NaN;
                const quiet = numeric === 0;
                const tone = quiet ? undefined : TONE[tile.tone ?? 'neutral'];
                const share = tile.of !== undefined && tile.of > 0 && Number.isFinite(numeric)
                    ? Math.min(100, (numeric / tile.of) * 100)
                    : null;

                const Mark = tile.icon;

                const body = (
                    <div className="pp-panel flex h-full min-w-0 flex-col px-5 py-4">
                        {tone ? <span aria-hidden className="pp-halo" style={{ ['--halo' as string]: tone.halo, opacity: 0.22 }} /> : null}
                        {/* As in Kosmos' home tiles; status-coloured only when the tone is lit. */}
                        {Mark ? (
                            <CornerMark icon={Mark} tone={tone?.mark} opacity={tone ? 0.2 : 0.09} />
                        ) : null}
                        <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-muted-foreground">
                            {tone ? <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', tone.dot)} /> : null}
                            <span className="truncate">{tile.label}</span>
                        </div>
                        <Figure
                            value={tile.value}
                            unit={tile.of !== undefined ? `/ ${tile.of}` : undefined}
                            className={cn('mt-2 text-[32px] leading-9', quiet ? 'text-muted-foreground/60' : tone?.figure ?? 'text-foreground')}
                        />
                        {tile.trend ? (
                            <Sparkline samples={tile.trend} height={22} className="mt-2.5" />
                        ) : share !== null ? (
                            <div className="mt-3 h-1 overflow-hidden rounded-full bg-foreground/[0.07]">
                                <div
                                    className="h-full rounded-full"
                                    style={{
                                        width: `${share}%`,
                                        background: tone?.bar ?? 'linear-gradient(90deg, hsl(var(--meter-from)), hsl(var(--meter-to)))',
                                    }}
                                />
                            </div>
                        ) : null}
                    </div>
                );

                if (!tile.hint) {
                    return <div key={tile.label}>{body}</div>;
                }

                return (
                    <Tooltip key={tile.label}>
                        <TooltipTrigger asChild>
                            <div>{body}</div>
                        </TooltipTrigger>
                        <TooltipContent>{tile.hint}</TooltipContent>
                    </Tooltip>
                );
            })}
        </div>
    );
}
