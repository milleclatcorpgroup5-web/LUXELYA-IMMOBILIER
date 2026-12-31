# LUXÉLYA IMMOBILIER — Cloudflare Worker API (migration candidate)

This standalone Cloudflare Worker is a **branch-only migration candidate**. Wrangler deploys its standard module `fetch(request, env)` handler; it is not deployed and is not connected to Production.

## Routes

POST `/ensureClientRole`, `/setStaffRole`, `/createLead`, `/createAppointment`,
`/saveProperty`, `/deleteProperty`, `/setPropertyStatus`, `/assignLead`,
`/setLeadStatus`, and `/setAppointmentStatus` preserve the callable names and accept
`{ "data": { ... } }`. GET `/metrics` computes the seven non-identifying Direction
aggregates on demand. This replaces the five event triggers; no background trigger remains.

Every route requires a Firebase ID token in `Authorization: Bearer ...` and a Firebase
App Check token in `X-Firebase-AppCheck`. The Worker verifies RS256 signatures against
Google/Firebase public JWKS, issuer, audience, expiry and App Check app ID. Verified email
is required on all business routes; `ensureClientRole` is the deliberate exception so a
newly registered account can receive its initial client claim before email verification.
Staff operations check the role claim and the Firebase MFA second-factor claim.

## Required encrypted Worker secrets

Do not create or upload credentials until the IAM design and billing constraints have
been reviewed. The runtime expects:
- `SERVICE_ACCOUNT_EMAIL`
- `SERVICE_ACCOUNT_PRIVATE_KEY` (PEM)
- `FIREBASE_APP_ID` (the exact Firebase Web App ID)

The service account must be dedicated to this Worker. It must not have Owner, Editor,
Service Account Token Creator, `roles/identitytoolkit.admin`, `roles/datastore.user`, or
project-wide Firebase Admin privileges. The API discovery document specifies the
`cloud-platform` OAuth scope for the project-scoped Identity Toolkit account lookup/update
methods. IAM permissions, not the OAuth scope, must enforce least privilege.

Candidate custom-role permissions to validate in an isolated project:
- `firebaseauth.users.get`
- `firebaseauth.users.update`
- `datastore.entities.get`
- `datastore.entities.list`
- `datastore.entities.create`
- `datastore.entities.update`
- `datastore.entities.delete`

Do not add broad permissions to make a failing test pass. Confirm each permission against
Google's current method-level IAM requirements and use a dedicated custom role. If least
privilege cannot be demonstrated, do not issue a key. Never place a key in Git, a Pages
build variable, the browser, or chat. Key rotation, revocation, audit logs, and secret
access controls remain mandatory.

## Important implementation gates

1. Verify Firebase App Check JWT issuer/audience/sub semantics against a real test token.
2. Verify Identity Toolkit OAuth access and custom-claim updates with a dedicated service
   account and minimum IAM permissions. No service-account credential has been supplied.
3. Run emulator-backed Firestore/Auth tests and concurrency tests against an isolated
   project. The current local contract tests do not prove Google API semantics.
4. Measure Worker CPU under the Free 10 ms/request limit. RSA/JWKS verification and OAuth
   signing have not yet been measured.
5. Configure the Worker endpoint and CORS origin. The frontend must not be switched until
   the endpoint URL is known and the full integration suite passes.
6. Direction metrics use Firestore aggregation queries on demand. Confirm the REST
   aggregation response shape, index requirements, read billing and result parity against
   the old trigger output before replacing Production metrics.
7. The daily rate-limit update uses Firestore update-time preconditions and bounded retry.
   Stress-test it before any production use.

## Local checks

From repository root:
`node --check worker/src/index.js`
`node --test tests/worker.test.mjs`

No deployment command is part of this migration preparation.
