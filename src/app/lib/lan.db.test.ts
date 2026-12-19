import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import pg from 'pg';

import {
    addDeviceSql,
    deleteDeviceSql,
    devicesSql,
    managedDeviceSql,
    managedNodeSql,
    networkSql,
    renameDeviceSql,
    type ScopeFor,
    type Sql,
} from './lan-queries.ts';
import { buildScope, renumber } from './scope.ts';
import { can, type Role } from '../../lib/rbac.ts';

/**
 * The Devices tab's queries, run by Postgres against the real schema.
 *
 * Needs a database migrated by `phirepass-migrations` up to 013 (node
 * features and LAN devices). Everything runs in one transaction that is rolled
 * back, so it leaves the database as it found it; still, point it only at a
 * scratch one:
 *
 *     PG_TEST_URL=postgres://postgres:test@127.0.0.1:55433/postgres npm test
 */
const PG_TEST_URL = process.env.PG_TEST_URL;

interface Person {
    id: string;
    orgId: string;
    role: Role;
}

/** `nodeManageScope` and `nodeScope` from `authz.ts`, for a person instead of a session. */
function manage(p: Person): ScopeFor {
    return (alias, offset) => {
        const scope = buildScope(
            { orgId: p.orgId, userId: p.id, readsAll: can(p.role, 'nodes:manage:all') },
            alias,
            { style: 'leading' },
        );
        return { sql: renumber(scope.sql, offset), params: scope.params };
    };
}

function see(p: Person): ScopeFor {
    return (alias, offset) => {
        const scope = buildScope(
            { orgId: p.orgId, userId: p.id, readsAll: can(p.role, 'nodes:read:all') },
            alias,
            { style: 'leading' },
            'id',
        );
        return { sql: renumber(scope.sql, offset), params: scope.params };
    };
}

