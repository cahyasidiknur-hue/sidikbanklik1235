import '@tanstack/react-start/server-only'
import { pbkdf2Sync, scryptSync, timingSafeEqual } from 'node:crypto'
import { normalizeTransactionPin, validateTransactionPin } from './transaction-pin-utils'

export { normalizeTransactionPin, validateTransactionPin }
export const TRANSACTION_PIN_LENGTH = 6

export function verifyTransactionPin(pin: string, stored: unknown): boolean {
  const expected = String(stored ?? '')
  const parts = expected.split('$')

  // Current format: PBKDF2-SHA-256, created in the browser and stored as a hash in
  // the authenticated account record (with Identity metadata kept as a mirror). No server secret is required.
  if (parts[0] === 'pbkdf2' && parts.length === 4) {
    try {
      const iterations = Number(parts[1])
      if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 1_000_000) return false
      const salt = Buffer.from(parts[2], 'base64')
      const target = Buffer.from(parts[3], 'base64')
      if (salt.length < 16 || target.length !== 32) return false
      const actual = pbkdf2Sync(pin, salt, iterations, target.length, 'sha256')
      return timingSafeEqual(actual, target)
    } catch {
      return false
    }
  }

  // Backward compatibility with PIN hashes created by older releases.
  if (parts.length === 3 && parts[0] === 'scrypt2') {
    try {
      const salt = Buffer.from(parts[1], 'base64')
      const target = Buffer.from(parts[2], 'base64')
      const actual = scryptSync(pin, salt, target.length || 32)
      return actual.length === target.length && timingSafeEqual(actual, target)
    } catch {
      return false
    }
  }

  if (parts.length === 3 && parts[0] === 'scrypt') {
    try {
      const pepper = String(process.env.TRANSACTION_PIN_PEPPER || '').trim()
      if (!pepper) return false
      const salt = Buffer.from(parts[1], 'base64')
      const target = Buffer.from(parts[2], 'base64')
      const actual = scryptSync(`${pepper}:${pin}`, salt, target.length || 32)
      return actual.length === target.length && timingSafeEqual(actual, target)
    } catch {
      return false
    }
  }

  return false
}

export function hasTransactionPin(user: any): boolean {
  return Boolean(user?.userMetadata?.transaction_pin_hash || user?.user_metadata?.transaction_pin_hash)
}

export function assertTransactionPin(pin: unknown, stored: unknown): void {
  const normalized = normalizeTransactionPin(pin)
  const validationError = validateTransactionPin(normalized)
  if (validationError) throw new Error(validationError)

  if (!stored) {
    throw new Error('PIN transaksi belum dibuat. Silakan buat PIN transaksi di Profil.')
  }
  if (!verifyTransactionPin(normalized, stored)) {
    throw new Error('PIN transaksi salah.')
  }
}
