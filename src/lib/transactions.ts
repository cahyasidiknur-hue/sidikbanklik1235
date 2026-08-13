import { createServerFn } from '@tanstack/react-start'
import { db } from '../../db/index.js'
import {
  bankAccounts,
  transactions,
  auditLogs,
  fraudAlerts,
} from '../../db/schema.js'
import { requireAuthMiddleware } from '../middleware/identity.js'
import { eq, desc, or } from 'drizzle-orm'
import { randomUUID } from 'crypto'
import { assertTransactionPin } from './transaction-pin.server'

const BANK_ACCOUNT_DIGITS: Record<string, number> = {
  BCA: 10,
  BRI: 15,
  BNI: 10,
  MANDIRI: 13,
  CIMB: 13,
  PERMATA: 10,
  BSI: 10,
  BTN: 16,
  OCBC: 12,
  DANAMON: 10,
  MUAMALAT: 10,
}

const BCA_VA_MAX_DIGITS = 23
const EWALLET_VA_CODES: Record<string, string> = {
  DANA: '3901',
  GOPAY: '70001',
  LINKAJA: '09110',
  OVO: '39358',
  SHOPEEPAY: '122',
}

function normalizeDigits(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '')
}

function validateExternalDestination(transferType: string, bankCode: string, destination: string): string {
  const digits = normalizeDigits(destination)
  if (transferType === 'virtual_account') {
    if (bankCode === 'BCA' && (digits.length < 1 || digits.length > BCA_VA_MAX_DIGITS || digits.length === 10)) {
      return 'Nomor BCA Virtual Account maksimal 23 digit dan tidak boleh tepat 10 digit.'
    }
    if (digits.length < 1 || digits.length > BCA_VA_MAX_DIGITS) return 'Nomor Virtual Account maksimal 23 digit.'
    return ''
  }
  if (transferType === 'ewallet') {
    if (digits.length < 8 || digits.length > 23) return 'Nomor VA e-wallet tidak valid.'
    return ''
  }
  const expected = BANK_ACCOUNT_DIGITS[bankCode]
  if (!expected) return 'Bank tujuan belum memiliki konfigurasi jumlah digit rekening.'
  if (digits.length !== expected) return `Nomor rekening ${bankCode} harus ${expected} digit.`
  return ''
}

function detectFraud(amount: number, balance: number): { flagged: boolean; reason: string; severity: 'low' | 'medium' | 'high' } | null {
  if (amount > balance * 0.9) {
    return { flagged: true, reason: 'Transfer melebihi 90% saldo tersedia', severity: 'high' }
  }
  if (amount > 10000000) {
    return { flagged: true, reason: 'Nominal transfer di atas batas normal (Rp 10 juta)', severity: 'medium' }
  }
  if (amount > 5000000) {
    return { flagged: true, reason: 'Nominal transfer cukup besar, dimonitor', severity: 'low' }
  }
  return null
}

export const doTransfer = createServerFn({ method: 'POST' })
  .middleware([requireAuthMiddleware])
  .handler(async ({ context, data }: {
    context: any
    data: {
      toAccountNumber: string
      amount: number
      description: string
      transferType: 'internal' | 'interbank' | 'virtual_account' | 'ewallet'
      bankCode: string
      method: 'bifast' | 'rtol'
      pin: string
    }
  }) => {
    const { user } = context

    const [fromAccount] = await db
      .select()
      .from(bankAccounts)
      .where(eq(bankAccounts.identityUserId, user.id))
      .limit(1)

    if (!fromAccount) throw new Error('Akun pengirim tidak ditemukan')

    // PIN is verified against the account's server-side hash before any balance mutation.
    assertTransactionPin(data.pin, fromAccount.pin)

    if (data.amount <= 0) throw new Error('Nominal harus lebih dari 0')

    let toAccount: typeof bankAccounts.$inferSelect | null = null
    if (data.transferType === 'internal') {
      const internalNumber = normalizeDigits(data.toAccountNumber)
      if (internalNumber.length !== 11) throw new Error('Nomor rekening SIDIKBank harus 11 digit.')
      const [found] = await db
        .select()
        .from(bankAccounts)
        .where(eq(bankAccounts.accountNumber, internalNumber))
        .limit(1)
      if (!found) throw new Error('Nomor rekening tujuan tidak ditemukan')
      if (fromAccount.id === found.id) throw new Error('Tidak dapat transfer ke rekening sendiri')
      toAccount = found
    } else {
      const destinationError = validateExternalDestination(data.transferType, data.bankCode, data.toAccountNumber)
      if (destinationError) throw new Error(destinationError)
    }

    if (data.amount > fromAccount.balance) throw new Error('Saldo tidak mencukupi')

    const fee = data.transferType === 'internal' ? 0 : data.transferType === 'ewallet' ? 1000 : data.method === 'bifast' ? 2500 : 6500
    const totalDeduction = data.amount + fee

    if (totalDeduction > fromAccount.balance) throw new Error('Saldo tidak mencukupi termasuk biaya transfer')

    const fraud = detectFraud(data.amount, fromAccount.balance)
    const refId = `TRX${Date.now()}`

    const [tx] = await db.insert(transactions).values({
      referenceId: refId,
      fromAccountId: fromAccount.id,
      toAccountId: toAccount?.id ?? null,
      type: 'transfer',
      status: fraud?.severity === 'high' ? 'flagged' : 'success',
      amount: data.amount,
      description: data.description,
      fee,
      transferType: data.transferType,
      bankCode: data.transferType === 'internal' ? '' : data.bankCode,
      method: data.transferType === 'internal' ? 'internal' : data.transferType === 'virtual_account' ? 'virtual_account' : data.transferType === 'ewallet' ? 'ewallet' : data.method,
    }).returning()

    if (tx.status === 'success') {
      await db.update(bankAccounts).set({ balance: fromAccount.balance - totalDeduction, updatedAt: new Date() }).where(eq(bankAccounts.id, fromAccount.id))
      if (toAccount) {
        await db.update(bankAccounts).set({ balance: toAccount.balance + data.amount, updatedAt: new Date() }).where(eq(bankAccounts.id, toAccount.id))
      }
    }

    await db.insert(auditLogs).values({
      accountId: fromAccount.id,
      action: 'transfer',
      detail: `Transfer ${data.amount} ke ${data.toAccountNumber} (${data.transferType}) - ${tx.status}`,
    })

    if (fraud) {
      await db.insert(fraudAlerts).values({
        transactionId: tx.id,
        accountId: fromAccount.id,
        severity: fraud.severity,
        reason: fraud.reason,
      })
    }

    const balanceAfter =
      tx.status === 'success'
        ? fromAccount.balance - totalDeduction
        : fromAccount.balance

    return {
      transaction: tx,
      balanceAfter,
      toBalance:
        tx.status === 'success' && toAccount
          ? toAccount.balance + data.amount
          : toAccount?.balance ?? null,
      toAccount: toAccount
        ? { fullName: toAccount.fullName, accountNumber: toAccount.accountNumber }
        : { fullName: data.transferType === 'ewallet' ? `${data.bankCode} • ${data.toAccountNumber}` : data.toAccountNumber, accountNumber: data.toAccountNumber },
      fraud,
    }
  })

