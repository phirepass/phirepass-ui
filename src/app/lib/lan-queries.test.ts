import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    addDeviceSql,
    checkIp,
    checkName,
    devicesSql,
    isPrivateMac,
    isUuid,
    managedDeviceSql,
    managedNodeSql,
    networkSql,
    normalizeMac,
    type ScopeFor,
} from './lan-queries.ts';

const ID = '7d3c4b1e-2f60-4a8e-9c3d-0b1a2c3d4e5f';

test('a MAC address is read in every common spelling', () => {
    assert.equal(normalizeMac('3C:7C:3F:4A:10:20'), '3c:7c:3f:4a:10:20');
    assert.equal(normalizeMac('3c-7c-3f-4a-10-20'), '3c:7c:3f:4a:10:20');
    assert.equal(normalizeMac('3c7c.3f4a.1020'), '3c:7c:3f:4a:10:20');
    assert.equal(normalizeMac(' 3c7c3f4a1020 '), '3c:7c:3f:4a:10:20');
});

test('an address that names no one device is refused', () => {
    assert.equal(normalizeMac('ff:ff:ff:ff:ff:ff'), null, 'broadcast');
    assert.equal(normalizeMac('01:00:5e:00:00:fb'), null, 'multicast');
    assert.equal(normalizeMac('00:00:00:00:00:00'), null);
    assert.equal(normalizeMac('3c:7c:3f:4a:10'), null);
    assert.equal(normalizeMac('3c:7c:3f:4a:10:2g'), null);
    assert.equal(normalizeMac(42), null);
});

test('a private address is told apart by its locally administered bit', () => {
    assert.equal(isPrivateMac('da:a6:32:6b:1f:31'), true);
    assert.equal(isPrivateMac('02:42:ac:11:00:02'), true);
    assert.equal(isPrivateMac('3c:7c:3f:4a:10:20'), false);
});

test('names are trimmed, stripped and capped; empty means none', () => {
    assert.deepEqual(checkName('  Office PC \n'), { ok: true, value: 'Office PC' });
    assert.deepEqual(checkName('Office\u0007PC'), { ok: true, value: 'OfficePC' });
    assert.deepEqual(checkName('   '), { ok: true, value: null });
    assert.deepEqual(checkName(null), { ok: true, value: null });
    assert.equal(checkName('x'.repeat(81)).ok, false);
    assert.equal(checkName('é'.repeat(80)).ok, true, 'counted in characters, not bytes');
    assert.equal(checkName(12).ok, false);
});

test('only a dotted IPv4 address is accepted', () => {
    assert.deepEqual(checkIp('192.168.1.20'), { ok: true, value: '192.168.1.20' });
    assert.deepEqual(checkIp(''), { ok: true, value: null });
    assert.equal(checkIp('192.168.1.256').ok, false);
    assert.equal(checkIp('192.168.1').ok, false);
    assert.equal(checkIp('fe80::1').ok, false);
    assert.equal(checkIp('1.2.3.4; DROP').ok, false);
});

test('ids must be UUIDs', () => {
    assert.ok(isUuid(ID));
    assert.ok(!isUuid('not-a-uuid'));
    assert.ok(!isUuid(undefined));
});

test('no query aliases a nodes join `s`, which the share arm shadows', () => {
    const seen: Array<[string, number]> = [];
    const spy: ScopeFor = (alias, offset) => {
        seen.push([alias, offset]);
        return { sql: 'true', params: [] };
    };
    managedNodeSql(ID, spy);
    networkSql(ID, ID, spy);
    devicesSql(ID, ID, spy);
    managedDeviceSql(ID, spy);
    assert.equal(seen.length, 4);
    for (const [alias] of seen) assert.notEqual(alias, 's');
});

test('every query numbers the scope after its own parameters', () => {
    const scope: ScopeFor = (alias, offset) => ({
        sql: `${alias}.x = $${offset + 1}`,
        params: ['scope'],
    });
    for (const sql of [managedNodeSql(ID, scope), networkSql(ID, ID, scope), devicesSql(ID, ID, scope), managedDeviceSql(ID, scope)]) {
        const highest = Math.max(...[...sql.text.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
        assert.equal(highest, sql.values.length, sql.text);
        assert.equal(sql.values[sql.values.length - 1], 'scope');
    }
});

test('a device added by hand records whether its address is private', () => {
    const sql = addDeviceSql({ networkId: ID, mac: 'da:a6:32:6b:1f:31', ip: null, name: 'Phone', userId: ID });
    assert.equal(sql.values[5], true);
});
