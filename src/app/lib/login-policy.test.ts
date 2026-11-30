import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatAccounts, isValidAccount, parseAccounts, readLoginPolicy } from './login-policy.ts';

test('accounts split on commas, spaces and new lines, keeping order', () => {
    assert.deepEqual(parseAccounts(' deploy, ci\nbackup  deploy ,, '), ['deploy', 'ci', 'backup']);
    assert.deepEqual(parseAccounts('   '), []);
});

test('case is kept, because sshd compares exactly', () => {
    assert.deepEqual(parseAccounts('Deploy deploy'), ['Deploy', 'deploy']);
});

test('formatting round-trips', () => {
    assert.equal(formatAccounts(parseAccounts('a,b c')), 'a, b, c');
});

test('account names are bounded to what a person would type', () => {
    assert.ok(isValidAccount('deploy'));
    assert.ok(isValidAccount('svc-backup.01'));
    assert.ok(isValidAccount('machine$'));
    assert.ok(!isValidAccount('-rf'));
    assert.ok(!isValidAccount('a b'));
    assert.ok(!isValidAccount('x'.repeat(65)));
    assert.ok(!isValidAccount('evil;rm'));
});

test('a stored policy is read defensively', () => {
    assert.equal(readLoginPolicy(undefined), null);
    assert.equal(readLoginPolicy('nope'), null);
    assert.deepEqual(readLoginPolicy({ allowed_users: ['deploy', 7], deny_root: true }), {
        allowed_users: ['deploy'],
        deny_root: true,
    });
    assert.deepEqual(readLoginPolicy({}), { allowed_users: [], deny_root: false });
});
