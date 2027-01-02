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

test('Worker routes require an exact endpoint path', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../worker/src/index.js', import.meta.url), 'utf8');
  assert.match(source, /const url=new URL\(request\.url\), routePath=/);
  assert.ok(source.includes(".replace(/\\/+$/,'')"));
  assert.match(source, /ROUTES\.has\(routePath\)/);
  assert.doesNotMatch(source, /split\('\/'\)\[0\]/);
});

test('registration bootstrap is the only route that may precede email verification', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../worker/src/index.js', import.meta.url), 'utf8');
  assert.match(source, /allowUnverified:routePath==='ensureClientRole'/);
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


test('Identity Toolkit email lookup is scoped to the configured Firebase project', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../worker/src/index.js', import.meta.url), 'utf8');
  assert.match(source, /v1\/projects\/['"]\+projectConfig\(env\)\.projectId\+'\/accounts:lookup/);
  assert.doesNotMatch(source, /identitytoolkit\.googleapis\.com\/v1\/accounts:lookup/);
});

test('Firebase ID token and App Check JWT signatures, issuers and audiences are verified', async () => {
  const originalFetch = globalThis.fetch;
  const now = Math.floor(Date.now()/1000);
  const idPair = await crypto.subtle.generateKey(
    {name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},
    true,['sign','verify']
  );
  const appPair = await crypto.subtle.generateKey(
    {name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},
    true,['sign','verify']
  );
  const idJwk = await crypto.subtle.exportKey('jwk',idPair.publicKey);
  const appJwk = await crypto.subtle.exportKey('jwk',appPair.publicKey);
  idJwk.kid='id-test-key'; idJwk.alg='RS256'; idJwk.use='sig';
  appJwk.kid='app-test-key'; appJwk.alg='RS256'; appJwk.use='sig';
  const encode = value => Buffer.from(typeof value==='string'?value:JSON.stringify(value)).toString('base64url');
  const sign = async (claims,key,kid) => {
    const header=encode({alg:'RS256',typ:'JWT',kid});
    const payload=encode(claims);
    const bytes=new TextEncoder().encode(header+'.'+payload);
    const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,bytes);
    return header+'.'+payload+'.'+Buffer.from(signature).toString('base64url');
  };
  globalThis.fetch = async url => {
    const keys=String(url).includes('firebaseappcheck')?[appJwk]:[idJwk];
    return Response.json({keys});
  };
  try {
    const idClaims={iss:'https://securetoken.google.com/luxelya-isolated-test-2027',aud:'luxelya-isolated-test-2027',
      sub:'test-user',user_id:'test-user',iat:now,exp:now+3600,email_verified:true,role:'agent',
      firebase:{sign_in_second_factor:'totp'}};
    const appClaims={iss:'https://firebaseappcheck.googleapis.com/123456789012',
      aud:['projects/123456789012'],sub:'1:123456789012:web:test-app',iat:now,exp:now+3600};
    const testEnv={LUXELYA_ENVIRONMENT:'isolated-test',ALLOW_PRODUCTION_WRITES:'false',
    FIREBASE_PROJECT_ID:'luxelya-isolated-test-2027',FIREBASE_PROJECT_NUMBER:'123456789012',
    FIREBASE_APP_ID:'1:123456789012:web:test-app'};
  const idToken=await sign(idClaims,idPair.privateKey,'id-test-key');
    const appToken=await sign(appClaims,appPair.privateKey,'app-test-key');
    const request=new Request('https://worker.example/api/test',{headers:{
      authorization:'Bearer '+idToken,'x-firebase-appcheck':appToken
    }});
    const verified=await __test.verifyRequest(request,testEnv);
    assert.equal(verified.uid,'test-user');
    assert.equal(verified.role,'agent');
    const inconsistentUidToken=await sign({...idClaims,user_id:'different-user'},idPair.privateKey,'id-test-key');
    const inconsistentUidRequest=new Request('https://worker.example/api/test',{headers:{
      authorization:'Bearer '+inconsistentUidToken,'x-firebase-appcheck':appToken
    }});
    await assert.rejects(__test.verifyRequest(inconsistentUidRequest,testEnv),e=>e.status===401);
    const badRequest=new Request('https://worker.example/api/test',{headers:{authorization:'Bearer '+idToken}});
    await assert.rejects(__test.verifyRequest(badRequest,testEnv),e=>e.status===401);
    const unverifiedToken=await sign({...idClaims,email_verified:false},idPair.privateKey,'id-test-key');
    const unverifiedRequest=new Request('https://worker.example/api/ensureClientRole',{headers:{
      authorization:'Bearer '+unverifiedToken,'x-firebase-appcheck':appToken
    }});
    await assert.rejects(__test.verifyRequest(unverifiedRequest,testEnv),e=>e.status===403);
    assert.equal((await __test.verifyRequest(unverifiedRequest,testEnv,{allowUnverified:true})).uid,'test-user');
    const tokenParts=idToken.split('.'); tokenParts[2]=(tokenParts[2][0]==='A'?'B':'A')+tokenParts[2].slice(1); const tampered=tokenParts.join('.');
    const tamperedRequest=new Request('https://worker.example/api/test',{headers:{
      authorization:'Bearer '+tampered,'x-firebase-appcheck':appToken
    }});
    await assert.rejects(__test.verifyRequest(tamperedRequest,testEnv),e=>e.status===401);
  } finally {
    globalThis.fetch=originalFetch;
  }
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
  const env = {LUXELYA_ENVIRONMENT:'isolated-test',ALLOW_PRODUCTION_WRITES:'false',FIREBASE_PROJECT_ID:'luxelya-isolated-test-2027',FIREBASE_PROJECT_NUMBER:'123456789012',FIREBASE_APP_ID:'1:123456789012:web:test-app',SERVICE_ACCOUNT_EMAIL:'worker-test@luxelya-isolated-test-2027.iam.gserviceaccount.com',SERVICE_ACCOUNT_PRIVATE_KEY:privateKey};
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


test('Worker fails closed unless an isolated non-Production Firebase project is configured', () => {
  assert.throws(() => __test.projectConfig({}), /Environnement isolé/);
  assert.throws(() => __test.projectConfig({LUXELYA_ENVIRONMENT:'isolated-test',ALLOW_PRODUCTION_WRITES:'false',FIREBASE_PROJECT_ID:'luxelya-immobilier',FIREBASE_PROJECT_NUMBER:'999999999999'}), /invalides ou interdits/);
  assert.throws(() => __test.projectConfig({LUXELYA_ENVIRONMENT:'isolated-test',ALLOW_PRODUCTION_WRITES:'false',FIREBASE_PROJECT_ID:'luxelya-isolated-test-2027',FIREBASE_PROJECT_NUMBER:'365568731751'}), /invalides ou interdits/);
  assert.throws(() => __test.projectConfig({LUXELYA_ENVIRONMENT:'isolated-test',ALLOW_PRODUCTION_WRITES:'true',FIREBASE_PROJECT_ID:'luxelya-isolated-test-2027',FIREBASE_PROJECT_NUMBER:'123456789012',FIREBASE_APP_ID:'1:123456789012:web:test-app'}), /Environnement isolé/);
  assert.throws(() => __test.projectConfig({LUXELYA_ENVIRONMENT:'isolated-test',ALLOW_PRODUCTION_WRITES:'false',FIREBASE_PROJECT_ID:'luxelya-isolated-test-2027',FIREBASE_PROJECT_NUMBER:'123456789012',FIREBASE_APP_ID:'1:123456789012:web:test-app',SERVICE_ACCOUNT_EMAIL:'wrong-project@other-project.iam.gserviceaccount.com'}), /ne correspond pas/);
  assert.deepEqual(__test.projectConfig({LUXELYA_ENVIRONMENT:'isolated-test',ALLOW_PRODUCTION_WRITES:'false',FIREBASE_PROJECT_ID:'luxelya-isolated-test-2027',FIREBASE_PROJECT_NUMBER:'123456789012',FIREBASE_APP_ID:'1:123456789012:web:test-app'}),{projectId:'luxelya-isolated-test-2027',projectNumber:'123456789012'});
});
