import { useCallback, useEffect, useRef, useState } from 'react';

export interface ToastOptions {
    /** Shows a spinner and stays until the next message replaces it. */
    busy?: boolean;
    tone?: 'error';
    /** When the wait began: the pill counts the time since, as "· 0:24". */
    since?: number;
}

export type Notify = (message: string, options?: ToastOptions) => void;

export type Shown = { message: string; busy: boolean; tone?: 'error'; since?: number };

const LINGER_MS = 5200;

/**
 * The popup's own message pill, at the bottom of the window: a wake's progress
 * and a switch's result are read where they happened, not in the page's corner.
 */
export function usePopupToast(): [Notify, Shown | null] {
    const [shown, setShown] = useState<Shown | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const notify = useCallback<Notify>((message, options = {}) => {
        if (timer.current) clearTimeout(timer.current);
        setShown({ message, busy: Boolean(options.busy), tone: options.tone, since: options.since });
        if (!options.busy) timer.current = setTimeout(() => setShown(null), LINGER_MS);
    }, []);

    useEffect(() => () => {
        if (timer.current) clearTimeout(timer.current);
    }, []);

    return [notify, shown];
}
