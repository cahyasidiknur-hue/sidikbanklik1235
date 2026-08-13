import { getUser, updateUser } from '@netlify/identity'
import { syncTransactionPinHash } from './transaction-pin-account'
import { normalizeTransactionPin, validateTransactionPin, TRANSACTION_PIN_LENGTH } from './transaction-pin-utils'

export { normalizeTransactionPin, validateTransactionPin, TRANSACTION_PIN_LENGTH }
const PBKDF2_ITERATIONS = 210_000
const HASH_BYTES = 32
const SALT_BYTES = 16

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/** Hash PIN locally before writing it to Identity metadata. */
export async function hashTransactionPin(pin: string): Promise<string> {
  const normalized = normalizeTransactionPin(pin)
  const validationError = validateTransactionPin(normalized)
  if (validationError) throw new Error(validationError)

  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(normalized),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    HASH_BYTES * 8,
  )
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToBase64(salt)}$${bytesToBase64(new Uint8Array(bits))}`
}

/** Save the PIN through the same authenticated Identity session used by the UI. */
export async function saveTransactionPin(pin: string, action: 'SET' | 'RESET') {
  const currentUser = await getUser()
  if (!currentUser) throw new Error('Sesi Netlify Identity tidak tersedia. Silakan login kembali.')

  const metadata = { ...((currentUser as any).userMetadata || (currentUser as any).user_metadata || {}) }
  metadata.transaction_pin_hash = await hashTransactionPin(pin)
  metadata.transaction_pin_updated_at = new Date().toISOString()

  const updatedUser = await updateUser({ data: metadata })
  // Keep the same hash in the application database as the transaction-verification source of truth.
  // Only the hash crosses the server boundary; the original PIN never does.
  await syncTransactionPinHash({ data: { hash: metadata.transaction_pin_hash } })
  return { action, user: updatedUser, configured: true }
}
