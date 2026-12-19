import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { NODE_FEATURES, agentSupports, agentVersionNote, compareAgentVersions } from './node-features.ts';

const RUST_CATALOGUE = join(
    dirname(fileURLToPath(import.meta.url)),
    '../../../phirepass-rs/common/src/protocol/features.rs',
);

/** `(key, "a.b.c")` for every `FeatureSpec` in the Rust catalogue. */
function rustCatalogue(source: string): Array<[string, string]> {
    const constants = new Map<string, string>();
    for (const m of source.matchAll(/pub const (\w+): &str = "([^"]+)";/g)) {
        constants.set(m[1], m[2]);
    }
    const specs: Array<[string, string]> = [];
    for (const m of source.matchAll(/key:\s*(\w+),\s*min_agent_version:\s*\((\d+),\s*(\d+),\s*(\d+)\)/g)) {
        const key = constants.get(m[1]);
        assert.ok(key, `the catalogue names ${m[1]}, which is not a key constant`);
        specs.push([key, `${m[2]}.${m[3]}.${m[4]}`]);
    }
    return specs;
}

test('the dashboard and the agent agree on every feature and its first release', (t) => {
    if (!existsSync(RUST_CATALOGUE)) {
        t.skip('phirepass-rs is not checked out beside phirepass-ui');
        return;
    }
    const rust = rustCatalogue(readFileSync(RUST_CATALOGUE, 'utf8')).sort();
    const ours = NODE_FEATURES.map((f) => [f.key, f.minAgentVersion] as [string, string]).sort();
    assert.ok(rust.length > 0, 'read no features from the Rust catalogue');
    assert.deepEqual(ours, rust);
});

test('keys follow the column constraint', () => {
    for (const f of NODE_FEATURES) {
        assert.match(f.key, /^[a-z][a-z0-9_.]{1,47}$/);
    }
    assert.equal(new Set(NODE_FEATURES.map((f) => f.key)).size, NODE_FEATURES.length);
});

test('versions compare numerically, not as text', () => {
    assert.ok(compareAgentVersions('0.1.387', '0.1.99') > 0);
    assert.equal(compareAgentVersions('v0.1.387', '0.1.387'), 0);
    assert.equal(compareAgentVersions('0.1.387-rc1', '0.1.387'), 0);
    assert.ok(compareAgentVersions('0.1.386', '0.1.387') < 0);
});

test('an older agent is refused and an unknown version is let through', () => {
    const spec = NODE_FEATURES[0];
    assert.equal(agentSupports(spec, '0.1.386'), false);
    assert.equal(agentSupports(spec, '0.1.387'), true);
    assert.equal(agentSupports(spec, '0.2.0'), true);
    assert.equal(agentSupports(spec, null), true);
    assert.equal(agentSupports(spec, 'dev'), true);
});

test('an agent beside its server: same, behind, ahead, unknown', () => {
    assert.deepEqual(agentVersionNote('0.1.387', '0.1.387'), { tone: 'ok', text: 'Same as its server' });
    assert.deepEqual(agentVersionNote('0.1.371', '0.1.387'), { tone: 'warn', text: 'Older than the server (0.1.387)' });
    assert.equal(agentVersionNote('0.1.390', '0.1.387'), null, 'newer is nothing to act on');
    assert.equal(agentVersionNote('', '0.1.387'), null);
    assert.equal(agentVersionNote('0.1.387', null), null);
    assert.equal(agentVersionNote('dev', '0.1.387'), null);
});
