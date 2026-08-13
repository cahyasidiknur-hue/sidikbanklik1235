# SIDIKBank v9.0.2 — Transaction PIN Fix

## Problem

The Profile page showed `TRANSACTION_PIN_PEPPER belum dikonfigurasi di Netlify.` when creating a transaction PIN.

## Fix

New PINs use the `scrypt2$<salt>$<digest>` format with a per-PIN random salt and do not require a manually configured Netlify environment variable. The PIN itself is never stored.

Legacy `scrypt$<salt>$<digest>` hashes remain readable only when the old `TRANSACTION_PIN_PEPPER` variable is still configured.

## Deployment

No new environment variable is required for new PINs. Deploy the new ZIP, then create/reset the PIN from Profile.

## Security note

The previous implementation stored the hash in Netlify Identity user metadata and required a pepper. The new format removes the deployment dependency that caused the UI error. Because the hash remains in Identity user metadata, it must still be treated as sensitive server-managed data. The application never stores or logs the plaintext PIN.
