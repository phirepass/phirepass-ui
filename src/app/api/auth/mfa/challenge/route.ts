import { readMfaChallenge } from '@/app/lib/auth';
import { json_response } from '@/app/lib/framework';
import { verifySecondFactor } from '@/app/lib/mfa';
import { outcomeResponse, readSubmittedCode } from '@/app/lib/mfa-outcome';
import { mfaGate } from '@/lib/mfa-feature';
import { sessionCookies, signedInDestination } from '@/app/lib/sign-in';

/**
 * The second half of sign-in: turns a challenge cookie plus a correct code into
 * a real session.
 *
 * The account is taken from the signed challenge token, never from the request
 * body — otherwise this endpoint would let anyone name a user id and start
 * guessing codes at it. No session exists yet, so `verifyToken` cannot be the
 * guard here; the challenge token is, and it is minted only by the OAuth
 * callback, expires in ten minutes, and is refused anywhere a session is
 * required.
 *
 * The challenge cookie is cleared on success and left in place on a wrong code,
 * so a mistyped digit is a retry rather than a restart of the whole sign-in.
 */
export async function POST(req: Request) {
    const gate = mfaGate();
    if (gate) return gate;

    try {
        const challenge = await readMfaChallenge();
        if (!challenge) {
            return json_response(
                { error: 'This sign-in has expired. Start again.', outcome: 'expired' },
                401,
            );
        }

        const code = readSubmittedCode(await req.json().catch(() => null));
        if (!code) return outcomeResponse('invalid');

        const outcome = await verifySecondFactor(challenge.userId, code);
        if (outcome !== 'ok') return outcomeResponse(outcome);

        // The same hand-off the OAuth callback makes, for the account that had
        // a second factor in the way.
        const headers = new Headers({ 'Content-Type': 'application/json' });
        for (const cookie of sessionCookies(challenge.userId, challenge.provider)) {
            headers.append('Set-Cookie', cookie);
        }
        const redirect = signedInDestination(req.headers.get('cookie'));

        return new Response(JSON.stringify({ redirect }), {
            status: 200,
            headers,
        });
    } catch (e) {
        console.warn(`[server][post][${req.url}]`, e);
        return json_response({ error: 'Server error' }, 500);
    }
}
