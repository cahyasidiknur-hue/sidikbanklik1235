# SIDIKBank v9.0.7 — Transaction PIN definitive fix

## Root cause

Previous PIN versions used a custom `/netlify/functions/transaction-pin` request and manually forwarded an Identity JWT. The UI could have a valid browser Identity session while the Function request did not have the same session context. This produced the recurring "Token sesi Netlify Identity tidak tersedia" / "No user is currently logged in" failures.

## New flow

The Profile page now updates the authenticated Identity user's own `user_metadata` directly with `@netlify/identity.updateUser({ data })`, exactly like the existing profile metadata update flow. Netlify documents that authenticated users may update `user_metadata`; the current Identity client session is used for the operation.

The PIN plaintext never leaves the browser. Before `updateUser`, the browser derives a PBKDF2-SHA-256 hash with a random 16-byte salt and 210,000 iterations. The stored value is:

`pbkdf2$<iterations>$<salt-base64>$<hash-base64>`

The server verifies that format with `node:crypto.pbkdf2Sync` before allowing transfers or QRIS payments. Legacy `scrypt2` and old `scrypt` hashes remain supported.

## Important

The custom transaction-pin Function remains in the project for backward compatibility/diagnostics, but the Profile UI no longer calls it. Therefore opening `/netlify/functions/transaction-pin` directly is not part of the PIN creation flow.

No `TRANSACTION_PIN_PEPPER` is required for new PINs.
