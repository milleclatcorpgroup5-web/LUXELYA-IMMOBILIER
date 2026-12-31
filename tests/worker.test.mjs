import test from 'node:test';
import assert from 'node:assert/strict';
import { __test } from '../worker/src/index.js';

test('all ten Firebase callable operations have Worker route equivalents', () => {
  const expected = ['ensureClientRole','setStaffRole','createLead','createAppointment','saveProperty','deleteProperty','setPropertyStatus','assignLead','setLeadStatus','setAppointmentStatus'];
  for (const route of expected) assert.equal(__test.ROUTES.has(route), true, route);
});

test('Worker does not expose an unprotected role or metrics route', () => {
  assert.equal(__test.ROUTES.has('setClaims'), false);
  assert.equal(__test.ROUTES.has('getExecutiveMetrics'), false);
});

test('registration bootstrap is the only route that may precede email verification', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../worker/src/index.js', import.meta.url), 'utf8');
  assert.match(source, /allowUnverified:name==='ensureClientRole'/);
  assert.match(source, /if \(!options\.allowUnverified && user\.email_verified !== true\)/);
});

test('MFA is mandatory for staff actions', () => {
  assert.throws(() => __test.requireRole({role:'agent'}, ['agent','admin'], true), /Authentification multifacteur/);
  assert.doesNotThrow(() => __test.requireRole({role:'agent',firebase:{sign_in_second_factor:'totp'}}, ['agent','admin'], true));
});

test('staff role allowlist rejects client-side privilege escalation', () => {
  assert.throws(() => __test.assertAdmin({role:'client',superAdmin:false,firebase:{sign_in_second_factor:'totp'}}), /administration/);
  assert.throws(() => __test.assertAdmin({role:'admin'}), /multifacteur/);
  assert.doesNotThrow(() => __test.assertAdmin({role:'admin',firebase:{sign_in_second_factor:'totp'}}));
  assert.doesNotThrow(() => __test.assertAdmin({role:'client',superAdmin:true,firebase:{sign_in_second_factor:'totp'}}));
});

test('property validation rejects non-HTTPS and unapproved image hosts', () => {
  const base = {title:'Villa',type:'Villa',mode:'Vente',country:'Haïti',city:'Léogâne',price:100000,currency:'USD',area:100,beds:2,baths:1,description:'Description'};
  assert.throws(() => __test.validateProperty({...base,image:'http://images.unsplash.com/photo'}), /URL photo/);
  assert.throws(() => __test.validateProperty({...base,image:'https://evil.example/photo.jpg'}), /URL photo/);
  assert.equal(__test.validateProperty({...base,image:'https://images.unsplash.com/photo'}).title,'Villa');
});

test('Client, Agent, Admin and Direction role matrix is enforced', () => {
  const mfa = { firebase:{sign_in_second_factor:'totp'} };
  assert.doesNotThrow(() => __test.requireRole({role:'client'}, ['client']));
  assert.throws(() => __test.requireRole({role:'client'}, ['agent'], true));
  assert.doesNotThrow(() => __test.requireRole({role:'agent',...mfa}, ['agent','admin'], true));
  assert.doesNotThrow(() => __test.assertAdmin({role:'admin',...mfa}));
  assert.doesNotThrow(() => __test.canReadMetrics({role:'director',...mfa}) ? undefined : (()=>{throw new Error('blocked')})());
  assert.equal(__test.canReadMetrics({role:'director'}), false);
  assert.equal(__test.canReadMetrics({role:'client',...mfa}), false);
});

test('standard Admin cannot grant Director/Admin; superAdmin can grant configured roles', () => {
  assert.equal(__test.canGrantStaffRole(false,'agent'), true);
  assert.equal(__test.canGrantStaffRole(false,'admin'), false);
  assert.equal(__test.canGrantStaffRole(false,'director'), false);
  assert.equal(__test.canGrantStaffRole(true,'director'), true);
  assert.equal(__test.canGrantStaffRole(true,'unknown'), false);
});

