import 'fake-indexeddb/auto'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const routes = { get: {}, post: {} }
vi.mock('../api/client', () => {
  const pick = (table, url, body) => {
    const key = Object.keys(table).find((k) => url.startsWith(k))
    const v = key ? table[key] : undefined
    const res = typeof v === 'function' ? v(url, body) : v
    if (res instanceof Error) return Promise.reject(res)
    return Promise.resolve({ data: res ?? [] })
  }
  const get = vi.fn((url) => pick(routes.get, url))
  const post = vi.fn((url, body) => pick(routes.post, url, body))
  return { default: { get, post, put: post, patch: post, delete: post }, refreshSession: vi.fn() }
})

import api from '../api/client'
import * as outbox from '../field/outbox'
import { syncNow } from '../field/sync'
import { polygonAreaHa } from '../field/geo'
import { compressPhoto } from '../field/photo'
import FieldApp from '../field/FieldApp'
import { AuthProvider } from '../context/AuthContext'

const PACK = { id: 'p1', crop: 'french_beans', destination: 'EU', version: '2026.1', effective_from: '2026-01-01', verification_status: 'verified',
  rules: { default_mrl_mg_kg: 0.01, substances: [
    { active_ingredient: 'chlorpyrifos', status: 'banned', mrl_mg_kg: 0.01, phi_days: null, source: 'EU Reg 2020/1085', effective_from: '2020-11-13' },
    { active_ingredient: 'abamectin', status: 'approved', mrl_mg_kg: 0.02, phi_days: 3, source: 'EU', effective_from: '2025-01-01' }] } }
const CACHE = {
  generated_at: '2026-12-09T05:00:00Z', day: '2026-12-09', packs: [PACK],
  pcpb: [{ active_ingredient: 'chlorpyrifos', crop: 'french_beans', registered: false }],
  products: [{ id: 'prod-c', trade_name: 'Lorsban', active_ingredient: 'chlorpyrifos' }, { id: 'prod-x', trade_name: 'Mystery', active_ingredient: 'novaluron' }],
  cycles: [{ id: 'cyc1', crop: 'french_beans', destination: 'EU', destination_country: null, expected_harvest_at: '2027-01-30',
    plot_name: 'Plot A', farm_name: 'Kamau Farm', farmer_id: 'f1', farmer_name: 'John Kamau' },
  { id: 'cyc2', crop: 'avocado', destination: 'EU', destination_country: null, expected_harvest_at: null, plot_name: 'Plot B', farm_name: 'Wanjiru Farm', farmer_id: 'f2', farmer_name: 'Mary Wanjiru' }],
  lots: [{ id: 'lot1', lot_code: 'LOT-ABC123', passport_code: 'S4DHO5CDDU', crop: 'french_beans', destination: 'EU', status: 'open' }],
}

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('token', 't1')
  localStorage.setItem('user', JSON.stringify({ id: 'u1', name: 'Jane Officer', role: 'field_officer', org_id: 'o1' }))
  routes.get = { '/compliance/field-cache': CACHE }
  routes.post = {}
  vi.clearAllMocks()
  await outbox._reset()
  await outbox.setMeta('fieldCache', CACHE)
})
afterEach(cleanup)

const renderAt = (path) => render(
  <AuthProvider><MemoryRouter initialEntries={[path]}><Routes><Route path="/field/*" element={<FieldApp />} /></Routes></MemoryRouter></AuthProvider>)
