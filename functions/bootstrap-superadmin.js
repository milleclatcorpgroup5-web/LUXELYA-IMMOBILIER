'use strict';
// One-time, trusted-operator bootstrap. Never expose this script through a website or callable API.
const admin = require('firebase-admin');

(async () => {
  const uid = process.argv[2];
  const confirmation = process.argv[3];
  const projectId = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT;
  if (!uid || confirmation !== '--confirm' || !projectId) {
    console.error('Set GCLOUD_PROJECT first. Usage: node bootstrap-superadmin.js <AUTH_UID> --confirm');
    process.exit(2);
  }

  admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId });
  const auth = admin.auth();
  const db = admin.firestore();
  const user = await auth.getUser(uid);
  if (!user.emailVerified) throw new Error('Le compte cible doit confirmer son adresse e-mail avant le bootstrap.');

  const profileRef = db.collection('users').doc(uid);
  const profileSnap = await profileRef.get();
  if (!profileSnap.exists) throw new Error('Le profil utilisateur est introuvable.');

  const markerRef = db.collection('systemConfig').doc('initialSuperAdmin');
  let markerSnap = await markerRef.get();
  const recovering = markerSnap.exists
    && markerSnap.data().status === 'pending'
    && markerSnap.data().targetUid === uid;

  if (markerSnap.exists && !recovering) {
    throw new Error('Le bootstrap initial est déjà terminé ou réservé à un autre compte.');
  }

  const oldClaims = user.customClaims || {};
  const oldProfileRole = profileSnap.data().role;
  if (!recovering && (oldClaims.superAdmin === true || oldProfileRole !== 'client')) {
    throw new Error('Le premier compte PDG doit être un profil Client non privilégié, vérifié par e-mail.');
  }
  if (recovering && !['client', 'director'].includes(oldProfileRole)) {
    throw new Error('Le profil est dans un état inattendu; vérifiez le projet avant toute reprise.');
  }

  if (!recovering) {
    await db.runTransaction(async tx => {
      const current = await tx.get(markerRef);
      if (current.exists) throw new Error('Le bootstrap initial a déjà été lancé par un autre processus.');
      tx.create(markerRef, {
        status: 'pending',
        targetUid: uid,
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });
    });
  }

  const profile = profileSnap.data();
  await auth.setCustomUserClaims(uid, { ...oldClaims, role: 'director', superAdmin: true });
  await profileRef.set({ role: 'director', updatedAt: Date.now() }, { merge: true });
  await db.collection('userDirectory').doc(uid).set({
    name: profile.name || user.displayName || user.email,
    email: user.email || '',
    phone: profile.phone || '',
    role: 'director',
    active: true,
    updatedAt: Date.now()
  });
  await db.collection('auditLogs').doc('initial_superadmin_bootstrap').set({
    action: 'initial_superadmin_bootstrap',
    actorUid: 'trusted_cli_operator',
    actorRole: 'out_of_band',
    targetUid: uid,
    summary: 'Initial super-administrator provisioned',
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });
  await markerRef.update({ status: 'complete', completedAt: admin.firestore.FieldValue.serverTimestamp() });

  console.log(`Super-administrateur créé pour UID ${uid}. Déconnectez-vous puis reconnectez-vous pour rafraîchir le jeton.`);
  process.exit(0);
})().catch(err => {
  console.error(err);
  process.exit(1);
});
