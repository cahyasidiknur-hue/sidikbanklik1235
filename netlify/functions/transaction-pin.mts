import { getUser, updateUser, verifyRequestOrigin } from '@netlify/identity'
import { randomBytes, scryptSync } from 'node:crypto'

type Body = {
  action?: unknown
  pin?: unknown
  confirmPin?: unknown
}

const PIN_LENGTH = 6

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

function normalize(value: unknown) {
  return String(value ?? '').replace(/\D/g, '').slice(0, PIN_LENGTH)
}

function validate(pin: string) {
  if (!/^\d{6}$/.test(pin)) return 'PIN transaksi harus 6 digit.'
  if (/^(\d)\1{5}$/.test(pin) || pin === '123456' || pin === '654321') return 'PIN transaksi terlalu mudah ditebak.'
  return ''
}

function hash(pin: string) {
  const salt = randomBytes(16)
  const digest = scryptSync(pin, salt, 32)
  return `scrypt2$${salt.toString('base64')}$${digest.toString('base64')}`
}

/**
 * Backward-compatible endpoint. The Profile page no longer needs this hop;
 * it updates Identity metadata directly through @netlify/identity. This
 * endpoint nevertheless uses Netlify's standard getUser()/updateUser() path
 * and does not manually parse/forward Identity JWTs.
 */
export default async function handler(request: Request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { Allow: 'GET, POST, OPTIONS', 'Cache-Control': 'no-store' } })
  }

  if (request.method === 'GET') {
    const user = await getUser()
    return json({
      success: true,
      endpoint: 'transaction-pin',
      method: 'POST',
      authenticated: Boolean(user),
      user: user ? { id: user.id, email: user.email } : null,
      message: user
        ? 'Endpoint aktif. PIN dapat dibuat dengan POST, tetapi Profile SIDIKBank menggunakan Identity client langsung.'
        : 'Endpoint aktif, tetapi sesi Identity tidak terdeteksi.',
    })
  }

  if (request.method !== 'POST') {
    return json({ success: false, error: 'Method Not Allowed', allowedMethods: ['GET', 'POST', 'OPTIONS'] }, 405)
  }

  try {
    verifyRequestOrigin(request)
    const user = await getUser()
    if (!user) return json({ success: false, code: 'IDENTITY_SESSION_REQUIRED', error: 'Sesi Netlify Identity tidak ditemukan. Silakan login kembali.' }, 401)

    const body = (await request.json()) as Body
    const action = body.action === 'RESET' ? 'RESET' : 'SET'
    const pin = normalize(body.pin)
    const confirmPin = normalize(body.confirmPin)
    const validationError = validate(pin)
    if (validationError) return json({ success: false, error: validationError }, 422)
    if (pin !== confirmPin) return json({ success: false, error: 'Konfirmasi PIN tidak sama.' }, 422)

    const metadata = { ...((user as any).userMetadata || (user as any).user_metadata || {}) }
    metadata.transaction_pin_hash = hash(pin)
    metadata.transaction_pin_updated_at = new Date().toISOString()
    const updated = await updateUser({ data: metadata })

    return json({
      success: true,
      action,
      user: { id: updated.id, email: updated.email },
      message: action === 'RESET' ? 'PIN transaksi berhasil di-reset.' : 'PIN transaksi berhasil dibuat.',
    })
  } catch (error) {
    console.error('[Netlify] transaction PIN update failed:', error)
    return json({ success: false, error: error instanceof Error ? error.message : 'Gagal menyimpan PIN transaksi.' }, 500)
  }
}
