export function normalizeBookIsbn(input: string) {
  const value = input.normalize('NFKC').trim()
    .replace(/^ISBN(?:[- ]?(?:10|13))?(?:\s*:\s*|\s+|(?=\d))/i, '')
    .replace(/[\s\p{Pd}]/gu, '').toUpperCase()
  if (/^\d{9}[\dX]$/.test(value)) {
    const sum = [...value].reduce((total, digit, index) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - index), 0)
    if (sum % 11 !== 0) return null
    const prefix = '978' + value.slice(0, 9)
    return { isbn10: value, isbn13: prefix + isbn13CheckDigit(prefix) }
  }
  if (!/^97[89]\d{10}$/.test(value) || Number(value[12]) !== isbn13CheckDigit(value.slice(0, 12))) return null
  if (!value.startsWith('978')) return { isbn10: null, isbn13: value }
  const base = value.slice(3, 12)
  const sum = [...base].reduce((total, digit, index) => total + Number(digit) * (10 - index), 0)
  const check = (11 - sum % 11) % 11
  return { isbn10: base + (check === 10 ? 'X' : String(check)), isbn13: value }
}

function isbn13CheckDigit(prefix: string) {
  const sum = [...prefix].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0)
  return (10 - sum % 10) % 10
}

export function isBookIsbnQuery(input: string) {
  const value = input.normalize('NFKC').trim()
  return /^ISBN(?:[- ]?(?:10|13))?(?:\b|(?=\d))/i.test(value) ||
    (/^[\d\s\p{Pd}]+[xX]?$/u.test(value) && value.replace(/[\s\p{Pd}]/gu, '').length >= 9)
}
