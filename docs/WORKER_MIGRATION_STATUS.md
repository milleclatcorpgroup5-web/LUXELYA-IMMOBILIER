# État de migration Worker — LUXÉLYA IMMOBILIER

Date : 2026-12-31  
Branche : `migration/cloudflare-worker-backend-20261231`  
Base : `audit/zero-cost-blaze-migration-20261231`

## Changements préparés

- Les dix noms de callables ont des routes Worker POST équivalentes.
- Les cinq triggers Firestore sont remplacés fonctionnellement par un endpoint GET `/metrics` qui recalcule les sept agrégats non identifiants à la demande : propriétés totales, publiées, en attente, agents actifs, clients inscrits, demandes et rendez-vous.
- Le tableau Direction continue à recevoir uniquement les agrégats. L'interface ne lit plus `executiveMetrics/current` pour cet écran et ne récupère pas les leads/rendez-vous individuels de Direction.
- Les appels navigateur aux anciennes fonctions passent désormais par l'adaptateur Worker. Le SDK Firebase Functions a été retiré de la page.
- Le build peut recevoir `LUXELYA_API_BASE_URL`; valeur de repli locale : `/api`.
- La configuration Firebase CLI ne déclare plus de cible Cloud Functions. Les anciens fichiers sous `functions/` sont conservés comme référence de migration, mais ne sont plus une cible de déploiement Firebase.
- Les règles Firestore et Storage n'ont pas été affaiblies ni modifiées. Les écritures navigateur sur les collections métier privilégiées restent interdites.

## Contrôles de sécurité inclus dans le code

- Vérification RS256 du Firebase ID token : signature/JWKS, issuer, audience, expiration, UID et e-mail vérifié.
- Vérification RS256 App Check : issuer, audience projet et App ID attendu.
- Autorisation par rôle côté serveur, avec MFA pour les opérations staff.
- Attribution des rôles exclusivement côté Worker via Identity Toolkit Admin API ; un admin standard ne peut promouvoir qu'un Agent, et seul le super-admin peut attribuer Admin/Direction.
- Vérification de propriété des annonces et d'affectation des leads/rendez-vous.
- Journal d'audit, limites quotidiennes Client, mises à jour Firestore conditionnelles avec `updateTime`, et refus par défaut des routes inconnues.
- CORS limité à l'origine Production déclarée.

## Tests préparés

- Tests unitaires de la matrice Client/Agent/Admin/Direction.
- Tests de MFA, de séparation des rôles, de validation des annonces et d'encodage Firestore.
- Test de concurrence simulant les préconditions Firestore `exists=false` / `updateTime` et les limites quotidiennes.
- Tests de contrat vérifiant que chaque appel navigateur correspond à une route Worker et que les règles Firestore conservent les refus d'écriture.

## Durcissement de l'isolation — 1er janvier 2027

- Les identifiants Firebase ne sont plus utilisés comme constantes de routage dans le
  Worker. ID Token issuer/audience, App Check issuer/audience, Firestore REST et
  Identity Toolkit utilisent les variables de l'environnement.
- Le Worker refuse les requêtes si `LUXELYA_ENVIRONMENT` n'est pas
  `isolated-test`, si `ALLOW_PRODUCTION_WRITES` n'est pas `false`, si le projet
  est absent/invalide, ou si son ID/numéro correspond à Production.
- Si l'e-mail du Service Account est configuré, son domaine doit correspondre au
  projet de test sélectionné.
- `worker/wrangler.toml` contient uniquement des valeurs de remplacement non valides
  pour un déploiement. Il n'y a donc pas d'identifiants de projet de test inventés.
- Un test unitaire couvre les configurations absentes, Production, mauvais numéro,
  autorisation Production activée et Service Account d'un autre projet.

Cette protection réduit le risque de mauvais ciblage, mais n'est pas une preuve
cryptographique que le projet est jetable. Avant d'ajouter des identifiants réels,
il faut créer/choisir un projet Firebase distinct, vérifier son ID et son numéro
dans la console Google, puis utiliser un compte de service limité à ce projet.

## Blocages avant toute utilisation

1. Aucun projet Firebase isolé n'a encore été créé/confirmé ; aucun Service Account ni secret n'a été créé ou fourni. Il faut valider dans un projet isolé un rôle IAM personnalisé limité à `firebaseauth.users.get/update` et aux permissions Firestore `datastore.entities.get/list/create/update/delete`. Ne pas attribuer `roles/identitytoolkit.admin`, `roles/datastore.user`, Owner ou Editor.
2. Le JWT App Check doit être comparé à un vrai jeton du Web App ID pour confirmer les claims `iss`, `aud` et `sub`.
3. Les appels Identity Toolkit project-scoped et Firestore REST doivent passer des tests d'intégration avec le rôle IAM réel.
4. Les agrégations Firestore doivent être comparées aux anciennes valeurs `executiveMetrics/current`, avec mesure des lectures et des quotas Spark.
5. Le test de concurrence présent est un test simulé du contrat REST, pas encore un test contre Firestore Emulator ou un projet isolé.
6. La limite CPU Worker Free (10 ms) doit être mesurée en environnement Cloudflare.
7. Le Worker n'est pas déployé ; l'URL réelle doit être définie dans `LUXELYA_API_BASE_URL` avant de pouvoir tester l'intégration navigateur.
8. Le flux de photos Firebase Storage n'est pas migré. Le problème d'accès Storage sur Spark reste distinct et non résolu.

## État de déploiement et de facturation

Aucun changement sur `main`, aucun déploiement Worker/Production, aucun changement de données Firebase, aucun secret ajouté, aucun changement de facturation et aucun service payant activé. Cloudflare Preview reste hors périmètre.

## Correctifs de validation avant connexion — 1er janvier 2027

- Le Worker normalise explicitement l'UID Firebase depuis le claim JWT `sub`, avec contrôle de cohérence du claim `user_id`. Le champ `uid` est une propriété synthétique du Firebase Admin SDK et ne doit pas être supposé présent dans le JWT brut.
- Les deux recherches Identity Toolkit par UID et par e-mail utilisent maintenant le chemin projet-scopé `/v1/projects/{projectId}/accounts:lookup`, avec le projet configuré dans le Worker.
- Les fixtures JWT du test unitaire emploient le même numéro de projet et le même Web App ID de test. Les cas de rejet passent désormais avec une configuration isolée valide afin de tester la signature/App Check plutôt que de tomber d'abord sur le garde-fou de projet.
- Un cas couvre le rejet d'un désaccord entre `sub` et `user_id`.
- Ces modifications ont été inspectées statiquement. Elles ne constituent pas l'exécution de `npm test` ni un test contre Firebase réel.

- Les routes HTTP sont maintenant comparées exactement (`/api/<endpoint>` ou `/api/metrics`) ; un chemin suffixe ne peut plus être interprété comme un endpoint valide.
- L'URL publique du Worker reste inconnue : le Worker n'a pas été déployé et aucun compte Cloudflare/Workers API n'est connecté à cette session. Le déploiement et la liaison réelle de `LUXELYA_API_BASE_URL` restent donc bloqués par l'accès Cloudflare et par la création du projet Firebase isolé.
