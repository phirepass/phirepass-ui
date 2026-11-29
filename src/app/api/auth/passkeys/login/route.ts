import type { AuthenticationResponseJSON } from '@simplewebauthn/server';

import { endCeremonyCookie, finishSignIn } from '@/app/lib/passkeys';
import { jsonWithCookies, passkeyFailure, readCredential } from '@/app/lib/passkey-route';
import { bootstrapMembership, sessionCookies, signedInDestination } from '@/app/lib/sign-in';

/**
 * Finishes a passkey sign-in and starts the session.
 *
 * No TOTP code follows, even on an account that has one: the passkey was
 * unlocked with Face ID, a fingerprint or the device PIN, so it is already two
 * factors. See `passkeys.ts`.
 *
 * It ends the same way the GitHub callback does (`sign-in.ts`), so invitations,
 * a parked service and the workspace bootstrap all work the same whichever way
 * the person came in.
 */
export async function POST(req: Request) {
    const done = [endCeremonyCookie()];

    try {
        const response = readCredential<AuthenticationResponseJSON>(
            await req.json().catch(() => null),
        );
        if (!response) {
            return jsonWithCookies({ error: 'Missing passkey response.' }, 400, done);
        }

        const user = await finishSignIn(req, response);
        await bootstrapMembership(user, `post][${req.url}`);

        return jsonWithCookies(
            { redirect: signedInDestination(req.headers.get('cookie')) },
            200,
            [...done, ...sessionCookies(user.id, 'passkey')],
        );
    } catch (e) {
        return passkeyFailure(e, req, done);
    }
}
