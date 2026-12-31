# Audit de migration LUXÉLYA IMMOBILIER — objectif 0 USD/mois

Date de l'audit : 2026-12-31  
Base de code auditée : `main` à `74fb6fa94e440553d265b028222cf40747db3890`  
Branche de travail : `audit/zero-cost-blaze-migration-20261231`  
Périmètre : code versionné, configuration Firebase/Cloudflare et documentation officielle des fournisseurs. Aucun accès aux consoles de facturation ou aux données de production n'a été effectué.

## Résumé exécutif

Le projet ne peut pas conserver toutes ses fonctions actuelles sur Firebase Spark. Deux dépendances sont des blocages explicites :

1. **Cloud Functions for Firebase** : le déploiement exige le forfait Blaze. Le code actuel déclare 10 fonctions callable et 5 déclencheurs Firestore.
2. **Cloud Storage for Firebase** : le bucket configuré pour ce projet porte le suffixe `.firebasestorage.app`. Depuis le 3 février 2026, Cloud Storage for Firebase exige Blaze pour conserver l'accès aux buckets, y compris les buckets existants. Sur Spark, les lectures/écritures Storage échouent (402/403).

Ces services ne peuvent donc pas être considérés comme disponibles à 0 USD/mois avec le projet Firebase en Spark. **Aucun passage à Blaze n'est proposé ou effectué.**

## Phase 1 — Services dépendant de Blaze

### A. Cloud Functions for Firebase — BLOQUÉ sur Spark

Fichier principal : `functions/index.js`. Le projet utilise Firebase Functions v2 et l'Admin SDK.

| Fonction | Rôle | Effet sensible / sécurité |
|---|---|---|
| `ensureClientRole` | Attribue le rôle initial client après inscription | Écrit des custom claims Firebase Auth |
| `setStaffRole` | Promotion/rétrogradation du personnel | Modifie custom claims et profils privilégiés |
| `createLead` | Création serveur d'une demande client | Vérifie rôle, limite quotidienne, propriété et profil |
| `createAppointment` | Création serveur d'un rendez-vous | Vérifie rôle, limite quotidienne et propriété |
| `saveProperty` | Création/modification d'annonce | Validation serveur, propriété de l'agent et audit |
| `deleteProperty` | Suppression d'annonce | Vérification rôle/propriété et audit |
| `setPropertyStatus` | Publication/refus d'annonce | Réservé à l'administration avec MFA |
| `assignLead` | Attribution d'une demande à un agent | Réservé à l'administration avec MFA |
| `setLeadStatus` | Changement d'état d'une demande | Agent assigné ou administration, MFA |
| `setAppointmentStatus` | Changement d'état d'un rendez-vous | Agent assigné ou administration, MFA |

Déclencheurs Firestore (5) :

- `metricsOnPropertyChange` sur `properties/{id}`
- `metricsOnLeadChange` sur `leads/{id}`
- `metricsOnAppointmentChange` sur `appointments/{id}`
- `metricsOnDirectoryChange` sur `userDirectory/{id}`
- `metricsOnUserChange` sur `users/{id}`

Les cinq déclencheurs recalculent les agrégats non identifiants du tableau de bord Direction et écrivent dans `executiveMetrics/current`.

Dépendances techniques : `firebase-functions/v2`, `firebase-admin`, Auth Admin (custom claims et recherche d'utilisateurs), Firestore Admin (transactions, lectures/écritures, agrégats et journaux d'audit). Le déploiement de ces fonctions exige Blaze selon la documentation Firebase.

### B. Cloud Storage for Firebase — BLOQUÉ sur Spark

- Le code de configuration utilise le bucket `luxelya-immobilier.firebasestorage.app`.
- Les règles `firebase/storage.rules` autorisent les photos de propriétés sous `propertyImages/{userId}/...`, avec authentification, MFA, contrôle du propriétaire, limite de 8 MiB et types JPEG/PNG/WebP.
- Les fichiers privés sont explicitement refusés dans `privateDocuments`.
- La documentation Firebase indique que Cloud Storage for Firebase nécessite Blaze et que les projets Spark n'ont plus accès aux buckets depuis le 3 février 2026.

Conséquence : le flux d'envoi de photos depuis l'application ne peut pas être garanti fonctionnel sur Spark. Le fait que le bucket existe ou que son nom figure dans les variables d'environnement ne prouve pas que le projet peut encore y accéder.

### C. Autres services

