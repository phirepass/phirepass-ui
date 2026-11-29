import { verifyToken } from '@/app/lib/auth';
import { deletePasskey, NAME_MAX_LENGTH, normalizeName, renamePasskey } from '@/app/lib/passkeys';
import { jsonWithCookies, passkeyFailure } from '@/app/lib/passkey-route';

type Context = { params: Promise<{ id: string }> };

/** Renames one of the signed-in account's passkeys. */
export async function PATCH(req: Request, ctx: Context) {
    try {
        const user = await verifyToken();
        const { id } = await ctx.params;

        const body = await req.json().catch(() => null);
        const name = normalizeName((body as { name?: unknown } | null)?.name);
        if (!name) {
            return jsonWithCookies(
                { error: `A name between 1 and ${NAME_MAX_LENGTH} characters.` },
                400,
            );
        }

        if (!(await renamePasskey(user.id, id, name))) {
            return jsonWithCookies({ error: 'Passkey not found.' }, 404);
        }

        return jsonWithCookies({ id, name }, 200);
    } catch (e) {
        return passkeyFailure(e, req);
    }
}

/**
 * Removes one of the signed-in account's passkeys.
 *
 * No code is asked for. Removing a passkey only takes a way in away, and the
 * account can still sign in with GitHub.
 *
 * The passkey stays in the phone's password manager after this. It just stops
 * working here, and Settings says so.
 */
export async function DELETE(req: Request, ctx: Context) {
    try {
        const user = await verifyToken();
        const { id } = await ctx.params;

        if (!(await deletePasskey(user.id, id))) {
            return jsonWithCookies({ error: 'Passkey not found.' }, 404);
        }

        return new Response(null, { status: 204 });
    } catch (e) {
        return passkeyFailure(e, req);
    }
}
