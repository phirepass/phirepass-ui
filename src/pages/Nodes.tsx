"use client";
import React, { useState, useEffect, useRef, useCallback } from 'react';

// ...existing code...
import { DashboardStats } from '@/components/DashboardStats';
import { PageHeader } from '@/components/PageHeader';
import { fleetSentence, summarizeFleet } from '@/lib/fleet-summary';
import { recordCpuSamples } from '@/lib/use-cpu-history';
import { NodeCard } from '@/components/NodeCard';
import { BulkActionsBar } from '@/components/BulkActionsBar';
import { AddNodeDialog } from '@/components/AddNodeDialog';
import { SharedElsewhereNotice } from '@/components/SharedElsewhereNotice';
import { SessionDock } from '@/components/SessionDock';
import { MonitoringAlerts } from '@/components/MonitoringAlerts';
import { NodeStats, TunnelNode } from '@/types/node';
import { Search, Filter, Grid, List, CheckSquare, Plus, Users, CheckCircle2, Copy, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useRuntimeConfig } from '@/components/RuntimeConfigProvider';
import { useCurrentUserId, useCurrentRole, useCurrentOrg } from '@/lib/session';
import { useSessions } from '@/lib/use-sessions';
import { sessionId } from '@/lib/sessions';
import { can } from '@/lib/rbac';
import { useDemoMode } from '@/components/DemoModeProvider';
import { DEMO_LIVE_ACTION_MESSAGE } from '@/lib/demo-mode';
import initChannel, { Channel } from 'phirepass-channel';
import { toast } from 'sonner';
import { clearCachedNodes, getCachedNodes, readCachedEnvelope, setCachedNodes } from '@/lib/nodesCache';
import { removeService, saveService } from '@/lib/service-mutations';
import { createServiceWithLogin, updateServiceWithLogin } from '@/lib/service-login';
import { formatAccounts, isValidAccount, parseAccounts, readLoginPolicy } from '@/app/lib/login-policy';
import { Switch } from '@/components/ui/switch';
import {
    Pagination,
    PaginationContent,
    PaginationEllipsis,
    PaginationItem,
    PaginationLink,
    PaginationNext,
    PaginationPrevious,
} from '@/components/ui/pagination';
import { startVisibleInterval } from '@/lib/visible-interval';
import { watchNodeEvents } from '@/lib/node-event-stream';

// 12 fills whole rows at every grid width (1, 2, 3 and 4 columns), and the
// compact card keeps a full page within about two screens.
const NODES_PER_PAGE = 12;

/** A stable empty list, so "show nothing" is not a new array on every render. */
const EMPTY_NODES: TunnelNode[] = [];

const getPaginationRange = (page: number, pageCount: number): (number | 'ellipsis')[] => {
    const range: (number | 'ellipsis')[] = [];
    const window = new Set([1, pageCount, page - 1, page, page + 1]);

    for (let i = 1; i <= pageCount; i++) {
        if (window.has(i)) {
            range.push(i);
        } else if (range[range.length - 1] !== 'ellipsis') {
            range.push('ellipsis');
        }
    }

    return range;
};

