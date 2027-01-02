# Cloudflare Pages — LUXÉLYA IMMOBILIER

This repository serves a static site from the repository root. The Pages build must generate the public Firebase Web configuration before publishing the root directory.

## Production Pages build configuration

- Production branch: `main`
- Framework preset: `None`
- Build command: `npm run build`
- Build output directory: `.`
- Root directory: repository root
- Required environment variables: configure the existing `FIREBASE_*` variables for the **Production** environment only. The build script validates the project ID and stops if a required value is missing.
- Preview deployments: keep disabled, per the project's deployment policy.

The `_headers` file at the repository root applies the same baseline Content-Security-Policy and security headers used by Firebase Hosting. A contract test checks that the two CSP policies remain identical.

## Validation

Run `npm test` from the repository root before changing the Production deployment configuration. A successful local contract test checks the headers file and Pages build contract, but it does not verify Cloudflare dashboard settings or prove a live HTTP response. Confirm the deployed response headers from the Production domain after an explicitly approved deployment.

## Billing boundary

This Pages configuration does not deploy Firebase Cloud Functions, create Firebase resources, enable the Blaze plan, or change billing. Cloud Functions deployment remains a separate decision because the current Firebase setup guide identifies Blaze as a prerequisite.
