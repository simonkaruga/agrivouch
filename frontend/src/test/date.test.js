import { describe, it, expect } from 'vitest'
import { farmDay, farmDayShift } from '../lib/date'

describe('farmDay', () => {
  it('uses the Nairobi calendar day, not UTC', () => {
    // 22:30 UTC on 9 Dec is 01:30 on 10 Dec in Nairobi
    expect(farmDay(new Date('2026-12-09T22:30:00Z'))).toBe('2026-12-10')
  })
  it('shifts by whole years and months on the Nairobi day', () => {
    const now = new Date('2026-12-09T22:30:00Z')
    expect(farmDayShift(now, { years: -1 })).toBe('2025-12-10')
    expect(farmDayShift(now, { monthStart: true })).toBe('2026-12-01')
  })
})

describe('farmDayShift leap day', () => {
  it('clamps 29 Feb to 28 Feb in a non-leap year', () => {
    expect(farmDayShift(new Date('2028-02-29T09:00:00Z'), { years: -1 })).toBe('2027-02-28')
  })
})
