/** Server-side Google Sheets bridge for authentication/audit events.
 * Never sends passwords, tokens, cookies, or secrets.
 */

type RequestLike = { headers: Headers }

function getGoogleScriptUrl(): string {
  return String(process.env.GOOGLE_SCRIPT_URL || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/^GOOGLE_SCRIPT_URL\s*=\s*/i, '')
    .trim()
}

function clientIp(req?: RequestLike): string {
  if (!req) return 'server'
  return (
    req.headers.get('x-nf-client-connection-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('client-ip') ||
    'unknown'
  )
}

export async function logAuthEvent(req: RequestLike | undefined, data: Record<string, unknown>) {
  const url = getGoogleScriptUrl()
  if (!url) {
    console.warn('[Google Sheets][AUTH] skipped: GOOGLE_SCRIPT_URL is not configured')
    return { success: false, skipped: true, error: 'GOOGLE_SCRIPT_URL not configured' }
  }

  if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec(?:\?.*)?$/.test(url)) {
    console.error('[Google Sheets][AUTH] invalid GOOGLE_SCRIPT_URL')
    return { success: false, error: 'Invalid GOOGLE_SCRIPT_URL' }
  }

  const safe = {
    ...data,
    source: 'SIDIKBank-v9.0',
    ipAddress: data.ipAddress || clientIp(req),
    userAgent: data.userAgent || req?.headers.get('user-agent') || '',
    createdAt: new Date().toISOString(),
  }

  // Explicitly strip secrets even if a caller accidentally supplies them.
  delete (safe as any).password
  delete (safe as any).newPassword
  delete (safe as any).oldPassword
  delete (safe as any).token
  delete (safe as any).accessToken
  delete (safe as any).refreshToken
  delete (safe as any).cookie

  try {
    console.log('[Google Sheets][AUTH] forwarding', JSON.stringify({ event: safe.event, reference: safe.reference, status: safe.status, userId: safe.userId }))
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(safe),
    })
    const text = await response.text()
    let result: any = {}
    try { result = JSON.parse(text) } catch { result = { raw: text } }
    const success = response.ok && result.success !== false
    if (!success) console.error('[Google Sheets][AUTH] rejected', response.status, result)
    else console.log('[Google Sheets][AUTH] stored', { event: safe.event, reference: safe.reference, status: safe.status })
    return { success, status: response.status, result }
  } catch (error) {
    console.error('[Google Sheets][AUTH] request failed', error)
    return { success: false, error: String(error) }
  }
}