| Service | État tarifaire documenté | Conclusion pour 0 USD |
|---|---|---|
| Firebase Authentication (e-mail/mot de passe et fournisseurs non téléphoniques) | Produit sans coût dans les limites et restrictions applicables | À conserver |
| Firebase App Check | Produit sans coût, quotas selon fournisseur d'attestation | À conserver, enforcement obligatoire |
| Cloud Firestore | Quotas gratuits Spark, arrêt/blocage si quotas dépassés | À conserver sous quotas |
| Cloudflare Pages statique | Hébergement statique gratuit selon limites du plan | À conserver |
| Cloudflare Workers / Pages Functions Free | 100 000 requêtes/jour, 10 ms CPU/requête selon limites publiées | Alternative potentielle, pas encore déployée |
| Firebase Hosting | Quotas gratuits Spark, mais non nécessaire si Cloudflare Pages reste l'hébergeur | Facultatif |
| Firebase Storage | Blaze obligatoire pour l'accès au bucket | À remplacer ou désactiver le flux d'upload |

## Phase 2 — Ce qui peut être conservé gratuitement

Sous réserve de respecter les quotas, les fonctionnalités suivantes peuvent rester dans l'architecture :

- Site statique sur Cloudflare Pages, sans Pages Functions pour le moment.
- Firebase Authentication avec méthodes non téléphoniques.
- Firebase App Check ; ne pas désactiver ni assouplir l'application enforcement.
- Cloud Firestore pour les lectures/écritures explicitement autorisées par les règles, dans les quotas Spark.
- Règles Firestore et Storage comme politique de sécurité versionnée (les règles Storage ne rendent toutefois pas le bucket accessible sur Spark).
- Tests unitaires locaux et Firebase Emulator Suite, sans déploiement de fonctions.
- Photos externes référencées par URL HTTPS et validées par une liste d'hôtes approuvés, si le modèle produit accepte de ne pas héberger les fichiers uploadés par les utilisateurs.

Les quotas gratuits ne sont pas une garantie d'usage illimité. Firebase indique que les services payants à quotas gratuits peuvent être coupés lorsque les limites Spark sont atteintes.

## Phase 3 — Alternatives gratuites préparées (conception, pas encore activée)

### A. Remplacement des 10 callables

Cible candidate : **Cloudflare Pages Functions / Workers Free**, avec Firebase Authentication conservé comme fournisseur d'identité.

Architecture proposée :

1. Le navigateur envoie le Firebase ID token à une route Worker.
2. Le Worker vérifie la signature, l'émetteur, l'audience, l'expiration et les claims du token à partir des clés publiques Firebase.
3. Les routes appliquent une matrice d'autorisation explicite par rôle et exigent le signal MFA pour les actions qui l'exigent actuellement.
4. Les écritures privilégiées sont effectuées côté serveur via Firestore REST API et une identité de service à privilèges minimaux stockée exclusivement comme secret Worker.
5. Les opérations de rôle utilisent un mécanisme Admin Auth sécurisé côté serveur ; aucun client ne peut écrire ses propres custom claims ou attribuer un rôle.
6. Les limites de requêtes, les journaux d'audit et les contrôles anti-rejeu sont conservés côté serveur.

**Point de sécurité non résolu :** le code actuel dépend de Firebase Admin SDK pour modifier les custom claims et administrer les utilisateurs. La migration doit démontrer que les API Google nécessaires sont appelables depuis le runtime Workers, que les secrets sont protégés, que les permissions IAM sont minimales et que les claims MFA sont vérifiés correctement. Il faut également vérifier la compatibilité du runtime et la limite de 10 ms CPU du plan gratuit. Aucun secret de service account ne doit être placé dans le navigateur, dans le dépôt Git ou dans une variable publique de build.

### B. Remplacement des cinq déclencheurs Firestore

Cible candidate : supprimer les déclencheurs et calculer les métriques Direction à la demande dans une route serveur authentifiée, ou maintenir des compteurs transactionnels mis à jour par les routes d'écriture.

La première option est plus simple et évite un ordonnanceur payant, mais peut coûter davantage de lectures Firestore et doit respecter les limites de requêtes. La seconde nécessite des transactions atomiques, une stratégie de réconciliation et des tests de concurrence. La migration doit aussi préserver l'isolation des données : Direction ne doit recevoir que les agrégats non identifiants, pas les leads ou rendez-vous individuels.

### C. Remplacement de Firebase Storage

Option immédiate sans coût additionnel : suspendre l'upload de fichiers depuis le navigateur et accepter uniquement des URL HTTPS d'images provenant d'hôtes autorisés, avec validation stricte côté serveur. Les photos existantes dans Firebase Storage ne doivent pas être considérées accessibles sur Spark.

Option à évaluer séparément : stockage objet Cloudflare R2 avec le niveau gratuit publié. Avant de choisir cette option, vérifier les conditions de création du compte, la nécessité d'un moyen de paiement, les limites du niveau gratuit, les règles d'accès, l'upload signé et la conservation des photos. **Aucun bucket R2 n'a été créé et aucun fichier n'a été déplacé.**

