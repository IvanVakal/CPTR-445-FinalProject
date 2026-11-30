'use strict';
// Input validation for orders. Pure functions so they can be unit tested without a database.
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

function clean(s, max) {
  return typeof s === 'string' ? s.trim().slice(0, max) : '';
}

function validateOrder(body) {
  if (!body || typeof body !== 'object') return { error: 'Body must be JSON' };
  const c = body.customer || {};
  const customer = { name: clean(c.name, 100), email: clean(c.email, 200).toLowerCase(), address: clean(c.address, 300) };
  if (!customer.name) return { error: 'Name is required' };
  if (!EMAIL.test(customer.email)) return { error: 'A valid email is required' };
  if (!customer.address) return { error: 'Shipping address is required' };
  if (!Array.isArray(body.items) || body.items.length === 0) return { error: 'Cart is empty' };
  if (body.items.length > 20) return { error: 'Too many items' };
  const merged = new Map();
  for (const it of body.items) {
    const id = Number(it && it.productId);
    const qty = Number(it && it.qty);
    if (!Number.isInteger(id) || id <= 0) return { error: 'Invalid product' };
    if (!Number.isInteger(qty) || qty <= 0 || qty > 10) return { error: 'Invalid quantity' };
    merged.set(id, (merged.get(id) || 0) + qty);
  }
  return { customer, items: [...merged].map(([productId, qty]) => ({ productId, qty })) };
}

module.exports = { validateOrder };