describe('the Devices tab, against Postgres', { skip: PG_TEST_URL ? false : 'set PG_TEST_URL to run' }, () => {
    let client: pg.Client;
    const run = (sql: Sql) => client.query(sql.text, sql.values);

    const people = {} as Record<'alice' | 'bob' | 'carol' | 'dave' | 'erin', Person>;
    const nodes = {} as Record<'alicePc' | 'bobNas' | 'daveBox', string>;
    let network = '';
    let networkB = '';
    const devices = {} as Record<'gateway' | 'alicePc' | 'bobNas' | 'printer' | 'tv', string>;

    before(async () => {
        client = new pg.Client({ connectionString: PG_TEST_URL });
        await client.connect();
        const migrated = await client.query("SELECT to_regclass('public.lan_devices') AS t");
        assert.ok(migrated.rows[0].t, 'migrate this database to 013 first');
        await client.query('BEGIN');

        const tag = Math.random().toString(36).slice(2, 10);
        const one = async (text: string, values: unknown[]) => (await client.query(text, values)).rows[0].id as string;
        const org = (name: string) =>
            one('INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING id', [name, `${name}-${tag}`]);
        const orgA = await org('home');
        const orgB = await org('elsewhere');

        const person = async (name: string, orgId: string, role: Role): Promise<Person> => {
            const id = await one(
                `INSERT INTO users (provider, email, username, avatar_url)
                 VALUES ('test', $1, $2, '') RETURNING id`,
                [`${name}-${tag}@example.test`, name],
            );
            await client.query(
                'INSERT INTO organization_members (org_id, user_id, role) VALUES ($1, $2, $3)',
                [orgId, id, role],
            );
            return { id, orgId, role };
        };
        people.alice = await person('alice', orgA, 'member');
        people.bob = await person('bob', orgA, 'member');
        people.carol = await person('carol', orgA, 'admin');
        people.erin = await person('erin', orgA, 'member');
        people.dave = await person('dave', orgB, 'member');

        const node = (owner: Person, name: string) =>
            one(
                `INSERT INTO nodes (user_id, org_id, public_key, hostname, name)
                 VALUES ($1, $2, $3, $4, $4) RETURNING id`,
                [owner.id, owner.orgId, `key-${name}-${tag}`, name],
            );
        nodes.alicePc = await node(people.alice, 'alice-pc');
        nodes.bobNas = await node(people.bob, 'bob-nas');
        nodes.daveBox = await node(people.dave, 'dave-box');

        network = await one(
            `INSERT INTO lan_networks (org_id, gateway_mac, cidr, scanner_node_id, scanned_at)
             VALUES ($1, '3c:a6:2f:00:00:01', '192.168.1.0/24', $2, now()) RETURNING id`,
            [orgA, nodes.alicePc],
        );
        // The same router MAC in another workspace is another network.
        networkB = await one(
            `INSERT INTO lan_networks (org_id, gateway_mac, cidr, scanner_node_id)
             VALUES ($1, '3c:a6:2f:00:00:01', '192.168.1.0/24', $2) RETURNING id`,
            [orgB, nodes.daveBox],
        );
        await client.query('UPDATE nodes SET lan_network_id = $1 WHERE id = ANY($2)', [network, [nodes.alicePc, nodes.bobNas]]);
        await client.query('UPDATE nodes SET lan_network_id = $1 WHERE id = $2', [networkB, nodes.daveBox]);

        const device = (mac: string, ip: string, extra: Record<string, unknown> = {}) => {
            const columns = ['network_id', 'mac', 'ip', ...Object.keys(extra)];
            const values = [network, mac, ip, ...Object.values(extra)];
            return one(
                `INSERT INTO lan_devices (${columns.join(', ')})
                 VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
                values,
            );
        };
        devices.gateway = await device('3c:a6:2f:00:00:01', '192.168.1.1', { vendor: 'AVM' });
        devices.alicePc = await device('00:d8:61:00:00:02', '192.168.1.10', { node_id: nodes.alicePc, agent_version: '0.1.387' });
        devices.bobNas = await device('00:11:32:00:00:03', '192.168.1.11', { node_id: nodes.bobNas, agent_version: '0.1.390' });
        devices.printer = await device('30:05:5c:00:00:04', '192.168.1.40', { discovered_name: 'Brother-HL', vendor: 'Brother' });
        devices.tv = await device('a8:23:fe:00:00:05', '192.168.1.50', {
            discovered_name: 'Living room TV', status: 'disconnected', wol: 'on',
        });
    });

    after(async () => {
        if (client) {
            await client.query('ROLLBACK').catch(() => undefined);
            await client.end();
        }
    });

    test('only the owner and an administrator may configure a node', async () => {
        const reaches = async (p: Person) => (await run(managedNodeSql(nodes.alicePc, manage(p)))).rowCount === 1;
        assert.equal(await reaches(people.alice), true, 'owner');
        assert.equal(await reaches(people.carol), true, 'admin');
        assert.equal(await reaches(people.bob), false, 'colleague');
        assert.equal(await reaches(people.dave), false, 'other workspace');

        // Being lent the machine is not being lent its configuration.
        await client.query(
            `INSERT INTO node_shares (node_id, org_id, audience, grantee_id, granted_by)
             VALUES ($1, $2, 'member', $3, $4)`,
            [nodes.alicePc, people.alice.orgId, people.erin.id, people.alice.id],
        );
        assert.equal(await reaches(people.erin), false, 'grantee');
    });

    test('the network names its scanner only to someone who could list it', async () => {
        const read = async (p: Person, from: string) => (await run(networkSql(network, from, see(p)))).rows[0];
        const mine = await read(people.alice, nodes.alicePc);
        assert.equal(mine.scanner_is_this_node, true);
        assert.equal(mine.scanner_name, 'alice-pc');
        assert.equal(mine.cidr, '192.168.1.0/24');
        assert.equal(mine.gateway_mac, '3c:a6:2f:00:00:01');

        assert.equal(mine.watched, true);

        const bobs = await read(people.bob, nodes.bobNas);
        assert.equal(bobs.scanner_is_this_node, false);
        assert.equal(bobs.scanner_name, null, 'alice’s machine is not bob’s to see');

        assert.equal((await read(people.carol, nodes.bobNas)).scanner_name, 'alice-pc');
    });

    test('a network nobody has swept for fifteen minutes is not watched', async () => {
        const watched = async () => (await run(networkSql(network, nodes.alicePc, see(people.alice)))).rows[0].watched;
        await client.query("UPDATE lan_networks SET scanned_at = now() - interval '16 minutes' WHERE id = $1", [network]);
        assert.equal(await watched(), false, 'the scanner went quiet');
        await client.query('UPDATE lan_networks SET scanner_node_id = NULL, scanned_at = now() WHERE id = $1', [network]);
        assert.equal(await watched(), false, 'nobody scans it');
        await client.query('UPDATE lan_networks SET scanner_node_id = $2, scanned_at = now() WHERE id = $1', [network, nodes.alicePc]);
        assert.equal(await watched(), true);
    });

    test('devices come online first, and an agent says so without saying whose', async () => {
        const rows = (await run(devicesSql(network, nodes.alicePc, see(people.alice)))).rows;
        assert.equal(rows.length, 5);
        assert.equal(rows[rows.length - 1].id, devices.tv, 'the offline device sorts last');
        assert.deepEqual(rows.slice(0, -1).map((r) => r.status), ['live', 'live', 'live', 'live']);
        // Named before unnamed: the two agents have no name of their own yet.
        assert.deepEqual(rows.slice(0, 2).map((r) => r.id), [devices.gateway, devices.printer]);

        const byId = new Map(rows.map((r) => [r.id, r]));
        assert.equal(byId.get(devices.gateway).is_gateway, true);
        assert.equal(byId.get(devices.printer).is_gateway, false);
        assert.equal(byId.get(devices.printer).ip, '192.168.1.40');
        assert.equal(byId.get(devices.printer).mac, '30:05:5c:00:00:04');

        const self = byId.get(devices.alicePc);
        assert.equal(self.is_this_node, true);
        assert.equal(self.node_name, 'alice-pc');

        const nas = byId.get(devices.bobNas);
        assert.equal(nas.is_agent, true);
        assert.equal(nas.is_this_node, false);
        assert.equal(nas.agent_version, '0.1.390');
        assert.equal(nas.node_id, null, 'bob’s node is not alice’s to see');
        assert.equal(nas.node_name, null);

        const asAdmin = (await run(devicesSql(network, nodes.bobNas, see(people.carol)))).rows;
        assert.equal(asAdmin.find((r) => r.id === devices.bobNas).node_name, 'bob-nas');
        assert.equal(asAdmin.find((r) => r.id === devices.bobNas).is_this_node, true);
    });

    test('each device carries its last 24 hours of flips, oldest first, and nothing older', async () => {
        await client.query(
            `INSERT INTO lan_device_presence (device_id, at, live) VALUES
                 ($1, now() - interval '30 hours', false),
                 ($1, now() - interval '20 hours', true),
                 ($1, now() - interval '3 hours', false)`,
            [devices.tv],
        );
        const rows = (await run(devicesSql(network, nodes.alicePc, see(people.alice)))).rows;
        const tv = rows.find((r) => r.id === devices.tv);
        assert.deepEqual(tv.presence.map((f: { live: boolean }) => f.live), [true, false]);
        assert.ok(Date.parse(tv.presence[0].at) < Date.parse(tv.presence[1].at));
        assert.deepEqual(rows.find((r) => r.id === devices.printer).presence, [], 'no flips is an empty list, not null');
    });

    test('a node shared with you is named in the list, and stops being when withdrawn', async () => {
        const share = (await client.query(
            `INSERT INTO node_shares (node_id, org_id, audience, grantee_id, granted_by)
             VALUES ($1, $2, 'member', $3, $4) RETURNING id`,
            [nodes.bobNas, people.bob.orgId, people.alice.id, people.bob.id],
        )).rows[0].id;
        const nasName = async () =>
            (await run(devicesSql(network, nodes.alicePc, see(people.alice)))).rows
                .find((r) => r.id === devices.bobNas).node_name;

        assert.equal(await nasName(), 'bob-nas');
        await client.query('UPDATE node_shares SET revoked_at = now() WHERE id = $1', [share]);
        assert.equal(await nasName(), null);
    });

    test('a device may be changed by whoever configures a node on its network', async () => {
        const may = async (p: Person, id: string) => (await run(managedDeviceSql(id, manage(p)))).rowCount === 1;
        assert.equal(await may(people.alice, devices.printer), true);
        assert.equal(await may(people.bob, devices.printer), true, 'bob’s NAS is on the same network');
        assert.equal(await may(people.carol, devices.printer), true);
        assert.equal(await may(people.erin, devices.printer), false, 'a grantee configures nothing');
        assert.equal(await may(people.dave, devices.printer), false, 'another workspace');
    });

    test('naming a device, and taking the name back', async () => {
        await run(renameDeviceSql(devices.printer, 'Study printer'));
        const named = (await client.query('SELECT name, discovered_name FROM lan_devices WHERE id = $1', [devices.printer])).rows[0];
        assert.deepEqual(named, { name: 'Study printer', discovered_name: 'Brother-HL' });
        await run(renameDeviceSql(devices.printer, null));
        assert.equal((await client.query('SELECT name FROM lan_devices WHERE id = $1', [devices.printer])).rows[0].name, null);
    });

    test('adding a device by hand, new and already known', async () => {
        const added = (await run(addDeviceSql({
            networkId: network, mac: 'da:a6:32:00:00:06', ip: null, name: 'Office PC', userId: people.alice.id,
        }))).rows[0].id;
        const row = (await client.query('SELECT * FROM lan_devices WHERE id = $1', [added])).rows[0];
        assert.equal(row.source, 'manual');
        assert.equal(row.status, 'disconnected');
        assert.equal(row.private_mac, true);
        assert.equal(row.added_by, people.alice.id);
        assert.equal(row.name, 'Office PC');

        // The TV is already known to discovery: it keeps what was found and takes the name.
        const again = (await run(addDeviceSql({
            networkId: network, mac: 'a8:23:fe:00:00:05', ip: '10.0.0.9', name: 'TV', userId: people.alice.id,
        }))).rows[0].id;
        assert.equal(again, devices.tv);
        const tv = (await client.query('SELECT source, name, host(ip) AS ip, wol FROM lan_devices WHERE id = $1', [devices.tv])).rows[0];
        assert.deepEqual(tv, { source: 'scan', name: 'TV', ip: '192.168.1.50', wol: 'on' });

        // Without a name it keeps the one it has.
        await run(addDeviceSql({ networkId: network, mac: 'a8:23:fe:00:00:05', ip: null, name: null, userId: people.alice.id }));
        assert.equal((await client.query('SELECT name FROM lan_devices WHERE id = $1', [devices.tv])).rows[0].name, 'TV');
    });

    test('removing a device', async () => {
        await run(deleteDeviceSql(devices.printer));
        assert.equal((await client.query('SELECT 1 FROM lan_devices WHERE id = $1', [devices.printer])).rowCount, 0);
        assert.equal((await run(managedDeviceSql(devices.printer, manage(people.alice)))).rowCount, 0);
    });

    test('a network in another workspace shows its own devices only', async () => {
        const rows = (await run(devicesSql(networkB, nodes.daveBox, see(people.dave)))).rows;
        assert.equal(rows.length, 0);
    });
});
