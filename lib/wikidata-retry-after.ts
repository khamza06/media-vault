/** Parse standard delay-seconds or HTTP-date. Never shorten huge valid delays. */
export function wikidataRetryUntil(raw: string | null, now = Date.now()): string {
  const value = raw?.trim() ?? ''
  if (/^\d+$/.test(value)) {
    const seconds = value.replace(/^0+/, '') || '0'
    return seconds.length > 12 ? 'infinity' : `seconds:${seconds}`
  }
  // IMF-fixdate plus the two obsolete HTTP-date formats accepted by HTTP recipients.
  const dateShape = /^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT|[A-Z][a-z]+, \d{2}-[A-Z][a-z]{2}-\d{2} \d{2}:\d{2}:\d{2} GMT|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) [A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2} \d{4})$/
  const obsolete = /^[A-Z][a-z]+, \d{2}-[A-Z][a-z]{2}-(\d{2}) /.exec(value)
  let dateValue = value
  if (obsolete) {
    const currentYear = new Date(now).getUTCFullYear()
    let year = Math.floor(currentYear / 100) * 100 + Number(obsolete[1])
    if (year > currentYear + 50) year -= 100
    dateValue = value.replace(/-(\d{2}) /, `-${year} `)
  }
  const parsed = dateShape.test(value) ? Date.parse(dateValue) : NaN
  return new Date(Number.isFinite(parsed) ? Math.max(now + 1000, parsed) : now + 60000).toISOString()
}
