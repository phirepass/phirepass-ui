import { useEffect, useState, type ReactNode } from 'react';
import { LAN_DISCOVERY, NODE_FEATURES, type NodeFeaturesResponse } from '@/lib/node-features';
import { setNodeFeature } from '@/lib/node-feature-mutations';
import type { MutationTarget } from '@/lib/service-mutations';
import type { NodeDevicesResponse } from '@/types/lan';
import { since } from './device-display';
import { HIDDEN } from './format';
import { PowerIcon, RadarIcon } from './icons';
import { ListLabel } from './parts';
import type { Notify } from './popup-toast';

interface FeaturesTabProps {
    node: MutationTarget & { name: string };
    wsEndpoint: string;
    blurred?: boolean;
    notify: Notify;
    /** Called after a switch changes, so the Devices tab can reload. */
    onChanged?: () => void;
}

/** A status line: a dot (or a spinner) and what the feature is doing. */
type Status = { tone: '' | 'ok' | 'am' | 'spin'; text: string };

/**
 * Per-node switches: what this machine may do beyond reaching its services.
 * Off until switched on; each says what it is doing, or why it cannot.
 */
export function FeaturesTab({ node, wsEndpoint, blurred = false, notify, onChanged }: FeaturesTabProps) {
    const [state, setState] = useState<NodeFeaturesResponse | null>(null);
    // The network, for the status lines: what is scanned, by whom, how much was found.
    const [lan, setLan] = useState<NodeDevicesResponse | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    // Bumped to fetch again after a switch.
    const [tick, setTick] = useState(0);

    useEffect(() => {
        let disposed = false;
        const fetchFeatures = async () => {
            try {
                const [features, devices] = await Promise.all([
                    fetch(`/api/nodes/${node.id}/features`, { cache: 'no-store' }),
                    fetch(`/api/nodes/${node.id}/devices`, { cache: 'no-store' }),
                ]);
                const body = await features.json();
                if (disposed) return;
                if (!features.ok) throw new Error(body.error ?? 'Could not load the features');
                setState(body as NodeFeaturesResponse);
                setLan(devices.ok ? (await devices.json()) as NodeDevicesResponse : null);
                setError(null);
            } catch (e) {
                if (!disposed) setError(e instanceof Error ? e.message : String(e));
            }
        };
        void fetchFeatures();
        return () => {
            disposed = true;
        };
    }, [node.id, tick]);

    const flip = async (key: string, enabled: boolean) => {
        setBusy(key);
        try {
            await setNodeFeature(wsEndpoint, node, key, enabled);
            const title = NODE_FEATURES.find((f) => f.key === key)?.title ?? key;
            notify(`${title} is ${enabled ? 'on' : 'off'} for ${node.name}.`);
            onChanged?.();
        } catch (e) {
            notify(e instanceof Error ? e.message : String(e), { tone: 'error' });
        } finally {
            setBusy(null);
            setTick((t) => t + 1);
        }
    };

    if (error) {
        return <p className="text-[13px] text-destructive">{error}</p>;
    }
    if (!state) {
        return (
            <div className="flex items-center gap-2 text-[13px] text-[var(--nd-m)]">
                <span className="nd-spin" aria-hidden="true" /> Loading features…
            </div>
        );
    }

    const network = lan?.network ?? null;
    const cidr = network?.cidr ? (blurred ? HIDDEN : network.cidr) : null;

    const statusOf = (key: string, enabled: boolean, tooOld: boolean, unavailable: boolean, reason: string | null): Status => {
        const spec = NODE_FEATURES.find((f) => f.key === key);
        if (tooOld) {
            return { tone: 'am', text: `Update needed · needs agent ${spec?.minAgentVersion ?? 'a newer one'} or later; this node runs ${state.agent_version ?? 'an older one'}.` };
        }
        if (unavailable) return { tone: 'am', text: `Not available · ${reason ?? 'the agent cannot run this here.'}` };
        if (key === LAN_DISCOVERY) {
            if (!enabled) return { tone: '', text: 'Off · nothing is sent.' };
            if (!network) {
                return state.online
                    ? { tone: 'spin', text: 'First sweep of the network · about 25 seconds' }
                    : { tone: '', text: 'On · the first sweep runs when the node is back.' };
            }
            if (!network.scanner_is_this_node && network.scanner_name) {
                return {
                    tone: '',
                    text: `Standby · ${network.scanner_name} already scans this network. This node takes over if ${network.scanner_name} goes quiet for 15 minutes.`,
                };
            }
            const count = lan?.devices.length ?? 0;
            return {
                tone: 'ok',
                text: `Scanning ${cidr ?? 'the network'} · ${count} ${count === 1 ? 'device' : 'devices'}${network.scanned_at ? ` · last sweep ${since(network.scanned_at)}` : ''}`,
            };
        }
        if (!enabled) return { tone: '', text: 'Off · this node sends no wake packets.' };
        return { tone: 'ok', text: `On · wakes go out from ${node.name}${cidr ? ` to ${cidr}` : ''}` };
    };

    const icons: Record<string, ReactNode> = { [LAN_DISCOVERY]: <RadarIcon /> };

    return (
        <div>
            {!state.online ? (
                <div className="nd-banner border-[var(--nd-h)] bg-white/[0.03]">
                    <span>The node is offline. Switches can be changed once it is back.</span>
                </div>
            ) : null}
            <ListLabel>Network</ListLabel>
            <div className="nd-group">
                {NODE_FEATURES.map((spec) => {
                    const feature = state.features.find((f) => f.key === spec.key);
                    const enabled = feature?.enabled ?? false;
                    const tooOld = feature ? !feature.agent_supports : false;
                    const unavailable = feature?.available === false;
                    // Switching off is always allowed; switching on needs a node
                    // that is here, new enough and able to.
                    const blocked = !state.online || (!enabled && (tooOld || unavailable));
                    const status = statusOf(spec.key, enabled, tooOld, unavailable, feature?.reason ?? null);
                    const id = `feature-${node.id}-${spec.key}`;
                    return (
                        <div key={spec.key} className="nd-feat">
                            <span className="nd-ico">{icons[spec.key] ?? <PowerIcon />}</span>
                            <span className="min-w-0">
                                <label htmlFor={id}>{spec.title}</label>
                                <small>{spec.description}</small>
                                <span className="st">
                                    {status.tone === 'spin' ? <span className="nd-spin" aria-hidden="true" /> : <i className={status.tone} />}
                                    <span>{status.text}</span>
                                </span>
                            </span>
                            <span className="flex items-center gap-2">
                                {busy === spec.key ? <span className="nd-spin" aria-hidden="true" /> : null}
                                <button
                                    type="button"
                                    id={id}
                                    role="switch"
                                    className="nd-tg"
                                    aria-checked={enabled}
                                    aria-label={`${spec.title} for ${node.name}`}
                                    disabled={busy !== null || blocked}
                                    onClick={() => void flip(spec.key, !enabled)}
                                />
                            </span>
                        </div>
                    );
                })}
            </div>
            <p className="nd-note">
                Only this node&apos;s owner and organisation admins can change features. Each switch records who changed it.
            </p>
        </div>
    );
}
