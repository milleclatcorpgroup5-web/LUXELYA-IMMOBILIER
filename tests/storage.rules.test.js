const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { ref, uploadBytes, getBytes } = require('firebase/storage');

const PROJECT_ID = 'demo-luxelya-immobilier-v3';
const mfa = { firebase: { sign_in_second_factor: 'totp' } };
let env;

function storageFor(uid, role, extra = {}) {
  return env.authenticatedContext(uid, {
    role,
    email: `${uid}@example.test`,
    email_verified: true,
    ...extra
  }).storage();
}

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    storage: {
      rules: fs.readFileSync(path.join(__dirname, '..', 'firebase', 'storage.rules'), 'utf8')
    }
  });
});

test.after(async () => { await env.cleanup(); });

test('an MFA-backed agent can upload a small JPG into their own property image folder', async () => {
  const storage = storageFor('agent-1', 'agent', mfa);
  await assertSucceeds(uploadBytes(
    ref(storage, 'propertyImages/agent-1/listing.jpg'),
    new Uint8Array([0xff, 0xd8, 0xff]),
    { contentType: 'image/jpeg' }
  ));
});

test('staff without MFA cannot upload property images', async () => {
  const storage = storageFor('agent-1', 'agent');
  await assertFails(uploadBytes(
    ref(storage, 'propertyImages/agent-1/listing.jpg'),
    new Uint8Array([1, 2, 3]),
    { contentType: 'image/jpeg' }
  ));
});

test('an agent cannot upload into another account folder', async () => {
  const storage = storageFor('agent-1', 'agent', mfa);
  await assertFails(uploadBytes(
    ref(storage, 'propertyImages/agent-2/listing.jpg'),
    new Uint8Array([1, 2, 3]),
    { contentType: 'image/jpeg' }
  ));
});

test('clients cannot upload public property photographs', async () => {
  const storage = storageFor('client-1', 'client');
  await assertFails(uploadBytes(
    ref(storage, 'propertyImages/client-1/listing.jpg'),
    new Uint8Array([1, 2, 3]),
    { contentType: 'image/jpeg' }
  ));
});

test('non-image content is rejected even for an MFA-backed agent', async () => {
  const storage = storageFor('agent-1', 'agent', mfa);
  await assertFails(uploadBytes(
    ref(storage, 'propertyImages/agent-1/document.pdf'),
    new Uint8Array([1, 2, 3]),
    { contentType: 'application/pdf' }
  ));
});

test('private documents remain inaccessible to every browser account', async () => {
  const storage = storageFor('admin-1', 'admin', mfa);
  await assertFails(uploadBytes(
    ref(storage, 'privateDocuments/admin-1/contract.pdf'),
    new Uint8Array([1, 2, 3]),
    { contentType: 'application/pdf' }
  ));
});


test('an image larger than 8 MB is rejected', async () => {
  const storage = storageFor('agent-1', 'agent', mfa);
  const tooLarge = new Uint8Array(8 * 1024 * 1024 + 1);
  await assertFails(uploadBytes(
    ref(storage, 'propertyImages/agent-1/too-large.jpg'),
    tooLarge,
    { contentType: 'image/jpeg' }
  ));
});
