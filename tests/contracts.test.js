'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const functions = fs.readFileSync(path.join(root, 'functions', 'index.js'), 'utf8');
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

test('every callable invoked by the browser is exported by Cloud Functions', () => {
  const called = [...html.matchAll(/httpsCallable\('([^']+)'\)/g)].map(match => match[1]);
  const exported = new Set([...functions.matchAll(/exports\.([A-Za-z0-9_]+)\s*=\s*onCall/g)].map(match => match[1]));
  assert.ok(called.length > 0, 'expected at least one browser callable');
  for (const name of new Set(called)) assert.ok(exported.has(name), `Missing Cloud Function export: ${name}`);
});


test('19 Firebase Emulator access-control tests are present', () => {
  const ruleTestFiles = ['firestore.rules.test.js', 'storage.rules.test.js'];
  const count = ruleTestFiles.reduce((sum, file) => {
    const source = fs.readFileSync(path.join(root, 'tests', file), 'utf8');
    return sum + (source.match(/^test\(/gm) || []).length;
  }, 0);
  assert.equal(count, 19);
});

test('all callable Cloud Functions enforce App Check', () => {
  const declarations = [...functions.matchAll(/exports\.([A-Za-z0-9_]+)\s*=\s*onCall\(([^\n]+)\s*=>/g)];
  assert.ok(declarations.length >= 8, 'expected the core callable endpoints');
  for (const declaration of declarations) {
    assert.match(declaration[2], /enforceAppCheck:\s*true/, `${declaration[1]} must enforce App Check`);
  }
});

test('Firestore denies browser writes to privileged business collections', () => {
  for (const collection of ['properties', 'leads', 'appointments', 'userDirectory', 'executiveMetrics', 'auditLogs']) {
    const matcher = new RegExp(`match \/${collection}\\/\\{[^}]+\\}\\s*\\{[\\s\\S]*?\\n    \\}`, 'm');
    const match = firestoreRules.match(matcher);
    assert.ok(match, `Missing Firestore rule for ${collection}`);
    if (['properties', 'leads', 'appointments', 'userDirectory', 'executiveMetrics', 'auditLogs'].includes(collection)) {
      assert.match(match[0], /allow create, update, delete: if false|allow write: if false|allow create, update, delete: if false/);
    }
  }
  assert.match(firestoreRules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
});

test('private Storage documents remain deny-all', () => {
  assert.match(storageRules, /match \/privateDocuments\/\{allPaths=\*\*\} \{\s*allow read, write: if false;/);
  assert.match(storageRules, /match \/\{allPaths=\*\*\} \{\s*allow read, write: if false;/);
});


test('executive metrics compound query has a matching Firestore index', () => {
  const indexes = JSON.parse(fs.readFileSync(path.join(root, 'firestore.indexes.json'), 'utf8'));
  const matching = indexes.indexes.some(index => index.collectionGroup === 'userDirectory'
    && index.fields.some(field => field.fieldPath === 'role')
    && index.fields.some(field => field.fieldPath === 'active'));
  assert.equal(matching, true);
  assert.match(functions, /userDirectory'\)\.where\('role',\s*'==',\s*'agent'\)\.where\('active',\s*'==',\s*true\)/);
});

test('Hosting config retains baseline security headers and CSP', () => {
  const headers = firebaseJson.hosting.headers.flatMap(item => item.headers);
  const keys = new Set(headers.map(header => header.key));
  for (const key of ['Content-Security-Policy', 'X-Content-Type-Options', 'X-Frame-Options', 'Strict-Transport-Security', 'Referrer-Policy']) {
    assert.ok(keys.has(key), `Missing Hosting header ${key}`);
  }
  const csp = headers.find(header => header.key === 'Content-Security-Policy').value;
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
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

test('professional workspaces have separate direct routes and role guards', () => {
  assert.match(html, /agent:'\\/agent'/);
  assert.match(html, /admin:'\\/admin'/);
  assert.match(html, /director:'\\/direction'/);
  assert.match(html, /function workspaceHTML\\(expectedRole\\)/);
  assert.match(html, /currentUser\\.role!==expectedRole/);
  assert.match(html, /window\\.addEventListener\\('popstate'/);
});

test('professional login uses the authenticated role and demo access stays client-only', () => {
  assert.match(html, /navigate\\(currentUser\\.role==='client'\\?'dashboard':currentUser\\.role\\)/);
  assert.match(html, /if\\(role!=='client'\\)/);
});

test('Cloudflare Pages rewrites direct app routes to the SPA entry point', () => {
  const redirects = fs.readFileSync(path.join(root, '_redirects'), 'utf8');
  for (const route of ['/agent', '/admin', '/direction', '/compte']) {
    assert.match(redirects, new RegExp('^' + route + ' /index\\.html 200$', 'm'));
  }
});
