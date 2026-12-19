import { authzErrorStatus, requireSession } from '@/app/lib/authz';
import { json_response } from '@/app/lib/framework';
import { deleteDevice, renameDevice } from '@/app/lib/lan';

export const dynamic = 'force-dynamic';

/** Names a device (`{ "name": "…" }`; empty or null goes back to the discovered name). */
export async function PATCH(req: Request, ctx: { params: Promise<{ deviceId: string }> }) {
    try {
        const session = await requireSession();
        const { deviceId } = await ctx.params;
        const payload = await req.json().catch(() => ({})) as { name?: unknown };
        await renameDevice(session, deviceId, payload.name);
        return json_response({ ok: true }, 200);
    } catch (e) {
        console.warn(`[server][patch][${req.url}]`, e);
        const { status, body } = authzErrorStatus(e);
        return json_response(body, status);
    }
}

/** Forgets a device. Discovery brings back one it still sees. */
export async function DELETE(req: Request, ctx: { params: Promise<{ deviceId: string }> }) {
    try {
        const session = await requireSession();
        const { deviceId } = await ctx.params;
        await deleteDevice(session, deviceId);
        return json_response({ ok: true }, 200);
    } catch (e) {
        console.warn(`[server][delete][${req.url}]`, e);
        const { status, body } = authzErrorStatus(e);
        return json_response(body, status);
    }
}