Les documents privés (pièces d'identité, titres, contrats) restent interdits dans le stockage public. Ils nécessitent un service dédié et une revue de sécurité.

## Phase 4 — Modifications appliquées sur une branche distincte

Branche : `audit/zero-cost-blaze-migration-20261231`.

Base de la branche : commit de travail antérieur `966fc78dce810020855128b96dcf2545e9f68a56`, qui contient les en-têtes Cloudflare et la documentation Pages déjà préparés sur une autre branche de travail.

Cette phase ajoute le présent audit et le plan de migration. **Elle n'enlève pas encore les appels Firebase Functions/Storage et ne remplace pas les fonctions dans le code.** Une migration directe sans tests d'intégration risquerait d'ouvrir des écritures privilégiées ou de casser les workflows des quatre rôles.

Aucun changement n'a été fait sur `main`, dans Firebase Production, dans Cloudflare Production, dans les règles de facturation ou dans les données.

## Phase 5 — Tests et couverture des quatre rôles

### Tests déjà rapportés sur le commit de travail précédent

- 36/36 tests de contrat/domain dans un harness de compatibilité V8 : PASS.
- Vérifications de syntaxe des fichiers JavaScript ciblés : PASS.
- Ces résultats ne sont **pas** une exécution native de `npm test`.
- Les tests Firestore/Storage Emulator n'ont pas été exécutés dans cet environnement.
- Aucun test navigateur complet n'a été exécuté.
- Aucun test d'intégration contre un Worker de remplacement n'existe à ce stade.

### Matrice de couverture à compléter avant toute migration

| Rôle | Cas critiques à tester | État |
|---|---|---|
| Client | Inscription, vérification e-mail, claim client, lecture annonces publiées, favoris, demande lead, rendez-vous, refus d'accès aux opérations staff | Partiel : tests de domaine/contrats seulement |
| Agent | MFA, lecture annonces assignées, création/modification/suppression selon propriété et statut, traitement uniquement des leads/rendez-vous assignés, refus des privilèges admin | Partiel : tests de domaine/contrats seulement |
| Admin | MFA, promotion client→agent, gestion des annonces, publication/refus, attribution lead, statuts, refus d'attribuer admin/director sans super-admin | Partiel : tests de domaine/contrats seulement |
| Direction | MFA, lecture des seuls agrégats, absence d'accès aux leads/rendez-vous individuels, protection super-admin | Partiel : tests de domaine/contrats seulement |

Aucune conclusion « les quatre rôles sont validés de bout en bout » n'est autorisée avant l'exécution des tests natifs, des tests Emulator, des tests Worker, et des tests navigateur.

## Phase 6 — Rapport budget / blocages

### Fonctionnel à 0 USD selon les limites publiées

- Site statique Cloudflare Pages.
- Authentification Firebase non téléphonique.
- App Check.
- Firestore dans les quotas Spark.
- Tests locaux et émulateurs.
- Affichage de photos distantes par URL, si les hôtes sont validés.

### Bloqué tant que Blaze est refusé

- Déploiement et exécution de Firebase Cloud Functions.
- Accès aux buckets Cloud Storage for Firebase, y compris le bucket `.firebasestorage.app` configuré.
- Flux d'upload de photos qui dépend de Firebase Storage.
- Les 10 opérations serveur et les 5 recalculs automatiques tant qu'ils restent implémentés uniquement en Firebase Functions.

### À construire et valider avant de déclarer la migration terminée

- 10 routes Worker sécurisées équivalentes aux callables.
- Vérification ID token, claims de rôle, MFA et App Check côté Worker.
- Opérations Admin Auth / custom claims avec privilèges minimaux.
- Écriture Firestore REST sécurisée et transactions.
- Remplacement des 5 triggers de métriques.
- Choix et validation d'un stockage d'images sans frais.
- Tests unitaires natifs, Emulator, intégration Worker, concurrence et navigateur pour Client, Agent, Admin et Direction.

### Décision de sécurité

Ne pas basculer vers une implémentation provisoire côté navigateur. Ne pas autoriser les clients à écrire directement dans `properties`, `leads`, `appointments`, `auditLogs`, `rateLimits`, `userDirectory` ou `executiveMetrics`. Ne pas laisser le navigateur attribuer des rôles. Ne pas exposer de clé de service. Conserver les règles de refus par défaut, App Check, MFA et la séparation des données Direction.

## Sources officielles consultées

- Firebase Cloud Functions : exigence du forfait Blaze et explication de la facturation.
- Firebase Cloud Storage : exigence Blaze, accès Spark bloqué et réponses 402/403 depuis le 3 février 2026.
- Firebase pricing plans : produits gratuits, quotas Spark et limites.
- Cloudflare Workers : quotas du plan Free et limites CPU.
- Cloudflare Pages Functions : facturation et limites du plan Free.

Voir les références citées dans le rapport de synthèse remis avec cette branche.
