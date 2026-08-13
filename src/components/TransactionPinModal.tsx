import { useState } from 'react'
import { LockKeyhole, X, Eye, EyeOff } from 'lucide-react'
import { normalizeTransactionPin } from '../lib/transaction-pin-client'

export function TransactionPinModal({
  open,
  title = 'Konfirmasi Transaksi',
  onCancel,
  onConfirm,
  loading = false,
}: {
  open: boolean
  title?: string
  onCancel: () => void
  onConfirm: (pin: string) => void
  loading?: boolean
}) {
  const [pin, setPin] = useState('')
  const [show, setShow] = useState(false)
  if (!open) return null

  const submit = () => {
    const value = normalizeTransactionPin(pin)
    if (value.length !== 6) return
    onConfirm(value)
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, background: 'rgba(0,0,0,.72)', backdropFilter: 'blur(7px)' }}>
      <div className="glass-card sidik-pin-modal" role="dialog" aria-modal="true" aria-labelledby="transaction-pin-title" style={{ width: '100%', maxWidth: 390, padding: 26, position: 'relative' }}>
        <button type="button" onClick={onCancel} disabled={loading} aria-label="Tutup" style={{ position: 'absolute', right: 12, top: 12, background: 'transparent', border: 0, color: '#8bb2c8', cursor: 'pointer' }}><X size={20} /></button>
        <div style={{ width: 48, height: 48, borderRadius: 14, marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(50,255,211,.12)', border: '1px solid rgba(50,255,211,.3)' }}><LockKeyhole size={22} color="#32ffd3" /></div>
        <h3 id="transaction-pin-title" style={{ margin: '0 0 6px', color: '#e8fff9', fontSize: '1.1rem' }}>{title}</h3>
        <p style={{ margin: '0 0 18px', color: '#7d98aa', fontSize: '.82rem', lineHeight: 1.5 }}>Masukkan PIN transaksi 6 digit. PIN diverifikasi di server Netlify dan tidak dicatat ke Google Sheets.</p>
        <div style={{ position: 'relative' }}>
          <input
            autoFocus
            type={show ? 'text' : 'password'}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(normalizeTransactionPin(e.target.value))}
            onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
            placeholder="••••••"
            aria-label="PIN transaksi"
            style={{ textAlign: 'center', letterSpacing: '8px', paddingRight: 48, fontSize: '1.2rem' }}
          />
          <button type="button" onClick={() => setShow(v => !v)} aria-label={show ? 'Sembunyikan PIN' : 'Tampilkan PIN'} style={{ position: 'absolute', right: 10, top: 8, background: 'transparent', border: 0, color: '#6d8ca0', cursor: 'pointer', padding: 8 }}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={loading}>Batal</button>
          <button type="button" className="btn-primary" onClick={submit} disabled={loading || pin.length !== 6}>{loading ? 'Memproses...' : 'Konfirmasi'}</button>
        </div>
      </div>
    </div>
  )
}
