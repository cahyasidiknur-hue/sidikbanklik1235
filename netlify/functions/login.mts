import type { Config } from '@netlify/functions'
import { login, verifyRequestOrigin } from '@netlify/identity'
import { errorResponse, json, normalizePhone, readCredentials, userResponse } from './auth-response.mjs'
import { logAuthEvent } from './google-sheets-server.mjs'
import { db } from '../../db/index.js'
import { bankAccounts } from '../../db/schema.js'
import { eq, or } from 'drizzle-orm'

function normalizeIdentifier(value: string) {
  return value.trim().toLowerCase()
}

export default async (req: Request, context: any) => {
  const requestId = `LOGIN-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  console.log(`[AUTH:login] ${requestId} start`)

  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed.' }, 405)

  try {
    verifyRequestOrigin(req)
    const body = await req.json().catch(() => ({})) as any
    const identifier = normalizeIdentifier(String(body.identifier ?? body.email ?? ''))
    const password = typeof body.password === 'string' ? body.password : ''
    if (!identifier || !password) {
      await logAuthEvent(req, { event: 'LOGIN', type: 'LOGIN', reference: requestId, status: 'FAILED', message: 'Identifier dan password wajib diisi.' })
      return json({ ok: false, code: 'VALIDATION_ERROR', error: 'Username, nomor HP/email, dan password wajib diisi.' }, 400)
    }

    let email = identifier
    if (!identifier.includes('@')) {
      const targetPhone = normalizePhone(identifier)
      const rows = await db.select().from(bankAccounts).where(
        targetPhone
          ? or(eq(bankAccounts.phone, targetPhone), eq(bankAccounts.username, identifier))
          : eq(bankAccounts.username, identifier),
      ).limit(1)
      const found = rows[0]
      if (!found?.email) {
        await logAuthEvent(req, { event: 'LOGIN', type: 'LOGIN', reference: requestId, status: 'FAILED', username: identifier, message: 'Username atau nomor telepon tidak ditemukan.' })
        return json({ ok: false, code: 'IDENTIFIER_NOT_FOUND', error: 'Username atau nomor telepon tidak ditemukan.' }, 404)
      }
      email = String(found.email).trim().toLowerCase()
    }

    console.log(`[AUTH:login] ${requestId} resolving`, { email })
    const user = await login(email, password)
    let account: any[] = []
    try {
      account = await db.select().from(bankAccounts).where(eq(bankAccounts.identityUserId, user.id)).limit(1)
    } catch (accountError) {
      console.error(`[AUTH:login] ${requestId} account lookup failed`, accountError)
    }
    console.log(`[AUTH:login] ${requestId} success`, { userId: user.id, confirmed: Boolean(user.confirmedAt), accountNumber: account[0]?.accountNumber || '' })
    await logAuthEvent(req, {
      event: 'LOGIN', type: 'LOGIN', reference: requestId, status: 'SUCCESS',
      userId: user.id, email: user.email, username: identifier.includes('@') ? '' : identifier,
      accountNumber: account[0]?.accountNumber || '', message: 'Login berhasil.',
    })
    return userResponse(user, 'Login berhasil.')
  } catch (error) {
    await logAuthEvent(req, {
      event: 'LOGIN', type: 'LOGIN', reference: requestId, status: 'FAILED',
      message: error instanceof Error ? error.message : String(error),
    })
    return errorResponse(error, requestId)
  }
}

export const config: Config = { method: 'POST' }
