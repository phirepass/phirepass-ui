import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import pg from 'pg';

import { base } from './migrations/000-base.ts';
import { organizations } from './migrations/001-organizations.ts';
import { uptime } from './migrations/002-uptime.ts';
import { monitorDailyRollup } from './migrations/011-monitor-daily-rollup.ts';

/**
 * `monitor_check_daily` always equals a GROUP BY over the raw checks it was
 * built from — after the backfill, after re-runs, across UTC midnight, for
 * batches, and under concurrent writers. Opt-in like the other `*.db.test.ts`.
 */
const PG_TEST_URL = process.env.PG_TEST_URL;
const SCHEMA = 'monitor_daily_rollup_test';

/** The rollup rebuilt from scratch, in the rollup's own shape. */
const FROM_RAW = `SELECT monitor_id, (checked_at AT TIME ZONE 'UTC')::date AS day,
        count(*)::int AS checks,
        (count(*) FILTER (WHERE status = 'down'))::int AS down_checks,
        (count(*) FILTER (WHERE status = 'unknown'))::int AS unknown_checks,
        (count(*) FILTER (WHERE status = 'degraded'))::int AS degraded_checks,
        coalesce(sum(latency_ms), 0)::bigint AS latency_sum,
        count(latency_ms)::int AS latency_n
    FROM monitor_checks GROUP BY 1, 2`;

const ROLLUP = `SELECT monitor_id, day, checks, down_checks, unknown_checks, degraded_checks,
        latency_sum, latency_n FROM monitor_check_daily`;

/** The statement `write_probe_result` runs (`phirepass-rs/server/src/db/postgres.rs`). */
const SERVER_INSERT = `INSERT INTO monitor_checks
        (monitor_id, checked_at, status, latency_ms, status_code, error, reason)
    VALUES ($1, $2, $3, $4, NULL, NULL, NULL)`;

describe('monitor_check_daily, against Postgres', { skip: PG_TEST_URL ? false : 'set PG_TEST_URL to run' }, () => {
    let client: pg.Client;
    let monitors: string[] = [];

    const connect = async () => {
        const c = new pg.Client({ connectionString: PG_TEST_URL });
        await c.connect();
        await c.query(`SET search_path TO ${SCHEMA}, public`);
        await c.query(`SET client_min_messages TO warning`);
        return c;
    };

    const assertMatchesRaw = async (message: string) => {
        const drift = await client.query(
            `(${FROM_RAW} EXCEPT ${ROLLUP}) UNION ALL (${ROLLUP} EXCEPT ${FROM_RAW})`,
        );
        assert.equal(drift.rowCount, 0, `${message}: ${JSON.stringify(drift.rows.slice(0, 3))}`);
    };

    before(async () => {
        const admin = new pg.Client({ connectionString: PG_TEST_URL });
        await admin.connect();
        await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
        await admin.query(`CREATE SCHEMA ${SCHEMA}`);
        await admin.end();
        client = await connect();
    });

    after(async () => {
        await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
        await client.end();
    });

    test('a single first boot leaves monitors.org_id in place', async () => {
        // The three that matter here, once each, in index.ts order: the gap was
        // 001 skipping a column on a table only 002 creates.
        for (const migration of [base, organizations, uptime, monitorDailyRollup]) {
            await client.query(migration.sql);
        }

        const column = await client.query(`SELECT 1 FROM information_schema.columns
            WHERE table_schema = $1 AND table_name = 'monitors' AND column_name = 'org_id'`, [SCHEMA]);
        assert.equal(column.rowCount, 1, 'creating a monitor must not need a second boot');
    });

    test('the one-time backfill matches the raw rows, and a re-run adds nothing', async () => {
        await client.query(`DROP TRIGGER monitor_checks_rollup ON monitor_checks`);
        await client.query(`DROP TABLE monitor_check_daily`);

        await client.query(`INSERT INTO users (id, provider, email, username, avatar_url)
            VALUES (gen_random_uuid(), 'test', 'r@rollup.test', 'r', '')`);
        await client.query(`INSERT INTO nodes (user_id, public_key) SELECT id, 'pk-rollup' FROM users`);
        monitors = (await client.query(`INSERT INTO monitors (user_id, node_id, name, kind, target, next_check_at)
            SELECT n.user_id, n.id, 'm' || g, 'http', 'https://x.test', now()
            FROM nodes n, generate_series(1, 4) g RETURNING id`)).rows.map((r) => r.id as string);

        // History written before the trigger existed, NULL latencies included.
        await client.query(`INSERT INTO monitor_checks (monitor_id, checked_at, status, latency_ms)
            SELECT m, now() - make_interval(mins => g * 37),
                   (ARRAY['up','down','degraded','unknown'])[1 + g % 4],
                   CASE WHEN g % 4 = 3 THEN NULL ELSE g END
            FROM unnest($1::uuid[]) m, generate_series(1, 400) g`, [monitors]);

        await client.query(monitorDailyRollup.sql);
        await assertMatchesRaw('after the backfill');

        await client.query(monitorDailyRollup.sql);
        await client.query(monitorDailyRollup.sql);
        await assertMatchesRaw('after two more boots');
    });

    test('server-shaped single inserts, batches and UTC midnight all roll up', async () => {
        const [a, b] = monitors;
        await client.query(SERVER_INSERT, [a, '2026-03-09T23:59:59.999Z', 'up', 120]);
        await client.query(SERVER_INSERT, [a, '2026-03-10T00:00:00.000Z', 'down', null]);
        await client.query(SERVER_INSERT, [b, '2026-03-10T00:00:00.000Z', 'unknown', null]);

        // The offline sweep's shape: one statement, many monitors.
        await client.query(`INSERT INTO monitor_checks (monitor_id, checked_at, status, error)
            SELECT m, now(), 'unknown', 'Agent was not connected' FROM unnest($1::uuid[]) m`, [monitors]);

        await assertMatchesRaw('after mixed writes');

        const split = await client.query(`SELECT day::text, checks FROM monitor_check_daily
            WHERE monitor_id = $1 AND day IN ('2026-03-09', '2026-03-10') ORDER BY day`, [a]);
        assert.deepEqual(split.rows, [{ day: '2026-03-09', checks: 1 }, { day: '2026-03-10', checks: 1 }]);
    });

    test('concurrent writers on the same monitors neither deadlock nor lose counts', async () => {
        const writers = await Promise.all(Array.from({ length: 6 }, connect));
        try {
            await Promise.all(writers.map(async (writer, w) => {
                for (let i = 0; i < 40; i++) {
                    // Alternate orders so naive per-row locking would deadlock.
                    const order = (i + w) % 2 === 0 ? monitors : [...monitors].reverse();
                    await writer.query('BEGIN');
                    await writer.query(`INSERT INTO monitor_checks (monitor_id, checked_at, status, latency_ms)
                        SELECT m, now(), 'up', 10 FROM unnest($1::uuid[]) WITH ORDINALITY AS t(m, o) ORDER BY o`,
                    [order]);
                    await writer.query(SERVER_INSERT, [order[0], new Date(), 'degraded', 900]);
                    await writer.query('COMMIT');
                }
            }));
        } finally {
            await Promise.all(writers.map((writer) => writer.end()));
        }

        await assertMatchesRaw('after six concurrent writers');
    });

    test('deleting a monitor takes its rollup with it', async () => {
        const doomed = monitors[3];
        await client.query('DELETE FROM monitors WHERE id = $1', [doomed]);
        const left = await client.query('SELECT 1 FROM monitor_check_daily WHERE monitor_id = $1', [doomed]);
        assert.equal(left.rowCount, 0);
    });
});
