'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { validateOrder } = require('../src/validate');

const good = { customer: { name: 'Ann', email: 'Ann@Example.com ', address: '1 Main St' }, items: [{ productId: 1, qty: 2 }] };

test('accepts a valid order and normalises email', () => {
  const v = validateOrder(good);
  assert.equal(v.error, undefined);
  assert.equal(v.customer.email, 'ann@example.com');
});
test('rejects bad email', () => assert.match(validateOrder({ ...good, customer: { ...good.customer, email: 'nope' } }).error, /email/));
test('rejects empty cart', () => assert.match(validateOrder({ ...good, items: [] }).error, /empty/));
test('rejects negative or huge quantity', () => {
  assert.match(validateOrder({ ...good, items: [{ productId: 1, qty: -1 }] }).error, /quantity/);
  assert.match(validateOrder({ ...good, items: [{ productId: 1, qty: 99 }] }).error, /quantity/);
});
test('rejects SQL-looking product ids', () => assert.match(validateOrder({ ...good, items: [{ productId: '1; DROP TABLE orders', qty: 1 }] }).error, /product/));
test('merges duplicate lines', () => {
  const v = validateOrder({ ...good, items: [{ productId: 1, qty: 1 }, { productId: 1, qty: 2 }] });
  assert.deepEqual(v.items, [{ productId: 1, qty: 3 }]);
});
test('rejects non-object body', () => assert.ok(validateOrder(null).error));
