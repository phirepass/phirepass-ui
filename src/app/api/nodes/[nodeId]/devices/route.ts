import { authzErrorStatus, requireSession } from '@/app/lib/authz';
import { json_response } from '@/app/lib/framework';
import { addDevice, nodeDevices } from '@/app/lib/lan';

export const dynamic = 'force-dynamic';

/** The devices on the node's network, live first. Owners and administrators only. */
export async function GET(req: Request, ctx: { params: Promise<{ nodeId: string }> }) {
    try {
        const session = await requireSession();
        const { nodeId } = await ctx.params;
        return json_response(await nodeDevices(session, nodeId), 200);
    } catch (e) {
        console.warn(`[server][get][${req.url}]`, e);
        const { status, body } = authzErrorStatus(e);
        return json_response(body, status);
    }
}

/** Adds a device by its MAC address, for one discovery cannot see. */
export async function POST(req: Request, ctx: { params: Promise<{ nodeId: string }> }) {
    try {
        const session = await requireSession();
        const { nodeId } = await ctx.params;
        const payload = await req.json().catch(() => ({})) as { mac?: unknown; name?: unknown; ip?: unknown };
        return json_response(await addDevice(session, nodeId, payload), 201);
    } catch (e) {
        console.warn(`[server][post][${req.url}]`, e);
        const { status, body } = authzErrorStatus(e);
        return json_response(body, status);
    }
}
