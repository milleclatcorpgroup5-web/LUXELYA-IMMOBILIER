'use strict';

const admin = require('firebase-admin');
const { setGlobalOptions } = require('firebase-functions/v2');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { validatePropertyPayload, canGrantStaffRole, agentCanEditProperty, recordAssignedToAgent, statusAfterPropertyEdit, LEAD_STATES, APPOINTMENT_STATES } = require('./domain');

admin.initializeApp();
const db = admin.firestore();
const auth = admin.auth();
setGlobalOptions({ region: 'northamerica-northeast1', maxInstances: 10 });


function fail(code, message) { throw new HttpsError(code, message); }
function cleanString(value, max, field) {
  if (typeof value !== 'string') fail('invalid-argument', `Champ invalide : ${field}.`);
  const v = value.trim();
  if (!v || v.length > max) fail('invalid-argument', `Champ invalide : ${field}.`);
  return v;
}
function contextRole(request) { return request.auth?.token?.role || ''; }
function assertAuth(request) {
  if (!request.auth) fail('unauthenticated', 'Connexion requise.');
  if (request.auth.token.email_verified !== true) {
    fail('failed-precondition', 'Veuillez confirmer votre adresse e-mail avant de continuer.');
  }
}
function assertMfa(request) {
  const firebaseToken = request.auth?.token?.firebase || {};
  if (!firebaseToken.sign_in_second_factor) {
    fail('failed-precondition', 'Une authentification multifacteur (MFA) est requise pour cette action.');
  }
}
function assertAdmin(request, mfa = true) {
  assertAuth(request);
  if (contextRole(request) !== 'admin' && request.auth.token.superAdmin !== true) {
    fail('permission-denied', 'Action réservée à l’administration.');
  }
  if (mfa) assertMfa(request);
}
function assertAgentOrAdmin(request) {
  assertAuth(request);
  if (!['agent', 'admin'].includes(contextRole(request))) {
    fail('permission-denied', 'Action réservée aux agents et à l’administration opérationnelle.');
  }
  assertMfa(request);
}
async function audit(action, request, details = {}) {
  await db.collection('auditLogs').add({
    action,
    actorUid: request.auth.uid,
    actorRole: contextRole(request),
    targetUid: details.targetUid || null,
    targetId: details.targetId || null,
    summary: details.summary || '',
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });
}
async function checkDailyLimit(uid, kind, limit) {
  const ref = db.collection('rateLimits').doc(uid);
  const day = new Date().toISOString().slice(0, 10);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const current = snap.exists ? snap.data() : {};
    const sameDay = current.day === day;
    const key = `${kind}Count`;
    const count = sameDay ? Number(current[key] || 0) : 0;
    if (count >= limit) fail('resource-exhausted', 'Limite quotidienne atteinte. Réessayez plus tard.');
    tx.set(ref, { ...(sameDay ? current : {}), day, [key]: count + 1, updatedAt: admin.firestore.FieldValue.serverTimestamp(), expireAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000) });
  });
}
async function getPropertyAssignment(propertyId) {
  if (!propertyId) return { agentId: null, propertyTitle: 'Demande générale' };
  const snap = await db.collection('properties').doc(propertyId).get();
  if (!snap.exists || snap.data().status !== 'published') {
    fail('not-found', 'Cette propriété n’est plus disponible.');
  }
  return { agentId: snap.data().agentId || null, propertyTitle: snap.data().title || 'Propriété' };
}

// Run after public registration. It can only issue the lowest privilege: client.
exports.ensureClientRole = onCall({ enforceAppCheck: true }, async request => {
  if (!request.auth) fail('unauthenticated', 'Connexion requise.');
  const uid = request.auth.uid;
  const profile = await db.collection('users').doc(uid).get();
  if (!profile.exists || profile.data().role !== 'client') {
    fail('failed-precondition', 'Le profil client initial est introuvable ou invalide.');
  }
  const user = await auth.getUser(uid);
  const existing = user.customClaims || {};
  if (existing.superAdmin === true || ['agent', 'admin', 'director'].includes(existing.role)) {
    return { role: existing.role };
  }
  if (existing.role && existing.role !== 'client') {
    fail('permission-denied', 'Le rôle existant ne peut pas être remplacé par cette action.');
  }
  await auth.setCustomUserClaims(uid, { ...existing, role: 'client' });
  return { role: 'client', refreshToken: true };
});

