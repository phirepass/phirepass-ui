import type { RegistrationResponseJSON } from '@simplewebauthn/server';

import { verifyToken } from '@/app/lib/auth';
import { endCeremonyCookie, finishRegistration, normalizeName } from '@/app/lib/passkeys';
import { jsonWithCookies, passkeyFailure, readCredential } from '@/app/lib/passkey-route';

/** Finishes adding a passkey: verifies the authenticator's response and stores it. */
export async function POST(req: Request) {
    const done = [endCeremonyCookie()];

    try {
        const user = await verifyToken();

        const body = await req.json().catch(() => null);
        const response = readCredential<RegistrationResponseJSON>(body);
        if (!response) {
            return jsonWithCookies({ error: 'Missing passkey response.' }, 400, done);
        }

        const name = normalizeName((body as { name?: unknown }).name);
        const passkey = await finishRegistration(req, user.id, response, name);

        return jsonWithCookies({ passkey }, 201, done);
    } catch (e) {
        return passkeyFailure(e, req, done);
    }
}
