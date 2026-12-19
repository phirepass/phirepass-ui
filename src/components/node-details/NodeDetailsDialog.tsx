import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { TunnelNode } from '@/types/node';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { Tabs, TabsContent } from '../ui/tabs';
import { OsBadge } from '../theme/primitives';
import { formatDuration } from './format';
import { EyeIcon, EyeOffIcon } from './icons';
import { PopupToast } from './PopupToast';
import { usePopupToast } from './popup-toast';
import { DevicesTab } from './DevicesTab';
import { FeaturesTab } from './FeaturesTab';
import { OverviewTab } from './OverviewTab';
import { ResourcesTab } from './ResourcesTab';
import { StorageTab } from './StorageTab';

export type DetailsTab = 'overview' | 'resources' | 'storage' | 'devices' | 'features';

/** How far a phone's sheet must be pulled down before letting go closes it. */
const SWIPE_CLOSE_PX = 96;

interface NodeDetailsDialogProps {
    node: TunnelNode;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    tab: DetailsTab;
    onTabChange: (tab: DetailsTab) => void;
    /** The card's reading of the node, so the two never disagree. */
    status: { label: string; tone: string; pending: boolean; live: boolean };
    /**
     * Devices and Features are the node's configuration: the owner's and an
     * administrator's (`nodeManageScope`, `may_configure`), never a grantee's.
     * They are left out, not shown disabled.
     */
    canManage: boolean;
    /** The channel endpoint the two tabs switch features and wake devices through. */
    wsEndpoint?: string;
}

/**
 * Everything the node card leaves out, in one popup: Overview, Resources and
 * Storage for anyone who can see the node, and Devices and Features for those
 * who may configure it. A window from `sm` up; a sheet from the bottom on a
 * phone, which a pull on its handle closes.
 */
