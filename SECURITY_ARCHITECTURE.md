# Security architecture — V3

## Trust boundaries

- Browser UI is untrusted. It only submits data and displays responses.
- Firebase Authentication identifies accounts; verified email is checked on server calls.
- Staff roles are signed custom claims issued by the Admin SDK. Firestore profile `role` is only a mirrored display field.
- Callable Cloud Functions validate payloads, apply ownership and rate limits, write records and append audit events.
- Firestore and Storage rules are default-deny. Browser clients cannot create/update/delete properties, leads or appointments directly.
- App Check is required on callable functions. It complements authentication and rules; it does not replace them.

## Role matrix

| Capability | Client | Agent | Admin | PDG superAdmin |
|---|---|---|---|---|
| Public published listings | Read | Read | Read | Read |
| Own private account | Read/update safe fields | Read/update safe fields | Read/update safe fields | Read/update safe fields |
| All unpublished listings | No | Own draft/pending only | Yes | Yes |
| Create / edit listings | No | Own draft/pending via Function | Yes via Function | No operational create/edit |
| Approve / reject listings | No | No | Yes | Yes |
| Create lead / appointment | Own via Function | No | No | No |
| Read lead / appointment | Own only | Assigned only | All operational records | Aggregate only; no individual client records |
| Assign leads | No | No | Yes | No |
| Update lead / appointment state | No | Assigned records | Operational records | No |
| Staff directory | No | Public agent profiles only | Internal directory | Internal directory |
| Grant staff roles | No | No | Agent only | Agent / Admin / Director |
| Read audit log | No | No | No | Yes, with MFA |

## Sensitive stores

- `users`: private user account; read by account owner only.
- `userDirectory`: minimized internal staff directory; management only.
- `agentPublicProfiles`: selected public profile fields only.
- `leads`, `appointments`: server-created and server-updated; owner client, assigned agent, or operational admin can read as applicable.
- `executiveMetrics`: aggregate non-identifying counters only.
- `auditLogs`: immutable from browser; readable by PDG superAdmin with MFA.
- `rateLimits`: server-side only; TTL expiry field `expireAt`.
- `privateDocuments`: deny-all placeholder. No private document workflow is enabled.
- `propertyImages`: public-facing photographs only. Public read is intentional; all uploads must be treated as public once uploaded.

## Important implementation limits

This project is a security-oriented starter, not a production-certified system. It does not implement private document scanning, malware analysis, complete event/session auditing, data-loss prevention, legal ownership/title checks, electronic signatures, payment processing or an independent security audit. Security rules and tests must be reviewed whenever collections, roles, queries or callable functions change.
