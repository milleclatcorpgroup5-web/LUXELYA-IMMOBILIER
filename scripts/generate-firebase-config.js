'use strict';

const fs = require('node:fs');
const path = require('node:path');

const required = [
  'FIREBASE_API_KEY',
  'FIREBASE_AUTH_DOMAIN',
  'FIREBASE_PROJECT_ID',
  'FIREBASE_STORAGE_BUCKET',
  'FIREBASE_MESSAGING_SENDER_ID',
  'FIREBASE_APP_ID',
  'FIREBASE_APP_CHECK_SITE_KEY'
];

const missing = required.filter((name) => !String(process.env[name] || '').trim());
if (missing.length) {
  console.error('[LUXELYA] Firebase Pages build stopped. Missing environment variables: ' + missing.join(', '));
  process.exit(1);
}

const config = {
  apiKey: process.env.FIREBASE_API_KEY.trim(),
  authDomain: process.env.FIREBASE_AUTH_DOMAIN.trim(),
  projectId: process.env.FIREBASE_PROJECT_ID.trim(),
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET.trim(),
  messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID.trim(),
  appId: process.env.FIREBASE_APP_ID.trim(),
  ...(process.env.FIREBASE_MEASUREMENT_ID ? { measurementId: process.env.FIREBASE_MEASUREMENT_ID.trim() } : {}),
  appCheckSiteKey: process.env.FIREBASE_APP_CHECK_SITE_KEY.trim()
};
const apiBaseUrl = String(process.env.LUXELYA_API_BASE_URL || '/api').trim();
if (!apiBaseUrl || /^(javascript:|data:)/i.test(apiBaseUrl)) {
  console.error('[LUXELYA] Refusing an invalid Worker API base URL.');
  process.exit(1);
}

const environment = String(process.env.LUXELYA_ENVIRONMENT || 'production').trim();
const productionProjectId = 'luxelya-immobilier';
const productionProjectNumber = '365568731751';
if (!['production', 'isolated-test'].includes(environment)) {
  console.error('[LUXELYA] Refusing an unknown build environment.');
  process.exit(1);
}
if (environment === 'production' && config.projectId !== productionProjectId) {
  console.error('[LUXELYA] Production builds must use the approved Production Firebase project.');
  process.exit(1);
}
if (environment === 'isolated-test') {
  const projectNumber = String(process.env.FIREBASE_PROJECT_NUMBER || '').trim();
  const validProjectId = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(config.projectId);
  const validProjectNumber = /^\\d{6,20}$/.test(projectNumber);
  if (!validProjectId || !validProjectNumber || config.projectId === productionProjectId
      || projectNumber === productionProjectNumber
      || !config.appId.startsWith('1:' + projectNumber + ':')) {
    console.error('[LUXELYA] Isolated-test build must use a separate Firebase project and matching Web App ID.');
    process.exit(1);
  }
  if (!process.env.LUXELYA_API_BASE_URL || apiBaseUrl === '/api') {
    console.error('[LUXELYA] Isolated-test build requires an explicit isolated Worker API URL.');
    process.exit(1);
  }
}

const output = [
  '// Generated during the Cloudflare Pages build. Do not add secrets here.',
  'window.LUXELYA_FIREBASE_CONFIG = ' + JSON.stringify(config) + ';',
  'window.LUXELYA_API_BASE_URL = ' + JSON.stringify(apiBaseUrl) + ';',
  ''
].join('\n');

fs.writeFileSync(path.join(__dirname, '..', 'firebase-config.js'), output, 'utf8');
console.log('[LUXELYA] Firebase browser configuration generated for project ' + config.projectId + '.');
