// Kenyan farm calendar day (Africa/Nairobi), as YYYY-MM-DD.
export const FARM_TZ = 'Africa/Nairobi'

export const farmDay = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: FARM_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)

export const farmDayShift = (d = new Date(), { years = 0, monthStart = false } = {}) => {
  const [y, m, day] = farmDay(d).split('-')
  const year = Number(y) + years
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const dd = monthStart ? '01' : (m === '02' && day === '29' && !leap ? '28' : day)
  return `${year}-${m}-${dd}`
}
