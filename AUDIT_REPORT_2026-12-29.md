# LUXÉLYA IMMOBILIER V3.1 — Audit & Stabilisation

**Date:** 29 décembre 2026  
**Source examinée:** `LUXELYA_IMMOBILIER_V3_1_KORIJE.zip`  
**Version de travail:** V3.1 corrigée pour audit local  
**Portée:** lecture du code, corrections, tests sans projet Firebase réel.  

## 1. Résumé exécutif

Le dépôt a été stabilisé sur les éléments qu'il était possible de vérifier hors ligne. Les corrections principales portent sur la cohérence des formulaires et validations serveur, le traitement des annonces refusées, le contrôle d'accès des opérations métier, l'index de métriques, et l'isolation du mode démonstration.

**Résultat local:** 34/34 tests unitaires et tests de contrats passent. Les contrôles de syntaxe Node.js, le lint des Cloud Functions, la validation JSON et l'analyse syntaxique HTML passent également.

**Important:** les 19 tests Firebase Emulator (12 Firestore + 7 Storage) n'ont pas été exécutés dans cet environnement. Firebase CLI n'y est pas installé, et l'environnement ne peut pas résoudre `registry.npmjs.org` pour installer les dépendances ou télécharger les émulateurs. Ils ne sont donc ni PASS ni FAIL : ils restent à exécuter sur un poste ayant accès au registre npm. Aucun projet Firebase réel n'a été créé, sélectionné ou modifié.

## 2. Corrections effectuées

1. **Pays / territoires:** le formulaire de création et modification de bien contient désormais les 19 destinations validées par le backend, y compris Antigua-et-Barbuda, Dominique, Saint-Kitts-et-Nevis, Saint-Vincent-et-les-Grenadines, Cuba, Porto Rico, Aruba, Curaçao, Guadeloupe, Martinique et « Autre territoire caribéen ».
2. **Devises:** le formulaire propose désormais les 10 devises acceptées par le backend : USD, HTG, EUR, CAD, DOP, XCD, JMD, TTD, BSD et BBD.
3. **Validation métier partagée:** la validation de propriété a été extraite dans `functions/domain.js`, puis couverte par des tests unitaires. Les validations de rôle et de propriété assignée y sont également isolées pour tester les décisions d'autorisation.
4. **Réannonces refusées:** un agent peut maintenant corriger sa propre annonce refusée. Lorsqu'elle est enregistrée à nouveau, elle revient automatiquement au statut `pending` pour une nouvelle vérification administrative.
5. **Index Firestore:** ajout de l'index composite `userDirectory(role, active)` correspondant à la requête utilisée par le calcul des métriques de direction.
6. **Mode démonstration:** les mots de passe ne sont plus stockés dans `localStorage`. La connexion et l'inscription réelles sont bloquées tant que Firebase n'est pas configuré. Un accès Démo Client explicite permet uniquement de parcourir l'interface de démonstration.
7. **Migration des données locales:** les anciennes données de démonstration et l'ancienne configuration Firebase peuvent être migrées vers les nouvelles clés LUXÉLYA. Les anciennes clés de mots de passe locaux sont supprimées.
8. **Nommage:** nom du paquet Cloud Functions et IDs de projet de test remplacés par LUXÉLYA.
9. **Tests et scripts:** ajout de `npm test`, `npm run test:rules` et `npm run test:all`. La commande d'émulateur utilise un ID `demo-luxelya-immobilier-v3` et ne cible pas un projet Firebase réel.
10. **Documentation:** le guide explique désormais comment lancer les tests locaux avant de créer un projet Firebase.

## 3. Résultats vérifiés

| Contrôle | Résultat |
|---|---:|
| Tests domaine / validation | PASS |
| Tests de contrats frontend/backend | PASS |
| Total `npm test` | **34 PASS / 0 FAIL** |
| `npm --prefix functions run lint` | PASS |
| `node --check` sur JavaScript serveur et configuration | PASS |
| `node --check` sur le script JavaScript intégré dans `index.html` | PASS |
| Analyse syntaxique HTML | PASS |
| Validation de tous les fichiers JSON | PASS |
| Cohérence des 19 destinations formulaire/backend | PASS |
| Cohérence des 10 devises formulaire/backend | PASS |
| Vérification statique des 10 Callable Cloud Functions | PASS |
| Vérification statique App Check sur les Callables | PASS |
| Contrats statiques Firestore/Storage et en-têtes CSP | PASS |
| Vérification de l'index de métriques | PASS |

## 4. Tests non exécutés

| Contrôle | Statut | Raison |
|---|---|---|
| 12 tests Firestore Emulator | À exécuter | Firebase CLI absent; dépendances non installables hors ligne |
| 7 tests Storage Emulator | À exécuter | Firebase CLI absent; dépendances non installables hors ligne |
| Tests d'intégration des Callable Functions | À exécuter | Nécessitent les émulateurs Auth/Firestore/Functions et le contexte App Check |
| CSP + App Check dans un navigateur hébergé | À exécuter | Pas de domaine de staging ni de clé reCAPTCHA Enterprise |
| Tests visuels réels mobile / tablette / desktop | À exécuter | Pas de navigateur de test stable ni d'appareil physique disponible dans cette exécution |
| Bootstrap du premier PDG et parcours TOTP | À exécuter | Nécessitent un projet Firebase dédié et Identity Platform configuré |

## 5. Contrôles de sécurité observés

- Les Callable Functions du navigateur sont présentes parmi les exports serveur et imposent `enforceAppCheck: true`.
- Les écritures directes du navigateur sur les collections métier sensibles restent bloquées par les règles Firestore.
- Les documents privés dans Storage et Firestore restent bloqués par défaut.
- Les rôles élevés sont accordés côté serveur; un administrateur standard ne peut attribuer que le rôle Agent.
- Les actions internes continuent d'exiger un jeton MFA et un e-mail vérifié.
- Les données de démonstration ne sont pas une authentification réelle et ne doivent pas servir à traiter des clients.

## 6. Blocages avant toute création de projet ou mise en production

1. Exécuter les 19 tests Emulator et corriger tout échec.
2. Ajouter puis exécuter des tests d'intégration réels des Callable Functions (création de demande, demande de rendez-vous, attribution à un agent, mise à jour de statut, création/modification/refus/publication d'annonce, limitation de fréquence).
3. Tester les quatre rôles avec des comptes séparés : Client, Agent, Admin et PDG, y compris les tentatives d'accès non autorisées.
4. Tester CSP, App Check, Email Verification et TOTP sur un environnement de staging.
5. Tester les parcours et les mises en page sur téléphone, tablette et ordinateur.
6. Définir la région de données, les sauvegardes/restaurations, la rétention, la facturation et les alertes avant d'accepter des données personnelles réelles.
7. Faire réaliser une revue de sécurité et une revue juridique indépendantes avant l'ouverture commerciale.

## 7. Décision

**Ne pas créer/configurer le projet Firebase de production à ce stade et ne pas déployer.** La base locale est améliorée et les tests hors ligne réussissent, mais les tests d'émulateur et les tests d'intégration critiques n'ont pas encore fourni de preuve d'exécution. Le prochain jalon technique est de terminer les 19 tests Firebase Emulator dans un environnement connecté, toujours avec l'ID de démonstration.
