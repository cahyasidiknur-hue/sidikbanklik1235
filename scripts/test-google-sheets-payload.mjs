const input = {
  type: 'TRANSFER',
  reference: 'TEST-001',
  fromAccount: '100001',
  toAccount: '200002',
  amount: 200000,
  balance: 800000,
  status: 'SUCCESS'
}
const event = String(input.event || input.type || 'MUTASI').trim().toUpperCase()
console.log(JSON.stringify({...input, event}, null, 2))
