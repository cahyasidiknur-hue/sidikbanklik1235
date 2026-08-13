import { AuthError, MissingIdentityError, type User } from '@netlify/identity'

export type CredentialsPayload = {
  email?: unknown
  password?: unknown
  fullName?: unknown
  name?: unknown
  username?: unknown
  phone?: unknown
}

export function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  })
}

export async function readCredentials(req: Request): Promise<{
  email: string
  password: string
  fullName?: string
  username?: string
  phone?: string
}> {
  let payload: CredentialsPayload

  try {
    payload = (await req.json()) as CredentialsPayload
  } catch {
    throw new RequestError('Request body must be valid JSON.')
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : ''
  const password = typeof payload.password === 'string' ? payload.password : ''
  const fullNameValue = typeof payload.fullName === 'string' ? payload.fullName : payload.name
  const fullName = typeof fullNameValue === 'string' ? fullNameValue.trim() : ''
  const username = typeof payload.username === 'string' ? payload.username.trim().toLowerCase() : ''
  const phone = typeof payload.phone === 'string' ? normalizePhone(payload.phone) : ''

  if (!email || !password) throw new RequestError('Email dan password wajib diisi.')
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new RequestError('Format email tidak valid.')
  if (password.length < 8) throw new RequestError('Password minimal 8 karakter.')

  return {
    email,
    password,
    ...(fullName ? { fullName } : {}),
    ...(username ? { username } : {}),
    ...(phone ? { phone } : {}),
  }
}

export function normalizePhone(value: string): string {
  const digits = value.replace(/\D/g, '')
  if (!digits) return ''
  if (digits.startsWith('00')) return `+${digits.slice(2)}`
  if (digits.startsWith('62')) return `+${digits}`
  if (digits.startsWith('0')) return `+62${digits.slice(1)}`
  return `+${digits}`
}

export function userResponse(user: User, message: string): Response {
  const meta = (user as any).userMetadata || (user as any).user_metadata || {}
  return json({
    ok: true,
    message,
    authenticated: Boolean(user),
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      username: String(meta.username || ''),
      phone: String(meta.phone || ''),
      emailVerified: Boolean(user.confirmedAt),
      confirmedAt: user.confirmedAt || null,
      roles: user.roles ?? [],
    },
  })
}

export function errorResponse(error: unknown, context = 'auth'): Response {
  console.error(`[AUTH:${context}]`, serializeError(error))

  if (error instanceof RequestError) {
    return json({ ok: false, code: 'VALIDATION_ERROR', error: error.message }, 400)
  }

  if (error instanceof MissingIdentityError) {
    return json({ ok: false, code: 'IDENTITY_DISABLED', error: 'Netlify Identity belum aktif untuk site ini.' }, 503)
  }

  if (error instanceof AuthError) {
    const status = error.status && error.status >= 400 ? error.status : 400
    const code = status === 401 ? 'AUTH_FAILED' : status === 403 ? 'REGISTRATION_BLOCKED' : status === 422 ? 'AUTH_VALIDATION' : 'AUTH_ERROR'
    return json({ ok: false, code, error: error.message }, status)
  }

  return json({ ok: false, code: 'AUTH_INTERNAL_ERROR', error: error instanceof Error ? error.message : 'Authentication request failed.' }, 500)
}

export function serializeError(error: unknown) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
      status: (error as any).status,
      code: (error as any).code,
    }
  }
  return { value: String(error) }
}

export class RequestError extends Error {}
