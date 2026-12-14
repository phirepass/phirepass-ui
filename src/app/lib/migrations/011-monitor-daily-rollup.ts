import type { Migration } from './types';

/**
 * Per-monitor, per-UTC-day check counts, kept current by a trigger.
 *
 * The daily strips on the monitor pages used to be a GROUP BY over raw
 * monitor_checks on every read. The plan was already as good as raw rows allow
 * (index-only, no heap fetches), but every 15-second poll re-folded up to 30 days
 * of history that can never change again: measured against 800 monitors and
 * 4.4M checks, the overview strip alone read 1.3M index entries and took ~485 ms
 * per call, ~90% of all database time the dashboard spent. That cost grows with
 * monitors x days, so it was the dominant load on the database and the first
 * thing to get worse as accounts grew.
 *
 * Reading this table instead is one row per monitor per day.
 *
 * **A trigger, not application code.** Checks are written by the Rust server
 * (write_probe_result) and by the uptime-offline-sweep pg_cron job, and a
 * rollup each writer had to remember would drift the first time a third one
 * appeared. It is statement-level with a transition table, so the sweep's
 * batch of up to 500 inserts costs one aggregate upsert rather than 500, and it
 * upserts in (monitor_id, day) order so two concurrent batches take row locks
 * in the same order and cannot deadlock.
 *
 * **Inserts only.** The nightly prune deletes raw checks past 30 days, and the
 * rollup deliberately keeps them: the strip shows history, and a day does not
 * stop having happened because its raw rows were reclaimed. Deleting a monitor
 * cascades here through the foreign key. The rollup has its own, much longer
 * retention job below.
 *
 * **Days are UTC**, named explicitly. buildDaily keys buckets by
 * toISOString(), which is UTC, while the raw GROUP BY used the session time
 * zone; the two only agreed because the hosted database runs in UTC.
 *
 * The backfill runs once: only in the boot that installs the trigger, under a
 * SHARE ROW EXCLUSIVE lock that holds off check inserts until this migration
 * commits, so no check is both backfilled and counted by the trigger, and none
 * lands in the gap between the two. Re-runs find the trigger and skip it.
 *
 * Also repairs a fresh-install ordering gap: 001-organizations adds
 * monitors.org_id only when monitors already exists, but monitors is created by
 * 002, so on an empty database the column appeared only on the second boot and
 * creating a monitor failed until a restart.
 */
