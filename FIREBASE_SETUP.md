# Firebase deployment guide — LUXÉLYA IMMOBILIER V3

> This guide provisions the Firebase backend. Do not use real customer data until the rules tests have passed, the deployment has been reviewed, and the project has been tested with separate accounts for every role.

## 1. Create the Firebase / Google Cloud project

1. Create a dedicated production Firebase project for LUXÉLYA IMMOBILIER. Do not reuse a personal project.
2. Add a Web App and keep its public Web configuration available for the app setup form.
3. Choose the Firestore database location deliberately. The Cloud Functions in this project use `northamerica-northeast1` (Montréal, Canada). Align the database location with the legal, latency, data-residency and disaster-recovery requirements before storing any real personal data.
4. Enable Cloud Firestore and Cloud Storage.
5. Enable Firebase Authentication → Email/Password.
6. Enable email verification in the application flow and configure a strong password policy (minimum 12 characters; prefer a mix of character types). Configure email-enumeration protection and review Authentication quotas / abuse settings.

## 2. Enable TOTP MFA for staff

TOTP multi-factor authentication requires **Firebase Authentication with Identity Platform**. Upgrade/enable Identity Platform for this project and enable TOTP as a second factor in the project configuration. Verify current billing and feature availability in the Google Cloud console before enabling it.

Every internal account (Agent, Administration, PDG) must verify its e-mail and enroll an authenticator app. The V3 profile page includes the TOTP enrollment flow. After enrollment, sign out and sign in again so the ID token includes the MFA claim. Firestore rules and privileged Functions reject staff actions without that MFA-backed token.

The first PDG account must enroll TOTP immediately after bootstrap. Keep the recovery and account ownership process documented offline; do not share TOTP secrets or passwords.

## 3. Register reCAPTCHA Enterprise and App Check

1. In Google Cloud, create a **score-based Web reCAPTCHA Enterprise key** for the production domain(s). Add the exact production hostname(s). Do not reuse a production key on localhost.
2. In Firebase Console → App Check, register the Web App with that Enterprise key.
3. Put the resulting public site key in the Firebase setup form field `reCAPTCHA Enterprise Site Key (App Check)`.
4. The browser initializes App Check before Auth / Firestore / Storage / Functions. All callable Functions use `enforceAppCheck: true`; requests without valid App Check tokens are rejected.
5. In Firebase Console → App Check, review metrics. Keep enforcement aligned with your production launch checklist; if you later enforce App Check for Firestore or Storage, test all client flows first.

## 4. Install tools and run tests before creating a Firebase project

Use Node.js 22, npm, Java 21 or later, and Firebase CLI. A real Firebase project is **not required** for local unit tests or for the Emulator Suite security tests.

```bash
# From the project root
npm install
npm --prefix functions install
npm install --global firebase-tools

# Pure unit and static-contract tests; no Firebase account/project required
npm test

# Firestore + Storage security rules against local emulators only
npm run test:rules
```

The rules tests use the `demo-luxelya-immobilier-v3` project ID. The emulator command must stay on this demo project ID; it must not be changed to a real project ID. On first use, Firebase CLI may need an internet connection to download the emulator binaries. No Firebase production project is created, selected, or modified by these commands.

The Functions package declares the Node.js 22 runtime. The deployment target and the web client both use `northamerica-northeast1`.

## 5. Test the Firestore rules before deployment

The Emulator Suite command above executes the 19 existing Firestore/Storage authorization tests. Do not treat the presence of test files as proof they passed; save the actual output with the project release record. `npm test` separately runs the local property-domain tests and static integration-contract checks; these are not a substitute for emulator or browser tests.

The tests cover private user records, self-escalation attempts, direct browser writes, agent ownership, MFA gating, PDG aggregate-only access, audit-log restriction, public-vs-pending properties, image MIME/size/path restrictions, and disabled private-document uploads. Do not treat the presence of test files as proof they passed; save the actual test output with the project release record.

## 6. Deploy rules, indexes, Functions and Hosting

After setting the correct project ID in `.firebaserc` and reviewing the domain / hosting settings:

```bash
firebase deploy --only firestore:rules,firestore:indexes,storage,functions,hosting
```

Cloud Functions deployment requires the Firebase **Blaze** billing plan. Create billing budget alerts and review Cloud Run / Functions spend controls before deployment. `maxInstances` is set to 10 in this project, but this is not a complete spending cap. Keep emulator use for development where possible.

## 7. Connect the web application