export default function Nodes() {
    const isDemo = useDemoMode();
    const currentOrg = useCurrentOrg();
    const orgId = currentOrg?.id ?? null;
    /*
     * The envelope the first paint was seeded from, kept so the organisation it
     * named can be checked once the profile answers.
     *
     * `/api/profile` has not replied on the first render, so the cache cannot be
     * matched against anything yet and is accepted on trust — that one paint is
     * the reason the cache exists. What follows is the check it was missing: a
     * workspace switch is a full page load, and the machines of the workspace
     * being left must not be on screen for even a moment under the one being
     * entered.
     */
    const [initialEnvelope] = useState(() => readCachedEnvelope());
    const [initialCachedNodes] = useState(() => getCachedNodes(null));
    const [nodes, setNodes] = useState<TunnelNode[]>(() => initialCachedNodes ?? []);
    const [loading, setLoading] = useState(() => initialCachedNodes === null);
    const [error, setError] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    /**
     * Which slice of the list to show.
     *
     * The list stopped being "your nodes" twice — once when an organisation
     * could own a machine, again when somebody could be given one — so "all" is
     * now a genuinely mixed set and the two halves answer different questions.
     * `mine` is "what am I responsible for"; `shared` is "what did somebody lend
     * me", which is the one people actually go looking for and could not find.
     */
    const [ownership, setOwnership] = useState<'all' | 'mine' | 'shared'>('all');
    const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
    const [nodesPage, setNodesPage] = useState(1);
    // True once we have a live /api/nodes response for this page load. Nodes rendered
    // from the localStorage cache may be stale, so their action buttons stay disabled
    // until the first real response confirms current state.
    const [nodesFresh, setNodesFresh] = useState(initialCachedNodes === null);
    const hasLoadedNodesOnceRef = useRef(initialCachedNodes !== null);
    /*
     * `orgId` through a ref, because the poll's effect runs once and then every
     * fifteen seconds from the same closure. Reading the organisation out of
     * that closure would write the cache under the `null` the profile had not
     * yet replaced, which is an envelope no later render can match.
     */
    const orgIdRef = useRef<string | null>(orgId);
    useEffect(() => {
        orgIdRef.current = orgId;
    }, [orgId]);

    /*
     * Drop a seed that turns out to belong to another workspace.
     *
     * The cache is read before `/api/profile` answers, so the first paint is on
     * trust; this is the check that trust was missing. `nodesFresh` is the guard
     * that makes it safe to run late: it is false exactly while the list on
     * screen is still the cached one, so a live response that has already
     * replaced it with the right answer is never thrown away.
     */
    const [seedOrgId] = useState(() => initialEnvelope?.orgId ?? null);

    /*
     * True while the only thing on screen is a cached list we have since learned
     * belongs to another workspace.
     *
     * Derived rather than stored, because it is a fact about two values the
     * component already has — and because reacting to it with `setNodes([])`
     * would be a state update whose only input is other state. `nodesFresh` is
     * the half that makes it safe: it goes true the moment a live `/api/nodes`
     * response replaces the list with the right answer, and this stops applying.
     */
    const seedIsForeign = !nodesFresh && orgId !== null && seedOrgId !== orgId;

    useEffect(() => {
        // The stored copy is the external system here, and it is the one thing
        // that would otherwise survive the reload and seed the next one too.
        if (seedIsForeign) {
            clearCachedNodes();
        }
    }, [seedIsForeign]);

    // Fetch nodes from same-origin API
    useEffect(() => {
        let isDisposed = false;
        // The poll and the event stream can each start a fetch, so two may be
        // in flight; only the one started last may write, or a slow earlier
        // answer would put back the state an event just replaced.
        let latestFetch = 0;

        const fetchNodes = async (showLoading = false) => {
            const thisFetch = ++latestFetch;
            try {
                if (showLoading) {
                    setLoading(true);
                }

                const response = await fetch('/api/nodes');
                if (!response.ok) {
                    throw new Error(`Failed to fetch nodes: ${response.statusText}`);
                }

                const nextNodes = await response.json() as TunnelNode[];
                if (isDisposed || thisFetch !== latestFetch) {
                    return;
                }

                /*
                 * The response replaces the list. It does not merge into it.
                 *
                 * This used to union the two, to tolerate a node dropping out of
                 * a poll over a malformed stats payload — but a 200 from
                 * `/api/nodes` is the authoritative answer to "what may I see",
                 * and the reasons a node leaves it are the ones that matter
                 * most: a share was revoked, a share expired, or this is a
                 * different workspace. Keeping the row meant an un-shared
                 * machine stayed on the grantee's board forever, and was written
                 * back to the cache on every poll so it survived reloads too.
                 * A *failed* poll still leaves the list alone — that is the
                 * `catch` below, and it is the tolerance the merge was reaching
                 * for.
                 */
                setNodes(nextNodes);
                setCachedNodes(orgIdRef.current, nextNodes);
                // The cards' CPU trend; the server keeps no history.
                recordCpuSamples(nextNodes);
                setError(null);
                setNodesFresh(true);
                hasLoadedNodesOnceRef.current = true;
            } catch (err) {
                if (isDisposed) {
                    return;
                }

                // Only surface the error inline before nodes have ever loaded successfully;
                // once we have a node list, a failed poll shouldn't disturb the UI - just toast it.
                if (!hasLoadedNodesOnceRef.current) {
                    setError('Failed to fetch nodes');
                } else {
                    toast.error('Failed to fetch nodes');
                }
            } finally {
                if (!isDisposed && showLoading) {
                    setLoading(false);
                }
            }
        };

        // Skip the loading spinner on the very first fetch if we already have cached
        // nodes to show instantly; the request still runs to refresh them in the background.
        void fetchNodes(initialCachedNodes === null);

        // Paused while the tab is hidden; see `startVisibleInterval`. It stays
        // at fifteen seconds with the stream below: it is also what refreshes
        // the gauges and the CPU trend, which no event announces.
        const stopPolling = startVisibleInterval(() => {
            void fetchNodes(false);
        }, 15_000);

        // An agent signing in, coming online or going is pushed rather than
        // waited for, so a card changes within a second instead of a poll.
        const stopEvents = watchNodeEvents({
            onChange: () => {
                void fetchNodes(false);
            },
        });

        return () => {
            isDisposed = true;
            stopPolling();
            stopEvents();
        };
    }, []);

    /*
     * Whether the session dock is on screen — one flag, for one panel.
     *
     * It was three, one per panel, and two of them true at once meant two
     * full-screen overlays stacked with the last-rendered one winning. Opening a
     * file browser while a shell was open therefore focused a tab nobody could
     * see. Closing it still ends nothing: the dock never unmounts.
     */
    const [dockOpen, setDockOpen] = useState(false);

    /*
     * Every live session, for all three protocols, in one list.
     *
     * The page owns it rather than any panel: a session outlives the panel that
     * shows it — closing the panel must not end a shell — so the thing that owns
     * it has to outlive the panel too. `lib/sessions.ts` holds the rules.
     */
    const sessions = useSessions();

    // Add Node dialog
    const [addNodeOpen, setAddNodeOpen] = useState(false);

    // Node ID dialog
    const [viewNodeIdDialogOpen, setViewNodeIdDialogOpen] = useState(false);
    const [nodeToViewId, setNodeToViewId] = useState<TunnelNode | null>(null);
    const [nodeIdCopied, setNodeIdCopied] = useState(false);
    const [renameDialogOpen, setRenameDialogOpen] = useState(false);
    const [nodeToRename, setNodeToRename] = useState<TunnelNode | null>(null);
    const [renameValue, setRenameValue] = useState('');
    const [renameSaving, setRenameSaving] = useState(false);
    const [renameError, setRenameError] = useState<string | null>(null);
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [nodeToDelete, setNodeToDelete] = useState<TunnelNode | null>(null);
    const [deleteSaving, setDeleteSaving] = useState(false);
    const [deleteError, setDeleteError] = useState<string | null>(null);
    const [enableSshDialogOpen, setEnableSshDialogOpen] = useState(false);
    const [enableSshMode, setEnableSshMode] = useState<'create' | 'update'>('create');
    const [enableSshLoadingDetails, setEnableSshLoadingDetails] = useState(false);
    const [nodeToEnableSsh, setNodeToEnableSsh] = useState<TunnelNode | null>(null);
    const [enableSshServiceId, setEnableSshServiceId] = useState<string | null>(null);
    const [enableSshName, setEnableSshName] = useState('');
    const [enableSshHost, setEnableSshHost] = useState('0.0.0.0');
    const [enableSshPort, setEnableSshPort] = useState('22');
    const [enableSshUsername, setEnableSshUsername] = useState('');
    const [enableSshPassword, setEnableSshPassword] = useState('');
    // PHSS-SEC-004: which accounts this service may be signed in as. Root is
    // refused by default for a new service; an existing one shows what it has.
    const [enableSshAllowedUsers, setEnableSshAllowedUsers] = useState('');
    const [enableSshDenyRoot, setEnableSshDenyRoot] = useState(true);
    const [enableSshSubmitting, setEnableSshSubmitting] = useState(false);
    const [enableSshError, setEnableSshError] = useState<string | null>(null);
    // RDP dialog state. There are no credential fields: CredSSP runs in the
    // browser's own RDP client, so the username and password are entered when
    // the screen is opened and never stored on the service.
    const [enableRdpDialogOpen, setEnableRdpDialogOpen] = useState(false);
    const [enableRdpMode, setEnableRdpMode] = useState<'create' | 'update'>('create');
    const [enableRdpLoadingDetails, setEnableRdpLoadingDetails] = useState(false);
    const [nodeToEnableRdp, setNodeToEnableRdp] = useState<TunnelNode | null>(null);
    const [enableRdpServiceId, setEnableRdpServiceId] = useState<string | null>(null);
    const [enableRdpName, setEnableRdpName] = useState('');
    const [enableRdpHost, setEnableRdpHost] = useState('0.0.0.0');
    const [enableRdpPort, setEnableRdpPort] = useState('3389');
    const [enableRdpSubmitting, setEnableRdpSubmitting] = useState(false);
    const [enableRdpError, setEnableRdpError] = useState<string | null>(null);
    const [disableRdpDialogOpen, setDisableRdpDialogOpen] = useState(false);
    const [nodeToDisableRdp, setNodeToDisableRdp] = useState<TunnelNode | null>(null);
    const [serviceIdToDisableRdp, setServiceIdToDisableRdp] = useState<string | null>(null);
    const [disableRdpSubmitting, setDisableRdpSubmitting] = useState(false);
    const [disableRdpError, setDisableRdpError] = useState<string | null>(null);

    const [disableSshDialogOpen, setDisableSshDialogOpen] = useState(false);
    const [nodeToDisableSsh, setNodeToDisableSsh] = useState<TunnelNode | null>(null);
    const [serviceIdToDisableSsh, setServiceIdToDisableSsh] = useState<string | null>(null);
    const [disableSshSubmitting, setDisableSshSubmitting] = useState(false);
    const [disableSshError, setDisableSshError] = useState<string | null>(null);
    const [enableSftpDialogOpen, setEnableSftpDialogOpen] = useState(false);
    const [enableSftpMode, setEnableSftpMode] = useState<'create' | 'update'>('create');
    const [enableSftpLoadingDetails, setEnableSftpLoadingDetails] = useState(false);
    const [nodeToEnableSftp, setNodeToEnableSftp] = useState<TunnelNode | null>(null);
    const [enableSftpServiceId, setEnableSftpServiceId] = useState<string | null>(null);
    const [enableSftpName, setEnableSftpName] = useState('');
    const [enableSftpHost, setEnableSftpHost] = useState('0.0.0.0');
    const [enableSftpPort, setEnableSftpPort] = useState('22');
    const [enableSftpUsername, setEnableSftpUsername] = useState('');
    const [enableSftpPassword, setEnableSftpPassword] = useState('');
    // PHSS-SEC-004: which accounts this service may be signed in as. Root is
    // refused by default for a new service; an existing one shows what it has.
    const [enableSftpAllowedUsers, setEnableSftpAllowedUsers] = useState('');
    const [enableSftpDenyRoot, setEnableSftpDenyRoot] = useState(true);
    const [enableSftpSubmitting, setEnableSftpSubmitting] = useState(false);
    const [enableSftpError, setEnableSftpError] = useState<string | null>(null);
    const [disableSftpDialogOpen, setDisableSftpDialogOpen] = useState(false);
    const [nodeToDisableSftp, setNodeToDisableSftp] = useState<TunnelNode | null>(null);
    const [serviceIdToDisableSftp, setServiceIdToDisableSftp] = useState<string | null>(null);
    const [disableSftpSubmitting, setDisableSftpSubmitting] = useState(false);
    const [disableSftpError, setDisableSftpError] = useState<string | null>(null);
    const [enableHttpProxyDialogOpen, setEnableHttpProxyDialogOpen] = useState(false);
    const [enableHttpProxyMode, setEnableHttpProxyMode] = useState<'create' | 'update'>('create');
    const [enableHttpProxyLoadingDetails, setEnableHttpProxyLoadingDetails] = useState(false);
    const [nodeToEnableHttpProxy, setNodeToEnableHttpProxy] = useState<TunnelNode | null>(null);
    const [enableHttpProxyServiceId, setEnableHttpProxyServiceId] = useState<string | null>(null);
    const [enableHttpProxyName, setEnableHttpProxyName] = useState('');
    const [enableHttpProxyHost, setEnableHttpProxyHost] = useState('0.0.0.0');
    const [enableHttpProxyPort, setEnableHttpProxyPort] = useState('8080');
    const [enableHttpProxyUsername, setEnableHttpProxyUsername] = useState('');
    const [enableHttpProxyPassword, setEnableHttpProxyPassword] = useState('');
    const [enableHttpProxyScheme, setEnableHttpProxyScheme] = useState<'http' | 'https'>('http');
    const [enableHttpProxySubmitting, setEnableHttpProxySubmitting] = useState(false);
    const [enableHttpProxyError, setEnableHttpProxyError] = useState<string | null>(null);
    const [disableHttpProxyDialogOpen, setDisableHttpProxyDialogOpen] = useState(false);
    const [nodeToDisableHttpProxy, setNodeToDisableHttpProxy] = useState<TunnelNode | null>(null);
    const [serviceIdToDisableHttpProxy, setServiceIdToDisableHttpProxy] = useState<string | null>(null);
    const [disableHttpProxySubmitting, setDisableHttpProxySubmitting] = useState(false);
    const [disableHttpProxyError, setDisableHttpProxyError] = useState<string | null>(null);

    const { config } = useRuntimeConfig();
    const currentUserId = useCurrentUserId();
    const currentRole = useCurrentRole();

    /*
     * The client's copy of `nodeManageScope`: the node's owner, and whoever
     * reaches the whole workspace.
     *
     * Deliberately **not** `!isShared`. An organisation admin looking at a
     * colleague's machine sees the "Shared" badge and may still rename, delete
     * and reconfigure it — the badge answers "whose is this", this answers "may
     * I change it", and conflating them would strip an admin of controls the
     * server would have honoured.
     *
     * Nothing here is a security boundary; the routes and `may_configure` are.
     * This exists so the buttons agree with them, because a control that fails
     * on click teaches somebody the product is broken rather than that the node
     * is not theirs.
     */
    /*
     * The server's answer first, the owner check only as a fallback.
     *
     * `can_manage` is `nodeManageScope` evaluated against this session, which is
     * the same predicate every write route applies — so the card stops offering
     * a rename that would answer 403. The fallback is for a node restored from a
     * cache written before the field existed.
     */
    const canManageNode = useCallback((node: TunnelNode) => (
        node.can_manage ?? (
            !node.owner_id || node.owner_id === currentUserId || can(currentRole, 'nodes:manage:all')
        )
    ), [currentUserId, currentRole]);

    /*
     * The seed of another workspace is not shown at all, rather than shown and
     * then corrected. A machine belonging to a team you have just left is the
     * one thing that must not flash up under the team you have just joined.
     */
    const visibleNodes = seedIsForeign ? EMPTY_NODES : nodes;

    /*
     * Whether the fleet contains anything the caller does not own. Computed
     * before the filter runs, so choosing "Shared with me" and finding nothing
     * does not make the control that got you there disappear.
     */
    const hasSharedNodes = visibleNodes.some(
        (node) => node.owner_id && node.owner_id !== currentUserId,
    );

    const normalizedQuery = searchQuery.trim().toLowerCase();
    const filteredNodes = visibleNodes
        .filter(node => !!node.stats)
        .filter((node) => {
            /*
             * "Not mine" rather than "shared with me", and the difference is
             * worth being honest about: this list already only holds nodes the
             * session may reach, but *why* it may reach one — a share, or an
             * admin role over the whole workspace — is a distinction the client
             * is not told and should not guess. An administrator filtering to
             * `shared` therefore sees every colleague's machine, which is the
             * true answer to "what is here that is not mine".
             *
             * A node whose owner is unknown (an older cached entry, a deleted
             * account) counts as mine, so a cache from a previous version does
             * not make somebody's own fleet vanish behind a filter.
             */
            if (ownership !== 'all') {
                const isMine = !node.owner_id || node.owner_id === currentUserId;
                if ((ownership === 'mine') !== isMine) return false;
            }

            if (!normalizedQuery) return true;

            const name = (node.name ?? '').toLowerCase();
            const hostName = (node.stats.host_name ?? '').toLowerCase();
            const ip = (node.ip ?? '').toLowerCase();
            const osInfo = (node.stats.host_os_info ?? '').toLowerCase();

            return (
                name.includes(normalizedQuery) ||
                hostName.includes(normalizedQuery) ||
                ip.includes(normalizedQuery) ||
                osInfo.includes(normalizedQuery)
            );
        })
        .sort((a, b) => {
            // Sort online nodes first
            if (a.is_online === b.is_online) return 0;
            return a.is_online ? -1 : 1;
        });

    const nodesPageCount = Math.max(1, Math.ceil(filteredNodes.length / NODES_PER_PAGE));
    const clampedNodesPage = Math.min(nodesPage, nodesPageCount);
    const pagedNodes = filteredNodes.slice((clampedNodesPage - 1) * NODES_PER_PAGE, clampedNodesPage * NODES_PER_PAGE);

    const renderNodesPager = (page: number, pageCount: number, onPageChange: (page: number) => void) => {
        if (pageCount <= 1) {
            return null;
        }

        return (
            <Pagination className="justify-end">
                <PaginationContent>
                    <PaginationItem>
                        <PaginationPrevious
                            href="#"
                            aria-disabled={page === 1}
                            className={page === 1 ? 'pointer-events-none opacity-50' : undefined}
                            onClick={(e) => {
                                e.preventDefault();
                                if (page > 1) onPageChange(page - 1);
                            }}
                        />
                    </PaginationItem>
                    {getPaginationRange(page, pageCount).map((entry, index) => (
                        entry === 'ellipsis' ? (
                            <PaginationItem key={`ellipsis-${index}`}>
                                <PaginationEllipsis />
                            </PaginationItem>
                        ) : (
                            <PaginationItem key={entry}>
                                <PaginationLink
                                    href="#"
                                    isActive={entry === page}
                                    onClick={(e) => {
                                        e.preventDefault();
                                        onPageChange(entry);
                                    }}
                                >
                                    {entry}
                                </PaginationLink>
                            </PaginationItem>
                        )
                    ))}
                    <PaginationItem>
                        <PaginationNext
                            href="#"
                            aria-disabled={page === pageCount}
                            className={page === pageCount ? 'pointer-events-none opacity-50' : undefined}
                            onClick={(e) => {
                                e.preventDefault();
                                if (page < pageCount) onPageChange(page + 1);
                            }}
                        />
                    </PaginationItem>
                </PaginationContent>
            </Pagination>
        );
    };

    /**
    * Wraps a card action that needs a live agent.
    *
    * Terminals, file browsers, screens and service changes all run over a
    * WebSocket to the machine itself, and a demo fleet is a fixture with
    * nothing on the other end. The token endpoint refuses these too, but a
    * refusal reaching the user as a panel that opens and then fails is a worse
    * demo than a button that says why it did nothing.
    */
    const guardLive = <A extends unknown[]>(action: (...args: A) => void) => (...args: A) => {
        if (isDemo) {
            toast.info('Not available in the demo', { description: DEMO_LIVE_ACTION_MESSAGE });
            return;
        }

        action(...args);
    };

    const handleCreateTunnel = (node: TunnelNode, serviceId: string, serviceName?: string | null) => {
        // `open` focuses an existing session rather than rebuilding it, so
        // clicking SSH on a node that already has a shell brings that shell
        // back instead of replacing it.
        sessions.open({
            kind: 'ssh',
            nodeId: node.id,
            serverId: node.server_id,
            serviceId,
            nodeName: node.name,
            serviceName: serviceName ?? null,
        });
        setDockOpen(true);
    };

    const handleRefreshStats = async (node: TunnelNode) => {
        const params = new URLSearchParams({
            refresh: '1',
            id: node.id,
        });

        try {
            const response = await fetch(`/api/nodes?${params.toString()}`);
            if (!response.ok) {
                throw new Error(`Refresh failed: ${response.statusText}`);
            }

            const refreshedNodes = await response.json() as TunnelNode[];
            if (!Array.isArray(refreshedNodes) || refreshedNodes.length === 0) {
                return;
            }

            const refreshedNode = refreshedNodes[0];
            setNodes((prev) => prev.map((entry) => (entry.id === refreshedNode.id ? refreshedNode : entry)));
            sessions.renameNode(refreshedNode.id, refreshedNode.name);
        } catch (err) {
            console.warn('[client][refresh-stats] failed', err);
        }
    };

    const handleOpenFiles = (node: TunnelNode, serviceId: string, serviceName?: string | null) => {
        sessions.open({
            kind: 'sftp',
            nodeId: node.id,
            serverId: node.server_id,
            serviceId,
            nodeName: node.name,
            serviceName: serviceName ?? null,
        });
        setDockOpen(true);
    };

    const openScreen = async (node: TunnelNode, serviceId: string, serviceName?: string | null) => {
        const id = sessionId('rdp', node.id, serviceId);
        const existing = sessions.sessions.find((session) => session.id === id);

        // Already open: focus it and stop. Looking the destination up again
        // would be a request for something that cannot have changed, and the
        // session already carries it.
        if (existing) {
            sessions.focus(id);
            setDockOpen(true);
            return;
        }

        // Only for the CredSSP service principal — the agent dials the host in
        // its own settings regardless, so a failed lookup is not fatal.
        const services = await fetchServicesOrEmpty(node.id, 'rdp');
        const detail = services.find((service) => service.id === serviceId) ?? null;

        sessions.open({
            kind: 'rdp',
            nodeId: node.id,
            serverId: node.server_id,
            serviceId,
            nodeName: node.name,
            serviceName: serviceName ?? null,
            // Only when the service record came back in full. A grantee is not
            // told the host and port, so this label is simply absent for them
            // rather than reading "undefined:undefined" — the agent dials the
            // address in its own settings either way, which is why this was
            // already allowed to be missing.
            destination: detail?.host ? `${detail.host}:${detail.port ?? ''}` : undefined,
        });
        setDockOpen(true);
    };




    const handleViewNodeId = (node: TunnelNode) => {
        setNodeToViewId(node);
        setNodeIdCopied(false);
        setViewNodeIdDialogOpen(true);
    };

    const closeViewNodeIdDialog = () => {
        setViewNodeIdDialogOpen(false);
        setNodeToViewId(null);
        setNodeIdCopied(false);
    };

    const copyNodeIdToClipboard = async () => {
        if (!nodeToViewId) {
            return;
        }

        try {
            await navigator.clipboard.writeText(nodeToViewId.id);
            setNodeIdCopied(true);
        } catch (_err) {
            setNodeIdCopied(false);
        }
    };

    const applyNodeNameUpdate = (nodeId: string, nextName: string) => {
        const updateName = (entry: TunnelNode) => (entry.id === nodeId ? { ...entry, name: nextName } : entry);

        setNodes((prev) => prev.map(updateName));
        // Tabs are labelled from the session, so a rename has to reach them or
        // it looks like it only half worked.
        sessions.renameNode(nodeId, nextName);
    };

    const handleRenameNode = (node: TunnelNode) => {
        setNodeToRename(node);
        setRenameValue(node.name);
        setRenameError(null);
        setRenameDialogOpen(true);
    };

    const closeRenameDialog = () => {
        setRenameDialogOpen(false);
        setRenameSaving(false);
        setRenameError(null);
        setNodeToRename(null);
        setRenameValue('');
    };

    const submitRenameNode = async () => {
        if (!nodeToRename) return;

        const nextName = renameValue.trim();
        if (!nextName) {
            setRenameError('Node name is required');
            return;
        }

        if (nextName === nodeToRename.name) {
            closeRenameDialog();
            return;
        }

        try {
            setRenameSaving(true);
            setRenameError(null);

            const response = await fetch('/api/nodes', {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    id: nodeToRename.id,
                    name: nextName,
                }),
            });

            if (!response.ok) {
                const payload = await response.json().catch(() => ({ error: 'Failed to rename node' }));
                throw new Error(payload.error ?? 'Failed to rename node');
            }

            const updatedNode = await response.json() as { id: string; name: string };
            applyNodeNameUpdate(updatedNode.id, updatedNode.name);
            closeRenameDialog();
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to rename node';
            setRenameError(message);
        } finally {
            setRenameSaving(false);
        }
    };

    const handleAddNode = () => {
        setAddNodeOpen(true);
    };

    const removeNodeFromState = (nodeId: string) => {
        setNodes((prev) => prev.filter((entry) => entry.id !== nodeId));
        // Closed rather than disconnected: a deleted node cannot be reconnected
        // to, so a tab offering the button would offer something that can only
        // fail.
        sessions.closeNode(nodeId);
    };

    const handleDeleteNode = (node: TunnelNode) => {
        setNodeToDelete(node);
        setDeleteError(null);
        setDeleteDialogOpen(true);
    };

    /*
     * What `/api/nodes/services` answers, and it answers two shapes.
     *
     * `id`, `name` and `kind` always arrive. Everything below them is withheld
     * from somebody who may *use* this node but not configure it — a grantee —
     * because the full record carries service passwords in the clear
     * (`phirepass-rs/PLAN.md` P01). They are optional here rather than assumed,
     * so a caller that needs one has to say what it does without it; the edit
     * dialogs already did, and the RDP label did not.
     */
    type ServiceDetail = {
        id: string;
        name: string | null;
        kind: string;
        host?: string;
        port?: number;
        username?: string | null;
        password?: string | null;
        scheme?: 'http' | 'https' | null;
        login?: unknown;
    };

    /**
     * A node's services of one kind, as the picker and the edit dialogs read them.
     *
     * **Throws rather than answering `[]`.** It used to swallow every failure
     * into an empty list, which meant the one answer the route gives most often
     * to a node that is no longer reachable — a correct 404, for a revoked
     * share, an expired one, or a row left over from another workspace — arrived
     * at the dialog as "there are none configured". An empty dialog with no
     * explanation was the visible half of three separate bugs.
     */
    const fetchServicesForKind = async (nodeId: string, kind: 'ssh' | 'sftp' | 'http' | 'rdp'): Promise<ServiceDetail[]> => {
        const res = await fetch(`/api/nodes/services?id=${encodeURIComponent(nodeId)}&kind=${kind}`, {
            credentials: 'include',
        });

        if (res.status === 404) {
            // The route answers 404 rather than 403 for a node this session may
            // not reach, and says so here in the words that are actually true
            // from the outside: it was there, and now it is not yours.
            throw new Error('This node is no longer available to you. Refresh the list.');
        }

        if (!res.ok) {
            throw new Error(`Could not load this node\u2019s services (${res.status}).`);
        }

        const data = await res.json() as { services?: ServiceDetail[] };
        return data.services ?? [];
    };

    /** The same lookup where a failure is not worth interrupting for — the edit dialogs. */
    const fetchServicesOrEmpty = async (
        nodeId: string,
        kind: 'ssh' | 'sftp' | 'http' | 'rdp',
    ): Promise<ServiceDetail[]> => {
        try {
            return await fetchServicesForKind(nodeId, kind);
        } catch (e) {
            console.warn('[client][services] lookup failed', e);
            return [];
        }
    };

    const openEditSshDialog = async (node: TunnelNode, serviceId: string) => {
        setNodeToEnableSsh(node);
        setEnableSshMode('update');
        setEnableSshServiceId(serviceId);
        setEnableSshError(null);
        setEnableSshLoadingDetails(true);
        setEnableSshDialogOpen(true);

        const services = await fetchServicesOrEmpty(node.id, 'ssh');
        const detail = services.find((s) => s.id === serviceId) ?? null;
        setEnableSshName(detail?.name ?? '');
        setEnableSshHost(detail?.host || '0.0.0.0');
        setEnableSshPort(detail?.port ? String(detail.port) : '22');
        setEnableSshUsername(detail?.username ?? '');
        setEnableSshPassword(detail?.password ?? '');
        const loginSsh = readLoginPolicy(detail?.login);
        setEnableSshAllowedUsers(formatAccounts(loginSsh?.allowed_users ?? []));
        setEnableSshDenyRoot(loginSsh?.deny_root ?? false);
        setEnableSshLoadingDetails(false);
    };

    const openEditSftpDialog = async (node: TunnelNode, serviceId: string) => {
        setNodeToEnableSftp(node);
        setEnableSftpMode('update');
        setEnableSftpServiceId(serviceId);
        setEnableSftpError(null);
        setEnableSftpLoadingDetails(true);
        setEnableSftpDialogOpen(true);

        const services = await fetchServicesOrEmpty(node.id, 'sftp');
        const detail = services.find((s) => s.id === serviceId) ?? null;
        setEnableSftpName(detail?.name ?? '');
        setEnableSftpHost(detail?.host || '0.0.0.0');
        setEnableSftpPort(detail?.port ? String(detail.port) : '22');
        setEnableSftpUsername(detail?.username ?? '');
        setEnableSftpPassword(detail?.password ?? '');
        const loginSftp = readLoginPolicy(detail?.login);
        setEnableSftpAllowedUsers(formatAccounts(loginSftp?.allowed_users ?? []));
        setEnableSftpDenyRoot(loginSftp?.deny_root ?? false);
        setEnableSftpLoadingDetails(false);
    };

    const openEditHttpProxyDialog = async (node: TunnelNode, serviceId: string) => {
        setNodeToEnableHttpProxy(node);
        setEnableHttpProxyMode('update');
        setEnableHttpProxyServiceId(serviceId);
        setEnableHttpProxyError(null);
        setEnableHttpProxyLoadingDetails(true);
        setEnableHttpProxyDialogOpen(true);

        const services = await fetchServicesOrEmpty(node.id, 'http');
        const detail = services.find((s) => s.id === serviceId) ?? null;
        setEnableHttpProxyName(detail?.name ?? '');
        setEnableHttpProxyHost(detail?.host || '0.0.0.0');
        setEnableHttpProxyPort(detail?.port ? String(detail.port) : '8080');
        setEnableHttpProxyUsername(detail?.username ?? '');
        setEnableHttpProxyPassword(detail?.password ?? '');
        setEnableHttpProxyScheme(detail?.scheme ?? 'http');
        setEnableHttpProxyLoadingDetails(false);
    };

    const openEnableSshDialog = (node: TunnelNode, mode: 'create' | 'update' = 'create') => {
        setNodeToEnableSsh(node);
        setEnableSshMode(mode);
        setEnableSshServiceId(null);
        setEnableSshName('');
        setEnableSshHost('0.0.0.0');
        setEnableSshPort('22');
        setEnableSshUsername('');
        setEnableSshPassword('');
        setEnableSshAllowedUsers('');
        setEnableSshDenyRoot(true);
        setEnableSshError(null);
        setEnableSshDialogOpen(true);
    };

    const openDisableSshDialog = (node: TunnelNode, serviceId: string) => {
        setNodeToDisableSsh(node);
        setServiceIdToDisableSsh(serviceId);
        setDisableSshError(null);
        setDisableSshDialogOpen(true);
    };

    const closeEnableSshDialog = () => {
        setEnableSshDialogOpen(false);
        setNodeToEnableSsh(null);
        setEnableSshServiceId(null);
    };

    const closeDisableSshDialog = () => {
        setDisableSshDialogOpen(false);
        setNodeToDisableSsh(null);
        setServiceIdToDisableSsh(null);
    };

    const openEditRdpDialog = async (node: TunnelNode, serviceId: string) => {
        setNodeToEnableRdp(node);
        setEnableRdpMode('update');
        setEnableRdpServiceId(serviceId);
        setEnableRdpError(null);
        setEnableRdpLoadingDetails(true);
        setEnableRdpDialogOpen(true);

        const services = await fetchServicesOrEmpty(node.id, 'rdp');
        const detail = services.find((s) => s.id === serviceId) ?? null;
        setEnableRdpName(detail?.name ?? '');
        setEnableRdpHost(detail?.host || '0.0.0.0');
        setEnableRdpPort(detail?.port ? String(detail.port) : '3389');
        setEnableRdpLoadingDetails(false);
    };

    const openEnableRdpDialog = (node: TunnelNode, mode: 'create' | 'update' = 'create') => {
        setNodeToEnableRdp(node);
        setEnableRdpMode(mode);
        setEnableRdpServiceId(null);
        setEnableRdpName('');
        setEnableRdpHost('0.0.0.0');
        setEnableRdpPort('3389');
        setEnableRdpError(null);
        setEnableRdpDialogOpen(true);
    };

    const openDisableRdpDialog = (node: TunnelNode, serviceId: string) => {
        setNodeToDisableRdp(node);
        setServiceIdToDisableRdp(serviceId);
        setDisableRdpError(null);
        setDisableRdpDialogOpen(true);
    };

    const closeEnableRdpDialog = () => {
        setEnableRdpDialogOpen(false);
        setNodeToEnableRdp(null);
        setEnableRdpServiceId(null);
    };

    const closeDisableRdpDialog = () => {
        setDisableRdpDialogOpen(false);
        setNodeToDisableRdp(null);
        setServiceIdToDisableRdp(null);
    };

    const submitEnableRdp = async () => {
        if (!nodeToEnableRdp) return;

        setEnableRdpSubmitting(true);
        setEnableRdpError(null);

        const isUpdate = enableRdpMode === 'update';

        try {
            await saveService(
                buildWsEndpoint(),
                nodeToEnableRdp,
                {
                    kind: 'rdp',
                    name: enableRdpName.trim() || null,
                    host: enableRdpHost,
                    port: parseInt(enableRdpPort, 10) || 3389,
                },
                isUpdate ? enableRdpServiceId : null,
            );

            updateServiceInNode(nodeToEnableRdp.id, 'RDP', isUpdate ? 0 : 1);
            toast.success(isUpdate ? 'RDP service updated' : 'RDP service created');
            closeEnableRdpDialog();
        } catch (err) {
            setEnableRdpError(err instanceof Error ? err.message : 'Failed to enable RDP.');
        } finally {
            setEnableRdpSubmitting(false);
        }
    };

    const submitDisableRdp = async () => {
        if (!nodeToDisableRdp || !serviceIdToDisableRdp) return;

        setDisableRdpSubmitting(true);
        setDisableRdpError(null);

        try {
            await removeService(buildWsEndpoint(), nodeToDisableRdp, serviceIdToDisableRdp, 'rdp');

            updateServiceInNode(nodeToDisableRdp.id, 'RDP', -1);
            toast.success('RDP service deleted');
            closeDisableRdpDialog();
        } catch (err) {
            setDisableRdpError(err instanceof Error ? err.message : 'Failed to delete RDP.');
        } finally {
            setDisableRdpSubmitting(false);
        }
    };

    const openEnableSftpDialog = (node: TunnelNode, mode: 'create' | 'update' = 'create') => {
        setNodeToEnableSftp(node);
        setEnableSftpMode(mode);
        setEnableSftpServiceId(null);
        setEnableSftpName('');
        setEnableSftpHost('0.0.0.0');
        setEnableSftpPort('22');
        setEnableSftpUsername('');
        setEnableSftpPassword('');
        setEnableSftpAllowedUsers('');
        setEnableSftpDenyRoot(true);
        setEnableSftpError(null);
        setEnableSftpDialogOpen(true);
    };

    const openDisableSftpDialog = (node: TunnelNode, serviceId: string) => {
        setNodeToDisableSftp(node);
        setServiceIdToDisableSftp(serviceId);
        setDisableSftpError(null);
        setDisableSftpDialogOpen(true);
    };

    const closeEnableSftpDialog = () => {
        setEnableSftpDialogOpen(false);
        setNodeToEnableSftp(null);
        setEnableSftpServiceId(null);
    };

    const closeDisableSftpDialog = () => {
        setDisableSftpDialogOpen(false);
        setNodeToDisableSftp(null);
        setServiceIdToDisableSftp(null);
    };

    const openEnableHttpProxyDialog = (node: TunnelNode, mode: 'create' | 'update' = 'create') => {
        setNodeToEnableHttpProxy(node);
        setEnableHttpProxyMode(mode);
        setEnableHttpProxyServiceId(null);
        setEnableHttpProxyName('');
        setEnableHttpProxyHost('0.0.0.0');
        setEnableHttpProxyPort('8080');
        setEnableHttpProxyUsername('');
        setEnableHttpProxyPassword('');
        setEnableHttpProxyScheme('http');
        setEnableHttpProxyError(null);
        setEnableHttpProxyDialogOpen(true);
    };

    const openDisableHttpProxyDialog = (node: TunnelNode, serviceId: string) => {
        setNodeToDisableHttpProxy(node);
        setServiceIdToDisableHttpProxy(serviceId);
        setDisableHttpProxyError(null);
        setDisableHttpProxyDialogOpen(true);
    };

    const closeEnableHttpProxyDialog = () => {
        setEnableHttpProxyDialogOpen(false);
        setNodeToEnableHttpProxy(null);
        setEnableHttpProxyServiceId(null);
    };

    const closeDisableHttpProxyDialog = () => {
        setDisableHttpProxyDialogOpen(false);
        setNodeToDisableHttpProxy(null);
        setServiceIdToDisableHttpProxy(null);
    };

    const buildWsEndpoint = (): string => {
        const explicitUrl = config.NEXT_PUBLIC_WS_URL?.trim();
        if (explicitUrl) {
            return `${explicitUrl.replace(/\/$/, '')}/api/web/ws`;
        }
        const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
        const protocol = isHttps ? 'wss:' : 'ws:';
        const host = config.NEXT_PUBLIC_SERVER_HOST || (typeof window !== 'undefined' ? window.location.hostname : 'localhost');
        const port = config.NEXT_PUBLIC_SERVER_PORT || (isHttps ? '443' : '8080');
        return `${protocol}//${host}:${port}/api/web/ws`;
    };

    const normalizeServiceKind = (service: string) => service.trim().toUpperCase().replace(/[\s_-]+/g, '');

    /*
     * Moves a card's count for one kind by `delta` as soon as the agent has
     * answered, so the number changes with the toast instead of on the next
     * poll. A count, not a flag: this used to set the kind to 1 on any add and
     * drop it on any delete, so a second SSH service left the card at 1 and
     * deleting one of three cleared all three until the poll put them back.
     * Saving an edit passes 0 — it neither adds nor removes a service.
     */
    const adjustServiceCount = (
        services: TunnelNode['services'],
        kind: string,
        delta: number
    ) => {
        if (delta === 0) {
            return services;
        }

        // The list keys services as the agent spelled the kind ("ssh",
        // "HTTP"); write back under the key already there so the card's
        // normalising lookup never sees two entries for one kind.
        const existingKey = Object.keys(services).find((service) => normalizeServiceKind(service) === kind);
        const key = existingKey ?? kind;
        const next = (existingKey ? services[existingKey] : 0) + delta;

        if (next <= 0) {
            if (!existingKey) {
                return services;
            }
            const { [existingKey]: _removed, ...rest } = services;
            return rest;
        }

        return { ...services, [key]: next };
    };

    const updateServiceInNode = (nodeId: string, kind: string, delta: number) => {
        const updateNodeServices = (entry: TunnelNode) => (
            entry.id === nodeId
                ? { ...entry, services: adjustServiceCount(entry.services ?? {}, kind, delta) }
                : entry
        );

        setNodes((prev) => prev.map(updateNodeServices));
    };

    const submitEnableSsh = async () => {
        if (!nodeToEnableSsh) return;

        setEnableSshSubmitting(true);
        setEnableSshError(null);

        try {
            const tokenRes = await fetch('/api/auth/websocket-token', {
                credentials: 'same-origin',
                cache: 'no-store',
            });
            if (!tokenRes.ok) {
                throw new Error(tokenRes.status === 401 ? 'Not authenticated.' : 'Failed to load auth token.');
            }
            const tokenPayload = await tokenRes.json() as { token?: string };
            if (!tokenPayload.token) {
                throw new Error('Auth token response was empty.');
            }

            await initChannel();

            const endpoint = buildWsEndpoint();
            const channel = new Channel(endpoint, nodeToEnableSsh.id, nodeToEnableSsh.server_id ?? null);
            const nodeId = nodeToEnableSsh.id;
            const token = tokenPayload.token;
            const name = enableSshName.trim() || null;
            const host = enableSshHost;
            const portNum = parseInt(enableSshPort, 10) || 22;
            const username = enableSshUsername || null;
            const password = enableSshPassword || null;
            const login = { allowedUsers: parseAccounts(enableSshAllowedUsers), denyRoot: enableSshDenyRoot };
            const badAccount = login.allowedUsers.find((u) => !isValidAccount(u));
            if (badAccount) {
                throw new Error(`${badAccount} is not an account name`);
            }
            const isUpdate = enableSshMode === 'update';
            const serviceId = enableSshServiceId;
            const responseType = isUpdate ? 'UpdateServiceResponse' : 'CreateServiceResponse';

            await new Promise<void>((resolve, reject) => {
                let settled = false;
                const settle = (fn: () => void) => {
                    if (!settled) { settled = true; fn(); }
                };

                const timeoutId = setTimeout(() => {
                    channel.disconnect();
                    settle(() => reject(new Error('Connection timed out.')));
                }, 35_000);

                channel.on_connection_error((_event: unknown) => {
                    clearTimeout(timeoutId);
                    channel.disconnect();
                    settle(() => reject(new Error('WebSocket connection error.')));
                });

                channel.on_connection_close((_event: unknown) => {
                    clearTimeout(timeoutId);
                    settle(() => reject(new Error('WebSocket connection closed unexpectedly.')));
                });

                channel.on_connection_open(() => {
                    channel.authenticate(token, nodeId);
                });

                channel.on_protocol_message_type('AuthSuccess', () => {
                    if (isUpdate && serviceId) {
                        updateServiceWithLogin(channel, [nodeId, serviceId, 'ssh', name, host, portNum, username, password, null], login);
                    } else {
                        createServiceWithLogin(channel, [nodeId, 'ssh', name, host, portNum, username, password, null], login);
                    }
                });

                channel.on_protocol_message_type(responseType, (data: { created?: boolean, updated?: boolean, error?: string }) => {
                    clearTimeout(timeoutId);
                    if (data.created || data.updated) {
                        settle(resolve);
                    } else {
                        settle(() => reject(new Error(data.error ?? `Server refused to ${isUpdate ? 'update' : 'enable'} SSH service.`)));
                    }
                    channel.disconnect();
                });

                channel.on_protocol_message_type('Error', (data: { message?: string }) => {
                    clearTimeout(timeoutId);
                    settle(() => reject(new Error(data.message ?? 'Server returned an error.')));
                    channel.disconnect();
                });

                channel.on_protocol_message((frame: { data?: unknown }) => {
                    console.debug('Received protocol message:', frame.data);
                });

                channel.connect();
            });

            updateServiceInNode(nodeId, 'SSH', isUpdate ? 0 : 1);
            toast.success(isUpdate ? 'SSH service updated' : 'SSH service created');
            closeEnableSshDialog();
        } catch (err) {
            setEnableSshError(err instanceof Error ? err.message : 'Failed to enable SSH.');
        } finally {
            setEnableSshSubmitting(false);
        }
    };

    const submitDisableSsh = async () => {
        if (!nodeToDisableSsh || !serviceIdToDisableSsh) return;

        setDisableSshSubmitting(true);
        setDisableSshError(null);

        try {
            const tokenRes = await fetch('/api/auth/websocket-token', {
                credentials: 'same-origin',
                cache: 'no-store',
            });
            if (!tokenRes.ok) {
                throw new Error(tokenRes.status === 401 ? 'Not authenticated.' : 'Failed to load auth token.');
            }
            const tokenPayload = await tokenRes.json() as { token?: string };
            if (!tokenPayload.token) {
                throw new Error('Auth token response was empty.');
            }

            await initChannel();

            const endpoint = buildWsEndpoint();
            const channel = new Channel(endpoint, nodeToDisableSsh.id, nodeToDisableSsh.server_id ?? null);
            const nodeId = nodeToDisableSsh.id;
            const serviceId = serviceIdToDisableSsh;
            const token = tokenPayload.token;

            await new Promise<void>((resolve, reject) => {
                let settled = false;
                const settle = (fn: () => void) => {
                    if (!settled) { settled = true; fn(); }
                };

                const timeoutId = setTimeout(() => {
                    channel.disconnect();
                    settle(() => reject(new Error('Connection timed out.')));
                }, 35_000);

                channel.on_connection_error((_event: unknown) => {
                    clearTimeout(timeoutId);
                    channel.disconnect();
                    settle(() => reject(new Error('WebSocket connection error.')));
                });

                channel.on_connection_close((_event: unknown) => {
                    clearTimeout(timeoutId);
                    settle(() => reject(new Error('WebSocket connection closed unexpectedly.')));
                });

                channel.on_connection_open(() => {
                    channel.authenticate(token, nodeId);
                });

                channel.on_protocol_message_type('AuthSuccess', () => {
                    channel.delete_service(nodeId, serviceId, null);
                });

                channel.on_protocol_message_type('DeleteServiceResponse', (data: { deleted?: boolean, error?: string }) => {
                    clearTimeout(timeoutId);
                    if (data.deleted === true) {
                        settle(resolve);
                    } else {
                        settle(() => reject(new Error(data.error ?? 'Server refused to delete SSH service.')));
                    }
                    channel.disconnect();
                });

                channel.on_protocol_message_type('Error', (data: { message?: string }) => {
                    clearTimeout(timeoutId);
                    settle(() => reject(new Error(data.message ?? 'Server returned an error.')));
                    channel.disconnect();
                });

                channel.on_protocol_message((frame: { data?: unknown }) => {
                    console.debug('Received protocol message:', frame.data);
                });

                channel.connect();
            });

            updateServiceInNode(nodeId, 'SSH', -1);
            toast.success('SSH service deleted');
            closeDisableSshDialog();
        } catch (err) {
            setDisableSshError(err instanceof Error ? err.message : 'Failed to delete SSH.');
        } finally {
            setDisableSshSubmitting(false);
        }
    };

    const submitEnableSftp = async () => {
        if (!nodeToEnableSftp) return;

        setEnableSftpSubmitting(true);
        setEnableSftpError(null);

        try {
            const tokenRes = await fetch('/api/auth/websocket-token', {
                credentials: 'same-origin',
                cache: 'no-store',
            });
            if (!tokenRes.ok) {
                throw new Error(tokenRes.status === 401 ? 'Not authenticated.' : 'Failed to load auth token.');
            }
            const tokenPayload = await tokenRes.json() as { token?: string };
            if (!tokenPayload.token) {
                throw new Error('Auth token response was empty.');
            }

            await initChannel();

            const endpoint = buildWsEndpoint();
            const channel = new Channel(endpoint, nodeToEnableSftp.id, nodeToEnableSftp.server_id ?? null);
            const nodeId = nodeToEnableSftp.id;
            const token = tokenPayload.token;
            const name = enableSftpName.trim() || null;
            const host = enableSftpHost;
            const portNum = parseInt(enableSftpPort, 10) || 22;
            const username = enableSftpUsername || null;
            const password = enableSftpPassword || null;
            const login = { allowedUsers: parseAccounts(enableSftpAllowedUsers), denyRoot: enableSftpDenyRoot };
            const badAccount = login.allowedUsers.find((u) => !isValidAccount(u));
            if (badAccount) {
                throw new Error(`${badAccount} is not an account name`);
            }
            const isUpdate = enableSftpMode === 'update';
            const serviceId = enableSftpServiceId;
            const responseType = isUpdate ? 'UpdateServiceResponse' : 'CreateServiceResponse';

            await new Promise<void>((resolve, reject) => {
                let settled = false;
                const settle = (fn: () => void) => {
                    if (!settled) { settled = true; fn(); }
                };

                const timeoutId = setTimeout(() => {
                    channel.disconnect();
                    settle(() => reject(new Error('Connection timed out.')));
                }, 35_000);

                channel.on_connection_error((_event: unknown) => {
                    clearTimeout(timeoutId);
                    channel.disconnect();
                    settle(() => reject(new Error('WebSocket connection error.')));
                });

                channel.on_connection_close((_event: unknown) => {
                    clearTimeout(timeoutId);
                    settle(() => reject(new Error('WebSocket connection closed unexpectedly.')));
                });

                channel.on_connection_open(() => {
                    channel.authenticate(token, nodeId);
                });

                channel.on_protocol_message_type('AuthSuccess', () => {
                    if (isUpdate && serviceId) {
                        updateServiceWithLogin(channel, [nodeId, serviceId, 'sftp', name, host, portNum, username, password, null], login);
                    } else {
                        createServiceWithLogin(channel, [nodeId, 'sftp', name, host, portNum, username, password, null], login);
                    }
                });

                channel.on_protocol_message_type(responseType, (data: { created?: boolean, updated?: boolean, error?: string }) => {
                    clearTimeout(timeoutId);
                    if (data.created || data.updated) {
                        settle(resolve);
                    } else {
                        settle(() => reject(new Error(data.error ?? `Server refused to ${isUpdate ? 'update' : 'enable'} SFTP service.`)));
                    }
                    channel.disconnect();
                });

                channel.on_protocol_message_type('Error', (data: { message?: string }) => {
                    clearTimeout(timeoutId);
                    settle(() => reject(new Error(data.message ?? 'Server returned an error.')));
                    channel.disconnect();
                });

                channel.on_protocol_message((frame: { data?: unknown }) => {
                    console.debug('Received protocol message:', frame.data);
                });

                channel.connect();
            });

            updateServiceInNode(nodeId, 'SFTP', isUpdate ? 0 : 1);
            toast.success(isUpdate ? 'SFTP service updated' : 'SFTP service created');
            closeEnableSftpDialog();
        } catch (err) {
            setEnableSftpError(err instanceof Error ? err.message : 'Failed to enable SFTP.');
        } finally {
            setEnableSftpSubmitting(false);
        }
    };

    const submitDisableSftp = async () => {
        if (!nodeToDisableSftp || !serviceIdToDisableSftp) return;

        setDisableSftpSubmitting(true);
        setDisableSftpError(null);

        try {
            const tokenRes = await fetch('/api/auth/websocket-token', {
                credentials: 'same-origin',
                cache: 'no-store',
            });
            if (!tokenRes.ok) {
                throw new Error(tokenRes.status === 401 ? 'Not authenticated.' : 'Failed to load auth token.');
            }
            const tokenPayload = await tokenRes.json() as { token?: string };
            if (!tokenPayload.token) {
                throw new Error('Auth token response was empty.');
            }

            await initChannel();

            const endpoint = buildWsEndpoint();
            const channel = new Channel(endpoint, nodeToDisableSftp.id, nodeToDisableSftp.server_id ?? null);
            const nodeId = nodeToDisableSftp.id;
            const serviceId = serviceIdToDisableSftp;
            const token = tokenPayload.token;

            await new Promise<void>((resolve, reject) => {
                let settled = false;
                const settle = (fn: () => void) => {
                    if (!settled) { settled = true; fn(); }
                };

                const timeoutId = setTimeout(() => {
                    channel.disconnect();
                    settle(() => reject(new Error('Connection timed out.')));
                }, 35_000);

                channel.on_connection_error((_event: unknown) => {
                    clearTimeout(timeoutId);
                    channel.disconnect();
                    settle(() => reject(new Error('WebSocket connection error.')));
                });

                channel.on_connection_close((_event: unknown) => {
                    clearTimeout(timeoutId);
                    settle(() => reject(new Error('WebSocket connection closed unexpectedly.')));
                });

                channel.on_connection_open(() => {
                    channel.authenticate(token, nodeId);
                });

                channel.on_protocol_message_type('AuthSuccess', () => {
                    channel.delete_service(nodeId, serviceId, null);
                });

                channel.on_protocol_message_type('DeleteServiceResponse', (data: { deleted?: boolean, error?: string }) => {
                    clearTimeout(timeoutId);
                    if (data.deleted === true) {
                        settle(resolve);
                    } else {
                        settle(() => reject(new Error(data.error ?? 'Server refused to delete SFTP service.')));
                    }
                    channel.disconnect();
                });

                channel.on_protocol_message_type('Error', (data: { message?: string }) => {
                    clearTimeout(timeoutId);
                    settle(() => reject(new Error(data.message ?? 'Server returned an error.')));
                    channel.disconnect();
                });

                channel.on_protocol_message((frame: { data?: unknown }) => {
                    console.debug('Received protocol message:', frame.data);
                });

                channel.connect();
            });

            updateServiceInNode(nodeId, 'SFTP', -1);
            toast.success('SFTP service deleted');
            closeDisableSftpDialog();
        } catch (err) {
            setDisableSftpError(err instanceof Error ? err.message : 'Failed to delete SFTP.');
        } finally {
            setDisableSftpSubmitting(false);
        }
    };

    const submitEnableHttpProxy = async () => {
        if (!nodeToEnableHttpProxy) return;

        setEnableHttpProxySubmitting(true);
        setEnableHttpProxyError(null);

        try {
            const tokenRes = await fetch('/api/auth/websocket-token', {
                credentials: 'same-origin',
                cache: 'no-store',
            });
            if (!tokenRes.ok) {
                throw new Error(tokenRes.status === 401 ? 'Not authenticated.' : 'Failed to load auth token.');
            }
            const tokenPayload = await tokenRes.json() as { token?: string };
            if (!tokenPayload.token) {
                throw new Error('Auth token response was empty.');
            }

            await initChannel();

            const endpoint = buildWsEndpoint();
            const channel = new Channel(endpoint, nodeToEnableHttpProxy.id, nodeToEnableHttpProxy.server_id ?? null);
            const nodeId = nodeToEnableHttpProxy.id;
            const token = tokenPayload.token;
            const name = enableHttpProxyName.trim() || null;
            const host = enableHttpProxyHost;
            const portNum = parseInt(enableHttpProxyPort, 10) || 8080;
            const username = enableHttpProxyUsername || null;
            const password = enableHttpProxyPassword || null;
            const isUpdate = enableHttpProxyMode === 'update';
            const serviceId = enableHttpProxyServiceId;
            const responseType = isUpdate ? 'UpdateServiceResponse' : 'CreateServiceResponse';

            await new Promise<void>((resolve, reject) => {
                let settled = false;
                const settle = (fn: () => void) => {
                    if (!settled) { settled = true; fn(); }
                };

                const timeoutId = setTimeout(() => {
                    channel.disconnect();
                    settle(() => reject(new Error('Connection timed out.')));
                }, 35_000);

                channel.on_connection_error((_event: unknown) => {
                    clearTimeout(timeoutId);
                    channel.disconnect();
                    settle(() => reject(new Error('WebSocket connection error.')));
                });

                channel.on_connection_close((_event: unknown) => {
                    clearTimeout(timeoutId);
                    settle(() => reject(new Error('WebSocket connection closed unexpectedly.')));
                });

                channel.on_connection_open(() => {
                    channel.authenticate(token, nodeId);
                });

                channel.on_protocol_message_type('AuthSuccess', () => {
                    if (isUpdate && serviceId) {
                        channel.update_service(nodeId, serviceId, 'http', name, host, portNum, username, password, enableHttpProxyScheme, null);
                    } else {
                        channel.create_service(nodeId, 'http', name, host, portNum, username, password, enableHttpProxyScheme, null);
                    }
                });

                channel.on_protocol_message_type(responseType, (data: { created?: boolean, updated?: boolean, error?: string }) => {
                    clearTimeout(timeoutId);
                    if (data.created || data.updated) {
                        settle(resolve);
                    } else {
                        settle(() => reject(new Error(data.error ?? `Server refused to ${isUpdate ? 'update' : 'enable'} HTTP service.`)));
                    }
                    channel.disconnect();
                });

                channel.on_protocol_message_type('Error', (data: { message?: string }) => {
                    clearTimeout(timeoutId);
                    settle(() => reject(new Error(data.message ?? 'Server returned an error.')));
                    channel.disconnect();
                });

                channel.on_protocol_message((frame: { data?: unknown }) => {
                    console.debug('Received protocol message:', frame.data);
                });

                channel.connect();
            });

            updateServiceInNode(nodeId, 'HTTP', isUpdate ? 0 : 1);
            toast.success(isUpdate ? 'HTTP service updated' : 'HTTP service created');
            closeEnableHttpProxyDialog();
        } catch (err) {
            setEnableHttpProxyError(err instanceof Error ? err.message : 'Failed to enable HTTP.');
        } finally {
            setEnableHttpProxySubmitting(false);
        }
    };

    const submitDisableHttpProxy = async () => {
        if (!nodeToDisableHttpProxy || !serviceIdToDisableHttpProxy) return;

        setDisableHttpProxySubmitting(true);
        setDisableHttpProxyError(null);

        try {
            const tokenRes = await fetch('/api/auth/websocket-token', {
                credentials: 'same-origin',
                cache: 'no-store',
            });
            if (!tokenRes.ok) {
                throw new Error(tokenRes.status === 401 ? 'Not authenticated.' : 'Failed to load auth token.');
            }
            const tokenPayload = await tokenRes.json() as { token?: string };
            if (!tokenPayload.token) {
                throw new Error('Auth token response was empty.');
            }

            await initChannel();

            const endpoint = buildWsEndpoint();
            const channel = new Channel(endpoint, nodeToDisableHttpProxy.id, nodeToDisableHttpProxy.server_id ?? null);
            const nodeId = nodeToDisableHttpProxy.id;
            const serviceId = serviceIdToDisableHttpProxy;
            const token = tokenPayload.token;

            await new Promise<void>((resolve, reject) => {
                let settled = false;
                const settle = (fn: () => void) => {
                    if (!settled) { settled = true; fn(); }
                };

                const timeoutId = setTimeout(() => {
                    channel.disconnect();
                    settle(() => reject(new Error('Connection timed out.')));
                }, 35_000);

                channel.on_connection_error((_event: unknown) => {
                    clearTimeout(timeoutId);
                    channel.disconnect();
                    settle(() => reject(new Error('WebSocket connection error.')));
                });

                channel.on_connection_close((_event: unknown) => {
                    clearTimeout(timeoutId);
                    settle(() => reject(new Error('WebSocket connection closed unexpectedly.')));
                });

                channel.on_connection_open(() => {
                    channel.authenticate(token, nodeId);
                });

                channel.on_protocol_message_type('AuthSuccess', () => {
                    channel.delete_service(nodeId, serviceId, null);
                });

                channel.on_protocol_message_type('DeleteServiceResponse', (data: { deleted?: boolean, error?: string }) => {
                    clearTimeout(timeoutId);
                    if (data.deleted === true) {
                        settle(resolve);
                    } else {
                        settle(() => reject(new Error(data.error ?? 'Server refused to delete HTTP service.')));
                    }
                    channel.disconnect();
                });

                channel.on_protocol_message_type('Error', (data: { message?: string }) => {
                    clearTimeout(timeoutId);
                    settle(() => reject(new Error(data.message ?? 'Server returned an error.')));
                    channel.disconnect();
                });

                channel.on_protocol_message((frame: { data?: unknown }) => {
                    console.debug('Received protocol message:', frame.data);
                });

                channel.connect();
            });

            updateServiceInNode(nodeId, 'HTTP', -1);
            toast.success('HTTP service deleted');
            closeDisableHttpProxyDialog();
        } catch (err) {
            setDisableHttpProxyError(err instanceof Error ? err.message : 'Failed to delete HTTP.');
        } finally {
            setDisableHttpProxySubmitting(false);
        }
    };

    const closeDeleteDialog = () => {
        setDeleteDialogOpen(false);
        setDeleteSaving(false);
        setDeleteError(null);
        setNodeToDelete(null);
    };

    const submitDeleteNode = async () => {
        if (!nodeToDelete) {
            return;
        }

        try {
            setDeleteSaving(true);
            setDeleteError(null);

            const response = await fetch('/api/nodes', {
                method: 'DELETE',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    id: nodeToDelete.id,
                }),
            });

            if (!response.ok) {
                const payload = await response.json().catch(() => ({ error: 'Failed to delete node' }));
                throw new Error(payload.error ?? 'Failed to delete node');
            }

            removeNodeFromState(nodeToDelete.id);
            closeDeleteDialog();
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to delete node';
            setDeleteError(message);
        } finally {
            setDeleteSaving(false);
        }
    };

    return (
        <div className="mx-auto w-full max-w-[1600px] px-4 py-5 md:px-6 space-y-5">
            <PageHeader
                title="Nodes"
                description={fleetSentence(summarizeFleet(visibleNodes))}
                actions={(
                    <Button size="sm" onClick={handleAddNode} className="gap-2" disabled>
                        <Plus className="h-4 w-4" />
                        Add node
                    </Button>
                )}
            />
            <DashboardStats nodes={visibleNodes} />


            {/* Loading State */}
            {loading && (
                <div className="text-center py-12 text-muted-foreground">
                    <p>Loading nodes...</p>
                </div>
            )}

            {/* Error State */}
            {error && (
                <div className="bg-destructive/10 border border-destructive/30 rounded-lg p-4 text-destructive">
                    <p>Error: {error}</p>
                </div>
            )}

            {/* Only show remaining content when not loading; an inline error only
                appears before the first successful load, when there's nothing to show yet */}
            {!loading && !error && (
                <>
                    {/* Monitoring Alerts */}
                    <MonitoringAlerts nodes={visibleNodes} />

                    {/* Actions Bar */}
                    <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
                        <div className="relative flex-1 w-full sm:max-w-md">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                            <input
                                type="text"
                                placeholder="Search nodes..."
                                value={searchQuery}
                                onChange={(e) => { setSearchQuery(e.target.value); setNodesPage(1); }}
                                className="h-9 w-full rounded-full border border-hairline bg-input/80 pl-9 pr-4 text-sm shadow-sunken transition-[box-shadow,border-color] duration-150 ease-mac placeholder:text-muted-foreground focus:border-accent/40 focus:outline-none focus:ring-[3px] focus:ring-ring/45"
                            />
                        </div>

                        {/*
                          * Shown only when there is something to filter. On a
                          * personal workspace every node is yours, and a control
                          * whose every option gives the same list is a control
                          * that teaches somebody it is broken.
                          */}
                        {hasSharedNodes && (
                            <div className="flex items-center gap-0.5 rounded-full border border-hairline bg-input/60 p-0.5 shadow-sunken">
                                {([
                                    { id: 'all', label: 'All' },
                                    { id: 'mine', label: 'Mine' },
                                    { id: 'shared', label: 'Shared with me' },
                                ] as const).map((option) => (
                                    <button
                                        key={option.id}
                                        type="button"
                                        onClick={() => { setOwnership(option.id); setNodesPage(1); }}
                                        aria-pressed={ownership === option.id}
                                        className={cn(
                                            'rounded-full px-3 py-1 text-xs transition-colors duration-150 ease-mac',
                                            ownership === option.id
                                                ? 'bg-white/[0.10] text-foreground'
                                                : 'text-muted-foreground hover:text-foreground',
                                        )}
                                    >
                                        {option.label}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Bulk Actions */}
                    {/* BulkActionsBar removed */}

                    {/*
                      * Above the list, not inside its empty state.
                      *
                      * An account with machines of its own has a list that is
                      * never empty, and the "Shared with me" chip is hidden when
                      * nothing is shared *here* — so an empty-state-only notice
                      * would be unreachable for exactly the person it is for.
                      * It renders nothing when there is nothing to say.
                      */}
                    <SharedElsewhereNotice currentOrgId={orgId} className="mb-4" />

                    {/* Nodes Grid/List */}
                    <div
                        className={cn(
                            viewMode === 'grid'
                                ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-3'
                                : 'flex flex-col gap-3'
                        )}
                    >
                        {pagedNodes.map((node) => (
                            <NodeCard
                                key={node.id}
                                node={node}
                                /*
                                 * The badge `NodeCard` has always been able to
                                 * render and has never been given anything to
                                 * render it from. A card in a mixed list has to
                                 * say whose machine it is, or "delete" and
                                 * "rename" sit under somebody else's box with
                                 * nothing to warn you.
                                 *
                                 * "Shared" is the honest word for both routes to
                                 * getting here — a share, or a role that reaches
                                 * the whole workspace — since which of the two it
                                 * was is not something the client is told.
                                 */
                                isShared={!!node.owner_id && node.owner_id !== currentUserId}
                                sharedBy={node.owner_name ?? undefined}
                                canManage={canManageNode(node)}
                                wsEndpoint={buildWsEndpoint()}
                                actionsDisabled={!nodesFresh}
                                statusPending={!nodesFresh}
                                onCreateTunnel={guardLive(handleCreateTunnel)}
                                onOpenFiles={guardLive(handleOpenFiles)}
                                onRefreshStats={handleRefreshStats}
                                onViewNodeId={handleViewNodeId}
                                onRename={handleRenameNode}
                                onDelete={handleDeleteNode}
                                onOpenScreen={guardLive((target: TunnelNode, serviceId: string, serviceName?: string | null) => void openScreen(target, serviceId, serviceName))}
                                onEnableRdp={guardLive(() => openEnableRdpDialog(node))}
                                onDisableRdp={guardLive((serviceId: string) => openDisableRdpDialog(node, serviceId))}
                                onEditRdp={guardLive((serviceId: string) => void openEditRdpDialog(node, serviceId))}
                                onEnableSsh={guardLive(() => openEnableSshDialog(node))}
                                onDisableSsh={guardLive((serviceId: string) => openDisableSshDialog(node, serviceId))}
                                onEditSsh={guardLive((serviceId: string) => void openEditSshDialog(node, serviceId))}
                                onEnableSftp={guardLive(() => openEnableSftpDialog(node))}
                                onDisableSftp={guardLive((serviceId: string) => openDisableSftpDialog(node, serviceId))}
                                onEditSftp={guardLive((serviceId: string) => void openEditSftpDialog(node, serviceId))}
                                onEnableHttpProxy={guardLive(() => openEnableHttpProxyDialog(node))}
                                onDisableHttpProxy={guardLive((serviceId: string) => openDisableHttpProxyDialog(node, serviceId))}
                                onEditHttpProxy={guardLive((serviceId: string) => void openEditHttpProxyDialog(node, serviceId))}
                                onListServices={(kind) => fetchServicesForKind(node.id, kind).then(
                                    (services) => services.map((s) => ({ id: s.id, name: s.name }))
                                )}
                            />
                        ))}
                    </div>

                    {renderNodesPager(clampedNodesPage, nodesPageCount, setNodesPage)}

                    <Dialog
                        open={enableSshDialogOpen}
                        onOpenChange={(open) => {
                            if (!open) {
                                closeEnableSshDialog();
                            } else {
                                setEnableSshDialogOpen(true);
                            }
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>{enableSshMode === 'update' ? 'Edit SSH' : 'Enable SSH'}</DialogTitle>
                                <DialogDescription>
                                    Configure SSH settings for {nodeToEnableSsh?.name ?? 'this node'}.
                                </DialogDescription>
                            </DialogHeader>

                            {enableSshLoadingDetails ? (
                                <p className="text-sm text-muted-foreground">Loading current settings...</p>
                            ) : (
                            <form
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    void submitEnableSsh();
                                }}
                                className="space-y-4"
                            >
                                <div>
                                    <label className="block text-sm font-medium mb-1">Name</label>
                                    <Input
                                        value={enableSshName}
                                        onChange={(event) => setEnableSshName(event.target.value)}
                                        placeholder="Optional display name"
                                        disabled={enableSshSubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Host</label>
                                    <Input
                                        value={enableSshHost}
                                        onChange={(event) => setEnableSshHost(event.target.value)}
                                        placeholder="0.0.0.0"
                                        disabled={enableSshSubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Port</label>
                                    <Input
                                        value={enableSshPort}
                                        onChange={(event) => setEnableSshPort(event.target.value)}
                                        placeholder="22"
                                        type="number"
                                        min="1"
                                        max="65535"
                                        disabled={enableSshSubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Username</label>
                                    <Input
                                        value={enableSshUsername}
                                        onChange={(event) => setEnableSshUsername(event.target.value)}
                                        placeholder="Username"
                                        disabled={enableSshSubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Password</label>
                                    <Input
                                        value={enableSshPassword}
                                        onChange={(event) => setEnableSshPassword(event.target.value)}
                                        placeholder="Password"
                                        type="password"
                                        disabled={enableSshSubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Allowed accounts</label>
                                    <Input
                                        value={enableSshAllowedUsers}
                                        onChange={(event) => setEnableSshAllowedUsers(event.target.value)}
                                        placeholder="deploy, backup (empty: any account)"
                                        spellCheck={false}
                                        autoCapitalize="off"
                                        disabled={enableSshSubmitting}
                                    />
                                    <p className="mt-1 text-xs text-muted-foreground">
                                        Compared exactly. Shares can narrow this further.
                                    </p>
                                </div>
                                <div className="flex items-center justify-between gap-3">
                                    <label htmlFor="deny-root-ssh" className="text-sm font-medium">Refuse root</label>
                                    <Switch
                                        id="deny-root-ssh"
                                        checked={enableSshDenyRoot}
                                        onCheckedChange={setEnableSshDenyRoot}
                                        disabled={enableSshSubmitting}
                                    />
                                </div>
                                {enableSshError && (
                                    <p className="text-sm text-destructive">{enableSshError}</p>
                                )}
                                <DialogFooter>
                                    <Button type="button" variant="outline" onClick={closeEnableSshDialog} disabled={enableSshSubmitting}>
                                        Cancel
                                    </Button>
                                    <Button type="submit" disabled={enableSshSubmitting}>
                                        {enableSshSubmitting
                                            ? (enableSshMode === 'update' ? 'Saving...' : 'Enabling...')
                                            : (enableSshMode === 'update' ? 'Save' : 'Enable SSH')}
                                    </Button>
                                </DialogFooter>
                            </form>
                            )}
                        </DialogContent>
                    </Dialog>

                    <Dialog
                        open={disableSshDialogOpen}
                        onOpenChange={(open) => {
                            if (!open) {
                                closeDisableSshDialog();
                            } else {
                                setDisableSshDialogOpen(true);
                            }
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>Delete SSH</DialogTitle>
                                <DialogDescription>
                                    Delete SSH service for {nodeToDisableSsh?.name ?? 'this node'}?
                                </DialogDescription>
                            </DialogHeader>

                            {disableSshError ? (
                                <p className="text-sm text-destructive">{disableSshError}</p>
                            ) : null}

                            <DialogFooter>
                                <Button type="button" variant="outline" onClick={closeDisableSshDialog} disabled={disableSshSubmitting}>
                                    Cancel
                                </Button>
                                <Button
                                    type="button"
                                    variant="destructive"
                                    onClick={() => {
                                        void submitDisableSsh();
                                    }}
                                    disabled={disableSshSubmitting}
                                >
                                    {disableSshSubmitting ? 'Deleting...' : 'Delete SSH'}
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>

                    <Dialog
                        open={enableRdpDialogOpen}
                        onOpenChange={(open) => {
                            if (!open) {
                                closeEnableRdpDialog();
                            } else {
                                setEnableRdpDialogOpen(true);
                            }
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>{enableRdpMode === 'update' ? 'Edit RDP' : 'Enable RDP'}</DialogTitle>
                                <DialogDescription>
                                    Configure the RDP host on {nodeToEnableRdp?.name ?? 'this node'}. The username and password are entered when you open the screen, not stored here.
                                </DialogDescription>
                            </DialogHeader>

                            {enableRdpLoadingDetails ? (
                                <p className="text-sm text-muted-foreground">Loading current settings...</p>
                            ) : (
                            <form
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    void submitEnableRdp();
                                }}
                                className="space-y-4"
                            >
                                <div>
                                    <label className="block text-sm font-medium mb-1">Name</label>
                                    <Input
                                        value={enableRdpName}
                                        onChange={(event) => setEnableRdpName(event.target.value)}
                                        placeholder="Optional display name"
                                        disabled={enableRdpSubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Host</label>
                                    <Input
                                        value={enableRdpHost}
                                        onChange={(event) => setEnableRdpHost(event.target.value)}
                                        placeholder="0.0.0.0"
                                        disabled={enableRdpSubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Port</label>
                                    <Input
                                        value={enableRdpPort}
                                        onChange={(event) => setEnableRdpPort(event.target.value)}
                                        placeholder="3389"
                                        type="number"
                                        min="1"
                                        max="65535"
                                        disabled={enableRdpSubmitting}
                                    />
                                </div>
                                {enableRdpError && (
                                    <p className="text-sm text-destructive">{enableRdpError}</p>
                                )}
                                <DialogFooter>
                                    <Button type="button" variant="outline" onClick={closeEnableRdpDialog} disabled={enableRdpSubmitting}>
                                        Cancel
                                    </Button>
                                    <Button type="submit" disabled={enableRdpSubmitting}>
                                        {enableRdpSubmitting
                                            ? (enableRdpMode === 'update' ? 'Saving...' : 'Enabling...')
                                            : (enableRdpMode === 'update' ? 'Save' : 'Enable RDP')}
                                    </Button>
                                </DialogFooter>
                            </form>
                            )}
                        </DialogContent>
                    </Dialog>

                    <Dialog
                        open={disableRdpDialogOpen}
                        onOpenChange={(open) => {
                            if (!open) {
                                closeDisableRdpDialog();
                            } else {
                                setDisableRdpDialogOpen(true);
                            }
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>Delete RDP</DialogTitle>
                                <DialogDescription>
                                    Delete RDP service for {nodeToDisableRdp?.name ?? 'this node'}?
                                </DialogDescription>
                            </DialogHeader>

                            {disableRdpError ? (
                                <p className="text-sm text-destructive">{disableRdpError}</p>
                            ) : null}

                            <DialogFooter>
                                <Button type="button" variant="outline" onClick={closeDisableRdpDialog} disabled={disableRdpSubmitting}>
                                    Cancel
                                </Button>
                                <Button
                                    type="button"
                                    variant="destructive"
                                    onClick={() => {
                                        void submitDisableRdp();
                                    }}
                                    disabled={disableRdpSubmitting}
                                >
                                    {disableRdpSubmitting ? 'Deleting...' : 'Delete RDP'}
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>

                    <Dialog
                        open={enableSftpDialogOpen}
                        onOpenChange={(open) => {
                            if (!open) {
                                closeEnableSftpDialog();
                            } else {
                                setEnableSftpDialogOpen(true);
                            }
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>{enableSftpMode === 'update' ? 'Edit SFTP' : 'Enable SFTP'}</DialogTitle>
                                <DialogDescription>
                                    Configure SFTP settings for {nodeToEnableSftp?.name ?? 'this node'}.
                                </DialogDescription>
                            </DialogHeader>

                            {enableSftpLoadingDetails ? (
                                <p className="text-sm text-muted-foreground">Loading current settings...</p>
                            ) : (
                            <form
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    void submitEnableSftp();
                                }}
                                className="space-y-4"
                            >
                                <div>
                                    <label className="block text-sm font-medium mb-1">Name</label>
                                    <Input
                                        value={enableSftpName}
                                        onChange={(event) => setEnableSftpName(event.target.value)}
                                        placeholder="Optional display name"
                                        disabled={enableSftpSubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Host</label>
                                    <Input
                                        value={enableSftpHost}
                                        onChange={(event) => setEnableSftpHost(event.target.value)}
                                        placeholder="0.0.0.0"
                                        disabled={enableSftpSubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Port</label>
                                    <Input
                                        value={enableSftpPort}
                                        onChange={(event) => setEnableSftpPort(event.target.value)}
                                        placeholder="22"
                                        type="number"
                                        min="1"
                                        max="65535"
                                        disabled={enableSftpSubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Username</label>
                                    <Input
                                        value={enableSftpUsername}
                                        onChange={(event) => setEnableSftpUsername(event.target.value)}
                                        placeholder="Username"
                                        disabled={enableSftpSubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Password</label>
                                    <Input
                                        value={enableSftpPassword}
                                        onChange={(event) => setEnableSftpPassword(event.target.value)}
                                        placeholder="Password"
                                        type="password"
                                        disabled={enableSftpSubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Allowed accounts</label>
                                    <Input
                                        value={enableSftpAllowedUsers}
                                        onChange={(event) => setEnableSftpAllowedUsers(event.target.value)}
                                        placeholder="deploy, backup (empty: any account)"
                                        spellCheck={false}
                                        autoCapitalize="off"
                                        disabled={enableSftpSubmitting}
                                    />
                                    <p className="mt-1 text-xs text-muted-foreground">
                                        Compared exactly. Shares can narrow this further.
                                    </p>
                                </div>
                                <div className="flex items-center justify-between gap-3">
                                    <label htmlFor="deny-root-sftp" className="text-sm font-medium">Refuse root</label>
                                    <Switch
                                        id="deny-root-sftp"
                                        checked={enableSftpDenyRoot}
                                        onCheckedChange={setEnableSftpDenyRoot}
                                        disabled={enableSftpSubmitting}
                                    />
                                </div>
                                {enableSftpError && (
                                    <p className="text-sm text-destructive">{enableSftpError}</p>
                                )}
                                <DialogFooter>
                                    <Button type="button" variant="outline" onClick={closeEnableSftpDialog} disabled={enableSftpSubmitting}>
                                        Cancel
                                    </Button>
                                    <Button type="submit" disabled={enableSftpSubmitting}>
                                        {enableSftpSubmitting
                                            ? (enableSftpMode === 'update' ? 'Saving...' : 'Enabling...')
                                            : (enableSftpMode === 'update' ? 'Save' : 'Enable SFTP')}
                                    </Button>
                                </DialogFooter>
                            </form>
                            )}
                        </DialogContent>
                    </Dialog>

                    <Dialog
                        open={disableSftpDialogOpen}
                        onOpenChange={(open) => {
                            if (!open) {
                                closeDisableSftpDialog();
                            } else {
                                setDisableSftpDialogOpen(true);
                            }
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>Delete SFTP</DialogTitle>
                                <DialogDescription>
                                    Delete SFTP service for {nodeToDisableSftp?.name ?? 'this node'}?
                                </DialogDescription>
                            </DialogHeader>

                            {disableSftpError ? (
                                <p className="text-sm text-destructive">{disableSftpError}</p>
                            ) : null}

                            <DialogFooter>
                                <Button type="button" variant="outline" onClick={closeDisableSftpDialog} disabled={disableSftpSubmitting}>
                                    Cancel
                                </Button>
                                <Button
                                    type="button"
                                    variant="destructive"
                                    onClick={() => {
                                        void submitDisableSftp();
                                    }}
                                    disabled={disableSftpSubmitting}
                                >
                                    {disableSftpSubmitting ? 'Deleting...' : 'Delete SFTP'}
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>

                    <Dialog
                        open={enableHttpProxyDialogOpen}
                        onOpenChange={(open) => {
                            if (!open) {
                                closeEnableHttpProxyDialog();
                            } else {
                                setEnableHttpProxyDialogOpen(true);
                            }
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>{enableHttpProxyMode === 'update' ? 'Edit HTTP' : 'Enable HTTP'}</DialogTitle>
                                <DialogDescription>
                                    Configure HTTP settings for {nodeToEnableHttpProxy?.name ?? 'this node'}.
                                </DialogDescription>
                            </DialogHeader>

                            {enableHttpProxyLoadingDetails ? (
                                <p className="text-sm text-muted-foreground">Loading current settings...</p>
                            ) : (
                            <form
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    void submitEnableHttpProxy();
                                }}
                                className="space-y-4"
                            >
                                <div>
                                    <label className="block text-sm font-medium mb-1">Name</label>
                                    <Input
                                        value={enableHttpProxyName}
                                        onChange={(event) => setEnableHttpProxyName(event.target.value)}
                                        placeholder="Optional display name"
                                        disabled={enableHttpProxySubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Host</label>
                                    <Input
                                        value={enableHttpProxyHost}
                                        onChange={(event) => setEnableHttpProxyHost(event.target.value)}
                                        placeholder="0.0.0.0"
                                        disabled={enableHttpProxySubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Port</label>
                                    <Input
                                        value={enableHttpProxyPort}
                                        onChange={(event) => setEnableHttpProxyPort(event.target.value)}
                                        placeholder="8080"
                                        type="number"
                                        min="1"
                                        max="65535"
                                        disabled={enableHttpProxySubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Username</label>
                                    <Input
                                        value={enableHttpProxyUsername}
                                        onChange={(event) => setEnableHttpProxyUsername(event.target.value)}
                                        placeholder="Username"
                                        disabled={enableHttpProxySubmitting}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium mb-1">Password</label>
                                    <Input
                                        value={enableHttpProxyPassword}
                                        onChange={(event) => setEnableHttpProxyPassword(event.target.value)}
                                        placeholder="Password"
                                        type="password"
                                        disabled={enableHttpProxySubmitting}
                                    />
                                </div>
                                <div className="flex flex-col gap-2">
                                    <div>
                                        <label className="block text-sm font-medium mb-1">Scheme</label>
                                        <div className="inline-flex rounded-md border border-input overflow-hidden">
                                            {(['http', 'https'] as const).map((v) => (
                                                <button
                                                    key={v}
                                                    type="button"
                                                    disabled={enableHttpProxySubmitting}
                                                    onClick={() => setEnableHttpProxyScheme(v)}
                                                    className={cn(
                                                        'px-2 py-1 text-xs uppercase transition-colors',
                                                        enableHttpProxyScheme === v
                                                            ? 'bg-primary text-primary-foreground'
                                                            : 'bg-secondary text-muted-foreground hover:text-foreground'
                                                    )}
                                                >
                                                    {v}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                                {enableHttpProxyError && (
                                    <p className="text-sm text-destructive">{enableHttpProxyError}</p>
                                )}
                                <DialogFooter>
                                    <Button type="button" variant="outline" onClick={closeEnableHttpProxyDialog} disabled={enableHttpProxySubmitting}>
                                        Cancel
                                    </Button>
                                    <Button type="submit" disabled={enableHttpProxySubmitting}>
                                        {enableHttpProxySubmitting
                                            ? (enableHttpProxyMode === 'update' ? 'Saving...' : 'Enabling...')
                                            : (enableHttpProxyMode === 'update' ? 'Save' : 'Enable HTTP')}
                                    </Button>
                                </DialogFooter>
                            </form>
                            )}
                        </DialogContent>
                    </Dialog>

                    <Dialog
                        open={disableHttpProxyDialogOpen}
                        onOpenChange={(open) => {
                            if (!open) {
                                closeDisableHttpProxyDialog();
                            } else {
                                setDisableHttpProxyDialogOpen(true);
                            }
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>Delete HTTP</DialogTitle>
                                <DialogDescription>
                                    Delete HTTP service for {nodeToDisableHttpProxy?.name ?? 'this node'}?
                                </DialogDescription>
                            </DialogHeader>

                            {disableHttpProxyError ? (
                                <p className="text-sm text-destructive">{disableHttpProxyError}</p>
                            ) : null}

                            <DialogFooter>
                                <Button type="button" variant="outline" onClick={closeDisableHttpProxyDialog} disabled={disableHttpProxySubmitting}>
                                    Cancel
                                </Button>
                                <Button
                                    type="button"
                                    variant="destructive"
                                    onClick={() => {
                                        void submitDisableHttpProxy();
                                    }}
                                    disabled={disableHttpProxySubmitting}
                                >
                                    {disableHttpProxySubmitting ? 'Deleting...' : 'Delete HTTP'}
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>

                    {filteredNodes.length === 0 && (
                        <div className="py-12 text-center text-muted-foreground">
                            <p className="text-center">
                                {ownership === 'shared' && !normalizedQuery
                                    // "Nobody has shared a node with you yet" was
                                    // the old text, and for the account this
                                    // feature exists for it was simply untrue:
                                    // the share is real, it is in the workspace
                                    // that owns the machine, and this page could
                                    // not see it. The notice below says where.
                                    ? 'Nothing has been shared with you in this workspace.'
                                    : 'No nodes found matching your search.'}
                            </p>
                        </div>
                    )}

                    {/* Every open connection, shell, file browser and desktop
                        alike, on one strip in one panel. Three overlays is what
                        made a tab opened behind another one invisible. */}
                    <SessionDock
                        isOpen={dockOpen}
                        onClose={() => setDockOpen(false)}
                        sessions={sessions.sessions}
                        activeId={sessions.activeId}
                        onFocus={sessions.focus}
                        onCloseSession={sessions.close}
                        onDisconnect={sessions.disconnect}
                        onReconnect={sessions.reconnect}
                        onStatus={sessions.setStatus}
                    />

                    <Dialog
                        open={viewNodeIdDialogOpen}
                        onOpenChange={(open) => {
                            if (!open) {
                                closeViewNodeIdDialog();
                            } else {
                                setViewNodeIdDialogOpen(true);
                            }
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>Node ID</DialogTitle>
                                <DialogDescription>
                                    View and copy the node identifier for {nodeToViewId?.name ?? 'this node'}.
                                </DialogDescription>
                            </DialogHeader>

                            <div className="p-4 bg-green-500/10 border border-green-500/20 rounded-lg">
                                <div className="flex items-start gap-3 mb-3">
                                    <CheckCircle2 className="w-5 h-5 text-green-500 mt-0.5" />
                                    <div>
                                        <h4 className="font-medium text-green-500">Node ID Ready</h4>
                                        <p className="text-sm text-muted-foreground mt-1">
                                            Copy your node ID now for use in setup or integrations.
                                        </p>
                                    </div>
                                </div>
                                <div className="relative mt-3">
                                    <Input
                                        value={nodeToViewId?.id ?? ''}
                                        readOnly
                                        className="pr-10 font-mono text-sm"
                                    />
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                                        aria-label="Copy node id to clipboard"
                                        onClick={() => void copyNodeIdToClipboard()}
                                    >
                                        {nodeIdCopied ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4" />}
                                    </Button>
                                </div>
                                {nodeIdCopied ? <p className="text-sm text-green-500 mt-2">Copied to clipboard.</p> : null}
                            </div>

                            <DialogFooter>
                                <Button type="button" variant="outline" onClick={closeViewNodeIdDialog}>
                                    Close
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>

                    <Dialog
                        open={renameDialogOpen}
                        onOpenChange={(open) => {
                            if (!open) {
                                closeRenameDialog();
                            } else {
                                setRenameDialogOpen(true);
                            }
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>Rename node</DialogTitle>
                                <DialogDescription>
                                    Update the node display name saved in the database.
                                </DialogDescription>
                            </DialogHeader>

                            <div className="space-y-2">
                                <Input
                                    value={renameValue}
                                    onChange={(event) => setRenameValue(event.target.value)}
                                    placeholder="Node name"
                                    disabled={renameSaving}
                                    maxLength={120}
                                    autoFocus
                                />
                                {renameError ? (
                                    <p className="text-sm text-destructive">{renameError}</p>
                                ) : null}
                            </div>

                            <DialogFooter>
                                <Button variant="outline" onClick={closeRenameDialog} disabled={renameSaving}>
                                    Cancel
                                </Button>
                                <Button onClick={submitRenameNode} disabled={renameSaving || renameValue.trim().length === 0}>
                                    {renameSaving ? 'Saving...' : 'Save'}
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>

                    <Dialog
                        open={deleteDialogOpen}
                        onOpenChange={(open) => {
                            if (!open) {
                                closeDeleteDialog();
                            } else {
                                setDeleteDialogOpen(true);
                            }
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>Delete node</DialogTitle>
                                <DialogDescription>
                                    This will permanently remove
                                    {' '}
                                    <span className="font-medium text-foreground">{nodeToDelete?.name ?? 'this node'}</span>
                                    {' '}
                                    from your account.
                                </DialogDescription>
                            </DialogHeader>

                            {deleteError ? (
                                <p className="text-sm text-destructive">{deleteError}</p>
                            ) : null}

                            <DialogFooter>
                                <Button variant="outline" onClick={closeDeleteDialog} disabled={deleteSaving}>
                                    Cancel
                                </Button>
                                <Button variant="destructive" onClick={submitDeleteNode} disabled={deleteSaving || !nodeToDelete}>
                                    {deleteSaving ? 'Deleting...' : 'Delete'}
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>
                </>
            )}

            {/* Add Node Dialog (always mounted so it can open even during loading/error states) */}
            <AddNodeDialog open={addNodeOpen} onOpenChange={setAddNodeOpen} />
        </div>
    );
}
