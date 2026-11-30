/**
 * Which accounts an SSH or SFTP session may sign in as (PHSS-SEC-004).
 *
 * Two rules use this shape. A **service's** `login` policy is enforced by the
 * agent for everyone, owner included (`Service::login_refusal` in
 * phirepass-rs). A **share's** `accounts` narrows that further for one grantee,
 * enforced by the server when they open a tunnel (`share_account_refusal`).
 *
 * Account names are compared exactly, as sshd does: `Deploy` and `deploy` are
 * different users. No imports, so `node --test` can run the rules directly.
 */

/** A service's login policy as stored in `nodes.settings` and sent to the agent. */
export interface LoginPolicy {
    /** Exact account names allowed. Empty means any account. */
    allowed_users: string[];
    /** Refuse `root` whatever `allowed_users` says. */
    deny_root: boolean;
}

/**
 * Account names out of what somebody typed: split on commas, spaces or new
 * lines, trimmed, blanks dropped, duplicates collapsed, order kept.
 */
export function parseAccounts(text: string): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of text.split(/[\s,]+/)) {
        const name = raw.trim();
        if (name && !seen.has(name)) {
            seen.add(name);
            out.push(name);
        }
    }
    return out;
}

/** The reverse of {@link parseAccounts}, for filling an input. */
export function formatAccounts(accounts: readonly string[]): string {
    return accounts.join(', ');
}

/**
 * The longest an account name may be, and what it may contain. POSIX allows
 * more than this, but nothing a person would type into a share does, and a
 * bound keeps a share row from carrying arbitrary text.
 */
const ACCOUNT = /^[A-Za-z0-9._][A-Za-z0-9._-]{0,63}\$?$/;

export function isValidAccount(name: string): boolean {
    return ACCOUNT.test(name);
}

/**
 * A stored service's policy, or `null` when it has none, read defensively
 * from settings JSON a different build may have written.
 */
export function readLoginPolicy(raw: unknown): LoginPolicy | null {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const value = raw as Record<string, unknown>;
    const users = Array.isArray(value.allowed_users)
        ? value.allowed_users.filter((u): u is string => typeof u === 'string')
        : [];
    return { allowed_users: users, deny_root: value.deny_root === true };
}
