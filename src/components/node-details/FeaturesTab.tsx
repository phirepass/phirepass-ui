import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { NODE_FEATURES, type NodeFeaturesResponse } from '@/lib/node-features';
import { setNodeFeature } from '@/lib/node-feature-mutations';
import type { MutationTarget } from '@/lib/service-mutations';

interface FeaturesTabProps {
    node: MutationTarget & { name: string };
    wsEndpoint: string;
    /** Called after a switch changes, so the Devices tab can reload. */
    onChanged?: () => void;
}

/**
 * Per-node switches: what this machine may do beyond reaching its services.
 * Off until switched on; each switch says why when it cannot be.
 */
export function FeaturesTab({ node, wsEndpoint, onChanged }: FeaturesTabProps) {
    const [state, setState] = useState<NodeFeaturesResponse | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    // Bumped to fetch again after a switch.
    const [tick, setTick] = useState(0);

    useEffect(() => {
        let disposed = false;
        const fetchFeatures = async () => {
            try {
                const response = await fetch(`/api/nodes/${node.id}/features`, { cache: 'no-store' });
                const body = await response.json();
                if (disposed) return;
                if (!response.ok) throw new Error(body.error ?? 'Could not load the features');
                setState(body as NodeFeaturesResponse);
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
            toast.success(`${title} is ${enabled ? 'on' : 'off'} for ${node.name}`);
            onChanged?.();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : String(e));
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
            <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading features…
            </div>
        );
    }

    return (
        <div className="space-y-3">
            <p className="text-[12px] text-muted-foreground">
                Extra things this node can do on its own network. Each is off until you switch it on, and
                only you and the workspace&apos;s administrators can change them.
            </p>
            {!state.online ? (
                <p className="rounded-md border border-hairline bg-secondary/50 px-3 py-2 text-[12px] text-muted-foreground">
                    The node is offline. Switches can be changed once it is back.
                </p>
            ) : null}
            <ul className="divide-y divide-hairline overflow-hidden rounded-lg border border-hairline">
                {NODE_FEATURES.map((spec) => {
                    const feature = state.features.find((f) => f.key === spec.key);
                    const enabled = feature?.enabled ?? false;
                    const tooOld = feature ? !feature.agent_supports : false;
                    const unavailable = feature?.available === false;
                    // Switching off is always allowed; switching on needs a node
                    // that is here, new enough and able to.
                    const blocked = !state.online || (!enabled && (tooOld || unavailable));
                    const why = !state.online
                        ? null
                        : tooOld
                            ? `Needs agent ${spec.minAgentVersion} or later; this node runs ${state.agent_version ?? 'an older one'}.`
                            : unavailable
                                ? feature?.reason ?? 'The agent cannot run this here.'
                                : null;
                    return (
                        <li key={spec.key} className="flex items-start gap-3 bg-foreground/[0.02] px-4 py-3">
                            <div className="min-w-0 flex-1">
                                <label htmlFor={`feature-${node.id}-${spec.key}`} className="text-[13.5px] font-medium text-foreground">
                                    {spec.title}
                                </label>
                                <p className="mt-0.5 text-[12px] leading-[17px] text-muted-foreground">{spec.description}</p>
                                {why ? <p className="mt-1 text-[12px] text-warning">{why}</p> : null}
                            </div>
                            <div className="flex shrink-0 items-center gap-2 pt-0.5">
                                {busy === spec.key ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : null}
                                <Switch
                                    id={`feature-${node.id}-${spec.key}`}
                                    checked={enabled}
                                    disabled={busy !== null || blocked}
                                    onCheckedChange={(next) => void flip(spec.key, next)}
                                    aria-label={`${spec.title} for ${node.name}`}
                                />
                            </div>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
