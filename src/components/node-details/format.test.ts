import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampPercent, formatBytes, formatDuration, serviceSummary, shortId } from './format.ts';

test('durations read the way the card always wrote them', () => {
    assert.equal(formatDuration(0), '0s');
    assert.equal(formatDuration(59.9), '59s');
    assert.equal(formatDuration(303), '5m 3s');
    assert.equal(formatDuration(3 * 3600 + 12 * 60 + 9), '3h 12m');
    assert.equal(formatDuration(12 * 86400 + 4 * 3600 + 59), '12d 4h');
    assert.equal(formatDuration(-5), '0s');
    assert.equal(formatDuration(Number.NaN), '0s');
});

test('bytes use binary units and never show a fraction of a byte', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(-1), '0 B');
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(1536), '1.50 KB');
    assert.equal(formatBytes(15.4 * 1024 ** 3), '15.4 GB');
    assert.equal(formatBytes(897 * 1024 ** 3), '897 GB');
    assert.equal(formatBytes(3 * 1024 ** 5), '3072 TB', 'past TB it stays in TB');
});

test('percentages stay on the bar', () => {
    assert.equal(clampPercent(-3), 0);
    assert.equal(clampPercent(140), 100);
    assert.equal(clampPercent(Number.NaN), 0);
    assert.equal(clampPercent(42.5), 42.5);
});

test('a UUID shortens to its ends, anything else is left alone', () => {
    assert.equal(shortId('7c0e1a2b-3c4d-5e6f-7a8b-9c0d1e2f41d2'), '7c0e…41d2');
    assert.equal(shortId('abc'), 'abc');
});

test('services read in the card order, with counts over one', () => {
    assert.equal(serviceSummary({ HTTP: 2, ssh: 1, SFTP: 1 }), 'SSH · SFTP · HTTP ×2');
    assert.equal(serviceSummary({ SSH: 0 }), 'None');
    assert.equal(serviceSummary(undefined), 'None');
    assert.equal(serviceSummary({ 'rdp': 1, 'Other kind': 1 }), 'RDP · OTHERKIND', 'a kind the card does not know goes last');
});
