'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDistanceToNow, format } from 'date-fns';
import { Cloud, Fingerprint, KeyRound, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { browserSupportsWebAuthn, startRegistration, WebAuthnError } from '@simplewebauthn/browser';

import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { CodeField } from '@/components/settings/TwoFactorSection';
import { wasCancelled } from '@/lib/passkey-client';
import { cn } from '@/lib/utils';

/**
 * Passkeys, in Settings: the list of devices that can sign in with Face ID,
 * Touch ID or a fingerprint, and the way to add one.
 *
 * Built like the 2FA section above it: one rounded container, the headline row
 * on top, then one hairline-separated row per passkey. Rename and remove are
 * revealed on hover (always visible on touch, where there is no hover).
 */

type Passkey = {
    id: string;
    name: string;
    device_type: 'singleDevice' | 'multiDevice';
    backed_up: boolean;
    created_at: string;
    last_used_at: string | null;
};

type Sheet =
    | null
    | { kind: 'code' }
    | { kind: 'rename'; passkey: Passkey }
    | { kind: 'remove'; passkey: Passkey };

export function PasskeysSection() {
    const [supported, setSupported] = useState<boolean | null>(null);
    const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
    const [codeRequired, setCodeRequired] = useState(false);
    const [loading, setLoading] = useState(true);

    const [sheet, setSheet] = useState<Sheet>(null);
    const [code, setCode] = useState('');
    const [name, setName] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const refresh = useCallback(async () => {
        try {
            const response = await fetch('/api/auth/passkeys', { cache: 'no-store' });
            if (!response.ok) throw new Error('unavailable');
            const body = await response.json();
            setPasskeys(body.passkeys);
            setCodeRequired(Boolean(body.code_required));
        } catch {
            setPasskeys(null);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        const load = async () => {
            setSupported(browserSupportsWebAuthn());
            await refresh();
        };
        void load();
    }, [refresh]);

    const closeSheet = () => {
        setSheet(null);
        setCode('');
        setName('');
        setError(null);
    };

    /**
     * Options from the server, the system sheet, then the result back to the
     * server. `totp` is only sent when the account has 2FA on.
     */
    const register = useCallback(
        async (totp?: string) => {
            setBusy(true);
            setError(null);

            try {
                const optionsResponse = await fetch('/api/auth/passkeys/register/options', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(totp ? { code: totp } : {}),
                });
                const options = await optionsResponse.json().catch(() => ({}));

                if (!optionsResponse.ok) {
                    if (options.outcome === 'code_required') {
                        setCodeRequired(true);
                        setSheet({ kind: 'code' });
                        return;
                    }
                    if (totp) {
                        setError(options.error || 'That code is not right.');
                        setCode('');
                    } else {
                        toast.error(options.error || 'Could not start adding a passkey.');
                    }
                    return;
                }

                // The code has been spent by now. Close its sheet before the
                // system one opens, so the two are never on screen together.
                closeSheet();

                let credential;
                try {
                    credential = await startRegistration({ optionsJSON: options });
                } catch (e) {
                    if (wasCancelled(e)) return;
                    if (e instanceof WebAuthnError && e.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') {
                        toast.error('This device already has a passkey for your account.');
                        return;
                    }
                    toast.error('Your device could not create a passkey.');
                    return;
                }

                const verifyResponse = await fetch('/api/auth/passkeys/register', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ response: credential }),
                });
                const result = await verifyResponse.json().catch(() => ({}));

                if (!verifyResponse.ok) {
                    toast.error(result.error || 'Could not save the passkey.');
                    return;
                }

                toast.success(`Added “${result.passkey.name}”. You can sign in with it now.`);
                await refresh();
            } catch {
                toast.error('Could not reach the server.');
            } finally {
                setBusy(false);
            }
        },
        [refresh],
    );

    const startAdding = () => {
        if (codeRequired) {
            setCode('');
            setError(null);
            setSheet({ kind: 'code' });
            return;
        }
        void register();
    };

    const rename = async () => {
        if (sheet?.kind !== 'rename') return;
        setBusy(true);
        setError(null);
        try {
            const response = await fetch(`/api/auth/passkeys/${encodeURIComponent(sheet.passkey.id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name }),
            });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) {
                setError(body.error || 'Could not rename it.');
                return;
            }
            closeSheet();
            await refresh();
        } catch {
            setError('Could not reach the server.');
        } finally {
            setBusy(false);
        }
    };

    const remove = async () => {
        if (sheet?.kind !== 'remove') return;
        setBusy(true);
        try {
            const response = await fetch(`/api/auth/passkeys/${encodeURIComponent(sheet.passkey.id)}`, {
                method: 'DELETE',
            });
            if (!response.ok && response.status !== 404) {
                const body = await response.json().catch(() => ({}));
                toast.error(body.error || 'Could not remove it.');
                return;
            }
            closeSheet();
            await refresh();
        } catch {
            toast.error('Could not reach the server.');
        } finally {
            setBusy(false);
        }
    };

    const count = passkeys?.length ?? 0;
    const unsupported = supported === false;

    return (
        <>
            <section className="gradient-card mac-squircle overflow-hidden rounded-2xl border border-hairline" aria-label="Passkeys">
                <div className="flex flex-col gap-5 p-6 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 items-start gap-4">
                        <span
                            aria-hidden
                            className={cn(
                                'mac-squircle flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border',
                                count > 0
                                    ? 'border-primary/30 bg-primary/12 text-primary'
                                    : 'border-hairline bg-white/[0.06] text-muted-foreground',
                            )}
                        >
                            <Fingerprint className="h-5 w-5" />
                        </span>

                        <div className="min-w-0">
                            <h2 className="text-[15px] font-semibold text-foreground">Passkeys</h2>
                            <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-muted-foreground">
                                {count > 0
                                    ? 'Sign in with Face ID, Touch ID or your fingerprint, without going through GitHub.'
                                    : 'Sign in with Face ID, Touch ID or your fingerprint instead of GitHub. Best on the installed app, and synced passkeys work on all your devices.'}
                            </p>
                            {unsupported ? (
                                <p className="mt-2 text-[13px] text-warning">
                                    This browser cannot create passkeys. Open Settings in Safari, Chrome or Edge.
                                </p>
                            ) : null}
                        </div>
                    </div>

                    <div className="shrink-0 sm:pl-4">
                        {loading ? (
                            <div className="flex h-9 items-center text-[13px] text-muted-foreground">
                                <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                                Checking
                            </div>
                        ) : (
                            <Button
                                size="sm"
                                variant={count > 0 ? 'secondary' : 'default'}
                                className="gap-1.5"
                                onClick={startAdding}
                                disabled={busy || unsupported || passkeys === null}
                            >
                                {busy && sheet === null ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                    <Plus className="h-3.5 w-3.5" />
                                )}
                                Add passkey
                            </Button>
                        )}
                    </div>
                </div>

                {passkeys && passkeys.length > 0 ? (
                    <ul className="border-t border-hairline">
                        {passkeys.map((passkey, index) => (
                            <li
                                key={passkey.id}
                                className={cn(
                                    'group flex items-center gap-4 px-6 py-3.5',
                                    index > 0 ? 'border-t border-hairline' : undefined,
                                )}
                            >
                                <span
                                    aria-hidden
                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.05] text-muted-foreground"
                                >
                                    {passkey.device_type === 'multiDevice' ? (
                                        <Cloud className="h-4 w-4" />
                                    ) : (
                                        <KeyRound className="h-4 w-4" />
                                    )}
                                </span>

                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-[13px] font-medium text-foreground">{passkey.name}</p>
                                    <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
                                        {passkey.device_type === 'multiDevice' ? 'Synced' : 'This device only'}
                                        {' · '}
                                        Added {format(new Date(passkey.created_at), 'd MMM yyyy')}
                                        {' · '}
                                        {passkey.last_used_at
                                            ? `Used ${formatDistanceToNow(new Date(passkey.last_used_at), { addSuffix: true })}`
                                            : 'Never used'}
                                    </p>
                                </div>

                                <div className="flex shrink-0 items-center gap-1 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-8 w-8 text-muted-foreground"
                                        aria-label={`Rename ${passkey.name}`}
                                        onClick={() => {
                                            setName(passkey.name);
                                            setError(null);
                                            setSheet({ kind: 'rename', passkey });
                                        }}
                                    >
                                        <Pencil className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                                        aria-label={`Remove ${passkey.name}`}
                                        onClick={() => setSheet({ kind: 'remove', passkey })}
                                    >
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                ) : null}
            </section>

            <Dialog open={sheet !== null} onOpenChange={(open) => (open ? undefined : closeSheet())}>
                <DialogContent className="sm:max-w-[440px]">
                    {sheet?.kind === 'code' ? (
                        <>
                            <DialogHeader>
                                <DialogTitle>Confirm it is you</DialogTitle>
                                <DialogDescription>
                                    A passkey signs in without your authenticator, so adding one needs a code from it
                                    first.
                                </DialogDescription>
                            </DialogHeader>

                            <CodeField
                                value={code}
                                onChange={(value) => {
                                    setCode(value);
                                    if (error) setError(null);
                                    // A full six digits submits on its own, as
                                    // the 2FA sheets do.
                                    if (value.length === 6 && !busy) void register(value);
                                }}
                                disabled={busy}
                                invalid={Boolean(error)}
                            />

                            <div className="flex min-h-[34px] items-center justify-center">
                                {error ? (
                                    <p role="alert" className="text-center text-[13px] text-destructive">
                                        {error}
                                    </p>
                                ) : busy ? (
                                    <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        Checking
                                    </p>
                                ) : null}
                            </div>
                        </>
                    ) : null}

                    {sheet?.kind === 'rename' ? (
                        <form
                            onSubmit={(event) => {
                                event.preventDefault();
                                void rename();
                            }}
                        >
                            <DialogHeader>
                                <DialogTitle>Rename passkey</DialogTitle>
                                <DialogDescription>A name you will recognise, like “Work MacBook”.</DialogDescription>
                            </DialogHeader>

                            <Input
                                className="mt-4"
                                value={name}
                                maxLength={64}
                                autoFocus
                                onChange={(event) => setName(event.target.value)}
                                aria-label="Passkey name"
                            />
                            {error ? (
                                <p role="alert" className="mt-2 text-[13px] text-destructive">
                                    {error}
                                </p>
                            ) : null}

                            <DialogFooter className="mt-6">
                                <Button type="button" variant="secondary" onClick={closeSheet}>
                                    Cancel
                                </Button>
                                <Button type="submit" disabled={busy || name.trim().length === 0}>
                                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
                                </Button>
                            </DialogFooter>
                        </form>
                    ) : null}

                    {sheet?.kind === 'remove' ? (
                        <>
                            <DialogHeader>
                                <DialogTitle>Remove “{sheet.passkey.name}”?</DialogTitle>
                                <DialogDescription>
                                    It will stop working for Phirepass straight away. Your device may still list it in
                                    its passwords; you can delete it there too.
                                </DialogDescription>
                            </DialogHeader>

                            <DialogFooter className="mt-2">
                                <Button variant="secondary" onClick={closeSheet}>
                                    Cancel
                                </Button>
                                <Button variant="destructive" onClick={() => void remove()} disabled={busy}>
                                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Remove'}
                                </Button>
                            </DialogFooter>
                        </>
                    ) : null}
                </DialogContent>
            </Dialog>
        </>
    );
}