// Staff role grants are server-side only. A normal administrator may promote a client to agent;
// only the bootstrapped super-administrator may grant admin/director privileges.
exports.setStaffRole = onCall({ enforceAppCheck: true }, async request => {
  assertAdmin(request, true);
  const callerIsSuper = request.auth.token.superAdmin === true;
  const requestedRole = request.data?.role;
  if (!canGrantStaffRole(callerIsSuper, requestedRole)) {
    fail('permission-denied', 'Un administrateur standard ne peut attribuer que le rôle Agent.');
  }

  let target;
  if (request.data?.targetUid) target = await auth.getUser(String(request.data.targetUid));
  else if (request.data?.targetEmail) {
    const email = cleanString(request.data.targetEmail, 254, 'e-mail').toLowerCase();
    target = await auth.getUserByEmail(email);
  } else fail('invalid-argument', 'UID ou e-mail cible requis.');

  if (target.uid === request.auth.uid) fail('failed-precondition', 'Vous ne pouvez pas modifier votre propre rôle.');
  if (target.customClaims?.superAdmin === true) fail('permission-denied', 'Le compte super-administrateur est protégé.');
  const currentTargetRole = target.customClaims?.role || 'client';
  if (!callerIsSuper && ['admin', 'director'].includes(currentTargetRole)) {
    fail('permission-denied', 'Seul le super-administrateur peut modifier un compte privilégié.');
  }
  if (!target.emailVerified) fail('failed-precondition', 'Le compte cible doit avoir confirmé son e-mail.');

  const profileRef = db.collection('users').doc(target.uid);
  const profileSnap = await profileRef.get();
  if (!profileSnap.exists) fail('not-found', 'Le profil client cible doit d’abord être créé.');
  const old = profileSnap.data();
  const publicData = request.data?.publicProfile || {};
  const name = cleanString(publicData.name || old.name || target.displayName || target.email, 120, 'nom');
  const specialty = typeof publicData.specialty === 'string' ? publicData.specialty.trim().slice(0, 100) : (old.specialty || '');
  const languages = typeof publicData.languages === 'string' ? publicData.languages.trim().slice(0, 100) : (old.languages || '');
  const phone = typeof publicData.phone === 'string' ? publicData.phone.trim().slice(0, 40) : (old.phone || '');

  const preserved = { ...(target.customClaims || {}), role: requestedRole };
  await auth.setCustomUserClaims(target.uid, preserved);
  await profileRef.set({ role: requestedRole, name, phone, specialty, languages,
    publicProfile: requestedRole === 'agent', updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });

  if (requestedRole === 'agent') {
    await db.collection('agentPublicProfiles').doc(target.uid).set({
      name, specialty, languages, publicProfile: true
    });
  } else {
    await db.collection('agentPublicProfiles').doc(target.uid).delete().catch(() => {});
  }

  if (requestedRole === 'client') {
    await db.collection('userDirectory').doc(target.uid).delete().catch(() => {});
  } else {
    await db.collection('userDirectory').doc(target.uid).set({
      name, email: target.email || '', phone, role: requestedRole,
      active: true, updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });
  }
  await audit('staff_role_changed', request, { targetUid: target.uid, summary: `${currentTargetRole} → ${requestedRole}` });
  return { uid: target.uid, role: requestedRole, requiresReauthentication: true };
});

exports.createLead = onCall({ enforceAppCheck: true }, async request => {
  assertAuth(request);
  if (contextRole(request) !== 'client') fail('permission-denied', 'Seuls les comptes clients peuvent soumettre une demande.');
  const uid = request.auth.uid;
  await checkDailyLimit(uid, 'lead', 5);
  const profileSnap = await db.collection('users').doc(uid).get();
  if (!profileSnap.exists) fail('failed-precondition', 'Profil client introuvable.');
  const profile = profileSnap.data();
  const assignment = await getPropertyAssignment(request.data?.propertyId || null);
  const message = cleanString(request.data?.message, 3000, 'message');
  const doc = {
    clientId: uid,
    clientName: cleanString(profile.name || '', 120, 'nom'),
    email: cleanString(profile.email || request.auth.token.email || '', 254, 'e-mail'),
    phone: cleanString(profile.phone || request.data?.phone || '', 40, 'téléphone'),
    propertyId: request.data?.propertyId || null,
    propertyTitle: assignment.propertyTitle,
    agentId: assignment.agentId,
    message,
    status: 'new',
    createdAt: Date.now()
  };
  const ref = await db.collection('leads').add(doc);
  return { id: ref.id };
});

