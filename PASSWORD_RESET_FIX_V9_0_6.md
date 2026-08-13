# SIDIKBank v9.0.6 — Password Recovery Fix

## Root cause

The reset page was sending the new password to a custom Netlify Function and that Function expected a server-visible Identity session/JWT. A Netlify Identity recovery link creates a recovery-authenticated browser session after `handleAuthCallback()`. That recovery session is intended to complete the password reset with `updateUser({ password })` in the Identity client.

The previous flow could therefore display the recovery page correctly while the custom Function returned `IDENTITY_SESSION_REQUIRED` / "Token sesi Netlify Identity tidak tersedia".

## Fix

1. `src/lib/identity-context.tsx`
   - Process `handleAuthCallback()` before normal session hydration.
   - Preserve the recovery callback session.
   - Hydrate only when there is no auth callback.

2. `src/lib/password.ts`
   - Password changes now call `updateUser({ password })` directly.
   - Works for both normal authenticated password changes and recovery sessions.
   - No password is sent to Neon, Google Sheets, application logs, URLs, or user metadata.

3. `netlify/functions/reset-password.mts`
   - Kept as a legacy compatibility endpoint.
   - Uses `getUser()` + `updateUser({ password })`, never `admin.updateUser()`.

## Expected recovery flow

1. User requests password recovery.
2. Netlify sends the recovery email.
3. User opens the `.ConfirmationURL`.
4. `handleAuthCallback()` consumes `#recovery_token=...`.
5. IdentityProvider marks the session as `isRecovery=true`.
6. `/reset-password` displays the form.
7. Submit calls `updateUser({ password })` directly through Netlify Identity.
8. Password is updated immediately in Netlify Identity.
9. SIDIKBank logs only the success/failure event, never the password.

Netlify's current Identity documentation explicitly documents this three-step recovery flow and `updateUser({ password })` for the final password update.