export function NodeDetailsDialog({ node, open, onOpenChange, tab, onTabChange, status, canManage, wsEndpoint }: NodeDetailsDialogProps) {
    const [blurred, setBlurred] = useState(false);
    // Bumped when a feature switch changes, so the Devices tab reloads.
    const [featuresChanged, setFeaturesChanged] = useState(0);
    // The Devices tab's count, once it lists something.
    const [deviceCount, setDeviceCount] = useState<number | null>(null);
    const [notify, toast] = usePopupToast();
    const showLanTabs = canManage && Boolean(wsEndpoint);
    const shownTab: DetailsTab = !showLanTabs && (tab === 'devices' || tab === 'features') ? 'overview' : tab;

    // One scroller for every tab: a new tab starts at its top, not where the last one was left.
    const scroller = useRef<HTMLDivElement>(null);
    const changeTab = (next: DetailsTab) => {
        scroller.current?.scrollTo({ top: 0 });
        onTabChange(next);
    };

    // On a phone the tab strip scrolls sideways: keep the chosen tab in view.
    const tabStrip = useRef<HTMLDivElement>(null);
    useEffect(() => {
        tabStrip.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
            ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [shownTab, open]);

    const [drag, setDrag] = useState(0);
    const dragFrom = useRef<number | null>(null);
    const onPointerDown = (e: ReactPointerEvent) => {
        // Only a touch or a pen pulls the sheet; a mouse keeps selecting text.
        if (e.pointerType === 'mouse') return;
        dragFrom.current = e.clientY;
        e.currentTarget.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: ReactPointerEvent) => {
        if (dragFrom.current === null) return;
        setDrag(Math.max(0, e.clientY - dragFrom.current));
    };
    const onPointerEnd = () => {
        if (dragFrom.current === null) return;
        dragFrom.current = null;
        if (drag > SWIPE_CLOSE_PX) onOpenChange(false);
        setDrag(0);
    };

    const agentVersion = node.stats.version?.trim();
    const osLabel = node.stats.host_os_info?.trim() || 'Unknown OS';

    // The pill: the card's word for the node, and how long the machine has been up.
    // "up" because the card's pill is the agent's connected time, in the
    // same format; this one is the machine's.
    const uptime = status.live && node.stats.host_uptime_secs > 0 ? `up ${formatDuration(node.stats.host_uptime_secs)}` : null;
    const dotTone = status.live ? 'ok' : status.pending ? 'am' : '';

    const blurButton = (
        <button
            type="button"
            className="nd-ib"
            onClick={() => setBlurred((b) => !b)}
            aria-pressed={blurred}
            aria-label={blurred ? 'Show addresses' : 'Hide addresses'}
        >
            {blurred ? <EyeOffIcon /> : <EyeIcon />}
            <span className="max-sm:hidden">{blurred ? 'Show addresses' : 'Hide addresses'}</span>
        </button>
    );

    return (
        <Dialog open={open} onOpenChange={(next) => { if (!next) setDrag(0); onOpenChange(next); }}>
            <DialogContent
                data-blur={blurred}
                className={cn(
                    'nd-root flex h-[min(88vh,680px)] flex-col gap-0 p-0 sm:max-w-[900px]',
                    // The shared dialog's plate, swapped for the mock-up's.
                    'rounded-[18px] border-white/10 bg-none shadow-[0_30px_80px_rgba(0,0,0,0.6)]',
                    // The close button sits in the header's row, beside Hide addresses.
                    '[&>button:last-child]:right-[18px] [&>button:last-child]:top-[25px] max-sm:[&>button:last-child]:top-[30px]',
                    // A sheet from the bottom on a phone, pulled by --sheet-drag.
                    'max-sm:bottom-0 max-sm:top-auto max-sm:h-[92dvh] max-sm:max-w-none max-sm:translate-y-[var(--sheet-drag,0px)] max-sm:rounded-b-none',
                    drag === 0 && 'max-sm:transition-transform',
                )}
                style={{ ['--sheet-drag' as string]: `${drag}px` }}
            >
                <div
                    className="touch-none sm:touch-auto"
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerEnd}
                    onPointerCancel={onPointerEnd}
                >
                    <div aria-hidden className="mx-auto mt-2 h-[5px] w-[38px] rounded-full bg-white/[0.22] sm:hidden" />
                    <div className="nd-hd max-sm:border-b-0 max-sm:px-4 max-sm:pb-2.5 max-sm:pt-2">
                        <OsBadge os={osLabel} className="nd-os h-[42px] w-[42px] rounded-[12px] max-sm:h-9 max-sm:w-9 max-sm:rounded-[10px]" />
                        <div className="min-w-0 flex-1 pr-24 max-sm:pr-16">
                            <DialogTitle className="nd-name text-[18px] leading-[1.3] tracking-[-0.015em]">
                                <span className="truncate">{node.name}</span>
                                <span className="nd-pill max-sm:hidden">
                                    <i className={dotTone} />
                                    {status.label}{uptime ? ` · ${uptime}` : ''}
                                </span>
                            </DialogTitle>
                            <DialogDescription className="nd-sub font-mono text-[12.5px] text-[var(--nd-m)] max-sm:hidden">
                                {node.stats.host_name?.trim() || 'Hostname unavailable'} · {osLabel}
                                {agentVersion ? ` · agent ${agentVersion}` : ''}
                            </DialogDescription>
                            <p className="truncate text-[12px] text-[var(--nd-m)] sm:hidden">
                                {status.label}{uptime ? ` · ${uptime}` : ''}{agentVersion ? ` · agent ${agentVersion}` : ''}
                            </p>
                        </div>
                    </div>
                </div>
                <div className="absolute right-[56px] top-[23px] max-sm:top-[28px] max-sm:right-[52px]">{blurButton}</div>

                <Tabs value={shownTab} onValueChange={(next) => changeTab(next as DetailsTab)} className="flex min-h-0 flex-1 flex-col">
                    {/* Scrolls sideways on a phone rather than wrapping. */}
                    <div ref={tabStrip} className="overflow-x-auto px-[22px] pt-3 [scrollbar-width:none] max-sm:px-4 max-sm:pb-3 max-sm:pt-0">
                        {/* Radix's own parts, not the shared ones: their utility
                            classes would outrank the segmented control's. */}
                        <TabsPrimitive.List className="nd-seg nd-tabs">
                            <TabsPrimitive.Trigger value="overview">Overview</TabsPrimitive.Trigger>
                            <TabsPrimitive.Trigger value="resources">Resources</TabsPrimitive.Trigger>
                            <TabsPrimitive.Trigger value="storage">Storage</TabsPrimitive.Trigger>
                            {showLanTabs ? (
                                <>
                                    <TabsPrimitive.Trigger value="devices">
                                        Devices{deviceCount ? <b>{deviceCount}</b> : null}
                                    </TabsPrimitive.Trigger>
                                    <TabsPrimitive.Trigger value="features">Features</TabsPrimitive.Trigger>
                                </>
                            ) : null}
                        </TabsPrimitive.List>
                    </div>

                    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-[22px] pb-[max(1.625rem,env(safe-area-inset-bottom))] pt-4 max-sm:px-3.5 max-sm:pt-0">
                        <TabsContent value="overview" className="mt-0">
                            <OverviewTab node={node} blurred={blurred} live={status.live} statusLabel={status.label} />
                        </TabsContent>
                        <TabsContent value="resources" className="mt-0">
                            <ResourcesTab node={node} live={status.live} statusLabel={status.label} />
                        </TabsContent>
                        <TabsContent value="storage" className="mt-0">
                            <StorageTab node={node} />
                        </TabsContent>
                        {showLanTabs && wsEndpoint ? (
                            <>
                                <TabsContent value="devices" className="mt-0">
                                    <DevicesTab
                                        node={node}
                                        wsEndpoint={wsEndpoint}
                                        blurred={blurred}
                                        reloadKey={featuresChanged}
                                        serverVersion={node.server?.version ?? null}
                                        onOpenFeatures={() => changeTab('features')}
                                        onCount={setDeviceCount}
                                        notify={notify}
                                    />
                                </TabsContent>
                                <TabsContent value="features" className="mt-0">
                                    <FeaturesTab
                                        node={node}
                                        wsEndpoint={wsEndpoint}
                                        blurred={blurred}
                                        notify={notify}
                                        onChanged={() => setFeaturesChanged((n) => n + 1)}
                                    />
                                </TabsContent>
                            </>
                        ) : null}
                    </div>
                </Tabs>
                <PopupToast shown={toast} />
            </DialogContent>
        </Dialog>
    );
}
