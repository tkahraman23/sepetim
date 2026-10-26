const currency = new Intl.NumberFormat('tr-TR', {
  style: 'currency',
  currency: 'TRY',
})

export function adminCents(value: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/u.exec(value)
  if (!match) throw new Error('Geçersiz para değeri.')
  const amount =
    BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'))
  return match[1] ? -amount : amount
}

export function adminMoney(cents: bigint): string {
  const absolute = cents < 0n ? -cents : cents
  const formatted = currency
    .formatToParts(absolute / 100n)
    .map((part) =>
      part.type === 'fraction'
        ? (absolute % 100n).toString().padStart(2, '0')
        : part.value,
    )
    .join('')
  return cents < 0n ? `−${formatted}` : formatted
}
