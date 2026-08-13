# SIDIKBank v9.0.3 — Identity Session / PIN Fix

## Symptom

The Profile page showed the logged-in user, but creating a transaction PIN returned:

`No user is currently logged in`

This occurs when the browser Identity session exists but the direct Netlify Function request does not contain the `nf_jwt` cookie.

## Fix

The browser now obtains the current Identity JWT with `user.jwt()` and sends it only as an HTTPS `Authorization: Bearer` header to protected Functions. The server verifies that token against the same site's Netlify Identity `/user` endpoint. Cookie-based authentication remains as a fallback.

The PIN Function stores only a salted `scrypt2` hash in Netlify Identity user metadata. The plaintext PIN is never logged or sent to Google Sheets/Neon.

Password change uses the same authenticated Identity request path.

## Deployment

Deploy this ZIP as a new Production deployment. After deployment, hard-refresh the browser, log out, log back in, then create a 6-digit PIN. No `TRANSACTION_PIN_PEPPER` variable is required for new PINs.
