import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deviceKind, deviceMaker, deviceTitle, matches, nameSource, presenceCells, since, type DisplayableDevice } from './device-display.ts';

const base: DisplayableDevice & { ip: string | null } = {
    mac: '00:11:32:aa:bb:cc',
    ip: '192.168.1.20',
    name: null,
    discovered_name: null,
    vendor: null,
    model: null,
    node_name: null,
    is_agent: false,
    is_gateway: false,
    is_this_node: false,
    private_mac: false,
    wol: 'unknown',
};

test('a name a person gave wins, then the network’s, then the maker', () => {
    assert.equal(deviceTitle({ ...base, name: 'Study NAS', discovered_name: 'ds920' }), 'Study NAS');
    assert.equal(deviceTitle({ ...base, discovered_name: 'ds920' }), 'ds920');
    assert.equal(deviceTitle({ ...base, node_name: 'pi-garage', is_agent: true }), 'pi-garage');
    assert.equal(deviceTitle({ ...base, is_gateway: true, vendor: 'AVM' }), 'Router');
    assert.equal(deviceTitle({ ...base, vendor: 'Synology' }), 'Synology device');
    assert.equal(deviceTitle({ ...base, vendor: 'Sonos', model: 'Sonos One' }), 'Sonos One');
    assert.equal(deviceTitle({ ...base, private_mac: true, mac: 'da:a6:32:6b:1f:31' }), 'Device with a private address');
    assert.equal(deviceTitle(base), 'Unnamed device', 'never the MAC, which "Hide addresses" masks');
});

test('the maker line repeats nothing the title already says', () => {
    assert.equal(deviceMaker({ ...base, vendor: 'Synology' }), null);
    assert.equal(deviceMaker({ ...base, name: 'NAS', vendor: 'Synology' }), 'Synology');
    assert.equal(deviceMaker({ ...base, name: 'TV', vendor: 'LG', model: 'OLED55' }), 'LG · OLED55');
});

test('times read as a person says them', () => {
    const now = Date.parse('2026-12-18T12:00:00Z');
    assert.equal(since(null, now), 'never');
    assert.equal(since('2026-12-18T11:59:50Z', now), 'just now');
    assert.equal(since('2026-12-18T11:56:00Z', now), '4 min ago');
    assert.equal(since('2026-12-18T09:00:00Z', now), '3 h ago');
    assert.equal(since('2026-12-16T12:00:00Z', now), '2 days ago');
});

test('search finds a device by anything its row shows', () => {
    const nas = { ...base, discovered_name: 'ds920', vendor: 'Synology' };
    assert.ok(matches(nas, 'DS9'));
    assert.ok(matches(nas, '192.168.1.2'));
    assert.ok(matches(nas, 'aa:bb'));
    assert.ok(matches(nas, 'synology'));
    assert.ok(matches(nas, '  '));
    assert.ok(!matches(nas, 'printer'));
});

test('the presence strip: a steady device, a device that left, one that came back', () => {
    const now = Date.parse('2026-12-19T12:00:00Z');
    const at = (h: number) => new Date(now - h * 3_600_000).toISOString();
    const old = at(48);

    assert.deepEqual(new Set(presenceCells({ status: 'live', first_seen_at: old, presence: [] }, now)), new Set(['live']));
    assert.deepEqual(new Set(presenceCells({ status: 'disconnected', first_seen_at: old, presence: [] }, now)), new Set(['gone']));

    // Went away 4.5 hours ago. Cell 19 is the hour from 5 to 4 hours ago, the
    // one it left in, and still counts as live; the four after it are gone.
    const left = presenceCells({ status: 'disconnected', first_seen_at: old, presence: [{ at: at(4.5), live: false }] }, now);
    assert.equal(left.length, 24);
    assert.deepEqual(left.slice(0, 20), Array(20).fill('live'));
    assert.deepEqual(left.slice(20), ['gone', 'gone', 'gone', 'gone']);

    // Asleep overnight, woken 2 hours ago.
    const back = presenceCells({
        status: 'live', first_seen_at: old,
        presence: [{ at: at(14), live: false }, { at: at(2), live: true }],
    }, now);
    assert.equal(back[0], 'live');
    assert.equal(back[12], 'gone');
    assert.equal(back[23], 'live');
});

