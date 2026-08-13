import { getUser, hydrateSession } from '@netlify/identity'

/**
 * Same-origin fetch helper for Netlify Identity protected Functions.
 *
 * The browser may have a valid Identity session in localStorage while the
 * HttpOnly nf_jwt cookie is not yet available to a direct Function request
 * (this is common after a server-side login + SPA navigation). Netlify's
 * Identity client exposes the current user's JWT; attach it explicitly so the
 * Function can authenticate the request without exposing it in URLs or logs.
 */
export async function identityFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  // Server-side login sets the nf_jwt cookie, but the browser-side Identity
  // session may not be hydrated yet. Netlify recommends hydrateSession()
  // after server-side authentication before using the browser session.
  try { await hydrateSession() } catch (error) { console.warn('[Identity] hydrateSession failed:', error) }

  const user = await getUser()
  if (!user) {
    throw new Error('Sesi Netlify Identity tidak ditemukan. Silakan login kembali.')
  }

  let jwt = ''
  const candidate = user as any

  try {
    if (typeof candidate.jwt === 'function') {
      jwt = String(await candidate.jwt(true) || '')
    }
  } catch (error) {
    console.warn('[Identity] gagal memperoleh JWT, mencoba token sesi lokal:', error)
  }

  if (!jwt) {
    jwt = String(candidate?.token?.access_token || '')
  }

  if (!jwt) {
    // One more hydration attempt handles a session that was just established.
    try {
      const hydrated = await hydrateSession()
      const hydratedCandidate = hydrated as any
      if (typeof hydratedCandidate?.jwt === 'function') jwt = String(await hydratedCandidate.jwt(true) || '')
      if (!jwt) jwt = String(hydratedCandidate?.token?.access_token || '')
    } catch {}
  }

  if (!jwt) {
    throw new Error('Token sesi Netlify Identity tidak tersedia. Silakan logout lalu login kembali.')
  }

  const headers = new Headers(init.headers || {})
  if (!headers.has('Content-Type') && init.body) headers.set('Content-Type', 'application/json')
  headers.set('Authorization', `Bearer ${jwt}`)

  return fetch(input, {
    ...init,
    headers,
    credentials: 'include',
  })
}
