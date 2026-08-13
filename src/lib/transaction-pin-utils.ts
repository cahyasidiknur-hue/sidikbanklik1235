export const TRANSACTION_PIN_LENGTH = 6

export function normalizeTransactionPin(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '').slice(0, TRANSACTION_PIN_LENGTH)
}

export function validateTransactionPin(pin: unknown): string | null {
  const value = normalizeTransactionPin(pin)
  if (!/^\d{6}$/.test(value)) return 'PIN transaksi harus 6 digit.'
  if (/^(\d)\1{5}$/.test(value)) return 'PIN transaksi tidak boleh terdiri dari angka yang sama.'
  if (value === '123456' || value === '654321' || value === '000000') return 'PIN transaksi terlalu mudah ditebak.'
  return null
}
