import { createFileRoute, redirect } from '@tanstack/react-router'
import { getServerUser } from '../lib/auth'
import { updateUser } from '@netlify/identity'
import { getOrCreateAccount, updateProfile } from '../lib/account'
import { BankingLayout } from '../components/BankingLayout'
import { useEffect, useState } from 'react'
import { useIdentity } from '../lib/identity-context'
import { changePasswordViaNetlify } from '../lib/password'
import { sendProfileSettingsToGoogleSheet } from '../lib/googleSheets'
import {
  User,
  Mail,
  Phone,
  CreditCard,
  CheckCircle,
  AlertCircle,
  Languages,
  Shield,
  Edit3,
} from 'lucide-react'
import { saveTransactionPin, validateTransactionPin } from '../lib/transaction-pin-client'
import { getTransactionPinStatus, syncTransactionPinHash } from '../lib/transaction-pin-account'

export const Route = createFileRoute('/profile')({
  beforeLoad: async () => {
    const user = await getServerUser()
    if (!user) throw redirect({ to: '/' })
    return { user }
  },
  loader: async () => {
    const account = await getOrCreateAccount()
    return { account }
  },
  component: ProfilePage,
})

function formatRupiah(n: number) {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(n)
}

function formatDate(d: string | Date | null) {
  if (!d) return '-'
  return new Date(d as string).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })
}