exports.createAppointment = onCall({ enforceAppCheck: true }, async request => {
  assertAuth(request);
  if (contextRole(request) !== 'client') fail('permission-denied', 'Seuls les comptes clients peuvent demander un rendez-vous.');
  const uid = request.auth.uid;
  await checkDailyLimit(uid, 'appointment', 4);
  const profileSnap = await db.collection('users').doc(uid).get();
  if (!profileSnap.exists) fail('failed-precondition', 'Profil client introuvable.');
  const assignment = await getPropertyAssignment(request.data?.propertyId || null);
  const date = cleanString(request.data?.date, 40, 'date');
  if (Number.isNaN(Date.parse(date)) || Date.parse(date) < Date.now() - 60 * 60 * 1000) {
    fail('invalid-argument', 'Date de rendez-vous invalide.');
  }
  const note = typeof request.data?.note === 'string' ? request.data.note.trim().slice(0, 1500) : '';
  const ref = await db.collection('appointments').add({
    clientId: uid,
    clientName: cleanString(profileSnap.data().name || '', 120, 'nom'),
    agentId: assignment.agentId,
    propertyId: request.data?.propertyId || null,
    propertyTitle: assignment.propertyTitle,
    date, note, status: 'new', createdAt: Date.now()
  });
  return { id: ref.id };
});

// Property writes are centralized here so the backend can validate, preserve ownership/status,
// and record an audit event. Clients cannot write directly to the properties collection.
exports.saveProperty = onCall({ enforceAppCheck: true }, async request => {
  assertAuth(request);
  assertMfa(request);
  const role = contextRole(request);
  if (!['agent', 'admin'].includes(role)) fail('permission-denied', 'Action réservée aux agents et à l’administration.');
  const clean = validatePropertyPayload(request.data?.property || {});
  const propertyId = typeof request.data?.propertyId === 'string' ? request.data.propertyId : '';
  const profileSnap = await db.collection('users').doc(request.auth.uid).get();
  const profileName = profileSnap.exists ? profileSnap.data().name : '';
  if (!profileName) fail('failed-precondition', 'Profil du personnel introuvable.');
  const now = Date.now();
  if (!propertyId) {
    const doc = {
      ...clean, agentId: request.auth.uid, agentName: profileName,
      status: 'pending', createdAt: now, updatedAt: now
    };
    const ref = await db.collection('properties').add(doc);
    await audit('property_created', request, { targetId: ref.id, summary: 'Annonce soumise pour vérification' });
    return { id: ref.id, status: 'pending' };
  }
  const ref = db.collection('properties').doc(propertyId);
  const snap = await ref.get();
  if (!snap.exists) fail('not-found', 'Annonce introuvable.');
  const old = snap.data();
  if (role === 'agent' && !agentCanEditProperty(request.auth.uid, old)) {
    fail('permission-denied', 'Un agent ne peut modifier que ses annonces en brouillon ou en attente.');
  }
  const nextStatus = statusAfterPropertyEdit(old.status);
  await ref.update({ ...clean, status: nextStatus, updatedAt: now });
  await audit('property_updated', request, { targetId: propertyId, summary: `Annonce modifiée; statut ${old.status} → ${nextStatus}` });
  return { id: propertyId, status: nextStatus };
});

exports.deleteProperty = onCall({ enforceAppCheck: true }, async request => {
  assertAuth(request);
  assertMfa(request);
  const role = contextRole(request);
  if (!['agent','admin'].includes(role)) fail('permission-denied', 'Action réservée aux agents et à l’administration.');
  const propertyId = cleanString(request.data?.propertyId, 128, 'propertyId');
  const ref = db.collection('properties').doc(propertyId);
  const snap = await ref.get();
  if (!snap.exists) fail('not-found', 'Annonce introuvable.');
  const property = snap.data();
  if (role === 'agent' && !agentCanEditProperty(request.auth.uid, property)) {
    fail('permission-denied', 'Un agent ne peut supprimer que ses annonces en brouillon ou en attente.');
  }
  await ref.delete();
  await audit('property_deleted', request, { targetId: propertyId, summary: property.title || 'Annonce supprimée' });
  return { success: true };
});

exports.setPropertyStatus = onCall({ enforceAppCheck: true }, async request => {
  assertAdmin(request, true);
  const propertyId = cleanString(request.data?.propertyId, 128, 'propertyId');
  const status = request.data?.status;
  if (!['published', 'rejected', 'pending'].includes(status)) fail('invalid-argument', 'Statut invalide.');
  const ref = db.collection('properties').doc(propertyId);
  const snap = await ref.get();
  if (!snap.exists) fail('not-found', 'Annonce introuvable.');
  if (status === 'published' && snap.data().status === 'rejected') {
    fail('failed-precondition', 'Une annonce refusée doit être corrigée avant toute nouvelle publication.');
  }
  await ref.update({ status, reviewedBy: request.auth.uid, reviewedAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: Date.now() });
  await audit('property_status_changed', request, { targetId: propertyId, summary: status });
  return { success: true };
});

