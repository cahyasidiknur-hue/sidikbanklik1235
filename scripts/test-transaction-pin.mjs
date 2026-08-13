import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

const samplePin = '246813'
const salt = randomBytes(16)
const digest = scryptSync(samplePin, salt, 32)
const stored = `scrypt2$${salt.toString('base64')}$${digest.toString('base64')}`
const [, salt64, hash64] = stored.split('$')
const actual = scryptSync(samplePin, Buffer.from(salt64, 'base64'), 32)
if (!timingSafeEqual(actual, Buffer.from(hash64, 'base64'))) throw new Error('scrypt2 verification failed')
console.log('transaction PIN server hash verification: OK')
