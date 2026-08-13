import type { Config, UserSignupEvent, UserLoginEvent } from '@netlify/functions'
import { db } from '../../db/index.js'
import { bankAccounts } from '../../db/schema.js'
import { eq } from 'drizzle-orm'

function generateAccountNumber() {
  return '8' + Math.floor(Math.random() * 9000000000 + 1000000000).toString()
}

async function ensureBankAccount(user: any) {
  const existing = await db
    .select()
    .from(bankAccounts)
    .where(eq(bankAccounts.identityUserId, user.id))
    .limit(1)

  if (existing.length) return existing[0]

  const metadata = user.userMetadata || user.user_metadata || {}
  const fullName = String(metadata.full_name || user.name || user.email?.split('@')[0] || 'Pengguna').trim()
  const phone = String(metadata.phone || '').trim()

  try {
    const [account] = await db.insert(bankAccounts).values({
      identityUserId: user.id,
      accountNumber: generateAccountNumber(),
      fullName,
      email: user.email,
      phone,
      balance: 50000000,
    }).returning()
    return account
  } catch (error) {
    const retry = await db
      .select()
      .from(bankAccounts)
      .where(eq(bankAccounts.identityUserId, user.id))
      .limit(1)
    if (retry.length) return retry[0]
    throw error
  }
}

export default {
  async userSignup(event: UserSignupEvent) {
    try {
      console.log('[AUTH:identity] userSignup', {
        userId: event.user.id,
        email: event.user.email,
        confirmedAt: event.user.confirmedAt || null,
      })
      const account = await ensureBankAccount(event.user)
      console.log('[AUTH:identity] bank account ensured', {
        userId: event.user.id,
        accountNumber: account?.accountNumber,
      })
    } catch (error) {
      console.error('[AUTH:identity] account creation failed', error)
      // Do not reject the Identity signup because a demo banking database
      // outage should not destroy the authentication account.
    }
  },

  async userLogin(event: UserLoginEvent) {
    try {
      console.log('[AUTH:identity] userLogin', {
        userId: event.user.id,
        email: event.user.email,
        confirmedAt: event.user.confirmedAt || null,
      })
      const account = await ensureBankAccount(event.user)
      console.log('[AUTH:identity] login account ensured', {
        userId: event.user.id,
        accountNumber: account?.accountNumber,
      })
    } catch (error) {
      console.error('[AUTH:identity] login account ensure failed', error)
    }
  },
}

export const config: Config = {
  background: true,
}
