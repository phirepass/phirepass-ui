import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import {
    generateAuthenticationOptions,
    generateRegistrationOptions,
    verifyAuthenticationResponse,
    verifyRegistrationResponse,
    type AuthenticationResponseJSON,
    type PublicKeyCredentialCreationOptionsJSON,
    type PublicKeyCredentialRequestOptionsJSON,
    type RegistrationResponseJSON,
} from '@simplewebauthn/server';

import { query } from './db';
import { getRedisClient } from './redis';
import { effectiveRequestUrl } from './request-url';

/**
 * Passkeys (WebAuthn): signing in with Face ID, Touch ID, a fingerprint or a
 * security key.
 *
 * **A passkey is a whole sign-in, not a second factor.** The options here
 * require user verification, so the authenticator only signs after it has
 * checked the person (biometric or device PIN). That already makes it two
 * factors: the device you have and the face, finger or PIN that unlocks it. A
 * passkey sign-in goes straight to a session, and an account with TOTP on is
 * not asked for a code as well.
 *
 * **Adding a passkey is guarded like changing 2FA.** A passkey keeps working
 * after the session that added it has gone, so a stolen session cookie that
 * could add one would become permanent access. When the account has TOTP on,
 * registration asks for a code first, just as turning 2FA off does.
 *
 * **Accounts are still made by GitHub.** A passkey can only be added from a
 * signed-in session, so every account that has one signed in with GitHub
 * first.
 */

const RP_NAME = 'Phirepass';

/** The cookie that ties a ceremony's response to the challenge it was given. */
const CEREMONY_COOKIE = 'phirepass_passkey_ceremony';

/** The browser's own timeout is 60s. This leaves room for a slow Face ID. */
const CEREMONY_TTL_SECONDS = 5 * 60;

/** Enough for a phone, a laptop, a couple of security keys and spares. */
export const MAX_PASSKEYS_PER_USER = 20;

export const NAME_MAX_LENGTH = 64;

type Ceremony =
    | { kind: 'register'; challenge: string; userId: string }
    | { kind: 'login'; challenge: string };

export type PasskeySummary = {
    id: string;
    name: string;
    device_type: 'singleDevice' | 'multiDevice';
    backed_up: boolean;
    created_at: string;
    last_used_at: string | null;
};

export class PasskeyError extends Error {
    constructor(
        message: string,
        readonly status: number,
    ) {
        super(message);
    }
}

// ─── Relying party ──────────────────────────────────────────────────────────

/**
 * The relying party ID and the origins a response may come from.
 *
 * **The RP ID must never change once passkeys exist.** Every passkey is bound
 * to it, and a different one makes all of them unusable at once. It defaults
 * to the host the dashboard is served on; `WEBAUTHN_RP_ID` pins it, and should
 * be set in production so a change of hostname does not quietly sign everyone's
 * passkeys out.
 *
 * Taking the default from the request (forwarded headers included) is safe:
 * the browser will only sign for an RP ID that is the page's own domain or a
 * parent of it. A request that lies about its host gets an RP ID that none of
 * the stored credentials were made for.
 */
export function relyingParty(req: Request): { rpID: string; origins: string[] } {
    const url = effectiveRequestUrl(req);

    const rpID = process.env.WEBAUTHN_RP_ID?.trim() || url.hostname;
    const configured = (process.env.WEBAUTHN_ORIGINS ?? '')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);

    return { rpID, origins: configured.length > 0 ? configured : [url.origin] };
}

// ─── Ceremony state ─────────────────────────────────────────────────────────

/**
 * The challenge lives in Redis and is read with GETDEL, so each one can be
 * answered exactly once. Many passkeys report a signature counter of 0, which
 * gives no replay protection, so a single-use challenge is what makes a
 * captured response worthless.
 *
 * The browser only holds a random handle to it, in an HttpOnly cookie scoped
 * to these endpoints.
 */
function ceremonyKey(handle: string): string {
    return `passkey:ceremony:${handle}`;
}

async function redisOrFail() {
    const redis = await getRedisClient();
    if (!redis) throw new PasskeyError('Passkeys need Redis, and it is not configured.', 503);
    return redis;
}

function ceremonyCookie(value: string, maxAge: number): string {
    const parts = [
        `${CEREMONY_COOKIE}=${value}`,
        'Path=/api/auth/passkeys',
        'HttpOnly',
        'SameSite=Strict',
        `Max-Age=${maxAge}`,
    ];
    if (process.env.NODE_ENV === 'production') parts.push('Secure');
    return parts.join('; ');
}

/** Stores the challenge and returns the `Set-Cookie` that points at it. */
async function beginCeremony(ceremony: Ceremony): Promise<string> {
    const redis = await redisOrFail();
    const handle = crypto.randomBytes(24).toString('base64url');

    await redis.set(ceremonyKey(handle), JSON.stringify(ceremony), { EX: CEREMONY_TTL_SECONDS });

    return ceremonyCookie(handle, CEREMONY_TTL_SECONDS);
}

