import { getUser, MissingIdentityError } from '@netlify/identity'
import { listIdentityUsers, getIdentityRuntimeDiagnostics } from './identity-admin.mjs'
import type { Config } from '@netlify/functions'

function safeEnv(name: string) {
  const value = process.env[name]
  return { present: Boolean(value), length: value?.length || 0 }
}

export default async (req: Request, context: any) => {
  const requestId = `DIAG-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  console.log(`[AUTH:diagnostic] ${requestId} start`, {
    method: req.method,
    origin: req.headers.get('origin') || '',
    host: req.headers.get('host') || '',
  })

  if (req.method !== 'GET') return Response.json({ ok: false, error: 'Method Not Allowed' }, { status: 405 })

  const result: any = {
    ok: true,
    requestId,
    timestamp: new Date().toISOString(),
    runtime: 'netlify-function',
    identity: { available: false, session: false },
    environment: {
      URL: safeEnv('URL'),
      DEPLOY_PRIME_URL: safeEnv('DEPLOY_PRIME_URL'),
      NETLIFY_SITE_ID: safeEnv('NETLIFY_SITE_ID'),
      SITE_ID: safeEnv('SITE_ID'),
      NETLIFY_IDENTITY_TOKEN: safeEnv('NETLIFY_IDENTITY_TOKEN'),
    },
    adminRuntime: getIdentityRuntimeDiagnostics(context),
  }

  try {
    const user = await getUser()
    result.identity.available = true
    result.identity.session = Boolean(user)
    if (user) {
      result.identity.user = {
        id: user.id,
        email: user.email,
        confirmedAt: user.confirmedAt || null,
        roles: user.roles || [],
      }
    }
    console.log(`[AUTH:diagnostic] ${requestId} getUser`, result.identity)
  } catch (error) {
    result.ok = false
    result.identity.error = error instanceof Error ? error.message : String(error)
    console.error(`[AUTH:diagnostic] ${requestId} getUser error`, error)
    if (error instanceof MissingIdentityError) result.identity.available = false
  }

  // Admin Identity operations require an authenticated admin context.
  // An anonymous diagnostic request must not be treated as an infrastructure
  // failure: there is deliberately no admin token in that case.
  const roles = Array.isArray(result.identity.user?.roles) ? result.identity.user.roles : []
  if (!result.identity.session) {
    result.identity.adminStatus = 'SKIPPED_ANONYMOUS_SESSION'
    result.identity.adminMessage = 'Admin test dilewati karena request tidak memiliki sesi Identity. Login sebagai user ber-role admin untuk menguji admin.listUsers().'
  } else if (!roles.includes('admin')) {
    result.identity.adminStatus = 'SKIPPED_NON_ADMIN_SESSION'
    result.identity.adminMessage = 'Admin test dilewati karena sesi saat ini bukan role admin.'
  } else {
    try {
      const users = await listIdentityUsers(context)
      result.identity.userCount = users.length
      result.identity.adminStatus = 'OK'
      console.log(`[AUTH:diagnostic] ${requestId} admin.listUsers`, { count: users.length })
    } catch (error) {
      result.identity.adminStatus = 'ERROR'
      result.identity.adminError = error instanceof Error ? error.message : String(error)
      console.error(`[AUTH:diagnostic] ${requestId} admin.listUsers error`, error)
    }
  }

  console.log(`[AUTH:diagnostic] ${requestId} result`, JSON.stringify(result))
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
}

export const config: Config = { method: 'GET' }
