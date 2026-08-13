import { createServerFn } from '@tanstack/react-start'
import { db } from '../../db/index.js'
import { bankAccounts } from '../../db/schema.js'
import { getUser } from '@netlify/identity'
import { eq } from 'drizzle-orm'

function isSupportedPinHash(value: unknown): boolean {
  const raw = String(value ?? '')
  if (raw.startsWith('pbkdf2$')) {
    const parts = raw.split('$')
    if (parts.length !== 4) return false
    const iterations = Number(parts[1])
    return Number.isInteger(iterations) && iterations >= 100000 && iterations <= 1000000 && Boolean(parts[2]) && Boolean(parts[3])
  }
  if (raw.startsWith('scrypt2$') || raw.startsWith('scrypt$')) {
    const parts = raw.split('$')
    return parts.length === 3 && Boolean(parts[1]) && Boolean(parts[2])
  }
  return false
}

export const syncTransactionPinHash = createServerFn({ method: 'POST' })
  .handler(async ({ data }: { data: { hash: string } }) => {
    const user = await getUser()
    if (!user) throw new Error('Authentication required')
    if (!isSupportedPinHash(data?.hash)) throw new Error('Format hash PIN tidak valid.')

    const [account] = await db
      .update(bankAccounts)
      .set({ pin: data.hash, updatedAt: new Date() })
      .where(eq(bankAccounts.identityUserId, user.id))
      .returning({ id: bankAccounts.id })

    if (!account) throw new Error('Akun rekening tidak ditemukan.')
    return { success: true, configured: true }
  })

export const getTransactionPinStatus = createServerFn({ method: 'GET' })
  .handler(async () => {
    const user = await getUser()
    if (!user) throw new Error('Authentication required')

    const [account] = await db
      .select({ id: bankAccounts.id, pin: bankAccounts.pin })
      .from(bankAccounts)
      .where(eq(bankAccounts.identityUserId, user.id))
      .limit(1)

    if (!account) return { configured: false }

    // One-time compatibility migration for hashes created by earlier builds.
    // The hash itself is copied; the original PIN is never exposed.
    if (!account.pin) {
      const metadata = (user as any).userMetadata || (user as any).user_metadata || {}
      const legacyHash = metadata.transaction_pin_hash
      if (isSupportedPinHash(legacyHash)) {
        await db.update(bankAccounts)
          .set({ pin: String(legacyHash), updatedAt: new Date() })
          .where(eq(bankAccounts.id, account.id))
        return { configured: true, migrated: true }
      }
    }

    return { configured: Boolean(account.pin), migrated: false }
  })