/** The ceremony this browser started, consumed. `null` if it expired or was used. */
async function takeCeremony<K extends Ceremony['kind']>(
    kind: K,
): Promise<Extract<Ceremony, { kind: K }> | null> {
    const handle = (await cookies()).get(CEREMONY_COOKIE)?.value;
    if (!handle || !/^[A-Za-z0-9_-]{16,64}$/.test(handle)) return null;

    const redis = await redisOrFail();
    const raw = await redis.getDel(ceremonyKey(handle));
    if (typeof raw !== 'string') return null;

    try {
        const ceremony = JSON.parse(raw) as Ceremony;
        return ceremony.kind === kind ? (ceremony as Extract<Ceremony, { kind: K }>) : null;
    } catch {
        return null;
    }
}

/** Clears the handle once its ceremony is done, whatever the outcome. */
export function endCeremonyCookie(): string {
    return ceremonyCookie('', 0);
}

// ─── Storage ────────────────────────────────────────────────────────────────

type PasskeyRow = {
    id: string;
    user_id: string;
    public_key: Buffer;
    counter: string;
    transports: string[];
};

export async function listPasskeys(userId: string): Promise<PasskeySummary[]> {
    const result = await query(
        `SELECT id, name, device_type, backed_up, created_at, last_used_at
           FROM user_passkeys
          WHERE user_id = $1
          ORDER BY created_at`,
        [userId],
    );

    return result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        device_type: row.device_type,
        backed_up: row.backed_up,
        created_at: new Date(row.created_at).toISOString(),
        last_used_at: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
    }));
}

export function normalizeName(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.replace(/\s+/g, ' ').trim();
    if (trimmed.length === 0 || trimmed.length > NAME_MAX_LENGTH) return null;
    return trimmed;
}

/** `true` if a passkey of this user's was renamed. */
export async function renamePasskey(userId: string, id: string, name: string): Promise<boolean> {
    const result = await query(
        'UPDATE user_passkeys SET name = $3 WHERE user_id = $1 AND id = $2',
        [userId, id, name],
    );
    return (result.rowCount ?? 0) > 0;
}

/** `true` if a passkey of this user's was removed. */
export async function deletePasskey(userId: string, id: string): Promise<boolean> {
    const result = await query('DELETE FROM user_passkeys WHERE user_id = $1 AND id = $2', [
        userId,
        id,
    ]);
    return (result.rowCount ?? 0) > 0;
}

// ─── Registration ───────────────────────────────────────────────────────────

/**
 * The WebAuthn user handle for an account: its UUID's bytes.
 *
 * Opaque on purpose. The spec forbids putting an email in it, since it is
 * stored on the authenticator and can be read back without the user's
 * consent.
 */
function userHandle(userId: string): Uint8Array<ArrayBuffer> {
    return new Uint8Array(Buffer.from(userId.replace(/-/g, ''), 'hex'));
}

