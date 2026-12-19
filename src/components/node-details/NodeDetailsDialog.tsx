import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { TunnelNode } from '@/types/node';
import { cn } from '@/lib/utils';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { StatusIndicator } from '../StatusIndicator';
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

    return (
        <Dialog open={open} onOpenChange={(next) => { if (!next) setDrag(0); onOpenChange(next); }}>
            <DialogContent
                className={cn(
                    'flex h-[min(85vh,660px)] flex-col gap-0 p-0 sm:max-w-3xl',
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
                    <div aria-hidden className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-foreground/20 sm:hidden" />
                    <DialogHeader className="space-y-1 border-b border-hairline px-5 pb-3 pt-3 text-left sm:pt-4">
                        <DialogTitle className="flex items-center gap-2 pr-8 text-[16px]">
                            <StatusIndicator isOnline={node.is_online} pending={status.pending} size="sm" />
                            <span className="truncate">{node.name}</span>
                            <span className={cn('text-[12px] font-medium', status.tone)}>{status.label}</span>
                        </DialogTitle>
                        <DialogDescription className="truncate font-mono text-[12px]">
                            {node.stats.host_name?.trim() || 'Hostname unavailable'} · {osLabel}
                            {agentVersion ? ` · agent ${agentVersion}` : ''}
                        </DialogDescription>
                    </DialogHeader>
                </div>

                <Tabs value={shownTab} onValueChange={(next) => changeTab(next as DetailsTab)} className="flex min-h-0 flex-1 flex-col">
                    <div className="flex items-center justify-between gap-3 px-5 pt-3">
                        {/* Scrolls sideways on a phone rather than wrapping. */}
                        <div ref={tabStrip} className="-mx-1 min-w-0 overflow-x-auto px-1 [scrollbar-width:none]">
                            <TabsList>
                                <TabsTrigger value="overview">Overview</TabsTrigger>
                                <TabsTrigger value="resources">Resources</TabsTrigger>
                                <TabsTrigger value="storage">Storage</TabsTrigger>
                                {showLanTabs ? (
                                    <>
                                        <TabsTrigger value="devices">Devices</TabsTrigger>
                                        <TabsTrigger value="features">Features</TabsTrigger>
                                    </>
                                ) : null}
                            </TabsList>
                        </div>
                        <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 shrink-0 gap-1.5 px-2 text-[12px] text-muted-foreground md:h-8"
                            onClick={() => setBlurred((b) => !b)}
                            aria-pressed={blurred}
                        >
                            {blurred ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                            <span className="max-sm:sr-only">{blurred ? 'Show addresses' : 'Hide addresses'}</span>
                        </Button>
                    </div>

                    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4">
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
                                    />
                                </TabsContent>
                                <TabsContent value="features" className="mt-0">
                                    <FeaturesTab
                                        node={node}
                                        wsEndpoint={wsEndpoint}
                                        onChanged={() => setFeaturesChanged((n) => n + 1)}
                                    />
                                </TabsContent>
                            </>
                        ) : null}
                    </div>
                </Tabs>
            </DialogContent>
        </Dialog>
    );
}
