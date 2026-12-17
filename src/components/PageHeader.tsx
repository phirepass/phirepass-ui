import { ReactNode } from 'react';

import { cn } from '@/lib/utils';

interface PageHeaderProps {
    title: string;
    /**
     * ReactNode rather than string so a page whose subtitle changes with some
     * state can hand over a block that reserves the taller wording's height,
     * instead of shifting the whole page when the wording swaps.
     */
    description?: ReactNode;
    /** Rendered to the right of the title on desktop, below it on mobile. */
    actions?: ReactNode;
    /** Small pill shown next to the title, e.g. a "Dev preview" marker. */
    badge?: ReactNode;
    className?: string;
}

/**
 * The title block every dashboard page opens with. Extracted so Tokens, Uptime,
 * and anything added later inherit the same rhythm as the Nodes page rather
 * than each re-deriving the spacing by eye.
 *
 * The title is a display line, not a label: large, tight, and drawn by the
 * stylesheet (`.pp-title`: lit gradient type).
 * No rule underneath; the space and the size are what separate it.
 */
export function PageHeader({ title, description, actions, badge, className }: PageHeaderProps) {
    return (
        <div className={cn('flex flex-col gap-4 pb-2 pt-3 md:flex-row md:items-end md:justify-between', className)}>
            <div className="min-w-0">
                <div className="flex items-center gap-3">
                    <h1 className="pp-title text-[34px] text-foreground md:text-[40px]">{title}</h1>
                    {badge}
                </div>
                {description ? (
                    <p className="mt-2.5 max-w-[72ch] text-[14px] leading-5 text-muted-foreground">{description}</p>
                ) : null}
            </div>
            {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
    );
}
