import { verifyToken } from '@/app/lib/auth';
import { isMfaEnabled, verifyTotpForUser } from '@/app/lib/mfa';
import { outcomeResponse, readSubmittedCode } from '@/app/lib/mfa-outcome';
import { startRegistration } from '@/app/lib/passkeys';
import { jsonWithCookies, passkeyFailure } from '@/app/lib/passkey-route';
import { IS_MFA_ENABLED } from '@/lib/mfa-feature';

/**
 * Starts adding a passkey: returns the options for `navigator.credentials.create`.
 *
 * On an account with TOTP on, a current code is required first. A passkey
 * outlives the session that adds it, so without this a stolen session cookie
 * could turn itself into permanent access. A TOTP code only, not a recovery
 * code, as with regenerating recovery codes: spending the last way back in to
 * add another is not a trade worth offering.
 */
export async function POST(req: Request) {
    try {
        const user = await verifyToken();

        if (IS_MFA_ENABLED && (await isMfaEnabled(user.id))) {
            const code = readSubmittedCode(await req.json().catch(() => null));
            if (!code) {
                return jsonWithCookies(
                    { error: 'Enter a code from your authenticator to add a passkey.', outcome: 'code_required' },
                    403,
                );
            }

            const outcome = await verifyTotpForUser(user.id, code);
            if (outcome !== 'ok') return outcomeResponse(outcome);
        }

        const { options, cookie } = await startRegistration(req, user);
        return jsonWithCookies(options, 200, [cookie]);
    } catch (e) {
        return passkeyFailure(e, req);
    }
}
