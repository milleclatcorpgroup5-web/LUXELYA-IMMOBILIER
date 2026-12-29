'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { COUNTRIES, CURRENCIES, ROLES, LEAD_STATES, APPOINTMENT_STATES, canGrantStaffRole, agentCanEditProperty, recordAssignedToAgent, statusAfterPropertyEdit, validatePropertyPayload } = require('../functions/domain');

function validProperty(overrides = {}) {
  return {
    title: 'Villa LUXÉLYA',
    type: 'Villa',
    mode: 'Vente',
    country: 'Haïti',
    city: 'Pétion-Ville',
    price: 250000,
    currency: 'USD',
    area: 240,
    beds: 4,
    baths: 3,
    image: 'https://images.unsplash.com/photo-123',
    description: 'Description de contrôle.',
    ...overrides
  };
}

function expectInvalid(payload, code = 'invalid-argument') {
  assert.throws(() => validatePropertyPayload(payload), error => error.code === code);
}

test('valid property payload is normalized and accepted', () => {
  const result = validatePropertyPayload(validProperty({ title: '  Villa test  ', city: ' Delmas ' }));
  assert.equal(result.title, 'Villa test');
  assert.equal(result.city, 'Delmas');
  assert.equal(result.price, 250000);
});

test('all declared Caribbean destinations are accepted', () => {
  for (const country of COUNTRIES) {
    assert.equal(validatePropertyPayload(validProperty({ country })).country, country);
  }
});

test('all declared currencies are accepted', () => {
  for (const currency of CURRENCIES) {
    assert.equal(validatePropertyPayload(validProperty({ currency })).currency, currency);
  }
});

test('an unknown country is rejected', () => {
  expectInvalid(validProperty({ country: 'Pays non pris en charge' }));
});

test('an unsupported currency is rejected', () => {
  expectInvalid(validProperty({ currency: 'XYZ' }));
});

test('an unsupported transaction mode is rejected', () => {
  expectInvalid(validProperty({ mode: 'Location-vente' }));
});

test('null, arrays and non-object payloads are rejected', () => {
  expectInvalid(null);
  expectInvalid([]);
  expectInvalid('property');
});

test('required text is trimmed and empty values are rejected', () => {
  expectInvalid(validProperty({ title: '   ' }));
  expectInvalid(validProperty({ description: '' }));
});

test('title and description length limits are enforced', () => {
  expectInvalid(validProperty({ title: 'x'.repeat(141) }));
  expectInvalid(validProperty({ description: 'x'.repeat(6001) }));
});

test('numeric fields reject negative, non-finite and out-of-range values', () => {
  expectInvalid(validProperty({ price: -1 }));
  expectInvalid(validProperty({ price: Number.POSITIVE_INFINITY }));
  expectInvalid(validProperty({ area: 1000001 }));
  expectInvalid(validProperty({ beds: 101 }));
  expectInvalid(validProperty({ baths: -1 }));
});

test('numeric strings are converted to numbers for form submissions', () => {
  const result = validatePropertyPayload(validProperty({ price: '1250', area: '80', beds: '2' }));
  assert.equal(result.price, 1250);
  assert.equal(result.area, 80);
  assert.equal(result.beds, 2);
});

test('photo URLs must use HTTPS', () => {
  expectInvalid(validProperty({ image: 'http://images.unsplash.com/photo' }));
});

test('photo URLs must use an explicitly allowed host', () => {
  expectInvalid(validProperty({ image: 'https://images.unsplash.com.example.net/photo.jpg' }));
  expectInvalid(validProperty({ image: 'https://evil.example/photo.jpg' }));
});

test('Firebase Storage and approved Unsplash photo URLs are accepted', () => {
  for (const image of [
    'https://firebasestorage.googleapis.com/v0/b/demo/o/image.jpg',
    'https://storage.googleapis.com/bucket/image.jpg',
    'https://images.unsplash.com/photo-123'
  ]) {
    assert.equal(validatePropertyPayload(validProperty({ image })).image, image);
  }
});

test('missing photo uses the standard placeholder', () => {
  const result = validatePropertyPayload(validProperty({ image: '' }));
  assert.equal(result.image, 'https://images.unsplash.com/photo-1564013799919-ab600027ffc6');
});

test('photo URL length is bounded', () => {
  expectInvalid(validProperty({ image: `https://images.unsplash.com/${'x'.repeat(2050)}` }));
});


test('super-administrator can grant each defined role', () => {
  for (const role of ROLES) assert.equal(canGrantStaffRole(true, role), true);
});

test('standard administrator can grant Agent only', () => {
  assert.equal(canGrantStaffRole(false, 'agent'), true);
  for (const role of ['client', 'admin', 'director', 'superadmin', 'unknown']) {
    assert.equal(canGrantStaffRole(false, role), false);
  }
});

test('agents can edit only their own draft, pending or rejected properties', () => {
  assert.equal(agentCanEditProperty('agent-1', { agentId: 'agent-1', status: 'draft' }), true);
  assert.equal(agentCanEditProperty('agent-1', { agentId: 'agent-1', status: 'pending' }), true);
  assert.equal(agentCanEditProperty('agent-1', { agentId: 'agent-1', status: 'rejected' }), true);
  assert.equal(agentCanEditProperty('agent-1', { agentId: 'agent-2', status: 'pending' }), false);
  assert.equal(agentCanEditProperty('agent-1', { agentId: 'agent-1', status: 'published' }), false);
});

test('agents can act only on records assigned to their account', () => {
  assert.equal(recordAssignedToAgent('agent-1', { agentId: 'agent-1' }), true);
  assert.equal(recordAssignedToAgent('agent-1', { agentId: 'agent-2' }), false);
  assert.equal(recordAssignedToAgent('agent-1', null), false);
});

test('lead and appointment workflow states remain constrained', () => {
  assert.deepEqual(LEAD_STATES, ['new', 'progress', 'closed']);
  assert.deepEqual(APPOINTMENT_STATES, ['new', 'confirmed', 'cancelled']);
  assert.equal(LEAD_STATES.includes('deleted'), false);
  assert.equal(APPOINTMENT_STATES.includes('completed'), false);
});

test('editing a rejected listing sends it back to the pending review queue', () => {
  assert.equal(statusAfterPropertyEdit('rejected'), 'pending');
  assert.equal(statusAfterPropertyEdit('pending'), 'pending');
  assert.equal(statusAfterPropertyEdit('published'), 'published');
});
