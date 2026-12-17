import assert from 'node:assert/strict';
import { test } from 'node:test';

import { httpServiceUrl, shortServiceId } from './http-service-url.ts';

test('a nanoid service is addressed by its own id', () => {
    assert.equal(shortServiceId('ea6340a045'), 'ea6340a045');
    assert.equal(
        httpServiceUrl('ea6340a045', 'http.proxy.phirepass.com'),
        'https://ea6340a045.http.proxy.phirepass.com',
    );
});

test('a uuid service gets the first ten hex digits, as the Rust side derives them', () => {
    // Same fixture as `a_uuid_service_gets_a_short_id_from_its_leading_hex` in
    // phirepass-rs/common/src/protocol/settings.rs.
    assert.equal(shortServiceId('9C13C387-E8ED-4D80-B213-5A3CF9A20F89'), '9c13c387e8');
});

test('two services on one node get two addresses', () => {
    const domain = 'http.proxy.phirepass.com';
    assert.notEqual(httpServiceUrl('ea6340a045', domain), httpServiceUrl('0b1c2d3e4f', domain));
});
