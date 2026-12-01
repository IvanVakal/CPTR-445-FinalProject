'use strict';
const { app } = require('@azure/functions');
const { getPool, ensureSchema, exportAll, VERSION } = require('../db');
const { validateOrder } = require('../validate');

const json = (status, body) => ({ status, jsonBody: body, headers: { 'x-app-version': VERSION } });

function handle(fn) {
  return async (req, ctx) => {
    try {
      await ensureSchema(ctx);
      return await fn(req, ctx);
    } catch (e) {
      ctx.error(`api error route=${req.url} message=${e.message}`); // Level=Error -> OPS-3 log alert
      return json(503, { error: 'Service temporarily unavailable' });
    }
  };
}

app.http('health', {
  methods: ['GET'], authLevel: 'anonymous', route: 'health',
  handler: handle(async () => {
    const t = Date.now();
    await getPool().query('SELECT 1');
    return json(200, { status: 'ok', version: VERSION, db: 'ok', dbLatencyMs: Date.now() - t });
  }),
});

app.http('products', {
  methods: ['GET'], authLevel: 'anonymous', route: 'products',
  handler: handle(async () => {
    const { rows } = await getPool().query('SELECT id, sku, name, description, category, price_cents, image, stock FROM products ORDER BY id');
    return json(200, { products: rows });
  }),
});

app.http('product', {
  methods: ['GET'], authLevel: 'anonymous', route: 'products/{id:int}',
  handler: handle(async (req) => {
    const { rows } = await getPool().query('SELECT id, sku, name, description, category, price_cents, image, stock FROM products WHERE id = $1', [req.params.id]);
    return rows.length ? json(200, { product: rows[0] }) : json(404, { error: 'Product not found' });
  }),
});

app.http('orders', {
  methods: ['POST'], authLevel: 'anonymous', route: 'orders',
  handler: handle(async (req, ctx) => {
    const v = validateOrder(await req.json().catch(() => null));
    if (v.error) return json(400, { error: v.error });
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const cust = await client.query(
        `INSERT INTO customers (name, email, address) VALUES ($1,$2,$3)
         ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, address = EXCLUDED.address RETURNING id`,
        [v.customer.name, v.customer.email, v.customer.address]);
      let total = 0;
      const lines = [];
      for (const it of v.items) {
        // Price comes from the database, never from the client; stock is reserved atomically.
        const p = await client.query('UPDATE products SET stock = stock - $2, updated_at = now() WHERE id = $1 AND stock >= $2 RETURNING price_cents', [it.productId, it.qty]);
        if (!p.rows.length) { await client.query('ROLLBACK'); return json(400, { error: `Product ${it.productId} is unavailable` }); }
        total += p.rows[0].price_cents * it.qty;
        lines.push([it.productId, it.qty, p.rows[0].price_cents]);
      }
      const order = await client.query('INSERT INTO orders (customer_id, total_cents) VALUES ($1,$2) RETURNING id', [cust.rows[0].id, total]);
      for (const [pid, qty, price] of lines) {
        await client.query('INSERT INTO order_items (order_id, product_id, qty, price_cents) VALUES ($1,$2,$3,$4)', [order.rows[0].id, pid, qty, price]);
      }
      await client.query('COMMIT');
      ctx.log(`order created id=${order.rows[0].id} totalCents=${total} items=${lines.length}`);
      return json(201, { orderId: order.rows[0].id, totalCents: total });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }),
});

// Hourly off-region export (RPO 1 hour, BCD-1/BCD-2).
app.timer('dbExport', {
  schedule: '0 0 * * * *',
  handler: async (timer, ctx) => {
    if (String(process.env.EXPORT_ENABLED).toLowerCase() !== 'true') { ctx.log('db-export skipped: EXPORT_ENABLED is not true'); return; }
    try {
      await ensureSchema(ctx);
      await exportAll(ctx);
    } catch (e) {
      ctx.error(`db-export failed: ${e.message}`);
      throw e;
    }
  },
});
