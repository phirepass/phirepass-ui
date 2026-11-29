import type { Migration } from './types';

/**
 * Passkeys: `user_passkeys`, one row per WebAuthn credential an account has
 * registered.
 *
 * A passkey is a full sign-in on its own. The authenticator has to verify the
 * person (Face ID, a fingerprint, the device PIN) before it signs, so a passkey
 * is already two factors, the device and the person holding it, and it goes
 * straight to a session without asking for a TOTP code. See `passkeys.ts`.
 *
 * Only the public key is stored. A dump of this table cannot be used to sign
 * in, so nothing in it is encrypted.
 */
export const passkeys: Migration = {
    id: '009-passkeys',
    description: 'WebAuthn passkeys for signing in with Face ID, Touch ID or a fingerprint',
    sql: `
CREATE TABLE IF NOT EXISTS user_passkeys (
    -- The credential ID, base64url, as the browser reports it. It is globally
    -- unique by construction, and sign-in looks the passkey up by it without
    -- knowing who the user is yet, so it is the primary key.
    id            text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 1366),
    user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,

    -- The COSE public key, as the authenticator encoded it.
    public_key    bytea NOT NULL,

    -- The signature counter. Many passkeys always report 0, and for those this
    -- stays 0. A non-zero counter that goes backwards means the credential was
    -- cloned, and the sign-in is refused.
    counter       bigint NOT NULL DEFAULT 0 CHECK (counter >= 0),

    -- Hints for the browser (internal, hybrid, usb...), handed back when the
    -- same account registers another passkey so it is not offered twice.
    transports    text[] NOT NULL DEFAULT '{}',

    -- multiDevice for a synced passkey (iCloud Keychain, Google Password
    -- Manager), singleDevice for one that lives in a single security key.
    device_type   text NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
    backed_up     boolean NOT NULL DEFAULT false,

    -- What Settings calls it. Defaults to the password manager's own name when
    -- the authenticator says which one it is.
    name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 64),

    last_used_at  timestamptz,
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_passkeys_user_id_idx ON user_passkeys (user_id);
`,
};