export const monitorDailyRollup: Migration = {
    id: '011-monitor-daily-rollup',
    description: 'monitor_check_daily rollup for the daily strips, plus pg_cron housekeeping',
    sql: `
ALTER TABLE monitors ADD COLUMN IF NOT EXISTS org_id uuid REFERENCES organizations(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS monitors_org_idx ON monitors (org_id);

CREATE TABLE IF NOT EXISTS monitor_check_daily (
    monitor_id      uuid    NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
    day             date    NOT NULL,
    checks          integer NOT NULL DEFAULT 0,
    down_checks     integer NOT NULL DEFAULT 0,
    unknown_checks  integer NOT NULL DEFAULT 0,
    degraded_checks integer NOT NULL DEFAULT 0,
    -- Sum and count rather than an average, so days and monitors pool exactly:
    -- round(sum / n) is the same number avg(latency_ms) gave over the raw rows.
    latency_sum     bigint  NOT NULL DEFAULT 0,
    latency_n       integer NOT NULL DEFAULT 0,
    PRIMARY KEY (monitor_id, day)
);

CREATE OR REPLACE FUNCTION monitor_checks_rollup() RETURNS trigger AS $fn$
BEGIN
    INSERT INTO monitor_check_daily AS d
        (monitor_id, day, checks, down_checks, unknown_checks, degraded_checks,
         latency_sum, latency_n)
    SELECT monitor_id,
           (checked_at AT TIME ZONE 'UTC')::date,
           count(*),
           count(*) FILTER (WHERE status = 'down'),
           count(*) FILTER (WHERE status = 'unknown'),
           count(*) FILTER (WHERE status = 'degraded'),
           coalesce(sum(latency_ms), 0),
           count(latency_ms)
    FROM inserted
    GROUP BY 1, 2
    ORDER BY 1, 2
    ON CONFLICT (monitor_id, day) DO UPDATE SET
        checks          = d.checks          + EXCLUDED.checks,
        down_checks     = d.down_checks     + EXCLUDED.down_checks,
        unknown_checks  = d.unknown_checks  + EXCLUDED.unknown_checks,
        degraded_checks = d.degraded_checks + EXCLUDED.degraded_checks,
        latency_sum     = d.latency_sum     + EXCLUDED.latency_sum,
        latency_n       = d.latency_n       + EXCLUDED.latency_n;
    RETURN NULL;
END;
$fn$ LANGUAGE plpgsql;

DO $install$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgname = 'monitor_checks_rollup'
          AND tgrelid = 'monitor_checks'::regclass
    ) THEN
        RETURN;
    END IF;

    LOCK TABLE monitor_checks IN SHARE ROW EXCLUSIVE MODE;

    CREATE TRIGGER monitor_checks_rollup
        AFTER INSERT ON monitor_checks
        REFERENCING NEW TABLE AS inserted
        FOR EACH STATEMENT EXECUTE FUNCTION monitor_checks_rollup();

    -- Anything here predates a trigger that was dropped by hand; rebuild it
    -- from the raw rows rather than adding on top.
    DELETE FROM monitor_check_daily;

    INSERT INTO monitor_check_daily
        (monitor_id, day, checks, down_checks, unknown_checks, degraded_checks,
         latency_sum, latency_n)
    SELECT monitor_id,
           (checked_at AT TIME ZONE 'UTC')::date,
           count(*),
           count(*) FILTER (WHERE status = 'down'),
           count(*) FILTER (WHERE status = 'unknown'),
           count(*) FILTER (WHERE status = 'degraded'),
           coalesce(sum(latency_ms), 0),
           count(latency_ms)
    FROM monitor_checks
    GROUP BY 1, 2;
END
$install$;

-- ─────────────────────────────────────────────────────────────────────────────
-- pg_cron housekeeping, installed only where pg_cron is available.
--
--  * phirepass-auth-challenge-cleanup ran every minute. Expired challenges are
--    already refused on read (node_auth.rs checks expires_at), so the job only
--    reclaims rows; every run still starts a backend and writes a history row.
--    Every fifteen minutes reclaims the same rows at 1/15th of the cost.
--  * cron.job_run_details is never trimmed by pg_cron itself. The jobs here add
--    ~900 rows a day and the offline sweep alone 720, forever. Kept for 7 days.
--  * The rollup keeps 400 days: a year of strips plus slack, at one small row
--    per monitor per day.
--
-- Same guard and unschedule-then-schedule shape as 002-uptime: a missing
-- extension or privilege is a NOTICE, never a failed boot.
-- ─────────────────────────────────────────────────────────────────────────────
DO $cron_guard$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        RAISE NOTICE 'pg_cron is not installed; housekeeping jobs were not scheduled';
        RETURN;
    END IF;

    BEGIN PERFORM cron.unschedule('phirepass-auth-challenge-cleanup'); EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN PERFORM cron.unschedule('phirepass-cron-history-purge');     EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN PERFORM cron.unschedule('uptime-prune-daily-rollup');        EXCEPTION WHEN OTHERS THEN NULL; END;

    PERFORM cron.schedule('phirepass-auth-challenge-cleanup', '*/15 * * * *',
        $job$DELETE FROM auth_challenges WHERE expires_at <= now();$job$);

    PERFORM cron.schedule('phirepass-cron-history-purge', '41 3 * * *',
        $job$DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days';$job$);

    PERFORM cron.schedule('uptime-prune-daily-rollup', '29 3 * * *',
        $job$DELETE FROM monitor_check_daily WHERE day < (now() AT TIME ZONE 'UTC')::date - 400;$job$);
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'housekeeping jobs were not scheduled: %', SQLERRM;
END
$cron_guard$;
`,
};
