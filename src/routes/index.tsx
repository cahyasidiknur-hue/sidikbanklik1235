import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { getUser, login as identityLogin, hydrateSession, requestPasswordRecovery, AuthError } from '@netlify/identity'
import { useIdentity } from '../lib/identity-context'
import { useState, useEffect } from 'react'
import { Landmark, Eye, EyeOff, AlertCircle, CheckCircle } from 'lucide-react'
import { sendLoginToGoogleSheet, sendRegistrationToGoogleSheet, sendPasswordEventToGoogleSheet } from '../lib/googleSheets'

export const Route = createFileRoute('/')({
  component: LoginPage,
})

type Mode = 'login' | 'signup'


function LoginPage() {
  const { user, ready, isRecovery, authCallbackType } = useIdentity()
  const navigate = useNavigate()
  const [mode, setMode] = useState<Mode>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [phone, setPhone] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [recoveryLoading, setRecoveryLoading] = useState(false)
  const [language, setLanguage] = useState<'id' | 'en'>(() => {
    try {
      return localStorage.getItem('sidikbank_language') === 'en' ? 'en' : 'id'
    } catch {
      return 'id'
    }
  })

  useEffect(() => {
    if (!ready) return

    // A recovery callback authenticates the user temporarily so Netlify can
    // authorize the password change. Do NOT redirect recovery users to the
    // dashboard; send them to the normal reset-password screen instead.
    if (isRecovery) {
      navigate({ to: '/reset-password', replace: true })
      return
    }

    // Netlify confirmation callbacks now provide the confirmed user.
    // Redirect immediately so the user does not return to the signup form.
    if (authCallbackType === 'confirmation' && user) {
      navigate({ to: '/dashboard', replace: true })
      return
    }

    if (user) navigate({ to: '/dashboard' })
  }, [ready, user, isRecovery, navigate])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccess('')
    setLoading(true)

    const postAuth = async (path: string, payload: Record<string, unknown>) => {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      })
      const data = await response.json().catch(() => ({})) as any
      if (!response.ok || data.ok === false) {
        const err = new Error(data.error || `Authentication gagal (${response.status}).`)
        ;(err as any).status = response.status
        ;(err as any).code = data.code
        throw err
      }
      return data
    }

    try {
      if (mode === 'login') {
        const identifier = email.trim()
        if (!identifier || !password) throw new Error('Username/email/nomor HP dan password wajib diisi.')

        // Resolve username/phone to the Identity email, then perform the
        // actual password login in the browser. This is the canonical
        // Netlify Identity flow and guarantees that the browser owns the
        // nf_jwt/local session used by identityFetch() and Netlify Functions.
        // The password is never sent to our identifier resolver or database.
        const resolved = await postAuth('/.netlify/functions/resolve-login-identifier', {
          identifier,
        })
        const resolvedEmail = String(resolved?.email || '').trim().toLowerCase()
        if (!resolvedEmail) throw new Error('Email akun tidak ditemukan.')

        await identityLogin(resolvedEmail, password)
        await hydrateSession().catch(() => null)
        const currentUser = await getUser()
        if (!currentUser) {
          throw new Error('Login berhasil tetapi session browser belum terbentuk. Silakan coba lagi.')
        }

        let deviceId = 'unavailable'
        try {
          const storageKey = 'sidikbank_device_id'
          deviceId = localStorage.getItem(storageKey) || ''
          if (!deviceId) {
            deviceId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
              ? crypto.randomUUID()
              : `device-${Date.now()}-${Math.random().toString(36).slice(2)}`
            localStorage.setItem(storageKey, deviceId)
          }
        } catch {}

        const loginLog = await sendLoginToGoogleSheet({
          reference: `LOGIN-${Date.now()}`,
          status: 'SUCCESS',
          userId: currentUser.id,
          username: String((currentUser as any)?.userMetadata?.username || (currentUser as any)?.user_metadata?.username || identifier),
          deviceId,
          deviceName: navigator.platform || 'Unknown device',
          userAgent: navigator.userAgent,
          message: 'Login berhasil melalui Netlify Identity browser session.',
          language,
          cardNumber: '',
        })
        if (!loginLog.success) console.warn('[Login] Google Sheets logging failed:', loginLog.error)

        navigate({ to: '/dashboard', replace: true })
      } else {
        const normalizedUsername = username.trim().toLowerCase()
        const normalizedPhone = phone.replace(/\D/g, '')
        const normalizedEmail = email.trim().toLowerCase()
        const normalizedName = fullName.trim()

        if (!/^[a-z0-9._-]{3,30}$/.test(normalizedUsername)) {
          throw new Error('Username harus 3-30 karakter: huruf, angka, titik, garis bawah, atau strip.')
        }
        if (normalizedPhone.length < 10 || normalizedPhone.length > 15) {
          throw new Error('Nomor telepon harus 10-15 digit.')
        }
        if (!normalizedName) throw new Error('Nama lengkap wajib diisi.')
        if (password.length < 8) throw new Error('Password minimal 8 karakter.')

        const result = await postAuth('/.netlify/functions/register', {
          email: normalizedEmail,
          password,
          fullName: normalizedName,
          username: normalizedUsername,
          phone: normalizedPhone,
        })

        const registeredUser = await getUser().catch(() => null)
        const confirmed = Boolean(result?.user?.emailVerified || registeredUser?.confirmedAt)

        const sheetResult = await sendRegistrationToGoogleSheet({
          reference: `REG-${Date.now()}`,
          status: confirmed ? 'SUCCESS' : 'PENDING',
          userId: result?.user?.id || registeredUser?.id,
          email: normalizedEmail,
          fullName: normalizedName,
          username: normalizedUsername,
          phone: normalizedPhone,
          accountNumber: '',
          message: confirmed
            ? 'Akun berhasil dibuat dan terkonfirmasi.'
            : 'Akun berhasil dibuat. Menunggu konfirmasi email.',
        })
        if (!sheetResult.success) console.warn('[Registration] Google Sheets logging failed:', sheetResult.error)

        if (confirmed && registeredUser) {
          setSuccess('Pendaftaran berhasil. Rekening sedang dibuat otomatis...')
          navigate({ to: '/dashboard', replace: true })
        } else {
          setSuccess('Pendaftaran berhasil! Cek email Anda untuk konfirmasi akun. Setelah konfirmasi, Anda akan masuk ke Dashboard dan rekening dibuat otomatis.')
          setMode('login')
          setPassword('')
        }
      }
    } catch (err) {
      const status = Number((err as any)?.status || 0)
      const code = String((err as any)?.code || '')
      if (code === 'REGISTRATION_BLOCKED' || status === 403) {
        setError('Pendaftaran tidak diizinkan. Di Netlify buka Project configuration → Identity → Registration dan pilih Open.')
      } else if (code === 'IDENTIFIER_NOT_FOUND' || status === 404) {
        setError('Username atau nomor HP tidak ditemukan.')
      } else if (status === 401) {
        setError('Login gagal. Periksa password dan pastikan email sudah dikonfirmasi.')
      } else if (status === 422) {
        setError(err instanceof Error ? err.message : 'Data pendaftaran tidak valid.')
      } else if (err instanceof AuthError) {
        setError(err.message || 'Authentication gagal.')
      } else {
        setError(err instanceof Error ? err.message : 'Terjadi kesalahan. Coba lagi.')
      }
      console.error('[AUTH UI] request failed', err)
    } finally {
      setLoading(false)
    }
  }

  if (!ready) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#050914' }}>
      <div style={{ color: '#5d7e98' }}>Memuat...</div>
    </div>
  )

  return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(135deg, rgba(50,255,211,0.08), transparent 36%), linear-gradient(315deg, rgba(0,184,255,0.12), transparent 40%), #050914',
      display: 'flex',
      position: 'relative',
      overflow: 'hidden',
    }} className="sidik-login-page">
      {/* Background glow effects */}
      <div style={{
        position: 'absolute', top: '-20%', left: '-10%', width: 600, height: 600,
        background: 'radial-gradient(circle, rgba(0, 184, 255, 0.18) 0%, transparent 70%)',
        borderRadius: '50%', pointerEvents: 'none',
      }} />
      <div style={{
        position: 'absolute', bottom: '-20%', right: '-10%', width: 500, height: 500,
        background: 'radial-gradient(circle, rgba(50, 255, 211, 0.14) 0%, transparent 70%)',
        borderRadius: '50%', pointerEvents: 'none',
      }} />

      {/* Left panel — branding */}
      <div style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        padding: '60px',
        position: 'relative',
      }} className="sidik-login-left">
        {/* Logo */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 60 }}>
          <div style={{
            width: 48, height: 48,
            background: 'linear-gradient(135deg, #32ffd3, #00b8ff 62%, #7c5cff)',
            borderRadius: 14,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 0 28px rgba(50, 255, 211, 0.22)',
          }}>
            <Landmark size={26} color="#03101b" />
          </div>
          <div>
            <div style={{ fontFamily: 'Rajdhani, Manrope, sans-serif', fontSize: '1.68rem', fontWeight: 700, color: '#e8fff9' }}>
              SIDIK<span style={{ color: '#32ffd3' }}>Bank</span>
            </div>
            <div style={{ fontSize: '0.7rem', color: '#5d7e98', letterSpacing: '1px' }}>DIGITAL BANKING</div>
          </div>
        </div>

        <h1 style={{ fontFamily: 'Rajdhani, Manrope, sans-serif', fontSize: '3.1rem', fontWeight: 700, color: '#e8fff9', lineHeight: 1.05, marginBottom: 20 }}>
          Perbankan Digital<br />
          <span style={{ color: '#32ffd3', textShadow: '0 0 22px rgba(50,255,211,0.22)' }}>Generasi Baru</span>
        </h1>
        <p style={{ fontSize: '1.05rem', color: '#8bb2c8', lineHeight: 1.8, maxWidth: 420 }}>
          Kelola keuangan Anda dengan aman, cepat, dan mudah. Transfer, bayar QRIS, dan pantau transaksi kapan saja.
        </p>

        {/* Feature badges */}
        <div style={{ marginTop: 40, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {[
            { icon: '🔒', label: 'Keamanan berlapis dengan enkripsi end-to-end' },
            { icon: '⚡', label: 'Transfer real-time 24/7 tanpa antri' },
            { icon: '📊', label: 'Pantau semua transaksi dalam satu dashboard' },
          ].map(({ icon, label }) => (
            <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ fontSize: '1.2rem' }}>{icon}</span>
              <span style={{ color: '#8bb2c8', fontSize: '0.9rem' }}>{label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Right panel — form */}
      <div style={{
        width: 480,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '40px',
      }} className="sidik-login-right">
        <div style={{
          width: '100%',
          background: 'linear-gradient(145deg, rgba(10, 24, 45, 0.92), rgba(5, 13, 28, 0.9))',
          border: '1px solid rgba(50, 255, 211, 0.24)',
          borderRadius: 18,
          padding: '40px',
          backdropFilter: 'blur(20px)',
          boxShadow: '0 24px 80px rgba(0,0,0,0.42), 0 0 42px rgba(0,184,255,0.08)',
        }} className="sidik-login-card">
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
            <label style={{ color: '#8bb2c8', fontSize: '.78rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span>{language === 'id' ? 'Bahasa' : 'Language'}</span>
              <select
                className="sidik-language-select"
                value={language}
                onChange={(e) => {
                  const next = e.target.value === 'en' ? 'en' : 'id'
                  setLanguage(next)
                  try { localStorage.setItem('sidikbank_language', next) } catch {}
                }}
                style={{ width: 110, padding: '8px 10px', fontSize: '.8rem' }}
                aria-label={language === 'id' ? 'Bahasa' : 'Language'}
              >
                <option value="id">Indonesia</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>

          {/* Mode toggle */}
          <div style={{
            display: 'flex',
            background: 'rgba(3, 9, 21, 0.72)',
            borderRadius: 8,
            padding: 4,
            marginBottom: 32,
          }}>
            {(['login', 'signup'] as Mode[]).map((m) => (
              <button
                key={m}
                onClick={() => { setMode(m); setError(''); setSuccess('') }}
                style={{
                  flex: 1,
                  padding: '10px',
                  borderRadius: 8,
                  border: 'none',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '0.9rem',
                  transition: 'all 0.2s',
                  background: mode === m ? 'linear-gradient(135deg, #32ffd3, #00b8ff)' : 'transparent',
                  color: mode === m ? '#03101b' : '#8bb2c8',
                  fontFamily: 'inherit',
                }}
              >
                {m === 'login' ? (language === 'id' ? 'Masuk' : 'Login') : (language === 'id' ? 'Daftar' : 'Sign up')}
              </button>
            ))}
          </div>

          <h2 style={{ fontSize: '1.4rem', fontWeight: 700, color: '#e8fff9', marginBottom: 24, marginTop: 0 }}>
            {mode === 'login' ? (language === 'id' ? 'Selamat Datang' : 'Welcome back') : (language === 'id' ? 'Buat Akun Baru' : 'Create account')}
          </h2>

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {mode === 'signup' && (
              <>
                <div>
                  <label style={{ fontSize: '0.85rem', color: '#94a3b8', display: 'block', marginBottom: 6 }}>{language === 'id' ? 'Nama Lengkap' : 'Full name'}</label>
                  <input type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder={language === 'id' ? 'Masukkan nama lengkap Anda' : 'Enter your full name'} required />
                </div>
                <div>
                  <label style={{ fontSize: '0.85rem', color: '#94a3b8', display: 'block', marginBottom: 6 }}>Username</label>
                  <input type="text" value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} placeholder="3-30 karakter" required minLength={3} maxLength={30} pattern="[a-z0-9._-]{3,30}" autoComplete="username" />
                </div>
                <div>
                  <label style={{ fontSize: '0.85rem', color: '#94a3b8', display: 'block', marginBottom: 6 }}>{language === 'id' ? 'No. Telepon' : 'Phone number'}</label>
                  <input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 15))} placeholder="08xxxxxxxxxx" required minLength={10} maxLength={15} autoComplete="tel" />
                </div>
              </>
            )}
            <div>
              <label style={{ fontSize: '0.85rem', color: '#94a3b8', display: 'block', marginBottom: 6 }}>{mode === 'login' ? (language === 'id' ? 'Username / No. Telepon / Email' : 'Username / Phone / Email') : (language === 'id' ? 'Email' : 'Email')}</label>
              <input
                type={mode === 'login' ? 'text' : 'email'}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={mode === 'login' ? 'username, 08xxxxxxxxxx, atau email' : 'email@example.com'}
                required
                autoComplete={mode === 'login' ? 'username' : 'email'}
              />
            </div>
            <div>
              <label style={{ fontSize: '0.85rem', color: '#94a3b8', display: 'block', marginBottom: 6 }}>{language === 'id' ? 'Password' : 'Password'}</label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showPass ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={language === 'id' ? 'Minimal 8 karakter' : 'Minimum 8 characters'}
                  required
                  minLength={8}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  style={{ paddingRight: 48 }}
                />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#4a6080', display: 'flex', alignItems: 'center' }}
                >
                  {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            {mode === 'login' && (
              <button
                type="button"
                onClick={async () => {
                  setError('')
                  setSuccess('')
                  const recoveryEmail = email.trim().toLowerCase()
                  if (!recoveryEmail) {
                    setError('Masukkan email terlebih dahulu untuk reset password.')
                    return
                  }
                  setRecoveryLoading(true)
                  try {
                    await requestPasswordRecovery(recoveryEmail)
                    const logResult = await sendPasswordEventToGoogleSheet({
                      reference: `PWD-REQ-${Date.now()}`,
                      action: 'PASSWORD_RESET_REQUEST',
                      status: 'REQUESTED',
                      email: recoveryEmail,
                      message: 'Email reset password dikirim melalui Netlify Identity.',
                    })
                    if (!logResult.success) console.warn('[Password] Google Sheets logging failed:', logResult.error)
                    setSuccess('Email reset password telah dikirim. Periksa inbox/spam Anda.')
                  } catch (recoveryError) {
                    const logResult = await sendPasswordEventToGoogleSheet({
                      reference: `PWD-REQ-${Date.now()}`,
                      action: 'PASSWORD_RESET_REQUEST',
                      status: 'FAILED',
                      email: recoveryEmail,
                      message: recoveryError instanceof Error ? recoveryError.message : 'Gagal mengirim email reset.',
                    })
                    if (!logResult.success) console.warn('[Password] Google Sheets logging failed:', logResult.error)
                    setError(recoveryError instanceof Error ? recoveryError.message : 'Gagal mengirim email reset password.')
                  } finally {
                    setRecoveryLoading(false)
                  }
                }}
                disabled={loading || recoveryLoading}
                style={{
                  alignSelf: 'flex-end',
                  marginTop: -8,
                  background: 'none',
                  border: 'none',
                  color: '#32ffd3',
                  cursor: recoveryLoading ? 'wait' : 'pointer',
                  fontFamily: 'inherit',
                  fontSize: '0.82rem',
                  padding: 0,
                }}
              >
                {recoveryLoading ? (language === 'id' ? 'Mengirim...' : 'Sending...') : (language === 'id' ? 'Lupa password? Reset melalui email' : 'Forgot password? Reset by email')}
              </button>
            )}

            {error && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', background: 'rgba(239, 83, 80, 0.1)', border: '1px solid rgba(239, 83, 80, 0.3)', borderRadius: 8, color: '#EF5350', fontSize: '0.85rem' }}>
                <AlertCircle size={15} />
                {error}
              </div>
            )}
            {success && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', background: 'rgba(50, 255, 211, 0.1)', border: '1px solid rgba(50, 255, 211, 0.3)', borderRadius: 8, color: '#32ffd3', fontSize: '0.85rem' }}>
                <CheckCircle size={15} />
                {success}
              </div>
            )}

            <button type="submit" className="btn-primary" disabled={loading} style={{ marginTop: 8 }}>
              {loading ? (language === 'id' ? 'Memproses...' : 'Processing...') : mode === 'login' ? (language === 'id' ? 'Masuk ke Akun' : 'Login') : (language === 'id' ? 'Buat Akun' : 'Create account')}
            </button>
          </form>

          <p style={{ textAlign: 'center', fontSize: '0.8rem', color: '#5d7e98', marginTop: 24, marginBottom: 0 }}>
            Dengan masuk, Anda menyetujui <span style={{ color: '#32ffd3' }}>Syarat & Ketentuan</span> SIDIKBank.
          </p>
        </div>
      </div>
    </div>
  )
}
