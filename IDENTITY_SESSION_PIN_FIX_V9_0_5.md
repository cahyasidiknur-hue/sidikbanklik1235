# SIDIKBank v9.0.7 — Browser Identity Session Fix

## Root cause
The previous releases authenticated through a Netlify Function using server-side `login()`, then used TanStack SPA navigation. Netlify documents that server-side Identity login sets cookies through the Netlify runtime and recommends a full page navigation after server-side auth mutations. More importantly, this app already has a custom identifier resolver, so the safest canonical flow is to resolve username/phone to the Identity email on the server and then call browser-side `@netlify/identity` `login(email, password)`.

## Fix
- Login form now calls `/.netlify/functions/resolve-login-identifier` only to resolve username/phone -> email.
- Password is sent directly to Netlify Identity browser `login()` and is not sent to the resolver or application database.
- The browser therefore owns the Identity session/JWT used by `identityFetch()`.
- `identityFetch()` requests a fresh `user.jwt(true)` before protected Function calls.
- Existing `transaction-pin` endpoint remains POST-only for state changes and accepts the explicit Bearer token.
- Server-side `login.mts` remains available for non-SPA/server callers but is no longer used by the browser login form.

## Testing
After deploying production v9.0.7, logout and login once using email, username, or phone. Then set the transaction PIN. The browser session should be backed by the Netlify Identity client session and the Function should receive a valid JWT.
