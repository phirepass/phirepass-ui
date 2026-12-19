import { authzErrorStatus, requireSession } from '@/app/lib/authz';
import { json_response } from '@/app/lib/framework';
import { nodeFeatures } from '@/app/lib/lan';

export const dynamic = 'force-dynamic';

/**
 * The node's feature switches, and whether its agent could run each one.
 * Configuring is the owner's and an administrator's, so a grantee gets 404.
 * Switching goes through the server (`lib/node-feature-mutations.ts`).
 */
export async function GET(req: Request, ctx: { params: Promise<{ nodeId: string }> }) {
    try {
        const session = await requireSession();
        const { nodeId } = await ctx.params;
        return json_response(await nodeFeatures(session, nodeId), 200);
    } catch (e) {
        console.warn(`[server][get][${req.url}]`, e);
        const { status, body } = authzErrorStatus(e);
        return json_response(body, status);
    }
}
