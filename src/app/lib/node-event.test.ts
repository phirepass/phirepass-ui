import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mayConcern, parseNodeEvent, sseMessage } from './node-event.ts';

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';
const ME = '33333333-3333-4333-8333-333333333333';
const COLLEAGUE = '44444444-4444-4444-8444-444444444444';
const NODE = '55555555-5555-4555-8555-555555555555';

const raw = (fields: Record<string, unknown>) =>
    JSON.stringify({ v: 1, event: 'online', node_id: NODE, user_id: ME, org_id: ORG, ...fields });

test('the server\'s payload parses', () => {
    assert.deepEqual(parseNodeEvent(raw({})), { event: 'online', nodeId: NODE, userId: ME, orgId: ORG });
    assert.equal(parseNodeEvent(raw({ org_id: null }))?.orgId, null);
});

test('anything else is ignored rather than guessed at', () => {
    assert.equal(parseNodeEvent('not json'), null);
    assert.equal(parseNodeEvent('"a string"'), null);
    assert.equal(parseNodeEvent(raw({ v: 2 })), null, 'a newer shape');
    assert.equal(parseNodeEvent(raw({ event: 'rebooted' })), null, 'an unknown event');
    assert.equal(parseNodeEvent(raw({ node_id: '' })), null);
    assert.equal(parseNodeEvent(raw({ user_id: 7 })), null);
    assert.equal(parseNodeEvent(raw({ org_id: 7 })), null);
});

test('a node in the viewer\'s workspace may concern them, whoever owns it', () => {
    const event = parseNodeEvent(raw({ user_id: COLLEAGUE }))!;
    assert.equal(mayConcern(event, { userId: ME, orgId: ORG }), true);
});

test('another workspace\'s node never does, even the viewer\'s own', () => {
    // An account signed in to one workspace sees only that workspace's nodes,
    // its own machines in another included (access-model).
    const event = parseNodeEvent(raw({ org_id: OTHER_ORG }))!;
    assert.equal(mayConcern(event, { userId: ME, orgId: ORG }), false);
});

test('a node with no organisation concerns its owner only', () => {
    const mine = parseNodeEvent(raw({ org_id: null }))!;
    const theirs = parseNodeEvent(raw({ org_id: null, user_id: COLLEAGUE }))!;
    assert.equal(mayConcern(mine, { userId: ME, orgId: ORG }), true);
    assert.equal(mayConcern(theirs, { userId: ME, orgId: ORG }), false);
});

test('an SSE message is one event line, one data line and a blank line', () => {
    assert.equal(sseMessage('node', { id: NODE }), `event: node\ndata: {"id":"${NODE}"}\n\n`);
});
