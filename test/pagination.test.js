import assert from 'node:assert/strict';
import test from 'node:test';

import { nextPageNumber, parsePageNumber } from '../src/pagination.js';

test('page zero is valid only when explicitly provided', () => {
    for (const value of [0, '0', ' 0 ']) assert.equal(parsePageNumber(value), 0);
    for (const invalid of [null, undefined, '', ' ', false, {}, [], -1, 1.5]) {
        assert.equal(parsePageNumber(invalid), undefined);
    }
});

test('missing and stale next-page hints fall back to one past the current page', () => {
    for (const invalid of [null, '', false, 0, 3, 4, '4', '6.5']) {
        assert.equal(nextPageNumber(invalid, 4), 5);
    }
});

test('a forward server cursor is preserved', () => {
    assert.equal(nextPageNumber('7', 4), 7);
    assert.equal(nextPageNumber(1, 0), 1);
});
