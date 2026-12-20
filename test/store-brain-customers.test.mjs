import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, normPhone, normEmail } from '../lib/store-brain/customers.js';
import { STORE_TOOLS } from '../lib/store-brain/registry.js';
import { deskById } from '../lib/store-brain/desks.js';

const DAY = 86400000;
const T = Date.UTC(2026, 11, 18, 12);

test('phones and e-mails normalise to one key', () => {
  assert.equal(normPhone('+972-54-123-4567'), '0541234567');
  assert.equal(normPhone('00972541234567'), '0541234567');
  assert.equal(normPhone('541234567'), '0541234567');
  assert.equal(normPhone('054 123 4567'), '0541234567');
  assert.equal(normPhone('0000000000'), null);
  assert.equal(normPhone('123'), null);
  assert.equal(normEmail(' A@B.co.il '), 'a@b.co.il');
  assert.equal(normEmail('not-an-email'), null);
});

test('new, returning (online / branch / crm) and unknown', () => {
  const orders = [
    { _id: 'o-new', at: new Date(T), keys: ['e:new@x.com'] },
    { _id: 'o-online', at: new Date(T), keys: ['e:back@x.com'] },
    { _id: 'o-branch', at: new Date(T), keys: ['p:0541111111'] },
    { _id: 'o-crm', at: new Date(T), keys: ['e:crm@x.com'] },
    { _id: 'o-crm-same-day', at: new Date(T), keys: ['e:today@x.com'] },
    { _id: 'o-dup', at: new Date(T), keys: ['e:dup@x.com'] },
    { _id: 'o-anon', at: new Date(T), keys: [] },
  ];
  const online = new Map([
    ['e:new@x.com', [{ order_id: 'o-new', at: T }]],
    ['e:back@x.com', [{ order_id: 'old-1', at: T - 10 * DAY }, { order_id: 'o-online', at: T }]],
    // Same checkout reported under a second id two minutes earlier: not a repeat purchase.
    ['e:dup@x.com', [{ order_id: 'twin', at: T - 2 * 60000 }]],
  ]);
  const crm = new Map([
    ['p:0541111111', { first_at: T - 400 * DAY, last_at: T - 30 * DAY, total: 9, offline: 7 }],
    ['e:crm@x.com', { first_at: T - 60 * DAY, last_at: T - 60 * DAY, total: 1, offline: 0 }],
    // The CRM already holds this very order as the first purchase.
    ['e:today@x.com', { first_at: T - 2 * 3600000, last_at: T - 2 * 3600000, total: 1, offline: 0 }],
  ]);
  const by = Object.fromEntries(classify(orders, online, crm).map((o) => [o._id, o]));
  assert.equal(by['o-new'].customer_type, 'new');
  assert.equal(by['o-online'].customer_type, 'returning');
  assert.equal(by['o-online'].returning_by, 'online');
  assert.equal(by['o-online'].days_since_previous, 10);
  assert.equal(by['o-branch'].customer_type, 'returning');
  assert.equal(by['o-branch'].returning_by, 'branch');
  assert.equal(by['o-branch'].days_since_previous, 30);
  assert.equal(by['o-crm'].returning_by, 'crm');
  assert.equal(by['o-crm-same-day'].customer_type, 'new');
  assert.equal(by['o-dup'].customer_type, 'new');
  assert.equal(by['o-anon'].customer_type, 'unknown');
});

test('customers tool is registered and on the audiences desk', () => {
  assert.ok(STORE_TOOLS.customers?.fn);
  assert.ok(deskById('profiles').tools.includes('customers'));
  assert.ok(deskById('profiles').screen.includes('customers'));
});
