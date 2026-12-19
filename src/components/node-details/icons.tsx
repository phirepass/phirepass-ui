import type { ReactNode } from 'react';
import type { DeviceKind } from './device-display';

/** The popup's line icons, drawn on a 24-unit grid like the design's mock-up. */
function Svg({ children, width = 1.6 }: { children: ReactNode; width?: number }) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {children}
        </svg>
    );
}

const DEVICE_PATHS: Record<DeviceKind, ReactNode> = {
    desktop: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M12 16v4M8 20h8" /></>,
    laptop: <><rect x="5" y="5" width="14" height="10" rx="1.5" /><path d="M3 18.5h18" /></>,
    phone: <><rect x="7" y="3" width="10" height="18" rx="2.2" /><path d="M11 17.5h2" /></>,
    tv: <><rect x="3" y="5" width="18" height="12" rx="1.6" /><path d="M8 20h8" /></>,
    printer: <><path d="M7 9V3h10v6" /><rect x="3" y="9" width="18" height="8" rx="1.6" /><path d="M7 14h10v6H7z" /></>,
    nas: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8.5 8h7M8.5 12h7" /><circle cx="12" cy="17" r=".6" /></>,
    router: <><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 13 5.5 6M17 13l1.5-7" /><circle cx="8" cy="16.5" r=".6" /><circle cx="11" cy="16.5" r=".6" /></>,
    board: <><rect x="3.5" y="6" width="17" height="12" rx="1.6" /><rect x="7" y="9.5" width="5" height="5" rx=".6" /><path d="M15 9.5h2.5M15 12h2.5M15 14.5h2.5" /></>,
    plug: <><circle cx="12" cy="12" r="8" /><path d="M9.5 9v3M14.5 9v3" /></>,
    other: <><rect x="4" y="4" width="16" height="16" rx="4" /><circle cx="12" cy="12" r="2" /></>,
};

export function DeviceKindIcon({ kind }: { kind: DeviceKind }) {
    return <Svg>{DEVICE_PATHS[kind]}</Svg>;
}

export function RadarIcon() {
    return (
        <Svg width={1.5}>
            <circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5.5" /><circle cx="12" cy="12" r="1.6" /><path d="M12 12 18.4 5.6" />
        </Svg>
    );
}

export function PowerIcon() {
    return <Svg width={1.7}><path d="M12 3.5v8" /><path d="M6.6 7a7.5 7.5 0 1 0 10.8 0" /></Svg>;
}

export function EyeIcon() {
    return <Svg><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></Svg>;
}

export function EyeOffIcon() {
    return <Svg><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /><path d="M4 4l16 16" /></Svg>;
}

export function ChevronLeftIcon() {
    return <Svg width={2}><path d="M15 5l-7 7 7 7" /></Svg>;
}