exports.assignLead = onCall({ enforceAppCheck: true }, async request => {
  assertAdmin(request, true);
  if (contextRole(request) !== 'admin') fail('permission-denied', 'La gestion opérationnelle des demandes est réservée à l’administration.');
  const leadId = cleanString(request.data?.leadId, 128, 'leadId');
  const agentUid = cleanString(request.data?.agentUid, 128, 'agentUid');
  const agent = await auth.getUser(agentUid);
  if (agent.customClaims?.role !== 'agent' || !agent.emailVerified) {
    fail('failed-precondition', 'Le compte cible ne possède pas un rôle Agent valide.');
  }
  const leadRef = db.collection('leads').doc(leadId);
  const lead = await leadRef.get();
  if (!lead.exists) fail('not-found', 'Demande introuvable.');
  await leadRef.update({ agentId: agentUid, status: 'progress', assignedAt: Date.now(), assignedBy: request.auth.uid });
  await audit('lead_assigned', request, { targetUid: agentUid, targetId: leadId });
  return { success: true };
});

exports.setLeadStatus = onCall({ enforceAppCheck: true }, async request => {
  assertAgentOrAdmin(request);
  const leadId = cleanString(request.data?.leadId, 128, 'leadId');
  const status = request.data?.status;
  if (!LEAD_STATES.includes(status)) fail('invalid-argument', 'Statut de demande invalide.');
  const ref = db.collection('leads').doc(leadId);
  const snap = await ref.get();
  if (!snap.exists) fail('not-found', 'Demande introuvable.');
  if (contextRole(request) === 'agent' && !recordAssignedToAgent(request.auth.uid, snap.data())) {
    fail('permission-denied', 'Cette demande ne vous est pas attribuée.');
  }
  await ref.update({ status, updatedAt: Date.now() });
  await audit('lead_status_changed', request, { targetId: leadId, summary: status });
  return { success: true };
});

exports.setAppointmentStatus = onCall({ enforceAppCheck: true }, async request => {
  assertAgentOrAdmin(request);
  const appointmentId = cleanString(request.data?.appointmentId, 128, 'appointmentId');
  const status = request.data?.status;
  if (!APPOINTMENT_STATES.includes(status) || status === 'new') fail('invalid-argument', 'Statut de rendez-vous invalide.');
  const ref = db.collection('appointments').doc(appointmentId);
  const snap = await ref.get();
  if (!snap.exists) fail('not-found', 'Rendez-vous introuvable.');
  if (contextRole(request) === 'agent' && !recordAssignedToAgent(request.auth.uid, snap.data())) {
    fail('permission-denied', 'Ce rendez-vous ne vous est pas attribué.');
  }
  await ref.update({ status, updatedAt: Date.now() });
  await audit('appointment_status_changed', request, { targetId: appointmentId, summary: status });
  return { success: true };
});

// Management sees only non-identifying aggregates, never the PDG's personal lead/appointment view.
async function rebuildExecutiveMetrics() {
  const [allProps, publishedProps, pendingProps, agentCount, clientCount, leadsCount, appointmentsCount] = await Promise.all([
    db.collection('properties').count().get(),
    db.collection('properties').where('status', '==', 'published').count().get(),
    db.collection('properties').where('status', '==', 'pending').count().get(),
    db.collection('userDirectory').where('role', '==', 'agent').where('active', '==', true).count().get(),
    db.collection('users').where('role', '==', 'client').count().get(),
    db.collection('leads').count().get(),
    db.collection('appointments').count().get()
  ]);
  await db.collection('executiveMetrics').doc('current').set({
    properties: allProps.data().count,
    publishedProperties: publishedProps.data().count,
    pendingProperties: pendingProps.data().count,
    internalAgents: agentCount.data().count,
    registeredClients: clientCount.data().count,
    leadCount: leadsCount.data().count,
    appointmentCount: appointmentsCount.data().count,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });
}
exports.metricsOnPropertyChange = onDocumentWritten('properties/{id}', rebuildExecutiveMetrics);
exports.metricsOnLeadChange = onDocumentWritten('leads/{id}', rebuildExecutiveMetrics);
exports.metricsOnAppointmentChange = onDocumentWritten('appointments/{id}', rebuildExecutiveMetrics);
exports.metricsOnDirectoryChange = onDocumentWritten('userDirectory/{id}', rebuildExecutiveMetrics);
exports.metricsOnUserChange = onDocumentWritten('users/{id}', rebuildExecutiveMetrics);
