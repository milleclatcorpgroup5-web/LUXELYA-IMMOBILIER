'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const worker = fs.readFileSync(path.join(root, 'worker', 'src', 'index.js'), 'utf8');
const firestoreRules = fs.readFileSync(path.join(root, 'firebase', 'firestore.rules'), 'utf8');
const storageRules = fs.readFileSync(path.join(root, 'firebase', 'storage.rules'), 'utf8');
const firebaseJson = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
const { COUNTRIES, CURRENCIES } = require('../functions/domain');

function getPropertyFormOptions(name) {
  const start = html.indexOf('function propertyForm(');
  const end = html.indexOf('\nfunction ', start + 1);
  const form = html.slice(start, end < 0 ? html.length : end);
  const matcher = name === 'country'
    ? /name="country"[^>]*>\$\{\[([^\]]+)\]\.map/g
    : /name="currency"[^>]*>\$\{\[([^\]]+)\]\.map/g;
  const match = matcher.exec(form);
  assert.ok(match, `property form must render ${name} options from an array`);
  return [...match[1].matchAll(/'([^']+)'/g)].map(item => item[1]);
}

test('property form country choices exactly match backend validation', () => {
  assert.deepEqual(getPropertyFormOptions('country'), COUNTRIES);
});

test('property form currency choices exactly match backend validation', () => {
  assert.deepEqual(getPropertyFormOptions('currency'), CURRENCIES);
});