test('the presence strip leaves the hours before a device was first seen empty', () => {
    const now = Date.parse('2026-12-19T12:00:00Z');
    const cells = presenceCells({
        status: 'live',
        first_seen_at: new Date(now - 3 * 3_600_000).toISOString(),
        presence: [{ at: new Date(now - 3 * 3_600_000).toISOString(), live: true }],
    }, now);
    assert.deepEqual(cells.slice(0, 21), Array(21).fill('unseen'));
    assert.deepEqual(cells.slice(21), ['live', 'live', 'live']);
});

test('a flip from before the window sets where the strip starts', () => {
    const now = Date.parse('2026-12-19T12:00:00Z');
    const cells = presenceCells({
        status: 'disconnected',
        first_seen_at: new Date(now - 72 * 3_600_000).toISOString(),
        presence: [{ at: new Date(now - 25 * 3_600_000).toISOString(), live: false }],
    }, now);
    assert.deepEqual(new Set(cells), new Set(['gone']));
});

test('a name says where it came from', () => {
    const base: DisplayableDevice & { name_source: string | null } = {
        mac: '00:11:32:aa:bb:cc', name: null, discovered_name: null, name_source: null, vendor: null, model: null,
        node_name: null, is_agent: false, is_gateway: false, is_this_node: false, private_mac: false, wol: 'unknown',
    };
    assert.equal(nameSource({ ...base, name: 'Office PC', discovered_name: 'DESKTOP-1', name_source: 'netbios' }), 'You');
    assert.equal(nameSource({ ...base, discovered_name: 'nas.local', name_source: 'mdns' }), 'The device itself, over mDNS');
    assert.equal(nameSource({ ...base, discovered_name: 'printer', name_source: 'dns' }), 'The network’s DNS');
    assert.equal(nameSource({ ...base, discovered_name: 'tv', name_source: 'something-newer' }), 'The network');
    assert.equal(nameSource({ ...base, node_name: 'pi-garage' }), 'Its PhirePass node');
    assert.equal(nameSource({ ...base, vendor: 'Synology' }), 'Its maker, from the MAC address');
    assert.equal(nameSource(base), null);
});

test('deviceKind guesses an icon from the name, the maker and the network', () => {
    assert.equal(deviceKind({ ...base, is_gateway: true, vendor: 'Calix' }), 'router');
    assert.equal(deviceKind({ ...base, discovered_name: 'John-s-Tab-S6-Lite' }), 'phone');
    assert.equal(deviceKind({ ...base, discovered_name: 'Pixel-8' }), 'phone');
    assert.equal(deviceKind({ ...base, private_mac: true }), 'phone');
    assert.equal(deviceKind({ ...base, discovered_name: 'Brother HL-L2350DW', vendor: 'Brother' }), 'printer');
    assert.equal(deviceKind({ ...base, vendor: 'Synology' }), 'nas');
    assert.equal(deviceKind({ ...base, discovered_name: 'homeassistant', vendor: 'Nabu Casa' }), 'board');
    assert.equal(deviceKind({ ...base, discovered_name: 'pi-garage', vendor: 'Raspberry Pi' }), 'board');
    assert.equal(deviceKind({ ...base, discovered_name: 'KICKR-CORE-667A', vendor: 'Espressif' }), 'plug');
    assert.equal(deviceKind({ ...base, discovered_name: 'Living room TV', vendor: 'LG Electronics' }), 'tv');
    assert.equal(deviceKind({ ...base, discovered_name: 'work-laptop', vendor: 'Dell' }), 'laptop');
    assert.equal(deviceKind({ ...base, discovered_name: 'GAMING-PC', vendor: 'ASUSTek' }), 'desktop');
    assert.equal(deviceKind({ ...base, node_name: 'fedora', is_agent: true }), 'desktop');
    assert.equal(deviceKind({ ...base, discovered_name: 'fedora', is_agent: true, private_mac: true }), 'desktop');
    assert.equal(deviceKind({ ...base }), 'other');
});
