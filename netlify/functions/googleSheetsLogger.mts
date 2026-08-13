type NetlifyEvent = {
  httpMethod?: string
  body?: string | null
  headers?: Record<string, string | undefined>
}

function getGoogleScriptUrl(): string {
  // IMPORTANT: URL is read ONLY from Netlify environment variables.
  // Never put the Apps Script URL in source code, netlify.toml, or the client bundle.
  const raw = process.env.GOOGLE_SCRIPT_URL || ''
  return raw.trim().replace(/^['"]|['"]$/g, '').replace(/^GOOGLE_SCRIPT_URL\s*=\s*/i, '').trim()
}

function validGoogleScriptUrl(value: string): boolean {
  return /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec(?:\?.*)?$/.test(value)
}

export const handler = async (event: NetlifyEvent) => {
  if (event.httpMethod === 'GET') {
    const configured = Boolean(getGoogleScriptUrl())
    return {
      statusCode: configured ? 200 : 503,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        success: configured,
        service: 'Google Sheets Logger',
        configured,
        message: configured
          ? 'GOOGLE_SCRIPT_URL tersedia di environment Netlify.'
          : 'GOOGLE_SCRIPT_URL belum dikonfigurasi di environment Netlify.',
      }),
    }
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ success: false, error: 'Method Not Allowed' }),
    }
  }

  try {
    const googleScriptUrl = getGoogleScriptUrl()

    if (!googleScriptUrl) {
      console.warn(
        'Google Sheets logger dilewati: GOOGLE_SCRIPT_URL belum dikonfigurasi di Netlify. ' +
        'Buka Site configuration > Environment variables, tambahkan GOOGLE_SCRIPT_URL, ' +
        'isi URL Web App Google Apps Script yang berakhiran /exec, lalu deploy ulang.'
      )
      return {
        statusCode: 503,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          success: false,
          skipped: true,
          error: 'GOOGLE_SCRIPT_URL belum dikonfigurasi di Netlify.',
        }),
      }
    }

    if (!validGoogleScriptUrl(googleScriptUrl)) {
      console.error('GOOGLE_SCRIPT_URL tidak valid. Harus berupa https://script.google.com/macros/s/.../exec')
      return {
        statusCode: 500,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          success: false,
          error: 'GOOGLE_SCRIPT_URL tidak valid. Gunakan URL Web App Google Apps Script yang berakhiran /exec.',
        }),
      }
    }

    console.log('GOOGLE_SCRIPT_URL source: environment variable')

    const incoming = JSON.parse(event.body || '{}')
    const rawEvent = String(incoming.event || incoming.type || 'MUTASI').trim().toUpperCase()
    const allowedEvents = new Set(['LOGIN', 'TRANSFER', 'QRIS', 'MUTASI', 'SALDO', 'REGISTRASI', 'PASSWORD', 'PIN', 'PROFILE'])
    const eventType =
      rawEvent === 'DEPOSIT' || rawEvent === 'WITHDRAW'
        ? 'MUTASI'
        : allowedEvents.has(rawEvent)
          ? rawEvent
          : 'MUTASI'

    const forwardedFor = event.headers?.['x-forwarded-for'] || event.headers?.['X-Forwarded-For'] || ''
    const netlifyClientIp = event.headers?.['x-nf-client-connection-ip'] || event.headers?.['X-Nf-Client-Connection-Ip'] || ''
    const clientIp = String(netlifyClientIp).trim() || String(forwardedFor).split(',')[0].trim() || event.headers?.['client-ip'] || event.headers?.['Client-IP'] || 'unknown'
    const userAgent = event.headers?.['user-agent'] || event.headers?.['User-Agent'] || ''

    const data = {
      ...incoming,
      // Apps Script v8.9.3 accepts PASSWORD as the canonical event while
      // preserving the original action (e.g. PASSWORD_RESET_REQUEST).
      event: eventType,
      type: eventType,
      ...(eventType === 'LOGIN' || eventType === 'PASSWORD' || eventType === 'PIN' || eventType === 'PROFILE'
        ? { ipAddress: clientIp, userAgent: incoming.userAgent || userAgent }
        : {}),
    }

    console.log('Forwarding payload:', JSON.stringify(data))

    const response = await fetch(googleScriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })

    const responseText = await response.text()
    console.log('Google Apps Script status:', response.status)
    console.log('Google Apps Script response:', responseText)

    let googleResult: Record<string, unknown> = {}
    try { googleResult = JSON.parse(responseText) } catch { googleResult = { raw: responseText } }

    const googleSuccess = response.ok && googleResult.success !== false
    return {
      statusCode: googleSuccess ? 200 : 502,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        success: googleSuccess,
        googleStatus: response.status,
        googleResponse: googleResult,
      }),
    }
  } catch (error) {
    console.error('Google Sheets Logger error:', error)
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ success: false, error: String(error) }),
    }
  }
}
