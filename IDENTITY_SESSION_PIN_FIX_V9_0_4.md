# SIDIKBank v9.0.4 — Identity Session / Transaction PIN Fix

## Root cause
The Profile page could be authenticated through TanStack SSR while the browser-side Netlify Identity session had not been hydrated after server-side login. The PIN function then received no usable user JWT.

Opening `/.netlify/functions/transaction-pin` directly in a browser also sends `GET`; the endpoint is a state-changing API and must use `POST`. v9.0.4 returns a diagnostic JSON response for GET instead of a misleading 405.

## Fix
- Hydrate Netlify Identity session after server-side login.
- Hydrate again in the Identity provider before reading the current browser user.
- `identityFetch()` hydrates the session before obtaining the JWT.
- Transaction PIN remains POST-only for mutation.
- GET/OPTIONS are diagnostic/preflight only.
- No PIN or JWT is logged or stored in Google Sheets/Neon.