1. Open the deployed site.
2. Use the **Configuration Firebase** link in the footer while the app is not yet connected. This setup panel is intentionally available before the first PDG account because the Firebase Web configuration and reCAPTCHA site key are public browser values, not administrator passwords or service-account secrets.
3. Copy the Web App fields from Firebase: API Key, Auth Domain, Project ID, Storage Bucket, Messaging Sender ID and App ID.
4. Enter the reCAPTCHA Enterprise site key.
5. Save and connect. Test with a new client account and verify that the confirmation e-mail arrives.

Never put a service-account JSON file, private key, Admin SDK credential, secret API key, database password or TOTP seed in `index.html`, localStorage, or any browser configuration.

## 8. Create the first PDG account — one-time bootstrap

1. Through the deployed website, register the intended PDG account as a normal **Client**.
2. Open the confirmation email and verify the account.
3. In Firebase Console → Authentication → Users, copy the UID of that account.
4. On a trusted workstation, authenticate Google Cloud CLI with an operator account that has narrowly scoped permissions to the dedicated project:

```bash
gcloud auth application-default login
gcloud config set project YOUR_FIREBASE_PROJECT_ID
# macOS / Linux:
export GCLOUD_PROJECT=YOUR_FIREBASE_PROJECT_ID
# Windows PowerShell:
$env:GCLOUD_PROJECT="YOUR_FIREBASE_PROJECT_ID"
cd functions
node bootstrap-superadmin.js THE_VERIFIED_USER_UID --confirm
```

5. Sign out of the website and sign back in. The account now has the server-issued `director` role and `superAdmin` claim.
6. Open **Mon profil** and enroll TOTP. Sign out and back in to refresh the MFA-backed token.

The bootstrap script is an out-of-band one-time setup tool. It uses a Firestore one-time marker (`systemConfig/initialSuperAdmin`) to block a second bootstrap. If it fails after creating the marker, first inspect `systemConfig/initialSuperAdmin` through a trusted Admin SDK session. The script can resume only when the marker is still `pending` and its `targetUid` is exactly the same UID; in that case, rerun the same command for that same account. If the marker is `complete`, targets another UID, or the state is unexpected, stop and investigate; do not delete or reset the marker casually. Do not expose the script through Hosting, an HTTP endpoint, a callable Function or a public repository workflow. Do not manually edit a user's role in Firestore; the application's authorization reads the signed custom claims issued by the Admin SDK.

## 9. Add Agents and Administrators

1. Each future staff member first registers as a client using their own work email and verifies that email.
2. The PDG super-administrator can promote a verified account to Agent, Admin or Director through **Effectifs**.
3. A standard Admin can assign only the Agent role. A standard Admin cannot promote an account to Admin or Director or modify the PDG super-administrator.
4. Each staff member signs in, opens **Mon profil**, enrolls TOTP, signs out and signs back in.
5. Never ask staff to send passwords or TOTP secrets to the PDG or another employee.

## 10. Configure retention, backups and operations

- In Firestore → Time-to-live, create a TTL policy for collection group `rateLimits`, timestamp field `expireAt`. The Functions set this field to three days ahead. TTL deletion is asynchronous and usually occurs within 24 hours after expiry.
- Configure scheduled Firestore exports / backups and periodically test restoration into a non-production project.
- Set Cloud Billing budget alerts, review Cloud Logging, and establish an incident response / staff-offboarding checklist.
- Establish a written retention period for `auditLogs`, leads and appointments. The project currently does not automatically delete audit records or client business records.
- Use a separate staging project for changes. Deploy rules to staging first and run the complete role / regression test set there.

## 11. Private documents are intentionally disabled

Firestore `privateDocuments` and Storage `privateDocuments` are deny-all placeholders. They are not an upload feature. Before accepting title deeds, cadastral documents, identity papers, contracts, proof of ownership, financial documents or signed mandates, implement a separate private-document service with per-document authorization, short-lived signed URLs, malware scanning, audit access logs, retention rules and legal/privacy review. Do not place these documents in `propertyImages`.

## 12. Production acceptance checklist

- [ ] Dedicated Firebase project and approved database/storage region.
- [ ] Email/Password enabled; email verification tested.
- [ ] Identity Platform TOTP enabled; all internal accounts enrolled.
- [ ] reCAPTCHA Enterprise / App Check registered; valid production hostnames.
- [ ] Firestore and Storage rules deployed.
- [ ] Emulator security tests pass and output archived.
- [ ] First PDG custom claims bootstrapped and MFA verified.
- [ ] Separate client / agent / admin / PDG acceptance tests completed.
- [ ] Backups and restore test completed.
- [ ] Billing alerts, quotas, logs and incident process configured.
- [ ] Legal and independent security review completed.
- [ ] Private-document service is implemented before collecting any private title/identity/contract files.

## Public site configuration

Before deploying, put your Firebase **Web** configuration in `firebase-config.js` (project root). Every visitor then connects automatically.
