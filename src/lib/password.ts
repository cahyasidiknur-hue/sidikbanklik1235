import { getUser, updateUser } from '@netlify/identity'

export type PasswordAction = 'PASSWORD_RESET' | 'PASSWORD_CHANGE'

type ResetResponse = {
  success: boolean
  user?: { id: string; email: string }
  error?: string
}

/**
 * Update the password directly through the authenticated Netlify Identity
 * browser session.
 *
 * This is intentionally NOT routed through our Netlify Function. For a
 * password-recovery link, handleAuthCallback() creates a short-lived
 * recovery-authenticated Identity session in the browser, and Netlify's
 * supported flow is updateUser({ password }). Routing the recovery password
 * through a custom Function can fail because the recovery session/token is
 * not guaranteed to be available to that Function in the same way it is to
 * the Identity client.
 *
 * The password is sent only to Netlify Identity over HTTPS. It is never
 * written to Google Sheets, Neon, application logs, URLs, or user metadata.
 */
export async function changePasswordViaNetlify(
  password: string,
  action: PasswordAction,
): Promise<ResetResponse> {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('Password baru minimal 8 karakter.')
  }

  const currentUser = await getUser()
  if (!currentUser) {
    throw new Error(
      action === 'PASSWORD_RESET'
        ? 'Sesi recovery Netlify Identity tidak tersedia. Silakan buka kembali tautan reset password terbaru dari email.'
        : 'Sesi Netlify Identity tidak tersedia. Silakan login kembali.',
    )
  }

  try {
    const updatedUser = await updateUser({ password })
    return {
      success: true,
      user: {
        id: String(updatedUser?.id || currentUser.id),
        email: String(updatedUser?.email || currentUser.email || ''),
      },
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(message || 'Netlify Identity gagal memperbarui password.')
  }
}

/**
 * Kept for callers that need to check the browser session.
 */
export async function getCurrentIdentityUser() {
  return getUser()
}
