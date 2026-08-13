import { getUser, updateUser, verifyRequestOrigin } from '@netlify/identity'

type ResetBody = {
  password?: unknown
  action?: unknown
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  })
}

/**
 * Compatibility endpoint for older clients.
 *
 * New SIDIKBank clients update passwords directly through the authenticated
 * @netlify/identity browser session (updateUser({ password })). This endpoint
 * remains available for legacy callers and deliberately uses the current
 * Identity user rather than admin.updateUser().
 */
export default async function handler(request: Request) {
  if (request.method !== 'POST') {
    return json({ success: false, error: 'Method Not Allowed' }, 405)
  }

  try {
    verifyRequestOrigin(request)

    const currentUser = await getUser()
    if (!currentUser?.id) {
      return json({
        success: false,
        code: 'IDENTITY_SESSION_REQUIRED',
        error: 'Sesi Netlify Identity tidak ditemukan. Silakan login kembali atau buka kembali tautan reset password terbaru dari email.',
      }, 401)
    }

    const body = (await request.json().catch(() => ({}))) as ResetBody
    const password = typeof body.password === 'string' ? body.password : ''
    const action = body.action === 'PASSWORD_CHANGE' ? 'PASSWORD_CHANGE' : 'PASSWORD_RESET'

    if (password.length < 8) {
      return json({ success: false, error: 'Password baru minimal 8 karakter.' }, 422)
    }

    // Current-user update, NOT admin.updateUser(). This is the correct
    // operation for both a normal authenticated session and a recovery
    // session created by handleAuthCallback().
    const updatedUser = await updateUser({ password })

    return json({
      success: true,
      action,
      user: {
        id: String(updatedUser?.id || currentUser.id),
        email: String(updatedUser?.email || currentUser.email || ''),
      },
    })
  } catch (error) {
    console.error('[Netlify Identity] password update failed:', error)
    const message = error instanceof Error ? error.message : String(error)

    if (/origin/i.test(message) && /forbid|invalid|mismatch/i.test(message)) {
      return json({ success: false, error: 'Permintaan tidak berasal dari situs SIDIKBank.' }, 403)
    }
    if (/password/i.test(message)) {
      return json({ success: false, error: message }, 422)
    }

    return json({
      success: false,
      error: message || 'Netlify Identity gagal memperbarui password.',
    }, 500)
  }
}