export default function ProfilePage() {
  const { account } = Route.useLoaderData()
  const { user } = Route.useRouteContext()
  const { user: identityUser } = useIdentity()

  const [editing, setEditing] = useState(false)
  const [fullName, setFullName] = useState(account?.fullName || '')
  const [phone, setPhone] = useState(account?.phone || '')
  const [username, setUsername] = useState(() => String((identityUser as any)?.user_metadata?.username || ''))
  const [language, setLanguage] = useState<'id' | 'en'>(() => {
    try { return localStorage.getItem('sidikbank_language') === 'en' ? 'en' : 'id' } catch { return 'id' }
  })
  const [displayMode, setDisplayMode] = useState<'auto' | 'desktop' | 'mobile'>(() => {
    try {
      const value = localStorage.getItem('sidikbank_display_mode')
      return value === 'desktop' || value === 'mobile' ? value : 'auto'
    } catch { return 'auto' }
  })
  const [cardNumber, setCardNumber] = useState(() => {
    const metadata = (identityUser as any)?.user_metadata || {}
    return String(metadata.card_number || '')
  })
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState('')
  const [error, setError] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordLoading, setPasswordLoading] = useState(false)
  const [passwordMessage, setPasswordMessage] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [pinConfigured, setPinConfigured] = useState(() => Boolean((identityUser as any)?.user_metadata?.transaction_pin_hash))
  const [pin, setPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [pinLoading, setPinLoading] = useState(false)
  const [pinMessage, setPinMessage] = useState('')
  const [pinError, setPinError] = useState('')

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        // Migrate a PIN created by older builds using only its existing hash.
        const metadata = (identityUser as any)?.userMetadata || (identityUser as any)?.user_metadata || {}
        if (metadata.transaction_pin_hash) {
          await syncTransactionPinHash({ data: { hash: String(metadata.transaction_pin_hash) } })
        }
        const status = await getTransactionPinStatus()
        if (active) setPinConfigured(Boolean(status.configured))
      } catch (error) {
        console.warn('[PIN] status synchronization skipped:', error)
      }
    })()
    return () => { active = false }
  }, [identityUser?.id])

  const handleSave = async () => {
    setLoading(true)
    setError('')
    setSuccess('')
    try {
      const normalizedUsername = username.trim().toLowerCase()
      const normalizedPhone = phone.replace(/\D/g, '')
      const normalizedCard = cardNumber.replace(/\D/g, '')
      if (!/^[a-z0-9._-]{3,30}$/.test(normalizedUsername)) throw new Error('Username harus 3-30 karakter.')
      if (normalizedPhone.length < 10 || normalizedPhone.length > 15) throw new Error('Nomor telepon harus 10-15 digit.')
      if (normalizedCard && normalizedCard.length !== 16) throw new Error('Nomor kartu harus 16 digit.')
      await updateProfile({ data: { fullName, phone: normalizedPhone } })

      if (identityUser) {
        // @netlify/identity returns a plain User object; it does not expose
        // user.update(). Use the official updateUser() API instead.
        const currentMetadata =
          (identityUser as any).userMetadata ||
          (identityUser as any).user_metadata ||
          {}

        await updateUser({
          data: {
            ...currentMetadata,
            full_name: fullName.trim(),
            card_number: normalizedCard,
            username: normalizedUsername,
            phone: normalizedPhone,
            language,
            display_mode: displayMode,
          },
        } as any)
      }

      try {
        localStorage.setItem('sidikbank_language', language)
        localStorage.setItem('sidikbank_display_mode', displayMode)
        window.dispatchEvent(new Event('sidikbank-display-mode-change'))
      } catch {}

      const maskedCard = cardNumber
        ? `${cardNumber.replace(/\s+/g, '').slice(0, 4)} **** **** ${cardNumber.replace(/\s+/g, '').slice(-4)}`
        : ''

      const logResult = await sendProfileSettingsToGoogleSheet({
        reference: `PROFILE-${Date.now()}`,
        userId: identityUser?.id,
        email: identityUser?.email || account?.email || '',
        fullName,
        username: normalizedUsername,
        phone: normalizedPhone,
        language,
        cardNumber: maskedCard,
        displayMode,
        accountNumber: account?.accountNumber || '',
        status: 'SUCCESS',
      })
      if (!logResult.success) console.warn('[Profile] Google Sheets logging failed:', logResult.error)

      setSuccess('Profil, bahasa, dan nomor kartu berhasil diperbarui!')
      setEditing(false)
    } catch (err: any) {
      setError(err.message || 'Gagal memperbarui profil')
    } finally {
      setLoading(false)
    }
  }

  const initials = (fullName || 'U')[0].toUpperCase()
  const accountLevel = (account?.balance ?? 0) >= 10000000 ? 'Gold' : (account?.balance ?? 0) >= 1000000 ? 'Silver' : 'Basic'
  const levelColor = accountLevel === 'Gold' ? '#FFD700' : accountLevel === 'Silver' ? '#94a3b8' : '#00BFA5'

  return (
    <BankingLayout>
      <div className="sidik-page" style={{ padding: '32px 40px', maxWidth: 720 }}>
        <div style={{ marginBottom: 32 }}>
          <h1 style={{ fontSize: '1.8rem', fontWeight: 700, color: '#e2e8f0', margin: 0 }}>Profil Saya</h1>
          <p style={{ color: '#64748b', marginTop: 6, fontSize: '0.9rem' }}>Kelola informasi akun dan preferensi Anda</p>
        </div>

        {/* Profile header card */}
        <div style={{
          background: 'linear-gradient(135deg, #1565C0 0%, #0d2a5c 60%, #00897B 100%)',
          borderRadius: 20, padding: '36px',
          marginBottom: 24, display: 'flex', alignItems: 'center', gap: 24,
          position: 'relative', overflow: 'hidden',
        }} className="profile-header-responsive">
          <div style={{
            position: 'absolute', top: -60, right: -60, width: 200, height: 200,
            background: 'rgba(255,255,255,0.05)', borderRadius: '50%',
          }} />

          {/* Avatar */}
          <div style={{
            width: 88, height: 88, flexShrink: 0,
            background: 'linear-gradient(135deg, rgba(255,255,255,0.25), rgba(255,255,255,0.1))',
            borderRadius: '50%',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '2rem', fontWeight: 800, color: 'white',
            border: '3px solid rgba(255,255,255,0.3)',
          }}>
            {initials}
          </div>

          <div style={{ position: 'relative' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
              <h2 style={{ fontSize: '1.4rem', fontWeight: 700, color: 'white', margin: 0 }}>{account?.fullName || 'Pengguna'}</h2>
              <span style={{ background: `${levelColor}22`, border: `1px solid ${levelColor}44`, color: levelColor, borderRadius: 999, padding: '2px 10px', fontSize: '0.75rem', fontWeight: 700 }}>
                {accountLevel}
              </span>
            </div>
            <div style={{ color: 'rgba(255,255,255,0.6)', fontSize: '0.9rem', marginBottom: 4 }}>{account?.email}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ color: 'rgba(255,255,255,0.4)', fontSize: '0.8rem' }}>No. Rekening:</span>
              <span style={{ color: 'white', fontFamily: 'monospace', fontSize: '0.85rem', letterSpacing: '1px' }}>{account?.accountNumber}</span>
            </div>
          </div>
        </div>

        {/* Info cards */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 24 }} className="sidik-grid-2">
          <div className="stat-card">
            <div style={{ fontSize: '0.8rem', color: '#64748b', marginBottom: 6 }}>Saldo</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 700, color: '#00BFA5' }}>{formatRupiah(account?.balance ?? 0)}</div>
          </div>
          <div className="stat-card">
            <div style={{ fontSize: '0.8rem', color: '#64748b', marginBottom: 6 }}>Bergabung Sejak</div>
            <div style={{ fontSize: '1rem', fontWeight: 600, color: '#e2e8f0' }}>{formatDate(account?.createdAt ?? null)}</div>
          </div>
        </div>

        {/* Edit form */}
        <div className="glass-card" style={{ padding: 28 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: '#e2e8f0' }}>
              <User size={16} style={{ display: 'inline', marginRight: 8 }} />
              Informasi Pribadi
            </h3>
            {!editing && (
              <button onClick={() => setEditing(true)} style={{
                display: 'flex', alignItems: 'center', gap: 6,
                background: 'rgba(0, 191, 165, 0.1)', border: '1px solid rgba(0, 191, 165, 0.3)',
                borderRadius: 8, padding: '6px 14px', cursor: 'pointer', color: '#00BFA5', fontSize: '0.82rem', fontFamily: 'inherit',
              }}>
                <Edit3 size={14} /> Edit
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <label style={{ fontSize: '0.82rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                <User size={13} /> Nama Lengkap
              </label>
              {editing ? (
                <input type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} />
              ) : (
                <div style={{ padding: '12px 16px', background: 'rgba(10, 22, 40, 0.4)', borderRadius: 10, color: '#e2e8f0', fontSize: '0.95rem' }}>{account?.fullName || '-'}</div>
              )}
            </div>

            <div>
              <label style={{ fontSize: '0.82rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                <User size={13} /> Username
              </label>
              {editing ? (
                <input type="text" value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} minLength={3} maxLength={30} pattern="[a-z0-9._-]{3,30}" />
              ) : (
                <div style={{ padding: '12px 16px', background: 'rgba(10, 22, 40, 0.4)', borderRadius: 10, color: '#e2e8f0', fontSize: '0.95rem' }}>{username || '-'}</div>
              )}
            </div>

            <div>
              <label style={{ fontSize: '0.82rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                <Mail size={13} /> Email
              </label>
              <div style={{ padding: '12px 16px', background: 'rgba(10, 22, 40, 0.4)', borderRadius: 10, color: '#64748b', fontSize: '0.95rem' }}>
                {account?.email} <span style={{ fontSize: '0.75rem', color: '#4a6080' }}>(tidak dapat diubah)</span>
              </div>
            </div>

            <div>
              <label style={{ fontSize: '0.82rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                <Phone size={13} /> Nomor Telepon
              </label>
              {editing ? (
                <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="08xxxxxxxxxx" />
              ) : (
                <div style={{ padding: '12px 16px', background: 'rgba(10, 22, 40, 0.4)', borderRadius: 10, color: '#e2e8f0', fontSize: '0.95rem' }}>{account?.phone || '-'}</div>
              )}
            </div>

            <div>
              <label style={{ fontSize: '0.82rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                <Languages size={13} /> Bahasa
              </label>
              {editing ? (
                <select value={language} onChange={(e) => setLanguage(e.target.value === 'en' ? 'en' : 'id')}>
                  <option value="id">Bahasa Indonesia</option>
                  <option value="en">English</option>
                </select>
              ) : (
                <div style={{ padding: '12px 16px', background: 'rgba(10, 22, 40, 0.4)', borderRadius: 10, color: '#e2e8f0', fontSize: '0.95rem' }}>{language === 'en' ? 'English' : 'Bahasa Indonesia'}</div>
              )}
            </div>

            <div>
              <label style={{ fontSize: '0.82rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                <Shield size={13} /> Tampilan Web
              </label>
              {editing ? (
                <select value={displayMode} onChange={(e) => setDisplayMode(e.target.value === 'desktop' ? 'desktop' : e.target.value === 'mobile' ? 'mobile' : 'auto')}>
                  <option value="auto">Otomatis — mengikuti ukuran layar</option>
                  <option value="desktop">Desktop — sidebar & layout lebar</option>
                  <option value="mobile">Mobile — layout ringkas & satu kolom</option>
                </select>
              ) : (
                <div style={{ padding: '12px 16px', background: 'rgba(10, 22, 40, 0.4)', borderRadius: 10, color: '#e2e8f0', fontSize: '0.95rem' }}>{displayMode === 'desktop' ? 'Desktop' : displayMode === 'mobile' ? 'Mobile' : 'Otomatis'}</div>
              )}
            </div>

            <div>
              <label style={{ fontSize: '0.82rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                <CreditCard size={13} /> Nomor Kartu
              </label>
              {editing ? (
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="cc-number"
                  maxLength={16}
                  value={cardNumber}
                  onChange={(e) => setCardNumber(e.target.value.replace(/\D/g, '').slice(0, 16))}
                  placeholder="16 digit nomor kartu"
                />
              ) : (
                <div style={{ padding: '12px 16px', background: 'rgba(10, 22, 40, 0.4)', borderRadius: 10, color: '#e2e8f0', fontFamily: 'monospace', fontSize: '0.95rem', letterSpacing: '1px' }}>
                  {cardNumber ? `${cardNumber.replace(/\s+/g, '').slice(0, 4)} **** **** ${cardNumber.replace(/\s+/g, '').slice(-4)}` : '-'}
                </div>
              )}
            </div>

            <div>
              <label style={{ fontSize: '0.82rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                <CreditCard size={13} /> Nomor Rekening
              </label>
              <div style={{ padding: '12px 16px', background: 'rgba(10, 22, 40, 0.4)', borderRadius: 10, color: '#e2e8f0', fontFamily: 'monospace', fontSize: '1rem', letterSpacing: '1px' }}>{account?.accountNumber}</div>
            </div>
          </div>

          {success && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', background: 'rgba(0, 191, 165, 0.1)', border: '1px solid rgba(0, 191, 165, 0.3)', borderRadius: 8, color: '#00BFA5', fontSize: '0.85rem', marginTop: 20 }}>
              <CheckCircle size={15} />
              {success}
            </div>
          )}
          {error && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', background: 'rgba(239, 83, 80, 0.1)', border: '1px solid rgba(239, 83, 80, 0.3)', borderRadius: 8, color: '#EF5350', fontSize: '0.85rem', marginTop: 20 }}>
              <AlertCircle size={15} />
              {error}
            </div>
          )}

          {editing && (
            <div style={{ display: 'flex', gap: 12, marginTop: 20 }}>
              <button className="btn-secondary" onClick={() => { setEditing(false); setFullName(account?.fullName || ''); setPhone(account?.phone || ''); setUsername(String((identityUser as any)?.user_metadata?.username || '')); setCardNumber(String((identityUser as any)?.user_metadata?.card_number || '')); setLanguage((localStorage.getItem('sidikbank_language') === 'en' ? 'en' : 'id')); setDisplayMode((localStorage.getItem('sidikbank_display_mode') === 'desktop' || localStorage.getItem('sidikbank_display_mode') === 'mobile') ? (localStorage.getItem('sidikbank_display_mode') as 'desktop' | 'mobile') : 'auto') }}>Batal</button>
              <button className="btn-primary" onClick={handleSave} disabled={loading}>{loading ? 'Menyimpan...' : 'Simpan Perubahan'}</button>
            </div>
          )}
        </div>

        {/* Change password — handled by Netlify Identity */}
        <div className="glass-card" style={{ padding: 28, marginTop: 16 }}>
          <h3 style={{ margin: '0 0 8px', fontSize: '1rem', fontWeight: 600, color: '#e2e8f0' }}>
            <Shield size={16} style={{ display: 'inline', marginRight: 8 }} />
            Ubah Password
          </h3>
          <p style={{ margin: '0 0 18px', color: '#64748b', fontSize: '.82rem', lineHeight: 1.6 }}>
            Password diubah langsung di Netlify Identity. Password tidak pernah dikirim ke Neon maupun Google Sheets.
          </p>
          <form onSubmit={async (e) => {
            e.preventDefault()
            setPasswordError('')
            setPasswordMessage('')
            if (!identityUser) {
              setPasswordError('Sesi login tidak ditemukan.')
              return
            }
            if (newPassword.length < 8) {
              setPasswordError('Password baru minimal 8 karakter.')
              return
            }
            if (newPassword !== confirmPassword) {
              setPasswordError('Konfirmasi password tidak sama.')
              return
            }
            setPasswordLoading(true)
            try {
              await changePasswordViaNetlify(newPassword, 'PASSWORD_CHANGE')
              setNewPassword('')
              setConfirmPassword('')
              setPasswordMessage('Password berhasil diubah.')
            } catch (passwordChangeError) {
              setPasswordError(passwordChangeError instanceof Error ? passwordChangeError.message : 'Gagal mengubah password.')
            } finally {
              setPasswordLoading(false)
            }
          }} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Password baru (min. 8 karakter)" minLength={8} required autoComplete="new-password" />
            <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Konfirmasi password baru" minLength={8} required autoComplete="new-password" />
            {passwordError && <div style={{ color: '#EF5350', fontSize: '.82rem' }}>{passwordError}</div>}
            {passwordMessage && <div style={{ color: '#32ffd3', fontSize: '.82rem' }}>{passwordMessage}</div>}
            <button className="btn-primary" type="submit" disabled={passwordLoading}>{passwordLoading ? 'Menyimpan...' : 'Ubah Password'}</button>
          </form>
        </div>

        {/* Transaction PIN — stored in Netlify Identity user metadata */}
        <div className="glass-card" style={{ padding: 28, marginTop: 16 }}>
          <h3 style={{ margin: '0 0 8px', fontSize: '1rem', fontWeight: 600, color: '#e2e8f0' }}>
            <Shield size={16} style={{ display: 'inline', marginRight: 8 }} />
            PIN Transaksi
          </h3>
          <p style={{ margin: '0 0 18px', color: '#64748b', fontSize: '.82rem', lineHeight: 1.6 }}>
            Setiap transfer dan pembayaran QRIS wajib memasukkan PIN 6 digit. PIN di-hash di perangkat lalu disimpan di Netlify Identity; PIN asli tidak disimpan di Neon atau Google Sheets.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px', marginBottom: 14, background: 'rgba(10,22,40,.5)', borderRadius: 9 }}>
            <span style={{ color: '#94a3b8', fontSize: '.85rem' }}>Status PIN</span>
            <span className={`badge badge-${pinConfigured ? 'success' : 'pending'}`}>{pinConfigured ? 'Sudah dibuat' : 'Belum dibuat'}</span>
          </div>
          <form onSubmit={async (e) => {
            e.preventDefault()
            setPinError(''); setPinMessage('')
            const pinValidationError = validateTransactionPin(pin)
            if (pinValidationError) { setPinError(pinValidationError); return }
            if (pin !== confirmPin) { setPinError('Konfirmasi PIN tidak sama.'); return }
            setPinLoading(true)
            try {
              const result = await saveTransactionPin(pin, pinConfigured ? 'RESET' : 'SET')
              setPinConfigured(Boolean(result.configured))
              setPin(''); setConfirmPin('')
              setPinMessage(pinConfigured ? 'PIN transaksi berhasil di-reset.' : 'PIN transaksi berhasil dibuat.')
              try {
                await fetch('/.netlify/functions/googleSheetsLogger', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event: 'PIN', type: 'PIN', reference: `PIN-${Date.now()}`, action: pinConfigured ? 'PIN_RESET' : 'PIN_SET', status: 'SUCCESS', userId: identityUser?.id || '', email: identityUser?.email || account?.email || '', accountNumber: account?.accountNumber || '', displayMode, language, message: 'PIN transaksi diperbarui di Netlify. PIN asli tidak dikirim.' }) })
              } catch (logError) { console.warn('[PIN] Google Sheets logging failed', logError) }
            } catch (pinChangeError) {
              setPinError(pinChangeError instanceof Error ? pinChangeError.message : 'Gagal menyimpan PIN transaksi.')
            } finally { setPinLoading(false) }
          }} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <input type="password" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="PIN baru 6 digit" autoComplete="new-password" required />
            <input type="password" inputMode="numeric" maxLength={6} value={confirmPin} onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="Konfirmasi PIN 6 digit" autoComplete="new-password" required />
            {pinError && <div style={{ color: '#EF5350', fontSize: '.82rem' }}>{pinError}</div>}
            {pinMessage && <div style={{ color: '#32ffd3', fontSize: '.82rem' }}>{pinMessage}</div>}
            <button className="btn-primary" type="submit" disabled={pinLoading || pin.length !== 6 || confirmPin.length !== 6}>{pinLoading ? 'Menyimpan PIN...' : pinConfigured ? 'Reset PIN Transaksi' : 'Buat PIN Transaksi'}</button>
          </form>
        </div>

        {/* Security section */}
        <div className="glass-card" style={{ padding: 28, marginTop: 16 }}>
          <h3 style={{ margin: '0 0 20px', fontSize: '1rem', fontWeight: 600, color: '#e2e8f0' }}>
            <Shield size={16} style={{ display: 'inline', marginRight: 8 }} />
            Keamanan Akun
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {[
              { label: 'Autentikasi Email', status: 'Aktif', ok: true },
              { label: 'Deteksi Penipuan', status: 'Diaktifkan', ok: true },
              { label: 'Audit Log', status: 'Berjalan', ok: true },
              { label: 'Two-Factor Auth', status: 'Tidak Aktif', ok: false },
            ].map(({ label, status, ok }) => (
              <div key={label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ color: '#94a3b8', fontSize: '0.9rem' }}>{label}</span>
                <span className={`badge badge-${ok ? 'success' : 'pending'}`}>{status}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </BankingLayout>
  )
}
