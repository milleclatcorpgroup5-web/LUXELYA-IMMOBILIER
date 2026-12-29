const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds
} = require('@firebase/rules-unit-testing');
const {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  getDocs
} = require('firebase/firestore');

const PROJECT_ID = 'demo-luxelya-immobilier-v3';
let env;

const userProfile = (uid, email, role='client') => ({
  name: `Test ${uid}`, phone: '+509 0000 0000', email, role,
  favorites: [], publicProfile: false, createdAt: Date.now()
});

const leadDoc = (clientId, agentId=null) => ({
  clientId, clientName: 'Client Test', email: 'client@example.test', phone: '+509 1234 5678',
  propertyId: null, propertyTitle: 'Demande générale', agentId,
  message: 'Je souhaite obtenir des renseignements.', status: 'new', createdAt: Date.now()
});

const auth = (uid, role, extra={}) => env.authenticatedContext(uid, {
  role, email: `${uid}@example.test`, email_verified: true, ...extra
});
const mfa = { firebase: { sign_in_second_factor: 'totp' } };

 test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(path.join(__dirname, '..', 'firebase', 'firestore.rules'), 'utf8') }
  });
});

test.beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, 'users/client-1'), userProfile('client-1', 'client-1@example.test'));
    await setDoc(doc(db, 'users/client-2'), userProfile('client-2', 'client-2@example.test'));
    await setDoc(doc(db, 'users/agent-1'), userProfile('agent-1', 'agent-1@example.test', 'agent'));
    await setDoc(doc(db, 'users/admin-1'), userProfile('admin-1', 'admin-1@example.test', 'admin'));
    await setDoc(doc(db, 'users/director-1'), userProfile('director-1', 'director-1@example.test', 'director'));
    await setDoc(doc(db, 'properties/published-1'), {
      id: 'published-1', title: 'Maison publiée', type: 'Maison', mode: 'Vente', country: 'Haïti',
      city: 'Port-au-Prince', price: 150000, currency: 'USD', area: 180, beds: 3, baths: 2,
      image: 'https://example.test/published.jpg', description: 'Description du bien publié.',
      agentId: 'agent-1', agentName: 'Agent 1', status: 'published', createdAt: Date.now(), updatedAt: Date.now()
    });
    await setDoc(doc(db, 'properties/pending-1'), {
      id: 'pending-1', title: 'Maison en attente', type: 'Maison', mode: 'Vente', country: 'Haïti',
      city: 'Delmas', price: 90000, currency: 'USD', area: 120, beds: 2, baths: 1,
      image: 'https://example.test/pending.jpg', description: 'Description du bien en attente.',
      agentId: 'agent-1', agentName: 'Agent 1', status: 'pending', createdAt: Date.now(), updatedAt: Date.now()
    });
    await setDoc(doc(db, 'leads/lead-1'), leadDoc('client-1', 'agent-1'));
    await setDoc(doc(db, 'leads/lead-2'), leadDoc('client-2', null));
    await setDoc(doc(db, 'appointments/appt-1'), {
      clientId: 'client-1', clientName: 'Client 1', agentId: 'agent-1', propertyId: null,
      propertyTitle: 'Consultation générale', date: '2027-01-05T10:00', note: '', status: 'new', createdAt: Date.now()
    });
    await setDoc(doc(db, 'userDirectory/agent-1'), { name: 'Agent 1', role: 'agent', active: true });
    await setDoc(doc(db, 'executiveMetrics/current'), { properties: 2, leadCount: 2, appointmentCount: 1 });
    await setDoc(doc(db, 'auditLogs/log-1'), { action: 'test' });
  });
});

test.after(async () => { await env.cleanup(); });

test('a client can read only their own private user profile', async () => {
  const db = auth('client-1', 'client').firestore();
  await assertSucceeds(getDoc(doc(db, 'users/client-1')));
  await assertFails(getDoc(doc(db, 'users/client-2')));
});

