'use strict';
// Database access. Authenticates to PostgreSQL with the Function App's managed identity
// (Microsoft Entra token) -- there is no database password anywhere (SEC-3). TLS is verified (SEC-2).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Pool } = require('pg');
const { DefaultAzureCredential } = require('@azure/identity');
const { BlobServiceClient } = require('@azure/storage-blob');

const credential = new DefaultAzureCredential();
const VERSION = process.env.APP_VERSION || 'dev';
const TABLES = ['products', 'customers', 'orders', 'order_items']; // FK order

let pool;
function getPool() {
  if (!pool) {
    pool = new Pool({
      host: process.env.PGHOST,
      port: Number(process.env.PGPORT || 5432),
      database: process.env.PGDATABASE || 'ridgeline',
      user: process.env.PGUSER,
      password: async () => (await credential.getToken('https://ossrdbms-aad.database.windows.net/.default')).token,
      ssl: { rejectUnauthorized: true },
      // B1ms allows ~47 user connections. Flex max 10 instances x 3 = 30 leaves headroom for admin and
      // monitoring sessions (load test 2026-12-01 exhausted the slots with max: 5; CR-007).
      max: 3,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
  }
  return pool;
}

const SEED = [
  ['RO-PACK-38', 'Summit 38L Backpack', 'Weatherproof 38-litre pack with a ventilated back panel.', 'packs', 12999, 'backpack.svg', 25],
  ['RO-TENT-2P', 'Ridgeline 2-Person Tent', 'Three-season freestanding tent, 1.9 kg trail weight.', 'shelter', 24999, 'tent.svg', 12],
  ['RO-BOOT-M', 'Switchback Hiking Boots', 'Waterproof leather boots with a grippy Vibram sole.', 'footwear', 15999, 'boots.svg', 30],
  ['RO-JACK-RN', 'Stormline Rain Jacket', 'Packable 2.5-layer shell, fully seam-taped.', 'apparel', 11999, 'jacket.svg', 40],
  ['RO-BTL-1L', 'Insulated Trail Bottle 1L', 'Keeps water cold for 24 hours. BPA free.', 'accessories', 3499, 'bottle.svg', 80],
  ['RO-LAMP-400', 'Headlamp 400', '400-lumen rechargeable headlamp with red night mode.', 'accessories', 4999, 'headlamp.svg', 60],
];

function drContainer() {
  return new BlobServiceClient(`https://${process.env.DR_STORAGE_ACCOUNT}.blob.core.windows.net`, credential)
    .getContainerClient('db-exports');
}

// Full logical export of every table to the off-region storage account (BCD-2/BCD-3).
async function exportAll(log = console) {
  const client = await getPool().connect();
  const started = Date.now();
  let payload;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); // consistent snapshot
    const tables = {};
    for (const t of TABLES) tables[t] = (await client.query(`SELECT * FROM ${t}`)).rows;
    await client.query('COMMIT');
    payload = { exportedAt: new Date().toISOString(), version: VERSION, schemaVersion: 1, tables };
  } finally {
    client.release();
  }
  const body = zlib.gzipSync(JSON.stringify(payload));
  const now = new Date(payload.exportedAt);
  const stamp = now.toISOString().replace(/[:]/g, '').replace(/\..+/, 'Z');
  const container = drContainer();
  const name = `hourly/${stamp}.json.gz`;
  await container.getBlockBlobClient(name).uploadData(body, { blobHTTPHeaders: { blobContentType: 'application/gzip' } });
  if (now.getUTCDay() === 0 && now.getUTCHours() === 0) {
    await container.getBlockBlobClient(`weekly/${stamp}.json.gz`).uploadData(body);
  }
  const rows = Object.fromEntries(TABLES.map((t) => [t, payload.tables[t].length]));
  log.log(`db-export ok blob=${name} bytes=${body.length} ms=${Date.now() - started} rows=${JSON.stringify(rows)}`);
  return { name, bytes: body.length, rows, exportedAt: payload.exportedAt };
}

// DR site only: load the newest export into an empty database (BCD-5 cold-site restore).
async function restoreLatest(client, log) {
  const container = drContainer();
  let latest;
  for await (const b of container.listBlobsFlat({ prefix: 'hourly/' })) if (!latest || b.name > latest.name) latest = b;
  if (!latest) { log.warn('restore: no export found'); return null; }
  const buf = await container.getBlobClient(latest.name).downloadToBuffer();
  const data = JSON.parse(zlib.gunzipSync(buf).toString());
  await client.query('BEGIN');
  await client.query(`TRUNCATE ${[...TABLES].reverse().join(', ')} RESTART IDENTITY CASCADE`);
  for (const t of TABLES) {
    for (const row of data.tables[t]) {
      const cols = Object.keys(row);
      await client.query(`INSERT INTO ${t} (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')})`, cols.map((c) => row[c]));
    }
    if (t !== 'order_items') await client.query(`SELECT setval(pg_get_serial_sequence('${t}','id'), COALESCE((SELECT MAX(id) FROM ${t}), 1))`);
  }
  await client.query('COMMIT');
  const rows = Object.fromEntries(TABLES.map((t) => [t, data.tables[t].length]));
  log.warn(`dr-restore complete blob=${latest.name} exportedAt=${data.exportedAt} restoredAt=${new Date().toISOString()} rows=${JSON.stringify(rows)}`);
  return { blob: latest.name, exportedAt: data.exportedAt, rows };
}

let ready;
function ensureSchema(log = console) {
  if (!ready) {
    ready = (async () => {
      const client = await getPool().connect();
      try {
        await client.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
        const { rows } = await client.query('SELECT (SELECT count(*) FROM products)::int AS p, (SELECT count(*) FROM orders)::int AS o');
        if (String(process.env.RESTORE_ON_EMPTY).toLowerCase() === 'true' && rows[0].o === 0) {
          const r = await restoreLatest(client, log);
          if (r) return;
        }
        if (rows[0].p === 0) {
          for (const s of SEED) {
            await client.query('INSERT INTO products (sku,name,description,category,price_cents,image,stock) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (sku) DO NOTHING', s);
          }
          log.log('seeded product catalog');
        }
      } finally {
        client.release();
      }
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

module.exports = { getPool, ensureSchema, exportAll, VERSION };