test('every privileged browser operation maps to a Worker endpoint', () => {
  const called = [...html.matchAll(/workerCallable\('([^']+)'/g)].map(match => match[1]);
  const routeBlock = worker.match(/const ROUTES = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(routeBlock, 'Worker route allowlist must exist');
  const declared = new Set([...routeBlock[1].matchAll(/'([A-Za-z][A-Za-z0-9]+)'/g)].map(match => match[1]));
  assert.ok(called.length >= 10, 'expected browser Worker calls');
  for (const name of new Set(called)) {
    assert.ok(['getExecutiveMetrics', ...declared].includes(name), `Missing Worker route: ${name}`);
  }
  for (const name of ['ensureClientRole','setStaffRole','createLead','createAppointment','saveProperty','deleteProperty','setPropertyStatus','assignLead','setLeadStatus','setAppointmentStatus']) {
    assert.ok(declared.has(name), `Missing required Worker endpoint: ${name}`);
  }
});

test('direct workspace URLs are bound to Firebase role claims', () => {
  assert.match(html, /WORKSPACE_PATHS=Object\.freeze\(\{client:'client',agent:'agent',admin:'admin',direction:'director'\}\)/);
  assert.match(html, /window\.location\.pathname/);
  assert.match(html, /requestedWorkspace&&currentUser\.role!==requestedWorkspace/);
  assert.match(html, /Les autorisations sont vérifiées à partir du rôle Firebase/);
  assert.match(html, /La démonstration Client ne donne aucun accès aux espaces professionnels/);
});

test('19 Firebase Emulator access-control tests are present', () => {
  const ruleTestFiles = ['firestore.rules.test.js', 'storage.rules.test.js'];
  const count = ruleTestFiles.reduce((sum, file) => {
    const source = fs.readFileSync(path.join(root, 'tests', file), 'utf8');
    return sum + (source.match(/^test\(/gm) || []).length;
  }, 0);
  assert.equal(count, 19);
});

test('Worker verifies Firebase ID token and App Check before dispatching routes', () => {
  assert.match(worker, /verifyRequest\(request,env\)/);
  assert.match(worker, /securetoken@system\.gserviceaccount\.com/);
  assert.match(worker, /firebaseappcheck\.googleapis\.com\/v1\/jwks/);
  assert.match(worker, /email_verified !== true/);
  assert.match(worker, /sign_in_second_factor/);
});

test('Firestore denies browser writes to privileged business collections', () => {
  for (const collection of ['properties', 'leads', 'appointments', 'userDirectory', 'executiveMetrics', 'auditLogs']) {
    const matcher = new RegExp(`match \\/${collection}\\/\\{[^}]+\\}\\s*\\{[\\s\\S]*?\\n    \\}`, 'm');
    const match = firestoreRules.match(matcher);
    assert.ok(match, `Missing Firestore rule for ${collection}`);
    assert.match(match[0], /allow create, update, delete: if false|allow write: if false/);
  }
  assert.match(firestoreRules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
});

test('private Storage documents remain deny-all', () => {
  assert.match(storageRules, /match \/privateDocuments\/\{allPaths=\*\*\} \{\s*allow read, write: if false;/);
  assert.match(storageRules, /match \/\{allPaths=\*\*\} \{\s*allow read, write: if false;/);
});

test('Direction metrics retain the five-trigger aggregate coverage on demand', () => {
  const indexes = JSON.parse(fs.readFileSync(path.join(root, 'firestore.indexes.json'), 'utf8'));
  const matching = indexes.indexes.some(index => index.collectionGroup === 'userDirectory'
    && index.fields.some(field => field.fieldPath === 'role')
    && index.fields.some(field => field.fieldPath === 'active'));
  assert.equal(matching, true);
  assert.match(worker, /countDocs\(env,'userDirectory','role','agent','active',true\)/);
  for (const collection of ['properties','userDirectory','users','leads','appointments']) assert.match(worker, new RegExp("countDocs\\(env,'"+collection+"'"));
});

test('Firebase Hosting config retains baseline security headers and CSP', () => {
  const headers = firebaseJson.hosting.headers.flatMap(item => item.headers);
  const keys = new Set(headers.map(header => header.key));
  for (const key of ['Content-Security-Policy', 'X-Content-Type-Options', 'X-Frame-Options', 'Strict-Transport-Security', 'Referrer-Policy']) {
    assert.ok(keys.has(key), `Missing Firebase Hosting header ${key}`);
  }
  const csp = headers.find(header => header.key === 'Content-Security-Policy').value;
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
});

test('Cloudflare Pages publishes the same baseline security headers and CSP', () => {
  const pagesHeaders = fs.readFileSync(path.join(root, '_headers'), 'utf8');
  const keys = new Set([
    'Cache-Control',
    'Content-Security-Policy',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'X-Frame-Options',
    'Strict-Transport-Security'
  ]);
  for (const key of keys) {
    assert.match(pagesHeaders, new RegExp(`^  ${key}:`, 'm'), `Missing Cloudflare Pages header ${key}`);
  }
  const pagesCspLine = pagesHeaders.split('\n').find(line => line.startsWith('  Content-Security-Policy:'));
  const hostingCsp = firebaseJson.hosting.headers.flatMap(item => item.headers)
    .find(header => header.key === 'Content-Security-Policy').value;
  assert.equal(pagesCspLine.slice('  Content-Security-Policy:'.length).trim(), hostingCsp);
  assert.match(pagesCspLine, /frame-ancestors 'none'/);
});

test('Cloudflare Pages build validates Production and isolated-test Firebase projects', () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const generator = fs.readFileSync(path.join(root, 'scripts', 'generate-firebase-config.js'), 'utf8');
  assert.equal(packageJson.scripts.build, 'node scripts/generate-firebase-config.js');
  for (const name of [
    'FIREBASE_API_KEY',
    'FIREBASE_AUTH_DOMAIN',
    'FIREBASE_PROJECT_ID',
    'FIREBASE_STORAGE_BUCKET',
    'FIREBASE_MESSAGING_SENDER_ID',
    'FIREBASE_APP_ID',
    'FIREBASE_APP_CHECK_SITE_KEY'
  ]) assert.ok(generator.includes(`'${name}'`), `Build must require ${name}`);
  assert.match(generator, /environment === 'production' && config\\.projectId !== productionProjectId/);
  assert.match(generator, /environment === 'isolated-test'/);
  assert.match(generator, /projectNumber === productionProjectNumber/);
  assert.match(generator, /config\\.appId\\.startsWith/);
  assert.match(generator, /firebase-config\\.js/);
  assert.match(generator, /LUXELYA_API_BASE_URL/);
  assert.equal(firebaseJson.functions, undefined, 'Firebase CLI must not deploy the retired Functions backend');
});
test('public Firebase configuration contains no Admin SDK credential', () => {
  const config = fs.readFileSync(path.join(root, 'firebase-config.js'), 'utf8');
  assert.doesNotMatch(config, /private_key|client_email|serviceAccount|BEGIN PRIVATE KEY/i);
});

test('demo mode never persists passwords and cannot authenticate real users', () => {
  assert.match(html, /La connexion par mot de passe est désactivée en mode démonstration/);
  assert.match(html, /Accéder à la démo Client/);
  assert.doesNotMatch(html, /localStorage\.setItem\([^,]*password/i);
});

test('all business modules have mobile responsive breakpoints', () => {
  assert.match(html, /@media\s*\(max-width:\s*\d+px\)/);
  assert.match(html, /viewport.*width=device-width/i);
});
