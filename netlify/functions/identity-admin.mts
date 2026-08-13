/**
 * Netlify Identity admin compatibility layer.
 *
 * Why this exists:
 * - @netlify/identity exposes `admin.*`, but a deployed Function can still
 *   receive HTTP 401 when the short-lived Identity admin context is not
 *   discovered by the package.
 * - Netlify Functions also expose the short-lived Identity admin context on
 *   `context.clientContext.identity`.
 *
 * We keep the official `@netlify/identity` admin API as the first path and
 * use the runtime Identity context as a safe fallback. The admin token is
 * never returned to the client or logged.
 */

import { admin } from '@netlify/identity'

type IdentityRuntime = {
  url?: string
  token?: string
}

type FunctionContext = {
  clientContext?: {
    identity?: IdentityRuntime
  }
  identity?: IdentityRuntime
  [key: string]: unknown
}

function runtimeIdentity(context: FunctionContext | undefined): IdentityRuntime | null {
  const candidates = [
    context?.clientContext?.identity,
    context?.identity,
  ]

  for (const candidate of candidates) {
    if (candidate?.url && candidate?.token) return candidate
  }

  return null
}

function adminContextError() {
  return new Error(
    'Netlify Identity admin context tidak tersedia. Pastikan Identity aktif pada site dan fungsi dijalankan sebagai Netlify Function production.',
  )
}

async function adminFetch<T>(
  context: FunctionContext | undefined,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const identity = runtimeIdentity(context)
  if (!identity?.url || !identity.token) throw adminContextError()

  const base = identity.url.replace(/\/+$/, '')
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${identity.token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  })

  const text = await response.text()
  let payload: any = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = text
  }

  if (!response.ok) {
    const detail =
      typeof payload === 'object' && payload?.msg
        ? payload.msg
        : typeof payload === 'object' && payload?.message
          ? payload.message
          : `Identity admin request gagal (${response.status}).`
    const error = new Error(detail)
    ;(error as any).status = response.status
    throw error
  }

  return payload as T
}

export async function listIdentityUsers(context?: FunctionContext): Promise<any[]> {
  try {
    return await admin.listUsers()
  } catch (firstError) {
    const status = Number((firstError as any)?.status || 0)
    // The fallback is specifically for the deployed-function admin-context
    // problem. Do not silently turn arbitrary application errors into another
    // request.
    if (status && status !== 401 && status !== 403) throw firstError
    const payload = await adminFetch<any>(context, '/admin/users', { method: 'GET' })
    return Array.isArray(payload) ? payload : Array.isArray(payload?.users) ? payload.users : []
  }
}

export async function updateIdentityUser(
  context: FunctionContext | undefined,
  userId: string,
  patch: Record<string, unknown>,
): Promise<any> {
  try {
    return await admin.updateUser(userId, patch as any)
  } catch (firstError) {
    const status = Number((firstError as any)?.status || 0)
    if (status && status !== 401 && status !== 403) throw firstError

    return await adminFetch<any>(
      context,
      `/admin/users/${encodeURIComponent(userId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(patch),
      },
    )
  }
}

export function getIdentityRuntimeDiagnostics(context?: FunctionContext) {
  const identity = runtimeIdentity(context)
  return {
    available: Boolean(identity?.url && identity?.token),
    urlPresent: Boolean(identity?.url),
    tokenPresent: Boolean(identity?.token),
  }
}