export const doQrisPayment = createServerFn({ method: 'POST' })
  .middleware([requireAuthMiddleware])
  .handler(async ({ context, data }: { context: any; data: { merchantName: string; amount: number; qrisCode: string; pin: string } }) => {
    const { user } = context

    const [fromAccount] = await db
      .select()
      .from(bankAccounts)
      .where(eq(bankAccounts.identityUserId, user.id))
      .limit(1)

    if (!fromAccount) throw new Error('Akun tidak ditemukan')

    // QRIS uses the same server-side account PIN hash.
    assertTransactionPin(data.pin, fromAccount.pin)

    if (data.amount <= 0) throw new Error('Nominal harus lebih dari 0')
    if (data.amount > fromAccount.balance) throw new Error('Saldo tidak mencukupi')

    const refId = `QR-${randomUUID().substring(0, 8).toUpperCase()}`

    const [tx] = await db.insert(transactions).values({
      referenceId: refId,
      fromAccountId: fromAccount.id,
      type: 'qris',
      status: 'success',
      amount: data.amount,
      merchantName: data.merchantName,
      qrisCode: data.qrisCode,
      fee: 0,
    }).returning()

    await db.update(bankAccounts).set({ balance: fromAccount.balance - data.amount, updatedAt: new Date() }).where(eq(bankAccounts.id, fromAccount.id))

    await db.insert(auditLogs).values({
      accountId: fromAccount.id,
      action: 'qris_payment',
      detail: `QRIS ${data.amount} ke ${data.merchantName}`,
    })

    return {
      transaction: tx,
      balanceAfter: fromAccount.balance - data.amount,
    }
  })

export const getTransactionHistory = createServerFn({ method: 'GET' })
  .middleware([requireAuthMiddleware])
  .handler(async ({ context }) => {
    const { user } = context

    const [account] = await db
      .select()
      .from(bankAccounts)
      .where(eq(bankAccounts.identityUserId, user.id))
      .limit(1)

    if (!account) return []

    const txs = await db
      .select()
      .from(transactions)
      .where(or(eq(transactions.fromAccountId, account.id), eq(transactions.toAccountId, account.id)))
      .orderBy(desc(transactions.createdAt))
      .limit(50)

    const accountIds = Array.from(new Set(txs.flatMap((tx) => [tx.fromAccountId, tx.toAccountId]).filter((id): id is number => typeof id === 'number')))
    const accountRows = accountIds.length
      ? await db.select({ id: bankAccounts.id, accountNumber: bankAccounts.accountNumber }).from(bankAccounts)
      : []
    const accountMap = new Map(accountRows.map((row) => [row.id, row.accountNumber]))

    return txs.map((tx) => ({
      ...tx,
      direction: tx.fromAccountId === account.id ? 'out' : 'in',
      currentAccountNumber: account.accountNumber,
      fromAccountNumber: tx.fromAccountId ? accountMap.get(tx.fromAccountId) ?? '' : '',
      toAccountNumber: tx.toAccountId ? accountMap.get(tx.toAccountId) ?? '' : '',
    }))
  })

export const lookupAccount = createServerFn({ method: 'POST' })
  .middleware([requireAuthMiddleware])
  .handler(async ({ data }: { data: { accountNumber: string } }) => {
    const [account] = await db
      .select({ fullName: bankAccounts.fullName, accountNumber: bankAccounts.accountNumber })
      .from(bankAccounts)
      .where(eq(bankAccounts.accountNumber, data.accountNumber))
      .limit(1)

    return account ?? null
  })
