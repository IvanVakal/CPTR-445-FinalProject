'use strict';
// Ridgeline Outfitters storefront. Server-rendered pages; all data comes from the API tier.
const express = require('express');
const crypto = require('crypto');
const views = require('./views');

const VERSION = process.env.APP_VERSION || 'dev';
const REVISION = process.env.CONTAINER_APP_REVISION || 'local';

function log(level, msg, extra = {}) {
  // One JSON object per line -> ContainerAppConsoleLogs_CL (OPS-1). No customer PII is logged (SEC-1).
  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), level, msg, version: VERSION, revision: REVISION, ...extra }) + '\n');
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const maskEmail = (e) => String(e).replace(/^(.).*(@.*)$/, '$1***$2');

const CHECKOUT_JS = require('fs').readFileSync(require('path').join(__dirname, 'checkout-client.js'));

function createApp({ apiBaseUrl, sessionSecret, staticReader, addressSuggest, fetchImpl = fetch } = {}) {
  if (!sessionSecret) throw new Error('SESSION_SECRET is required');
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));

  // Security headers + request logging (response time feeds the OPS-2 baseline).
  app.use((req, res, next) => {
    const start = process.hrtime.bigint();
    res.set({
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
      'X-App-Version': VERSION,
    });
    res.on('finish', () => {
      if (req.path === '/health') return; // probes would drown the baseline
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      log('info', 'request', { method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms * 10) / 10 });
    });
    next();
  });

  // ---- signed cart cookie (HMAC-SHA256 with the Key Vault session secret) ----
  const sign = (v) => crypto.createHmac('sha256', sessionSecret).update(v).digest('base64url');
  function readCart(req) {
    const raw = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith('cart='));
    if (!raw) return [];
    const [data, sig] = decodeURIComponent(raw.slice(5)).split('.');
    if (!data || !sig || sig.length !== sign(data).length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(data)))) return [];
    try { return JSON.parse(Buffer.from(data, 'base64url').toString()); } catch { return []; }
  }
  function writeCart(res, cart) {
    const data = Buffer.from(JSON.stringify(cart)).toString('base64url');
    res.append('Set-Cookie', `cart=${encodeURIComponent(data + '.' + sign(data))}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=86400`);
  }

  async function api(path, opts = {}) {
    const r = await fetchImpl(`${apiBaseUrl}${path}`, { ...opts, signal: AbortSignal.timeout(8000), headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(body.error || `API ${r.status}`); e.status = r.status; throw e; }
    return body;
  }

  // The catalog is Public data and changes rarely: cache it for 30 s so traffic spikes do not turn
  // into one database query per page view (load test 2026-12-01, CR-007). Orders always re-read prices in the API.
  let catalog = { at: 0, data: null };
  async function getCatalog() {
    if (catalog.data && Date.now() - catalog.at < 30000) return catalog.data;
    const data = await api('/products');
    catalog = { at: Date.now(), data };
    return data;
  }

  // Render a page inside the shared layout; the header shows the cart count and, when the catalog is
  // already cached, the cart total (never an extra API call just for the header).
  function render(req, title, body, opts = {}) {
    const cart = readCart(req);
    const count = cart.reduce((n, l) => n + l.qty, 0);
    let total = null;
    if (catalog.data) {
      total = cart.reduce((t, l) => { const p = catalog.data.products.find((x) => x.id === l.productId); return t + (p ? p.price_cents * l.qty : 0); }, 0);
    }
    const categories = catalog.data ? [...new Set(catalog.data.products.map((p) => p.category))].sort() : [];
    return views.layout({ title, body, cartCount: count, cartTotal: total, version: VERSION, revision: REVISION, categories, ...opts });
  }

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  app.get('/health', (req, res) => res.json({ status: 'ok', version: VERSION, revision: REVISION }));
  app.get('/version', (req, res) => res.json({ version: VERSION, revision: REVISION }));
  app.get('/health/deep', wrap(async (req, res) => {
    const apiHealth = await api('/health');
    res.json({ status: 'ok', version: VERSION, api: apiHealth });
  }));

  app.get('/', wrap(async (req, res) => {
    const { products: all } = await getCatalog();
    const categories = [...new Set(all.map((p) => p.category))].sort();
    const cat = categories.includes(req.query.category) ? req.query.category : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
    let products = cat ? all.filter((p) => p.category === cat) : all;
    if (q) products = products.filter((p) => `${p.name} ${p.description} ${p.category}`.toLowerCase().includes(q.toLowerCase()));
    res.send(render(req, 'Shop', views.home({ products, all, categories, cat, q }), { q, active: 'home' }));
  }));

  app.get('/product/:id(\\d+)', wrap(async (req, res) => {
    const { product: p } = await api(`/products/${req.params.id}`);
    const { products: all } = await getCatalog().catch(() => ({ products: [] }));
    const related = all.filter((x) => x.id !== p.id).slice(0, 4);
    res.send(render(req, p.name, views.productPage(p, related)));
  }));

  app.post('/cart/add', (req, res) => {
    const id = parseInt(req.body.productId, 10);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).send(render(req, 'Error', views.notice('Sorry', '<p>Invalid product.</p>')));
    const cart = readCart(req);
    const line = cart.find((l) => l.productId === id);
    if (line) line.qty = Math.min(line.qty + 1, 10); else cart.push({ productId: id, qty: 1 });
    writeCart(res, cart.slice(0, 20));
    res.redirect(303, '/cart');
  });

  app.get('/cart', wrap(async (req, res) => {
    const cart = readCart(req);
    if (!cart.length) return res.send(render(req, 'Cart', views.cartPage([], 0)));
    const { products: list } = await getCatalog();
    const lines = cart.map((l) => ({ p: list.find((x) => x.id === l.productId), qty: l.qty })).filter((l) => l.p);
    const total = lines.reduce((t, l) => t + l.p.price_cents * l.qty, 0);
    res.send(render(req, 'Cart', views.cartPage(lines, total)));
  }));

  app.post('/checkout', wrap(async (req, res) => {
    const cart = readCart(req);
    if (!cart.length) return res.redirect(303, '/cart');
    const { name, email, address } = req.body;
    const order = await api('/orders', { method: 'POST', body: JSON.stringify({ customer: { name, email, address }, items: cart }) });
    log('info', 'order placed', { orderId: order.orderId, email: maskEmail(email), totalCents: order.totalCents });
    writeCart(res, []);
    res.send(render({ headers: {} }, 'Thank you', views.notice('Thank you!', `<p>Order <strong>#${order.orderId}</strong> for ${money(order.totalCents)} has been placed.</p><p><a class="btn" href="/">Continue shopping</a></p>`)));
  }));

  // Address autocomplete (CR-011). The query is an address, so it is never logged (only req.path is) (SEC-1).
  // A per-client limit keeps Azure Maps transactions, and cost, bounded.
  const hits = new Map();
  app.get('/address/suggest', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const q = String(req.query.q || '').trim();
    if (q.length < 4 || q.length > 120) return res.json({ suggestions: [] });
    const now = Date.now(), ip = req.ip || 'unknown';
    const h = hits.get(ip) || { n: 0, reset: now + 60000 };
    if (now > h.reset) { h.n = 0; h.reset = now + 60000; }
    h.n += 1; hits.set(ip, h);
    if (hits.size > 5000) hits.clear();
    if (h.n > 40) return res.status(429).json({ suggestions: [] });
    if (!addressSuggest) return res.json({ suggestions: [] });
    try {
      res.json({ suggestions: await addressSuggest(q) });
    } catch (e) {
      log('warn', 'address suggest failed', { error: e.message }); // degrade: the field still works as plain text
      res.json({ suggestions: [] });
    }
  });
  app.get('/assets/checkout.js', (req, res) => res.set({ 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }).send(CHECKOUT_JS));

  // Static/public content (ARC-4) streamed from Blob Storage with the managed identity.
  app.get('/static/:name([A-Za-z0-9._-]+)', wrap(async (req, res) => {
    if (!staticReader) return res.status(404).end();
    const file = await staticReader(req.params.name);
    if (!file) return res.status(404).end();
    res.set({ 'Content-Type': file.contentType, 'Cache-Control': 'public, max-age=3600' }).send(file.body);
  }));

  app.use((req, res) => res.status(404).send(render(req, 'Not found', views.notice('Page not found', '<p><a class="btn" href="/">Back to the shop</a></p>'))));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status === 400 ? 400 : err.status === 404 ? 404 : 503;
    log('error', 'request failed', { path: req.path, status, error: err.message });
    res.status(status).send(render(req, 'Sorry', status === 503
      ? views.notice('We are having trouble right now', '<p>Our catalog is temporarily unavailable. Please try again in a minute.</p>')
      : views.notice('Sorry', `<p>${esc(err.message)}</p>`)));
  });
  return app;
}

module.exports = { createApp, log, VERSION };
