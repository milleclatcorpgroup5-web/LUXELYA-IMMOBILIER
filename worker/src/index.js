'use strict';

const PRODUCTION_PROJECT_ID = 'luxelya-immobilier';
const PRODUCTION_PROJECT_NUMBER = '365568731751';
function projectConfig(env) {
  const projectId = String(env?.FIREBASE_PROJECT_ID || '').trim();
  const projectNumber = String(env?.FIREBASE_PROJECT_NUMBER || '').trim();
  if (env?.LUXELYA_ENVIRONMENT !== 'isolated-test' || env?.ALLOW_PRODUCTION_WRITES !== 'false') {
    fail(503, 'Environnement isolé non confirmé ; requête refusée.', 'failed-precondition');
  }
  if (!projectId || !projectNumber || projectId === PRODUCTION_PROJECT_ID || projectNumber === PRODUCTION_PROJECT_NUMBER ||
      !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) || !/^\d{6,20}$/.test(projectNumber)) {
    fail(503, 'Identifiants de projet de test invalides ou interdits.', 'failed-precondition');
  }
  if (!env.FIREBASE_APP_ID || !String(env.FIREBASE_APP_ID).startsWith('1:' + projectNumber + ':')) {
    fail(503, 'Firebase Web App ID absent ou hors du projet de test.', 'failed-precondition');
  }
  if (env.SERVICE_ACCOUNT_EMAIL && !env.SERVICE_ACCOUNT_EMAIL.endsWith('@' + projectId + '.iam.gserviceaccount.com')) {
    fail(503, 'Le Service Account ne correspond pas au projet de test.', 'failed-precondition');
  }
  return { projectId, projectNumber };
}
const REGION = 'northamerica-northeast1';
const ROLES = ['client', 'agent', 'admin', 'director'];
const LEAD_STATES = ['new', 'progress', 'closed'];
const APPOINTMENT_STATES = ['new', 'confirmed', 'cancelled'];
const ALLOWED_IMAGE_HOSTS = ['firebasestorage.googleapis.com', 'storage.googleapis.com', 'images.unsplash.com'];
const jwksCache = new Map();
let accessTokenCache = { token:null, expiresAt:0 };

class HttpError extends Error {
  constructor(status, message, code = 'failed-precondition') {
    super(message); this.status = status; this.code = code;
  }
}
const fail = (status, message, code) => { throw new HttpError(status, message, code); };
const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra }
});
const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const decodePart = value => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0))));
const pemBytes = pem => Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, '')), c => c.charCodeAt(0));