const pick = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('field workflows', () => {
  it('offline guardrail shows red for chlorpyrifos with the cache date', async () => {
    renderAt('/field/spray')
    await screen.findByText(/2026-12-09/)
    pick(/Crop cycle/, 'cyc1')
    pick(/Product/, 'prod-c')
    fireEvent.click(screen.getByRole('button', { name: /^Check$/ }))
    expect(await screen.findByText(/Do not spray/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Record anyway/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Save$/ })).toBeNull()
  })

  it('server verdict replaces offline verdict after sync', async () => {
    renderAt('/field/spray')
    await screen.findByText(/2026-12-09/)
    pick(/Crop cycle/, 'cyc1')
    pick(/Product/, 'prod-x') // unknown to the cached pack: amber offline
    fireEvent.click(screen.getByRole('button', { name: /^Check$/ }))
    expect(await screen.findByText(/Check before spraying/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }))
    await screen.findByText(/Saved/)
    const [item] = await outbox.pending()
    expect(item.kind).toBe('applications')
    expect(item.record).toMatchObject({ crop_cycle_id: 'cyc1', input_id: 'prod-x' })
    expect(item.meta.offlineVerdict).toBe('amber')
    routes.post['/farm-ops/sync'] = { items: [{ kind: 'applications', id: item.id, status: 'created', compliance: { verdict: 'red' } }] }
    await syncNow(api)
    cleanup()
    renderAt('/field/spray')
    expect(await screen.findByText(/Server re-check: red/i)).toBeTruthy()
  })

  it('walked polygon area is computed', () => {
    // ~100 m x 100 m square near the equator (0.000898 degrees ≈ 100 m)
    const d = 100 / 111320
    const sq = [{ lat: 0, lng: 37 }, { lat: 0, lng: 37 + d }, { lat: d, lng: 37 + d }, { lat: d, lng: 37 }]
    expect(polygonAreaHa(sq)).toBeGreaterThan(0.98)
    expect(polygonAreaHa(sq)).toBeLessThan(1.02)
    expect(polygonAreaHa(sq.slice(0, 2))).toBe(0)
  })

  it('plot of 4 ha or more requires a polygon', async () => {
    routes.post['/farmers'] = { id: 'f9' }
    renderAt('/field/register')
    pick(/Farmer name/, 'New Farmer')
    pick(/Plot area/, '5')
    fireEvent.click(screen.getByRole('button', { name: /Register/ }))
    expect(await screen.findByText(/4 ha or more needs a walked boundary/)).toBeTruthy()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('registration needs a network connection', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
    renderAt('/field/register')
    expect(await screen.findByText(/needs a network connection/)).toBeTruthy()
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true })
  })

  it('compressPhoto keeps images at or under 300 KB', async () => {
    const sizes = [900_000, 520_000, 280_000]
    const qualities = []
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: () => {} }),
      toBlob: (cb, type, q) => { qualities.push(q); cb(new Blob([new Uint8Array(sizes.shift() ?? 100)], { type })) } }
    const out = await compressPhoto(new Blob([new Uint8Array(10)], { type: 'image/jpeg' }), {
      createCanvas: () => canvas, loadImage: async () => ({ width: 4000, height: 3000 }) })
    expect(out.size).toBeLessThanOrEqual(300 * 1024)
    expect(out.type).toBe('image/jpeg')
    expect(canvas.width).toBe(1280)
    expect(canvas.height).toBe(960)
    expect(qualities[0]).toBe(0.8)
    expect(qualities[1]).toBeLessThan(0.8)
  })

  it('delivery form saves to outbox with crop cycle', async () => {
    renderAt('/field/delivery')
    await screen.findByLabelText(/Farmer/)
    pick(/Farmer/, 'f1')
    pick(/Crop cycle/, 'cyc1')
    pick(/Quantity/, '42.5')
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }))
    await screen.findByText(/Saved/)
    const [item] = await outbox.pending()
    expect(item.kind).toBe('deliveries')
    expect(item.record).toMatchObject({ farmer_id: 'f1', crop_cycle_id: 'cyc1', quantity_kg: 42.5 })
    expect(item.record.delivered_at).toBeTruthy()
  })

  it('delivery offers only the chosen farmer\'s cycles', async () => {
    renderAt('/field/delivery')
    await screen.findByLabelText(/Farmer/)
    pick(/Farmer/, 'f2')
    const opts = [...screen.getByLabelText(/Crop cycle/).querySelectorAll('option')].map((o) => o.value).filter(Boolean)
    expect(opts).toEqual(['cyc2'])
  })

  it('manual QR entry opens the lot', async () => {
    renderAt('/field/scan')
    await screen.findByLabelText(/Lot code/)
    pick(/Lot code/, 'https://app.example/v/S4DHO5CDDU')
    fireEvent.click(screen.getByRole('button', { name: /Open/ }))
    expect(await screen.findByText('LOT-ABC123')).toBeTruthy()
  })

  it('scouting saves severity and pest', async () => {
    renderAt('/field/scouting')
    await screen.findByLabelText(/Crop cycle/)
    pick(/Crop cycle/, 'cyc1')
    pick(/Pest or disease/, 'Thrips')
    fireEvent.click(screen.getByRole('button', { name: /^High$/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }))
    await screen.findByText(/Saved/)
    const [item] = await outbox.pending()
    expect(item.record).toMatchObject({ crop_cycle_id: 'cyc1', pest_name: 'Thrips', severity: 'high' })
  })

  it('a second tap while waiting for GPS does not save twice', async () => {
    let answer
    Object.defineProperty(navigator, 'geolocation', { configurable: true,
      value: { getCurrentPosition: (ok) => { answer = () => ok({ coords: { latitude: -0.5, longitude: 37.3, accuracy: 5 } }) } } })
    try {
      renderAt('/field/scouting')
      await screen.findByLabelText(/Crop cycle/)
      pick(/Crop cycle/, 'cyc1')
      pick(/Pest or disease/, 'Thrips')
      fireEvent.click(screen.getByRole('button', { name: /^High$/ }))
      fireEvent.click(screen.getByRole('button', { name: /^Save$/ }))
      const busy = await screen.findByRole('button', { name: /Saving/ })
      expect(busy.disabled).toBe(true)
      fireEvent.click(busy)
      answer()
      await screen.findByText(/Saved/)
      expect(await outbox.pending()).toHaveLength(1)
    } finally { delete navigator.geolocation }
  })
})
