import { buildAuthCookie, clearMfaChallengeCookie, cookieDomain, signSession } from './auth';
import { ensurePersonalOrg } from './authz';
import { invitePath, PENDING_INVITATION_COOKIE, readCookie } from './invitation-link';
import { claimInvitations } from './org';
import { clearServiceReturnCookie, safeServiceUrl, SERVICE_RETURN_COOKIE } from './service-return';

/**
 * The last steps of a sign-in, whichever way it was done.
 *
 * There are three ways in: GitHub with no second factor, GitHub followed by a
 * code, and a passkey. Each one used to finish the sign-in itself, and a step
 * that one of them forgot would quietly not happen for anyone who signed in
 * that way. So all of them finish here.
 */

/** Every session lasts a week, however it was started. */
export const SESSION_SECONDS = 7 * 24 * 60 * 60;

/**
 * Puts the account in an organisation before it has a session.
 *
 * Invitations are claimed first, so somebody who was asked into a team lands in
 * that team rather than in a personal workspace they will never open.
 * `ensurePersonalOrg` then creates a workspace only for an account that joined
 * nothing. It is a no-op for everybody else.
 *
 * Neither may fail the sign-in. An account with no membership is repaired by
 * `requireSession` on its first authenticated request, so the worst an outage
 * here costs is one extra query later, not a person who cannot get in.
 */
export async function bootstrapMembership(
    user: { id: string; email: string },
    context: string,
): Promise<void> {
    try {
        await claimInvitations(user.id, user.email);
        await ensurePersonalOrg(user.id);
    } catch (error) {
        console.warn(`[server][${context}] organisation bootstrap deferred:`, error);
    }
}

/**
 * Where a newly signed-in browser goes: a service parked by `/auth/return`
 * first, because reaching it is why this sign-in started; then an invitation
 * opened before signing in; otherwise the dashboard.
 *
 * `claimInvitations` has usually granted the invitation already, since it
 * claims by address. It does not move somebody who is already settled in
 * another workspace, though, and opening the link is that person saying where
 * they want to be, so `/invite/[token]` still gets to land them there.
 */
export function signedInDestination(cookieHeader: string | null): string {
    const pending = readCookie(cookieHeader, PENDING_INVITATION_COOKIE);
    const service = safeServiceUrl(readCookie(cookieHeader, SERVICE_RETURN_COOKIE));

    return service ?? (pending ? invitePath(pending) : '/dashboard/nodes');
}

/**
 * The `Set-Cookie` values that start the session: the session itself, plus
 * clearing whatever the sign-in left behind on the way.
 *
 * `provider` records how the person signed in (`github`, `passkey`).
 */
export function sessionCookies(userId: string, provider: string): string[] {
    const domain = cookieDomain();
    const session = signSession(userId, provider, SESSION_SECONDS);

    return [
        buildAuthCookie(session, SESSION_SECONDS, domain),
        clearMfaChallengeCookie(domain),
        clearServiceReturnCookie(),
    ];
}