async function verifyJwt(token, jwksUrl, expected) {
  if (typeof token !== 'string' || token.length > 16384) fail(401, 'Jeton absent ou invalide.', 'unauthenticated');
  const parts = token.split('.');
  if (parts.length !== 3) fail(401, 'Format de jeton invalide.', 'unauthenticated');
  let header, claims, signature;
  try { header = decodePart(parts[0]); claims = decodePart(parts[1]); signature = Uint8Array.from(atob(parts[2].replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - parts[2].length % 4) % 4)), c => c.charCodeAt(0)); }
  catch { fail(401, 'Jeton illisible.', 'unauthenticated'); }
  if (header.alg !== 'RS256' || !header.kid) fail(401, 'Algorithme de jeton non autorisé.', 'unauthenticated');
  let jwks = jwksCache.get(jwksUrl);
  if (!jwks || jwks.exp < Date.now()) {
    const response = await fetch(jwksUrl, { cf: { cacheTtl: 21600, cacheEverything: true } });
    if (!response.ok) fail(503, 'Service de vérification indisponible.', 'unavailable');
    jwks = { keys: (await response.json()).keys, exp: Date.now() + 6 * 60 * 60 * 1000 };
    jwksCache.set(jwksUrl, jwks);
  }
  const jwk = jwks.keys.find(key => key.kid === header.kid && key.kty === 'RSA');
  if (!jwk) fail(401, 'Clé de signature inconnue.', 'unauthenticated');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!valid) fail(401, 'Signature de jeton invalide.', 'unauthenticated');
  const now = Math.floor(Date.now() / 1000);
  if (claims.exp <= now || claims.iat > now + 60 || (claims.nbf && claims.nbf > now + 60)) fail(401, 'Jeton expiré ou pas encore valide.', 'unauthenticated');
  const audOk = Array.isArray(claims.aud) ? claims.aud.includes(expected.aud) : claims.aud === expected.aud;
  if (claims.iss !== expected.iss || !audOk || !claims.sub) fail(401, 'Émetteur ou audience invalide.', 'unauthenticated');
  if (expected.appId && claims.sub !== expected.appId) fail(401, 'Application App Check non autorisée.', 'unauthenticated');
  return claims;
}
async function verifyRequest(request, env, options = {}) {
  const authHeader = request.headers.get('authorization') || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const decodedUser = await verifyJwt(idToken,
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
    { iss: 'https://securetoken.google.com/' + projectConfig(env).projectId, aud: projectConfig(env).projectId });
  // Firebase ID tokens carry the UID in "sub" (and normally "user_id");
  // the Admin SDK's synthetic "uid" property is not a raw JWT claim.
  if (decodedUser.user_id && decodedUser.user_id !== decodedUser.sub) fail(401, 'Identité du compte incohérente.', 'unauthenticated');
  const user = { ...decodedUser, uid: decodedUser.sub };
  if (!options.allowUnverified && user.email_verified !== true) fail(403, 'Adresse e-mail non vérifiée.', 'failed-precondition');
  const appToken = request.headers.get('x-firebase-appcheck') || '';
  const app = await verifyJwt(appToken, 'https://firebaseappcheck.googleapis.com/v1/jwks', {
    iss: 'https://firebaseappcheck.googleapis.com/' + projectConfig(env).projectNumber,
    aud: 'projects/' + projectConfig(env).projectNumber,
    appId: env.FIREBASE_APP_ID || undefined
  });
  if (!app.sub || (env.FIREBASE_APP_ID && app.sub !== env.FIREBASE_APP_ID)) fail(403, 'Application App Check non autorisée.', 'permission-denied');
  return user;
}
function roleOf(user) { return typeof user.role === 'string' ? user.role : ''; }
function requireRole(user, roles, mfa = false) {
  if (!roles.includes(roleOf(user))) fail(403, 'Rôle non autorisé.', 'permission-denied');
  if (mfa && !user.firebase?.sign_in_second_factor) fail(403, 'Authentification multifacteur requise.', 'failed-precondition');
}
function assertAdmin(user) {
  if (roleOf(user) !== 'admin' && user.superAdmin !== true) fail(403, 'Action réservée à l’administration.', 'permission-denied');
  if (!user.firebase?.sign_in_second_factor) fail(403, 'Authentification multifacteur requise.', 'failed-precondition');
}
function canGrantStaffRole(superAdmin, requestedRole) { return ROLES.includes(requestedRole) && (superAdmin === true || requestedRole === 'agent'); }
function agentCanEditProperty(uid, property) { return Boolean(property && property.agentId === uid && ['draft','pending','rejected'].includes(property.status)); }
function recordAssignedToAgent(uid, record) { return Boolean(record && record.agentId === uid); }
function canReadMetrics(user) { return ['admin','director'].includes(roleOf(user)) && Boolean(user.firebase?.sign_in_second_factor); }
function str(value, max, field) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(400, 'Champ invalide : ' + field + '.', 'invalid-argument');
  return value.trim();
}
function validateProperty(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(400, 'Données de propriété invalides.', 'invalid-argument');
  const image = typeof raw.image === 'string' ? raw.image.trim() : '';
  let host = '';
  if (image) { try { host = new URL(image).hostname.toLowerCase(); } catch { fail(400, 'URL photo invalide.', 'invalid-argument'); } }
  if (image.length > 2048 || (image && (!image.startsWith('https://') || !ALLOWED_IMAGE_HOSTS.includes(host)))) fail(400, 'URL photo non autorisée.', 'invalid-argument');
  const number = (v, max, field) => { const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > max) fail(400, 'Valeur invalide : ' + field + '.', 'invalid-argument'); return n; };
  const countries = ['Haïti','République dominicaine','Jamaïque','Barbade','Trinité-et-Tobago','Bahamas','Sainte-Lucie','Grenade','Antigua-et-Barbuda','Dominique','Saint-Kitts-et-Nevis','Saint-Vincent-et-les-Grenadines','Cuba','Porto Rico','Aruba','Curaçao','Guadeloupe','Martinique','Autre territoire caribéen'];
  const currencies = ['USD','HTG','EUR','CAD','DOP','XCD','JMD','TTD','BSD','BBD'];
  if (!['Vente','Location'].includes(raw.mode) || !countries.includes(raw.country) || !currencies.includes(raw.currency)) fail(400, 'Pays, devise ou mode invalide.', 'invalid-argument');
  return { title: str(raw.title,140,'titre'), type: str(raw.type,40,'type'), mode: raw.mode, country: raw.country,
    city: str(raw.city,100,'ville'), price: number(raw.price,100000000000,'prix'), currency: raw.currency,
    area: number(raw.area ?? 0,1000000,'superficie'), beds: number(raw.beds ?? 0,100,'chambres'),
    baths: number(raw.baths ?? 0,100,'salles de bain'), image: image || 'https://images.unsplash.com/photo-1564013799919-ab600027ffc6',
    description: str(raw.description,6000,'description') };
}
function fsBase(env) { return 'https://firestore.googleapis.com/v1/projects/' + projectConfig(env).projectId + '/databases/(default)/documents'; }
function toFields(value) {
  const out = {};
  for (const [k,v] of Object.entries(value)) {
    if (v === null) out[k] = { nullValue: null };
    else if (typeof v === 'string') out[k] = { stringValue: v };
    else if (typeof v === 'boolean') out[k] = { booleanValue: v };
    else if (typeof v === 'number') out[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    else if (v instanceof Date) out[k] = { timestampValue: v.toISOString() };
    else if (Array.isArray(v)) out[k] = { arrayValue: { values: v.map(x => ({ stringValue: String(x) })) } };
    else if (v && typeof v === 'object') out[k] = { mapValue: { fields: toFields(v) } };
  }
  return out;
}
function fromFields(fields = {}) {
  const out = {};
  for (const [k,v] of Object.entries(fields)) {
    if ('stringValue' in v) out[k] = v.stringValue;
    else if ('integerValue' in v) out[k] = Number(v.integerValue);
    else if ('doubleValue' in v) out[k] = v.doubleValue;
    else if ('booleanValue' in v) out[k] = v.booleanValue;
    else if ('nullValue' in v) out[k] = null;
    else if ('timestampValue' in v) out[k] = v.timestampValue;
    else if ('arrayValue' in v) out[k] = (v.arrayValue.values || []).map(x => x.stringValue ?? x.integerValue ?? x.booleanValue);
    else if ('mapValue' in v) out[k] = fromFields(v.mapValue.fields);
  }
  return out;
}
async function googleAccessToken(env) {
  if (!env.SERVICE_ACCOUNT_EMAIL || !env.SERVICE_ACCOUNT_PRIVATE_KEY) fail(503, 'Identité serveur non configurée : migration non activée.', 'unavailable');
  if (accessTokenCache.token && accessTokenCache.expiresAt > Date.now()+60000) return accessTokenCache.token;
  const now = Math.floor(Date.now()/1000);
  const header = b64url(new TextEncoder().encode(JSON.stringify({ alg:'RS256', typ:'JWT' })));
  const claim = b64url(new TextEncoder().encode(JSON.stringify({ iss:env.SERVICE_ACCOUNT_EMAIL, scope:'https://www.googleapis.com/auth/cloud-platform', aud:'https://oauth2.googleapis.com/token', iat:now, exp:now+3600 })));
  const key = await crypto.subtle.importKey('pkcs8', pemBytes(env.SERVICE_ACCOUNT_PRIVATE_KEY), { name:'RSASSA-PKCS1-v1_5', hash:'SHA-256' }, false, ['sign']);
  const sig = b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(header+'.'+claim)));
  const response = await fetch('https://oauth2.googleapis.com/token', { method:'POST', headers:{'content-type':'application/x-www-form-urlencoded'}, body:new URLSearchParams({ grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion:header+'.'+claim+'.'+sig }) });
  if (!response.ok) fail(503, 'Impossible d’obtenir le jeton serveur.', 'unavailable');
  const result=await response.json();
  accessTokenCache={token:result.access_token,expiresAt:Date.now()+Math.max(60,(result.expires_in||3600)-120)*1000};
  return accessTokenCache.token;
}
async function googleFetch(env, path, options = {}) {
  const token = await googleAccessToken(env);
  const response = await fetch(path, { ...options, headers:{ authorization:'Bearer '+token, 'content-type':'application/json', ...(options.headers||{}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) fail([404,409,412].includes(response.status) ? response.status : 502, body.error?.message || 'Erreur du service Google.', 'backend-error');
  return body;
}
async function getDoc(env, collection, id) {
  try { const d = await googleFetch(env, fsBase(env)+'/'+collection+'/'+encodeURIComponent(id)); return { id, ...fromFields(d.fields), _name:d.name, _updateTime:d.updateTime }; }
  catch (e) { if (e.status === 404) return null; throw e; }
}
async function writeDoc(env, collection, id, value, mode = 'update', expectedUpdateTime = null) {
  const name = fsBase(env)+'/'+collection+'/'+encodeURIComponent(id);
  const write = { update:{ name, fields:toFields(value) } };
  if (mode === 'create') write.currentDocument = { exists:false };
  if (mode === 'update') write.currentDocument = expectedUpdateTime ? { updateTime:expectedUpdateTime } : { exists:true };
  if (mode === 'update' || mode === 'upsert') write.updateMask = { fieldPaths:Object.keys(value) };
  return googleFetch(env, fsBase(env)+':commit', { method:'POST', body:JSON.stringify({ writes:[write] }) });
}
async function deleteDoc(env, collection, id, expectedUpdateTime = null) {
  const currentDocument=expectedUpdateTime?{updateTime:expectedUpdateTime}:{exists:true};
  return googleFetch(env, fsBase(env)+':commit', { method:'POST', body:JSON.stringify({ writes:[{ delete:fsBase(env)+'/'+collection+'/'+encodeURIComponent(id), currentDocument }] }) });
}
async function queryDocs(env, collection, field, op, value, limit = 1000) {
  const query = { from:[{collectionId:collection}], limit, ...(field ? { where:{fieldFilter:{field:{fieldPath:field},op, value: typeof value === 'number' ? {integerValue:String(value)} : {stringValue:String(value)}}} } : {}) };
  const rows = await googleFetch(env, fsBase(env)+':runQuery', { method:'POST', body:JSON.stringify({ structuredQuery:query }) });
  return rows.map(r => r.document).filter(Boolean).map(d => ({ id:d.name.split('/').pop(), ...fromFields(d.fields) }));
}
async function countDocs(env, collection, field, value, secondField, secondValue) {
  const filters=[];
  if (field) filters.push({fieldFilter:{field:{fieldPath:field},op:'EQUAL',value:typeof value==='boolean'?{booleanValue:value}:{stringValue:value}}});
  if (secondField) filters.push({fieldFilter:{field:{fieldPath:secondField},op:'EQUAL',value:typeof secondValue==='boolean'?{booleanValue:secondValue}:{stringValue:secondValue}}});
  const structuredQuery = { from:[{collectionId:collection}], ...(filters.length===1?{where:filters[0]}:filters.length>1?{where:{compositeFilter:{op:'AND',filters}}}:{}) };
  const result = await googleFetch(env, fsBase(env)+':runAggregationQuery', { method:'POST', body:JSON.stringify({ structuredAggregationQuery:{ structuredQuery, aggregations:[{alias:'count',count:{}}] } }) });
  const first=Array.isArray(result)?result[0]:result;
  return Number(first?.result?.aggregateFields?.count?.integerValue || 0);
}
async function audit(env, user, action, details = {}) {
  const id = crypto.randomUUID();
  await writeDoc(env,'auditLogs',id,{ action, actorUid:user.uid, actorRole:roleOf(user), targetUid:details.targetUid||null,
    targetId:details.targetId||null, summary:details.summary||'', createdAt:new Date().toISOString() },'create');
}
async function dailyLimit(env, uid, kind, limit) {
  const ref = fsBase(env)+'/rateLimits/'+encodeURIComponent(uid);
  for (let attempt=0; attempt<5; attempt++) {
    let doc=null; try { doc=await googleFetch(env,ref); } catch(e) { if(e.status!==404) throw e; }
    const current = doc ? fromFields(doc.fields) : {};
    const day = new Date().toISOString().slice(0,10), key = kind+'Count';
    const count = current.day === day ? Number(current[key]||0) : 0;
    if (count >= limit) fail(429,'Limite quotidienne atteinte.','resource-exhausted');
    const value = { ...(current.day===day?current:{}), day, [key]:count+1, updatedAt:new Date().toISOString(), expireAt:new Date(Date.now()+259200000).toISOString() };
    try {
      const response = await googleFetch(env,fsBase(env)+':commit',{method:'POST',body:JSON.stringify({writes:[{update:{name:ref,fields:toFields(value)},currentDocument:doc?.updateTime?{updateTime:doc.updateTime}:{exists:false}}]})});
      return response;
    } catch (e) { if (e.status !== 409 && e.status !== 412) throw e; }
  }
  fail(503,'Conflit de limite quotidienne : réessayez.','aborted');
}
async function authUser(env, uid) {
  const result = await googleFetch(env,'https://identitytoolkit.googleapis.com/v1/projects/'+projectConfig(env).projectId+'/accounts:lookup',{method:'POST',body:JSON.stringify({targetProjectId:projectConfig(env).projectId,localId:[uid]})});
  const user = result.users?.[0]; if (!user) fail(404,'Utilisateur introuvable.','not-found'); return user;
}
async function setClaims(env, target, claims) {
  await googleFetch(env,'https://identitytoolkit.googleapis.com/v1/projects/'+projectConfig(env).projectId+'/accounts:update',{method:'POST',body:JSON.stringify({targetProjectId:projectConfig(env).projectId,localId:target.localId,customAttributes:JSON.stringify(claims)})});
}
async function metrics(env) {
  const [properties,publishedProperties,pendingProperties,internalAgents,registeredClients,leadCount,appointmentCount] = await Promise.all([
    countDocs(env,'properties'), countDocs(env,'properties','status','published'), countDocs(env,'properties','status','pending'),
    countDocs(env,'userDirectory','role','agent','active',true), countDocs(env,'users','role','client'), countDocs(env,'leads'), countDocs(env,'appointments')
  ]);
  return { properties,publishedProperties,pendingProperties,internalAgents,registeredClients,leadCount,appointmentCount,updatedAt:new Date().toISOString() };
}
async function dispatch(name, data, user, env) {
  const uid = user.uid, role = roleOf(user);
  switch (name) {
    case 'ensureClientRole': {
      const profile = await getDoc(env,'users',uid);
      if (!profile || profile.role !== 'client') fail(412,'Profil client initial introuvable ou invalide.');
      if (['agent','admin','director'].includes(role) || user.superAdmin === true) return {role};
      if (role && role !== 'client') fail(403,'Rôle existant non modifiable.','permission-denied');
      const target=await authUser(env,uid), claims=JSON.parse(target.customAttributes||'{}');
      if (claims.superAdmin===true || ['agent','admin','director'].includes(claims.role)) return {role:claims.role};
      await setClaims(env,target,{...claims,role:'client'});
      return { role:'client', refreshToken:true };
    }
    case 'setStaffRole': {
      assertAdmin(user); const superAdmin = user.superAdmin === true, requested = data.role;
      if (!canGrantStaffRole(superAdmin,requested)) fail(403,'Attribution de rôle interdite.','permission-denied');
      let target;
      if (data.targetUid) target = await authUser(env,String(data.targetUid));
      else if (data.targetEmail) {
        const email = str(data.targetEmail,254,'e-mail').toLowerCase();
        const found = await googleFetch(env,'https://identitytoolkit.googleapis.com/v1/projects/'+projectConfig(env).projectId+'/accounts:lookup',{method:'POST',body:JSON.stringify({targetProjectId:projectConfig(env).projectId,email:[email]})});
        target = found.users?.[0];
      } else fail(400,'UID ou e-mail cible requis.','invalid-argument');
      if (!target) fail(404,'Compte cible introuvable.','not-found');
      if (target.localId === uid || JSON.parse(target.customAttributes||'{}').superAdmin === true) fail(403,'Compte cible protégé.','permission-denied');
      const oldClaims = JSON.parse(target.customAttributes||'{}'), oldRole = oldClaims.role || 'client';
      if (!superAdmin && ['admin','director'].includes(oldRole)) fail(403,'Seul le super-administrateur peut modifier ce compte.','permission-denied');
      if (!target.emailVerified) fail(412,'Le compte cible doit confirmer son e-mail.');
      const profile = await getDoc(env,'users',target.localId); if (!profile) fail(404,'Profil cible introuvable.','not-found');
      const pub = data.publicProfile || {};
      const name = str(pub.name || profile.name || target.displayName || target.email,120,'nom');
      const specialty = typeof pub.specialty==='string'?pub.specialty.trim().slice(0,100):(profile.specialty||'');
      const languages = typeof pub.languages==='string'?pub.languages.trim().slice(0,100):(profile.languages||'');
      const phone = typeof pub.phone==='string'?pub.phone.trim().slice(0,40):(profile.phone||'');
      const next = {...oldClaims,role:requested};
      await setClaims(env,target,next);
      try {
        await writeDoc(env,'users',target.localId,{role:requested,name,phone,specialty,languages,publicProfile:requested==='agent',updatedAt:new Date().toISOString()});
        if (requested==='agent') await writeDoc(env,'agentPublicProfiles',target.localId,{name,specialty,languages,publicProfile:true},'upsert');
        else await deleteDoc(env,'agentPublicProfiles',target.localId).catch(()=>{});
        if (requested==='client') await deleteDoc(env,'userDirectory',target.localId).catch(()=>{});
        else await writeDoc(env,'userDirectory',target.localId,{name,email:target.email||'',phone,role:requested,active:true,updatedAt:new Date().toISOString()},'upsert');
      } catch (e) { await setClaims(env,target,oldClaims).catch(()=>{}); throw e; }
      await audit(env,user,'staff_role_changed',{targetUid:target.localId,summary:oldRole+' → '+requested});
      return {uid:target.localId,role:requested,requiresReauthentication:true};
    }
    case 'createLead': {
      requireRole(user,['client']); await dailyLimit(env,uid,'lead',5);
      const profile=await getDoc(env,'users',uid); if(!profile) fail(412,'Profil client introuvable.');
      const propertyId=data.propertyId||null, property=propertyId?await getDoc(env,'properties',propertyId):null;
      if (propertyId && (!property || property.status!=='published')) fail(404,'Propriété indisponible.','not-found');
      const doc={clientId:uid,clientName:str(profile.name||'',120,'nom'),email:str(profile.email||user.email||'',254,'e-mail'),
        phone:str(profile.phone||data.phone||'',40,'téléphone'),propertyId,propertyTitle:property?.title||'Demande générale',
        agentId:property?.agentId||null,message:str(data.message,3000,'message'),status:'new',createdAt:Date.now()};
      const id=crypto.randomUUID(); await writeDoc(env,'leads',id,doc,'create'); return {id};
    }
    case 'createAppointment': {
      requireRole(user,['client']); await dailyLimit(env,uid,'appointment',4);
      const profile=await getDoc(env,'users',uid); if(!profile) fail(412,'Profil client introuvable.');
      const propertyId=data.propertyId||null, property=propertyId?await getDoc(env,'properties',propertyId):null;
      if (propertyId && (!property || property.status!=='published')) fail(404,'Propriété indisponible.','not-found');
      const date=str(data.date,40,'date'); if (!Number.isFinite(Date.parse(date)) || Date.parse(date)<Date.now()-3600000) fail(400,'Date invalide.','invalid-argument');
      const id=crypto.randomUUID(); await writeDoc(env,'appointments',id,{clientId:uid,clientName:str(profile.name||'',120,'nom'),
        agentId:property?.agentId||null,propertyId,propertyTitle:property?.title||'Demande générale',date,
        note:typeof data.note==='string'?data.note.trim().slice(0,1500):'',status:'new',createdAt:Date.now()},'create'); return {id};
    }
    case 'saveProperty': {
      requireRole(user,['agent','admin'],true); const clean=validateProperty(data.property||{}), propertyId=typeof data.propertyId==='string'?data.propertyId:'';
      const profile=await getDoc(env,'users',uid); if(!profile?.name) fail(412,'Profil du personnel introuvable.');
      const now=Date.now();
      if (!propertyId) { const id=crypto.randomUUID(); await writeDoc(env,'properties',id,{...clean,agentId:uid,agentName:profile.name,status:'pending',createdAt:now,updatedAt:now},'create'); await audit(env,user,'property_created',{targetId:id,summary:'Annonce soumise pour vérification'}); return {id,status:'pending'}; }
      const old=await getDoc(env,'properties',propertyId); if(!old) fail(404,'Annonce introuvable.','not-found');
      if(role==='agent' && !agentCanEditProperty(uid,old)) fail(403,'Modification non autorisée.','permission-denied');
      const status=old.status==='rejected'?'pending':old.status;
      await writeDoc(env,'properties',propertyId,{...clean,status,updatedAt:now},'update',old._updateTime); await audit(env,user,'property_updated',{targetId:propertyId,summary:'Annonce modifiée; statut '+old.status+' → '+status}); return {id:propertyId,status};
    }
    case 'deleteProperty': {
      requireRole(user,['agent','admin'],true); const id=str(data.propertyId,128,'propertyId'), old=await getDoc(env,'properties',id); if(!old) fail(404,'Annonce introuvable.','not-found');
      if(role==='agent' && !(old.agentId===uid && ['draft','pending','rejected'].includes(old.status))) fail(403,'Suppression non autorisée.','permission-denied');
      await deleteDoc(env,'properties',id,old._updateTime); await audit(env,user,'property_deleted',{targetId:id,summary:old.title||'Annonce supprimée'}); return {success:true};
    }
    case 'setPropertyStatus': {
      assertAdmin(user); const id=str(data.propertyId,128,'propertyId'), status=data.status;
      if(!['published','rejected','pending'].includes(status)) fail(400,'Statut invalide.','invalid-argument');
      const old=await getDoc(env,'properties',id); if(!old) fail(404,'Annonce introuvable.','not-found');
      if(status==='published' && old.status==='rejected') fail(412,'Une annonce refusée doit être corrigée.');
      await writeDoc(env,'properties',id,{status,reviewedBy:uid,reviewedAt:new Date().toISOString(),updatedAt:Date.now()},'update',old._updateTime);
      await audit(env,user,'property_status_changed',{targetId:id,summary:status}); return {success:true};
    }
    case 'assignLead': {
      assertAdmin(user); if(role!=='admin') fail(403,'Action réservée à l’administration opérationnelle.','permission-denied');
      const leadId=str(data.leadId,128,'leadId'), agentUid=str(data.agentUid,128,'agentUid'), agent=await authUser(env,agentUid);
      if(JSON.parse(agent.customAttributes||'{}').role!=='agent' || !agent.emailVerified) fail(412,'Compte Agent invalide.');
      const lead=await getDoc(env,'leads',leadId); if(!lead) fail(404,'Demande introuvable.','not-found');
      await writeDoc(env,'leads',leadId,{agentId:agentUid,status:'progress',assignedAt:Date.now(),assignedBy:uid},'update',lead._updateTime);
      await audit(env,user,'lead_assigned',{targetUid:agentUid,targetId:leadId}); return {success:true};
    }
    case 'setLeadStatus': {
      requireRole(user,['agent','admin'],true); const id=str(data.leadId,128,'leadId'), status=data.status;
      if(!LEAD_STATES.includes(status)) fail(400,'Statut demande invalide.','invalid-argument');
      const lead=await getDoc(env,'leads',id); if(!lead) fail(404,'Demande introuvable.','not-found');
      if(role==='agent' && !recordAssignedToAgent(uid,lead)) fail(403,'Demande non attribuée à cet agent.','permission-denied');
      await writeDoc(env,'leads',id,{status,updatedAt:Date.now()},'update',lead._updateTime); await audit(env,user,'lead_status_changed',{targetId:id,summary:status}); return {success:true};
    }
    case 'setAppointmentStatus': {
      requireRole(user,['agent','admin'],true); const id=str(data.appointmentId,128,'appointmentId'), status=data.status;
      if(!APPOINTMENT_STATES.includes(status) || status==='new') fail(400,'Statut rendez-vous invalide.','invalid-argument');
      const appt=await getDoc(env,'appointments',id); if(!appt) fail(404,'Rendez-vous introuvable.','not-found');
      if(role==='agent' && !recordAssignedToAgent(uid,appt)) fail(403,'Rendez-vous non attribué à cet agent.','permission-denied');
      await writeDoc(env,'appointments',id,{status,updatedAt:Date.now()},'update',appt._updateTime); await audit(env,user,'appointment_status_changed',{targetId:id,summary:status}); return {success:true};
    }
    case 'getExecutiveMetrics': {
      if (!canReadMetrics(user)) fail(403,'Accès Direction/Admin avec MFA requis.','permission-denied');
      return await metrics(env);
    }
    default: fail(404,'Route inconnue.','not-found');
  }
}
const ROUTES = new Set(['ensureClientRole','setStaffRole','createLead','createAppointment','saveProperty','deleteProperty','setPropertyStatus','assignLead','setLeadStatus' ,'setAppointmentStatus']);
async function handleRequest(request, env) {
  if (request.method === 'OPTIONS') return new Response(null,{status:204,headers:{'access-control-allow-origin':env.ALLOWED_ORIGIN||'https://luxelya-immobilier.pages.dev','access-control-allow-methods':'POST, GET, OPTIONS','access-control-allow-headers':'authorization,content-type,x-firebase-appcheck','access-control-max-age':'600','vary':'Origin'}});
  const origin=request.headers.get('origin');
  if (origin && origin !== (env.ALLOWED_ORIGIN||'https://luxelya-immobilier.pages.dev')) return json({error:{code:'permission-denied',message:'Origine non autorisée.'}},403);
  try {
    const url=new URL(request.url), routePath=url.pathname.replace(/^\/api\/?/,'').replace(/\/+$/,'');
    if (request.method==='GET' && routePath==='metrics') {
      const user=await verifyRequest(request,env); return json({data:await dispatch('getExecutiveMetrics',{},user,env)},200,{'access-control-allow-origin':env.ALLOWED_ORIGIN||'https://luxelya-immobilier.pages.dev','vary':'Origin'});
    }
    if (request.method!=='POST' || !ROUTES.has(routePath)) fail(404,'Route inconnue.','not-found');
    const user=await verifyRequest(request,env,{allowUnverified:routePath==='ensureClientRole'});
    const body=await request.json().catch(()=>null);
    if (!body || typeof body!=='object' || Array.isArray(body)) fail(400,'Corps JSON invalide.','invalid-argument');
    return json({data:await dispatch(routePath,body.data||{},user,env)},200,{'access-control-allow-origin':env.ALLOWED_ORIGIN||'https://luxelya-immobilier.pages.dev','vary':'Origin'});
  } catch(e) {
    const status=e instanceof HttpError?e.status:500;
    return json({error:{code:e.code||'internal',message:status===500?'Erreur interne du serveur.':e.message}},status,{
      'access-control-allow-origin':env.ALLOWED_ORIGIN||'https://luxelya-immobilier.pages.dev','vary':'Origin'
    });
  }
}
export default { fetch: handleRequest };
export const __test = { projectConfig, verifyJwt, verifyRequest, requireRole, assertAdmin, validateProperty, toFields, fromFields, ROUTES, metrics, dispatch, canGrantStaffRole, agentCanEditProperty, recordAssignedToAgent, canReadMetrics, dailyLimit };