function userIdFromHandle(handle: string): string | null {
    const hex = Buffer.from(handle, 'base64url').toString('hex');
    if (hex.length !== 32) return null;
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function startRegistration(
    req: Request,
    user: { id: string; email: string | null; username: string | null },
): Promise<{ options: PublicKeyCredentialCreationOptionsJSON; cookie: string }> {
    const existing = await query(
        'SELECT id, transports FROM user_passkeys WHERE user_id = $1',
        [user.id],
    );

    if (existing.rows.length >= MAX_PASSKEYS_PER_USER) {
        throw new PasskeyError(
            `You already have ${MAX_PASSKEYS_PER_USER} passkeys. Remove one before adding another.`,
            409,
        );
    }

    const label = user.email || user.username || 'Phirepass account';
    const { rpID } = relyingParty(req);

    const options = await generateRegistrationOptions({
        rpName: RP_NAME,
        rpID,
        userID: userHandle(user.id),
        userName: label,
        userDisplayName: user.username || label,
        attestationType: 'none',
        // The browser greys out authenticators that already hold one, so the
        // same phone cannot be added twice under two names.
        excludeCredentials: existing.rows.map((row) => ({
            id: row.id as string,
            transports: row.transports as string[],
        })),
        authenticatorSelection: {
            // Discoverable, so sign-in needs no username: the browser lists the
            // passkeys it holds for this site and the person picks one.
            residentKey: 'required',
            requireResidentKey: true,
            userVerification: 'required',
        },
    });

    const cookie = await beginCeremony({
        kind: 'register',
        challenge: options.challenge,
        userId: user.id,
    });

    return { options, cookie };
}

function defaultName(friendlyNames: unknown): string {
    if (friendlyNames && typeof friendlyNames === 'object') {
        const names = friendlyNames as Record<string, unknown>;
        const name = names['en-US'] ?? names.en ?? Object.values(names)[0];
        const normalized = normalizeName(name);
        if (normalized) return normalized;
    }
    return 'Passkey';
}

export async function finishRegistration(
    req: Request,
    userId: string,
    response: RegistrationResponseJSON,
    requestedName: string | null,
): Promise<PasskeySummary> {
    const ceremony = await takeCeremony('register');
    if (!ceremony || ceremony.userId !== userId) {
        throw new PasskeyError('This took too long. Try adding the passkey again.', 400);
    }

    const { rpID, origins } = relyingParty(req);

    let verification;
    try {
        verification = await verifyRegistrationResponse({
            response,
            expectedChallenge: ceremony.challenge,
            expectedOrigin: origins,
            expectedRPID: rpID,
            requireUserVerification: true,
        });
    } catch (error) {
        console.warn('[passkeys] registration rejected:', error);
        throw new PasskeyError('That passkey could not be verified. Try again.', 400);
    }

    if (!verification.verified) {
        throw new PasskeyError('That passkey could not be verified. Try again.', 400);
    }

    const info = verification.registrationInfo;
    const name =
        requestedName ?? defaultName(info.passkeyProviderMetadata?.friendlyNames);

    // The limit is checked again here because two tabs could each have started
    // a registration under it. One statement, so the count and the insert
    // cannot interleave with another request on the shared client.
    const result = await query(
        `INSERT INTO user_passkeys (id, user_id, public_key, counter, transports, device_type, backed_up, name)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8
          WHERE (SELECT count(*) FROM user_passkeys WHERE user_id = $2) < $9
         ON CONFLICT (id) DO NOTHING
         RETURNING id, name, device_type, backed_up, created_at, last_used_at`,
        [
            info.credential.id,
            userId,
            Buffer.from(info.credential.publicKey),
            info.credential.counter,
            response.response.transports ?? info.credential.transports ?? [],
            info.credentialDeviceType,
            info.credentialBackedUp,
            name,
            MAX_PASSKEYS_PER_USER,
        ],
    );

    const row = result.rows[0];
    if (!row) {
        throw new PasskeyError('That passkey is already registered, or you have reached the limit.', 409);
    }

    return {
        id: row.id,
        name: row.name,
        device_type: row.device_type,
        backed_up: row.backed_up,
        created_at: new Date(row.created_at).toISOString(),
        last_used_at: null,
    };
}

// ─── Sign-in ────────────────────────────────────────────────────────────────

export async function startSignIn(
    req: Request,
): Promise<{ options: PublicKeyCredentialRequestOptionsJSON; cookie: string }> {
    const { rpID } = relyingParty(req);

    // No allowCredentials: nobody is known yet. The browser offers whichever
    // of its passkeys belong to this RP ID.
    const options = await generateAuthenticationOptions({
        rpID,
        userVerification: 'required',
    });

    const cookie = await beginCeremony({ kind: 'login', challenge: options.challenge });

    return { options, cookie };
}

/**
 * Checks a sign-in response and returns the account it proves, or throws.
 *
 * Every failure gives the same message, so this endpoint cannot be used to ask
 * which credential IDs exist.
 */
export async function finishSignIn(
    req: Request,
    response: AuthenticationResponseJSON,
): Promise<{ id: string; email: string }> {
    const refused = new PasskeyError('That passkey could not be used to sign in.', 401);

    const ceremony = await takeCeremony('login');
    if (!ceremony) {
        throw new PasskeyError('This took too long. Try signing in again.', 400);
    }

    if (typeof response?.id !== 'string' || response.id.length > 1366) throw refused;

    const found = await query(
        `SELECT p.id, p.user_id, p.public_key, p.counter, p.transports, u.email
           FROM user_passkeys p
           JOIN users u ON u.id = p.user_id
          WHERE p.id = $1`,
        [response.id],
    );
    const row = found.rows[0] as (PasskeyRow & { email: string }) | undefined;
    if (!row) throw refused;

    // The authenticator returns the handle it was registered with. It has to
    // name the same account as the row, or this is not that account's passkey.
    const handle = response.response?.userHandle;
    if (handle && userIdFromHandle(handle) !== row.user_id) throw refused;

    const { rpID, origins } = relyingParty(req);

    let verification;
    try {
        verification = await verifyAuthenticationResponse({
            response,
            expectedChallenge: ceremony.challenge,
            expectedOrigin: origins,
            expectedRPID: rpID,
            requireUserVerification: true,
            credential: {
                id: row.id,
                publicKey: new Uint8Array(row.public_key),
                counter: Number(row.counter),
                transports: row.transports,
            },
        });
    } catch (error) {
        // Includes a counter that went backwards: a cloned authenticator.
        console.warn('[passkeys] sign-in rejected:', error);
        throw refused;
    }

    if (!verification.verified) throw refused;

    const info = verification.authenticationInfo;
    await query(
        `UPDATE user_passkeys
            SET counter = $2, backed_up = $3, last_used_at = now()
          WHERE id = $1`,
        [row.id, info.newCounter, info.credentialBackedUp],
    );

    return { id: row.user_id, email: row.email };
}
