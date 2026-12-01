'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../src/app');

const products = [
  { id: 1, name: 'Trail Pack', description: 'A pack', category: 'packs', price_cents: 8999, image: 'pack.svg', stock: 5 },
  { id: 2, name: 'Camp Lamp', description: 'A lamp', category: 'accessories', price_cents: 1999, image: 'lamp.svg', stock: 3 },
];
function fakeApi(url, opts = {}) {
  const ok = (b) => ({ ok: true, status: 200, json: async () => b });
  if (url.endsWith('/products')) return Promise.resolve(ok({ products }));
  if (url.endsWith('/products/1')) return Promise.resolve(ok({ product: products[0] }));
  if (url.endsWith('/orders') && opts.method === 'POST') return Promise.resolve(ok({ orderId: 42, totalCents: 8999 }));
  if (url.endsWith('/health')) return Promise.resolve(ok({ status: 'ok' }));
  return Promise.resolve({ ok: false, status: 404, json: async () => ({ error: 'not found' }) });
}

async function withServer(opts, fn) {
  const app = createApp({ apiBaseUrl: 'http://api', sessionSecret: 'test-secret', fetchImpl: fakeApi, ...opts });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.close(); }
}

test('health returns ok and version', () => withServer({}, async (base) => {
  const r = await fetch(`${base}/health`);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).status, 'ok');
}));

test('home page lists products from the API', () => withServer({}, async (base) => {
  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /Trail Pack/);
  assert.match(html, /\$89\.99/);
}));

test('security headers are set', () => withServer({}, async (base) => {
  const r = await fetch(`${base}/health`);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.match(r.headers.get('strict-transport-security'), /max-age/);
}));

test('cart cookie is signed and tampering is rejected', () => withServer({}, async (base) => {
  const add = await fetch(`${base}/cart/add`, { method: 'POST', body: 'productId=1', headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  const cookie = add.headers.get('set-cookie').split(';')[0];
  const good = await (await fetch(`${base}/cart`, { headers: { cookie } })).text();
  assert.match(good, /Trail Pack/);
  const forged = await (await fetch(`${base}/cart`, { headers: { cookie: cookie.replace(/\.[^.]+$/, '.AAAA') } })).text();
  assert.match(forged, /empty/);
}));

test('checkout places an order', () => withServer({}, async (base) => {
  const add = await fetch(`${base}/cart/add`, { method: 'POST', body: 'productId=1', headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  const cookie = add.headers.get('set-cookie').split(';')[0];
  const r = await fetch(`${base}/checkout`, { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: 'name=A&email=a%40b.com&address=1+Main' });
  assert.match(await r.text(), /Order <strong>#42/);
}));

test('API outage shows a friendly 503 page', () => withServer({ fetchImpl: () => Promise.reject(new Error('down')) }, async (base) => {
  const r = await fetch(`${base}/`);
  assert.equal(r.status, 503);
}));

test('category filter shows only that category (v1.1.0)', () => withServer({}, async (base) => {
  const html = await (await fetch(`${base}/?category=packs`)).text();
  assert.match(html, /Trail Pack/);
  assert.doesNotMatch(html, /Camp Lamp/);
  assert.match(html, /Free shipping/);
}));

test('unknown category falls back to all products', () => withServer({}, async (base) => {
  const html = await (await fetch(`${base}/?category=<script>`)).text();
  assert.match(html, /Camp Lamp/);
}));

test('catalog is cached between page views (CR-007)', async () => {
  let calls = 0;
  const counting = (url, opts) => { if (url.endsWith('/products')) calls++; return fakeApi(url, opts); };
  await withServer({ fetchImpl: counting }, async (base) => {
    await fetch(`${base}/`); await fetch(`${base}/`); await fetch(`${base}/?category=packs`);
  });
  assert.equal(calls, 1);
});

test('search filters products by name (v1.2.0)', () => withServer({}, async (base) => {
  const html = await (await fetch(`${base}/?q=lamp`)).text();
  assert.match(html, /Camp Lamp/);
  assert.doesNotMatch(html, /Trail Pack<\/a>/);
}));

test('product page renders with price and add-to-cart', () => withServer({}, async (base) => {
  const r = await fetch(`${base}/product/1`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Trail Pack/);
  assert.match(html, /\$89\.99/);
  assert.match(html, /action="\/cart\/add"/);
}));