test('a client can update permitted profile fields but cannot change protected role fields', async () => {
  const db = auth('client-1', 'client').firestore();
  await assertSucceeds(updateDoc(doc(db, 'users/client-1'), { name: 'Nom modifié', phone: '+509 5555 5555' }));
  await assertFails(updateDoc(doc(db, 'users/client-1'), { role: 'admin' }));
});

test('clients cannot see unassigned private leads belonging to other clients', async () => {
  const db = auth('client-1', 'client').firestore();
  await assertSucceeds(getDoc(doc(db, 'leads/lead-1')));
  await assertFails(getDoc(doc(db, 'leads/lead-2')));
});

test('clients cannot write leads directly; the trusted function owns creation and rate limits', async () => {
  const db = auth('client-1', 'client').firestore();
  await assertFails(setDoc(doc(db, 'leads/forged'), leadDoc('client-1', null)));
  await assertFails(setDoc(doc(db, 'leads/forged-other'), leadDoc('client-2', null)));
});

test('an assigned agent can read their lead but cannot reassign it or change ownership', async () => {
  const db = auth('agent-1', 'agent', mfa).firestore();
  await assertSucceeds(getDoc(doc(db, 'leads/lead-1')));
  await assertFails(updateDoc(doc(db, 'leads/lead-1'), { agentId: 'agent-2' }));
  await assertFails(updateDoc(doc(db, 'leads/lead-1'), { status: 'progress' }));
});

test('an agent cannot read another agent’s pending property', async () => {
  const db = auth('agent-2', 'agent', mfa).firestore();
  await assertFails(getDoc(doc(db, 'properties/pending-1')));
});

test('staff access requires an MFA-backed token', async () => {
  const noMfaDb = auth('admin-1', 'admin').firestore();
  const mfaDb = auth('admin-1', 'admin', mfa).firestore();
  await assertFails(getDoc(doc(noMfaDb, 'userDirectory/agent-1')));
  await assertSucceeds(getDoc(doc(mfaDb, 'userDirectory/agent-1')));
});

test('the director can see aggregate metrics but not individual client leads', async () => {
  const db = auth('director-1', 'director', { ...mfa, superAdmin: true }).firestore();
  await assertSucceeds(getDoc(doc(db, 'executiveMetrics/current')));
  await assertFails(getDoc(doc(db, 'leads/lead-1')));
  await assertFails(getDoc(doc(db, 'users/client-1')));
});

test('only a super-administrator with MFA can read the audit log', async () => {
  const directorDb = auth('director-1', 'director', { ...mfa, superAdmin: true }).firestore();
  const noMfaSuperDb = auth('director-1', 'director', { superAdmin: true }).firestore();
  const adminDb = auth('admin-1', 'admin', mfa).firestore();
  await assertSucceeds(getDoc(doc(directorDb, 'auditLogs/log-1')));
  await assertFails(getDoc(doc(noMfaSuperDb, 'auditLogs/log-1')));
  await assertFails(getDoc(doc(adminDb, 'auditLogs/log-1')));
});

test('property writes are blocked from browsers and reserved for audited server functions', async () => {
  const db = auth('agent-1', 'agent', mfa).firestore();
  await assertFails(updateDoc(doc(db, 'properties/pending-1'), { description: 'Falsification depuis le navigateur' }));
  await assertFails(setDoc(doc(db, 'properties/forged'), { title: 'Annonce non validée' }));
});

test('anonymous visitors can see published properties, not pending properties', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(db, 'properties/published-1')));
  await assertFails(getDoc(doc(db, 'properties/pending-1')));
});

test('only staff with MFA can read the internal directory', async () => {
  const clientDb = auth('client-1', 'client').firestore();
  const adminDb = auth('admin-1', 'admin', mfa).firestore();
  await assertFails(getDocs(collection(clientDb, 'userDirectory')));
  await assertSucceeds(getDocs(collection(adminDb, 'userDirectory')));
});
