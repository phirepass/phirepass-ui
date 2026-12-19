import type { CSSProperties } from 'react';
import type { LucideIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

/*
 * Fades the mark out towards the card's content, so it never sits under a
 * figure at full strength. Solid in the corner, gone by the middle.
 */
const FADE = 'linear-gradient(315deg, #000 45%, transparent 100%)';
const FADE_STYLE: CSSProperties = { maskImage: FADE, WebkitMaskImage: FADE };

const SIZES = {
    // Stat tiles: about half of it shows in a ~100px-tall tile.
    md: 'h-[96px] w-[96px] -bottom-5 -right-4',
    // Taller cards (the monitor kind panels).
    lg: 'h-[184px] w-[184px] -bottom-10 -right-9',
} as const;

interface CornerMarkProps {
    icon: LucideIcon;
    size?: keyof typeof SIZES;
    /** A text-colour class. Neutral when left out. */
    tone?: string;
    /** Strength of the mark; keep it faint, it is texture and not content. */
    opacity?: number;
}

/**
 * The card's icon again, large, tilted and faint, cut off by the bottom-right
 * corner — the same device as Kosmos' home tiles. It goes inside a `.pp-panel`
 * (which clips it and isolates the stacking context, so `-z-10` lands above
 * the glass fill and below the content), and is decoration only.
 */
export function CornerMark({ icon: Icon, size = 'md', tone, opacity = 0.09 }: CornerMarkProps) {
    return (
        <Icon
            aria-hidden
            strokeWidth={1.25}
            className={cn(
                'pointer-events-none absolute -z-10 -rotate-12',
                SIZES[size],
                tone ?? 'text-foreground',
            )}
            style={{ ...FADE_STYLE, opacity }}
        />
    );
}
