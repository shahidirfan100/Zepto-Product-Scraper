import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { nextPageNumber } from '../src/pagination.js';

const raw = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
function replaceBetween(source, first, last, replacement) {
    const start = source.indexOf(first);
    const end = source.indexOf(last, start);
    assert.ok(start >= 0 && end > start);
    return source.slice(0, start) + replacement + '\n' + source.slice(end);
}

let program = raw.replace(/^import .*;\r?\n/gm, '');
program = replaceBetween(program, 'const openSession =', 'const refreshSession =', 'const openSession = fixtureOpenSession;');
program = replaceBetween(program, 'const fetchPageWithRecovery =', 'const collectViaBrowser =', 'const fetchPageWithRecovery = fixturePage;');

for (const [input, wanted, keyword, pageList] of [
    [{}, 20, 'Chocolate', [0]],
    [{ query: '  Green Tea  ', startUrl: 'https://www.zepto.com/search?query=Water', results_wanted: 2 }, 2, 'Green Tea', [0]],
    [{ startUrl: 'https://www.zepto.com/search?query=Oat+Milk', results_wanted: 100 }, 100, 'Oat Milk', [0, 1, 2, 3, 4]],
]) {
    test(`Zepto saves ${wanted} unique fixture products for ${keyword}`, async () => {
        const queries = [];
        const pages = [];
        const records = [];
        const exits = [];
        const fixturePayload = (query, page) => {
            const products = Array.from({ length: 25 }, (_, index) => {
                const id = String(1000 + (page * 24) + index);
                return { productResponse: { objectId: id, product: { id, name: query + ' ' + id }, productVariant: { id } } };
            });
            return {
                layout: [{ data: { resolver: { data: { items: products } } } }],
                nextPageParams: { pageNumber: page === 0 ? null : page },
            };
        };
        await vm.runInNewContext(`(async () => { ${program} })()`, {
            Actor: {
                init: async () => {},
                getInput: async () => input,
                pushData: async (rows) => records.push(...rows),
                exit: async ({ exitCode }) => exits.push(exitCode),
            },
            log: { info() {}, warning() {}, debug() {}, error() {} },
            fixtureOpenSession: async ({ query, searchUrl }) => {
                assert.equal(new URL(searchUrl).searchParams.get('query'), keyword);
                queries.push(query);
                pages.push(0);
                return { session: { variant: 'fixture', payload: fixturePayload(query, 0), pageNumber: 0, productCount: 25 } };
            },
            fixturePage: async ({ query, pageNumber }) => {
                queries.push(query);
                pages.push(pageNumber);
                return { kind: 'ok', payload: fixturePayload(query, pageNumber) };
            },
            nextPageNumber,
            URL,
            URLSearchParams,
        });
        assert.deepEqual(exits, [0]);
        assert.deepEqual(pages, pageList);
        assert.equal(records.length, wanted);
        assert.equal(new Set(records.map((record) => record.store_product_id)).size, wanted);
        assert.ok(records.every((record) => record.search_query === keyword && record.name.startsWith(keyword + ' ')));
        assert.ok(queries.every((query) => query === keyword));
    });
}
