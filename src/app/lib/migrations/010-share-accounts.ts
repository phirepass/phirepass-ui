import type { Migration } from './types';

/**
 * Which accounts a share lets its grantee sign in as (PHSS-SEC-004).
 *
 * `006-share-scope` chose *which services* a share opens; this chooses *which
 * accounts* on the machine the grantee may use through them. Without it,
 * lending somebody a shell lent them every account whose password they knew,
 * root included.
 *
 * **Empty means any account**, which is what every existing row granted the
 * day before, so the column backfills itself. Names are compared exactly by the
 * server (`share_account_refusal` in phirepass-rs), as sshd compares them.
 *
 * The service's own `login` policy (in `nodes.settings`) still applies to
 * everyone; a share can only narrow within it.
 *
 * 010, not 007: an earlier 007 was written and reverted, and reusing the
 * number would make any database that recorded it skip this one.
 */
export const shareAccounts: Migration = {
    id: '010-share-accounts',
    description: 'node_shares.accounts: lend a shell as one account, not all of them',
    sql: `
ALTER TABLE node_shares
    ADD COLUMN IF NOT EXISTS accounts text[] NOT NULL DEFAULT '{}';
`,
};
