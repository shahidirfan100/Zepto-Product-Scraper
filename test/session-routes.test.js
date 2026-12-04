import assert from 'node:assert/strict';
import test from 'node:test';

import {
    buildSessionRoutes,
    isWallError,
    isWallText,
    isWarmupLoginError,
    MAX_EXIT_ATTEMPTS,
    parseRetryAfter,
} from '../src/session-routes.js';

test('a fixed proxy URL is used as-is, even when rotating would help', () => {
    assert.deepEqual(buildSessionRoutes({ hasProxy: true }), [{ kind: 'proxy', attempt: 1 }]);
});

test('an Apify Proxy pool is re-sampled on a login wall', () => {
    const routes = buildSessionRoutes({ hasProxy: true, rotatableProxy: true });
    assert.equal(routes.length, MAX_EXIT_ATTEMPTS);
    assert.ok(routes.every((route) => route.kind === 'proxy'));
});

test('a run without a proxy tries the exit IP, then residential IPs', () => {
    const routes = buildSessionRoutes({});
    assert.equal(routes[0].kind, 'direct');
    assert.equal(routes.length, MAX_EXIT_ATTEMPTS);
    assert.equal(routes.filter((route) => route.kind === 'residential').length, MAX_EXIT_ATTEMPTS - 1);
});

test('a run already on residential does not go back to the walled direct IP', () => {
    const routes = buildSessionRoutes({ skipDirect: true });
    assert.equal(routes.length, MAX_EXIT_ATTEMPTS - 1);
    assert.ok(routes.every((route) => route.kind === 'residential'));
});

test('login walls are IP-level, so the other storefront is not tried on the same IP', () => {
    assert.equal(isWallError('LOGIN_REQUIRED'), true);
    assert.equal(isWallError('BLOCKED'), true);
    assert.equal(isWallError('UNSERVICEABLE'), false);
    assert.equal(isWallError('EMPTY'), false);
    assert.equal(isWallError(undefined), false);
});

test('a wall page is detected from its text before the capture timeout', () => {
    assert.equal(isWallText('Please login to continue'), true);
    assert.equal(isWallText('Verify you are human'), true);
    assert.equal(isWallText('Showing results for "chocolate"'), false);
    assert.equal(isWallText(''), false);
});

test('only a login error cuts the capture wait short', () => {
    assert.equal(isWarmupLoginError([{ payload: { error_code: 'LOGIN_REQUIRED' } }]), true);
    assert.equal(isWarmupLoginError([{ payload: { error_code: 'SOMETHING_ELSE' } }]), false);
    assert.equal(isWarmupLoginError([{ payload: {} }]), false);
    assert.equal(isWarmupLoginError([]), false);
});

test('Retry-After seconds are honored and capped', () => {
    assert.equal(parseRetryAfter('2', 8000), 2000);
    assert.equal(parseRetryAfter('30', 8000), 8000);
    assert.equal(parseRetryAfter('0', 8000), 0);
    assert.equal(parseRetryAfter('nope', 8000), 0);
    assert.equal(parseRetryAfter(undefined, 8000), 0);
});
