'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createAddressSuggest, formatFeature } = require('../src/maps');

test('calls Azure Maps with a bearer token and client id, and caches results', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, json: async () => ({ features: [
      { properties: { address: { formattedAddress: '1 Infinite Loop, Cupertino, CA 95014' } } },
      { properties: { address: { addressLine: '1 Main St', locality: 'Austin', adminDistricts: [{ shortName: 'TX' }], postalCode: '78701' } } },
    ] }) };
  };
  const credential = { getToken: async () => ({ token: 'tok' }) };
  const suggest = createAddressSuggest({ mapsClientId: 'cid', credential, fetchImpl });
  const a = await suggest('1 Main  st');
  assert.deepEqual(a, ['1 Infinite Loop, Cupertino, CA 95014', '1 Main St, Austin, TX 78701']);
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer tok');
  assert.equal(calls[0].opts.headers['x-ms-client-id'], 'cid');
  assert.match(calls[0].url, /geocode:autocomplete\?api-version=2026-01-01&query=1\+Main\+st/);
  await suggest('1 MAIN st');
  assert.equal(calls.length, 1, 'second call served from cache');
});

test('throws on an Azure Maps error so the route can degrade', async () => {
  const suggest = createAddressSuggest({ mapsClientId: 'c', credential: { getToken: async () => ({ token: 't' }) }, fetchImpl: async () => ({ ok: false, status: 403 }) });
  await assert.rejects(() => suggest('12 Oak'), /403/);
});

test('formatFeature handles missing data', () => {
  assert.equal(formatFeature({}), '');
  assert.equal(formatFeature(null), '');
});
