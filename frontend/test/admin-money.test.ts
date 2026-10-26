import assert from 'node:assert/strict'
import { test } from 'node:test'
import { adminCents, adminMoney } from '../src/admin-money.ts'

test('admin money reads signed kuruş without floating point arithmetic', () => {
  assert.equal(adminCents('-0.01'), -1n)
  assert.equal(adminCents('-12.34'), -1234n)
  assert.equal(adminCents('0'), 0n)
  assert.equal(adminCents('12.3'), 1230n)
})

test('admin money preserves the sign for losses smaller than one lira', () => {
  assert.match(adminMoney(-1n), /^−.*0,01/u)
  assert.match(adminMoney(-1234n), /^−.*12,34/u)
  assert.match(adminMoney(0n), /0,00/u)
})

test('admin money formats large totals without losing kuruş', () => {
  const cents = adminCents('99999999.99') * 2_147_483_647n
  assert.equal(cents, 21_474_836_467_852_516_353n)
  assert.match(adminMoney(cents), /,53/u)
  assert.match(adminMoney(-cents), /^−.*,[5][3]/u)
})

test('admin money rejects invalid amounts and excess precision', () => {
  for (const value of ['', 'NaN', '1.234', '12,30', '--1', '1e3']) {
    assert.throws(() => adminCents(value))
  }
})
