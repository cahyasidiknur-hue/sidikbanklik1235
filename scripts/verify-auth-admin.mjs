const base = process.env.SIDIKBANK_URL || process.argv[2]
if (!base) {
  console.error('Usage: SIDIKBANK_URL=https://your-site.netlify.app node scripts/verify-auth-admin.mjs')
  process.exit(1)
}

const url = `${base.replace(/\/+$/, '')}/.netlify/functions/auth-diagnostic`
const response = await fetch(url, { headers: { Accept: 'application/json' } })
const data = await response.json().catch(() => ({}))

console.log(JSON.stringify({
  httpStatus: response.status,
  ok: data.ok,
  identity: data.identity ? {
    available: data.identity.available,
    session: data.identity.session,
    userCount: data.identity.userCount,
    adminError: data.identity.adminError,
  } : null,
  adminRuntime: data.adminRuntime,
  environment: data.environment ? {
    URL: data.environment.URL,
    SITE_ID: data.environment.SITE_ID,
  } : null,
}, null, 2))

if (response.status !== 200 || data.ok !== true) process.exit(2)
if (data.adminRuntime?.available !== true) process.exit(3)
if (data.identity?.adminError) process.exit(4)
