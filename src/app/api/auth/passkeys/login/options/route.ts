import { startSignIn } from '@/app/lib/passkeys';
import { jsonWithCookies, passkeyFailure } from '@/app/lib/passkey-route';

/**
 * Starts a passkey sign-in: returns the options for `navigator.credentials.get`.
 *
 * Reachable without a session, by design. It reveals nothing about any
 * account: the options carry no credential list, only a fresh challenge.
 */
export async function POST(req: Request) {
    try {
        const { options, cookie } = await startSignIn(req);
        return jsonWithCookies(options, 200, [cookie]);
    } catch (e) {
        return passkeyFailure(e, req);
    }
}