test('Agent can only mutate owned draft/pending/rejected properties and assigned records', () => {
  assert.equal(__test.agentCanEditProperty('a1',{agentId:'a1',status:'pending'}),true);
  assert.equal(__test.agentCanEditProperty('a1',{agentId:'a2',status:'pending'}),false);
  assert.equal(__test.agentCanEditProperty('a1',{agentId:'a1',status:'published'}),false);
  assert.equal(__test.recordAssignedToAgent('a1',{agentId:'a1'}),true);
  assert.equal(__test.recordAssignedToAgent('a1',{agentId:'a2'}),false);
});

test('Firestore REST field encoding round-trips supported primitive values', () => {
  const source = {name:'Test',count:12,active:true,nullable:null,ratio:1.5,tags:['a','b']};
  assert.deepEqual(__test.fromFields(__test.toFields(source)), source);
});

test('daily request limits use Firestore update-time preconditions and bounded conflict retries', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../worker/src/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function dailyLimit(');
  const end = source.indexOf('\nasync function authUser', start);
  const body = source.slice(start, end);
  assert.match(body, /for \(let attempt=0; attempt<5; attempt\+\+\)/);
  assert.match(body, /updateTime:doc\.updateTime/);
  assert.match(body, /currentDocument/);
});


test('concurrent daily-limit writes use compare-and-set and never exceed the cap', async () => {
  const originalFetch = globalThis.fetch;
  const docs = new Map();
  let updateCounter = 0;
  const keyPair = await crypto.subtle.generateKey(
    {name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},
    true,['sign','verify']
  );
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8',keyPair.privateKey));
  let binary = ''; for (const byte of der) binary += String.fromCharCode(byte);
  const privateKey = '-----BEGIN PRIVATE KEY-----\n' + btoa(binary).match(/.{1,64}/g).join('\n') + '\n-----END PRIVATE KEY-----';
  globalThis.fetch = async (input, init={}) => {
    const url = String(input);
    if (url === 'https://oauth2.googleapis.com/token') {
      return Response.json({access_token:'unit-test-access-token',expires_in:3600});
    }
    if (url.includes('/documents/rateLimits/')) {
      const uid = decodeURIComponent(url.split('/').pop());
      if ((init.method || 'GET') === 'GET') {
        const doc = docs.get(uid);
        return doc ? Response.json({fields:__test.toFields(doc.data),updateTime:doc.updateTime})
          : Response.json({error:{message:'missing'}},{status:404});
      }
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body);
      const write = body.writes[0], uid = write.update.name.split('/').pop();
      const current = docs.get(uid), pre = write.currentDocument || {};
      if (pre.exists === false && current) return Response.json({error:{message:'exists'}},{status:409});
      if (pre.updateTime && (!current || current.updateTime !== pre.updateTime)) return Response.json({error:{message:'stale'}},{status:409});
      docs.set(uid,{data:__test.fromFields(write.update.fields),updateTime:'2026-12-31T00:00:' + String(++updateCounter).padStart(2,'0') + 'Z'});
      return Response.json({writeResults:[{}]});
    }
    throw new Error('Unexpected mocked URL: '+url);
  };
  const env = {SERVICE_ACCOUNT_EMAIL:'worker-test@example.test',SERVICE_ACCOUNT_PRIVATE_KEY:privateKey};
  try {
    const successes = await Promise.all([1,2,3].map(() => __test.dailyLimit(env,'concurrent-user','lead',5)));
    assert.equal(successes.length,3);
    assert.equal(docs.get('concurrent-user').data.leadCount,3);
    const limited = await Promise.allSettled([1,2,3].map(() => __test.dailyLimit(env,'limited-user','lead',2)));
    assert.equal(limited.filter(x => x.status==='fulfilled').length,2);
    assert.equal(limited.filter(x => x.status==='rejected' && x.reason.status===429).length,1);
    assert.equal(docs.get('limited-user').data.leadCount,2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('browser-facing Worker route list does not include Firestore direct-write helpers', () => {
  for (const name of ['writeDoc','deleteDoc','setClaims','dailyLimit','googleAccessToken']) assert.equal(__test.ROUTES.has(name),false);
});
