import { verifyToken } from '@/app/lib/auth';
import { isMfaEnabled } from '@/app/lib/mfa';
import { listPasskeys } from '@/app/lib/passkeys';
import { jsonWithCookies, passkeyFailure } from '@/app/lib/passkey-route';
import { IS_MFA_ENABLED } from '@/lib/mfa-feature';

export const dynamic = 'force-dynamic';

/**
 * The signed-in account's passkeys, for Settings.
 *
 * `code_required` tells the sheet whether to ask for a TOTP code before adding
 * one, so it can show the field up front instead of finding out from a 403.
 */
export async function GET(req: Request) {
    try {
        const user = await verifyToken();
        const [passkeys, codeRequired] = await Promise.all([
            listPasskeys(user.id),
            IS_MFA_ENABLED ? isMfaEnabled(user.id) : Promise.resolve(false),
        ]);

        return jsonWithCookies({ passkeys, code_required: codeRequired }, 200);
    } catch (e) {
        return passkeyFailure(e, req);
    }
}
