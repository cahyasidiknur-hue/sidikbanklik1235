import { getUser, updateUser } from '@netlify/identity'

export type IdentityRequestUser = {
  id: string
  email?: string
  name?: string
  confirmedAt?: string | null
  userMetadata: Record<string, any>
  roles: string[]
}

export type IdentityRequestAuth = {
  user: IdentityRequestUser
  bearerToken: string
}

function normalizeUser(raw: any): IdentityRequestUser {
  return {
    id: String(raw?.id || ''),
    email: raw?.email ? String(raw.email) : '',
    name: raw?.name ? String(raw.name) : '',
    confirmedAt: raw?.confirmed_at ?? raw?.confirmedAt ?? null,
    userMetadata: {
      ...((raw?.user_metadata || raw?.userMetadata || {}) as Record<string, any>),
    },
    roles: Array.isArray(raw?.roles)
      ? raw.roles.map((value: unknown) => String(value))
      : Array.isArray(raw?.app_metadata?.roles)
        ? raw.app_metadata.roles.map((value: unknown) => String(value))
        : [],
  }
}

function getBearerToken(request: Request): string {
  const header = request.headers.get('authorization') || ''
  const match = header.match(/^Bearer\s+(.+)$/i)
  return match ? match[1].trim() : ''
}

/**
 * Resolve the current Identity user from either Netlify's normal request
 * context/cookie or an explicit browser Bearer token. The latter fixes the
 * SPA case where a user is visibly logged in but a direct Function request
 * does not receive the nf_jwt cookie.
 */
export async function getIdentityRequestAuth(request: Request): Promise<IdentityRequestAuth | null> {
  const bearerToken = getBearerToken(request)

  if (bearerToken) {
    const userUrl = new URL('/.netlify/identity/user', request.url)
    const response = await fetch(userUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
    })

    if (response.ok) {
      const raw = await response.json()
      const user = normalizeUser(raw)
      if (user.id) return { user, bearerToken }
    }
  }

  const cookieUser = await getUser()
  if (cookieUser) {
    const candidate = cookieUser as any
    let token = ''
    try {
      if (typeof candidate.jwt === 'function') token = String(await candidate.jwt() || '')
    } catch {}
    token ||= String(candidate?.token?.access_token || '')
    return {
      user: normalizeUser(cookieUser),
      bearerToken: token,
    }
  }

  return null
}

export async function updateIdentityRequestUser(
  request: Request,
  auth: IdentityRequestAuth,
  attributes: Record<string, any>,
): Promise<IdentityRequestUser> {
  if (auth.bearerToken) {
    const userUrl = new URL('/.netlify/identity/user', request.url)
    const response = await fetch(userUrl, {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.bearerToken}`,
      },
      body: JSON.stringify(attributes),
    })

    const rawText = await response.text()
    let raw: any = {}
    try { raw = rawText ? JSON.parse(rawText) : {} } catch {}

    if (!response.ok) {
      const message = raw?.msg || raw?.message || rawText || `Identity update gagal (${response.status}).`
      throw new Error(String(message))
    }

    return normalizeUser(raw)
  }

  const updated = await updateUser(attributes as any)
  return normalizeUser(updated)
}
