import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import type { Shown } from './popup-toast';

/** "0:24". */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** The pill itself. It keeps its own clock, so a wait counts on whichever tab is open. */
export function PopupToast({ shown }: { shown: Shown | null }) {
    const since = shown?.since;
    const [now, setNow] = useState(0);
    useEffect(() => {
        if (since === undefined) return;
        const tick = () => setNow(Date.now());
        const first = setTimeout(tick, 0);
        const handle = setInterval(tick, 1000);
        return () => {
            clearTimeout(first);
            clearInterval(handle);
        };
    }, [since]);
    const elapsed = since !== undefined && now >= since ? ` · ${clock(Math.round((now - since) / 1000))}` : '';
    return (
        <div role="status" aria-live="polite" className={cn('nd-toast transition-opacity duration-200', !shown && 'pointer-events-none opacity-0')}>
            {shown?.busy ? <span className="nd-spin" aria-hidden="true" /> : null}
            <span className={cn(shown?.tone === 'error' && 'text-[#fca5a5]')}>{shown?.message}{elapsed}</span>
        </div>
    );
}
