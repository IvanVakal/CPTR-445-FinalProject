'use strict';
// Ridgeline Outfitters storefront. Server-rendered pages; all data comes from the API tier.
const express = require('express');
const crypto = require('crypto');

const VERSION = process.env.APP_VERSION || 'dev';
const REVISION = process.env.CONTAINER_APP_REVISION || 'local';

function log(level, msg, extra = {}) {
  // One JSON object per line -> ContainerAppConsoleLogs_CL (OPS-1). No customer PII is logged (SEC-1).
  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), level, msg, version: VERSION, revision: REVISION, ...extra }) + '\n');
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const maskEmail = (e) => String(e).replace(/^(.).*(@.*)$/, '$1***$2');

function createApp({ apiBaseUrl, sessionSecret, staticReader, fetchImpl = fetch } = {}) {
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

  const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Ridgeline Outfitters</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;background:#f6f4ef;color:#1f2a24}
header{background:#24452f;color:#fff;padding:14px 24px;display:flex;justify-content:space-between;align-items:center}
header a{color:#fff;text-decoration:none;font-weight:600} main{max-width:1000px;margin:24px auto;padding:0 16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}
.card{background:#fff;border-radius:8px;padding:14px;box-shadow:0 1px 3px #0002}.card img{width:100%;height:160px;object-fit:contain}
.price{font-weight:700;color:#24452f} button,.btn{background:#c4672b;color:#fff;border:0;border-radius:6px;padding:9px 14px;cursor:pointer;font-size:15px;text-decoration:none}
table{width:100%;border-collapse:collapse;background:#fff}td,th{padding:8px;border-bottom:1px solid #ddd;text-align:left}
input,textarea{width:100%;padding:8px;margin:4px 0 12px;box-sizing:border-box}   .banner{background:#e8d9b5;padding:8px 12px;border-radius:6px;font-weight:600}
footer{text-align:center;color:#667;font-size:13px;padding:24px}
</style></head><body><header><a href="/">&#9650; Ridgeline Outfitters</a><a href="/cart">Cart</a></header>
<main>${body}</main><footer>Ridgeline Outfitters &middot; version ${esc(VERSION)} &middot; revision ${esc(REVISION)}</footer></body></html>`;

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
    const products = cat ? all.filter((p) => p.category === cat) : all;
    const filters = ['<a href="/">All</a>', ...categories.map((c) => `<a href="/?category=${encodeURIComponent(c)}">${esc(c)}</a>`)].join(' &middot; ');
    const cards = products.map((p) => `<div class="card"><a href="/product/${p.id}"><img src="/static/${esc(p.image)}" alt="${esc(p.name)}"></a>
<h3>${esc(p.name)}</h3><div class="price">${money(p.price_cents)}</div>
<form method="post" action="/cart/add"><input type="hidden" name="productId" value="${p.id}"><button>Add to cart</button></form></div>`).join('');
    res.send(page('Shop', `<div class="banner">Free shipping on orders over $75</div><h1>Gear for the trail${cat ? `: ${esc(cat)}` : ''}</h1><p>${filters}</p><div class="grid">${cards}</div>`));
  }));

  app.get('/product/:id(\\d+)', wrap(async (req, res) => {
    const { product: p } = await api(`/products/${req.params.id}`);
    res.send(page(p.name, `<div class="card"><img src="/static/${esc(p.image)}" alt="${esc(p.name)}"><h1>${esc(p.name)}</h1>
<p>${esc(p.description)}</p><p class="price">${money(p.price_cents)}</p><p>${p.stock > 0 ? `${p.stock} in stock` : 'Out of stock'}</p>
<form method="post" action="/cart/add"><input type="hidden" name="productId" value="${p.id}"><button>Add to cart</button></form></div>`));
  }));

  app.post('/cart/add', (req, res) => {
    const id = parseInt(req.body.productId, 10);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).send(page('Error', '<p>Invalid product.</p>'));
    const cart = readCart(req);
    const line = cart.find((l) => l.productId === id);
    if (line) line.qty = Math.min(line.qty + 1, 10); else cart.push({ productId: id, qty: 1 });
    writeCart(res, cart.slice(0, 20));
    res.redirect(303, '/cart');
  });

  app.get('/cart', wrap(async (req, res) => {
    const cart = readCart(req);
    if (!cart.length) return res.send(page('Cart', '<h1>Your cart</h1><p>Your cart is empty. <a href="/">Keep shopping</a></p>'));
    const { products: list } = await getCatalog();
    let total = 0;
    const rows = cart.map((l) => {
      const p = list.find((x) => x.id === l.productId);
      if (!p) return '';
      total += p.price_cents * l.qty;
      return `<tr><td>${esc(p.name)}</td><td>${l.qty}</td><td>${money(p.price_cents * l.qty)}</td></tr>`;
    }).join('');
    res.send(page('Cart', `<h1>Your cart</h1><table><tr><th>Item</th><th>Qty</th><th>Subtotal</th></tr>${rows}
<tr><th colspan="2">Total</th><th>${money(total)}</th></tr></table>
<h2>Checkout</h2><p><small>Payment is taken on our payment provider's hosted page (test mode); card numbers never reach this site.</small></p>
<form method="post" action="/checkout" class="card"><label>Full name<input name="name" required maxlength="100"></label>
<label>Email<input name="email" type="email" required maxlength="200"></label>
<label>Shipping address<textarea name="address" required maxlength="300"></textarea></label><button>Place order</button></form>`));
  }));

  app.post('/checkout', wrap(async (req, res) => {
    const cart = readCart(req);
    if (!cart.length) return res.redirect(303, '/cart');
    const { name, email, address } = req.body;
    const order = await api('/orders', { method: 'POST', body: JSON.stringify({ customer: { name, email, address }, items: cart }) });
    log('info', 'order placed', { orderId: order.orderId, email: maskEmail(email), totalCents: order.totalCents });
    writeCart(res, []);
    res.send(page('Thank you', `<h1>Thank you!</h1><p>Order <strong>#${order.orderId}</strong> for ${money(order.totalCents)} has been placed.</p><p><a href="/">Continue shopping</a></p>`));
  }));

  // Static/public content (ARC-4) streamed from Blob Storage with the managed identity.
  app.get('/static/:name([A-Za-z0-9._-]+)', wrap(async (req, res) => {
    if (!staticReader) return res.status(404).end();
    const file = await staticReader(req.params.name);
    if (!file) return res.status(404).end();
    res.set({ 'Content-Type': file.contentType, 'Cache-Control': 'public, max-age=3600' }).send(file.body);
  }));

  app.use((req, res) => res.status(404).send(page('Not found', '<h1>Page not found</h1><p><a href="/">Back to the shop</a></p>')));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status === 400 ? 400 : err.status === 404 ? 404 : 503;
    log('error', 'request failed', { path: req.path, status, error: err.message });
    res.status(status).send(page('Sorry', status === 503
      ? '<h1>We are having trouble right now</h1><p>Our catalog is temporarily unavailable. Please try again in a minute.</p>'
      : `<h1>Sorry</h1><p>${esc(err.message)}</p>`));
  });
  return app;
}

module.exports = { createApp, log, VERSION };
