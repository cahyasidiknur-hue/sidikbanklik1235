import { verifyRequestOrigin } from '@netlify/identity'
import type { Config } from '@netlify/functions'
import { json, normalizePhone, serializeError } from './auth-response.mjs'
import { db } from '../../db/index.js'
import { bankAccounts } from '../../db/schema.js'
import { eq, or } from 'drizzle-orm'

export default async (req: Request, context: any) => {
  const requestId = `RESOLVE-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  if (req.method !== 'POST') return json({ ok: false, error: 'Method Not Allowed' }, 405)

  try {
    verifyRequestOrigin(req)
    const body = await req.json().catch(() => ({})) as any
    const identifier = String(body.identifier ?? '').trim().toLowerCase()
    if (!identifier) return json({ ok: false, code: 'VALIDATION_ERROR', error: 'Username, nomor telepon, atau email wajib diisi.' }, 422)
    if (identifier.includes('@')) return json({ ok: true, email: identifier })

    const targetPhone = normalizePhone(identifier)
    const rows = await db.select().from(bankAccounts).where(
      targetPhone
        ? or(eq(bankAccounts.phone, targetPhone), eq(bankAccounts.username, identifier))
        : eq(bankAccounts.username, identifier),
    ).limit(1)
    const found = rows[0]

    if (!found?.email) return json({ ok: false, code: 'IDENTIFIER_NOT_FOUND', error: 'Username atau nomor telepon tidak ditemukan.' }, 404)
    console.log(`[AUTH:resolve] ${requestId} matched`, { userId: found.identityUserId })
    return json({ ok: true, email: found.email })
  } catch (error) {
    console.error(`[AUTH:resolve] ${requestId}`, serializeError(error))
    return json({ ok: false, code: 'RESOLVE_ERROR', error: error instanceof Error ? error.message : 'Gagal mencari akun.' }, 500)
  }
}

export const config: Config = { method: 'POST' }
