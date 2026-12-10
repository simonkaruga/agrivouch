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
import { queue } from '../field/common'
import { STRINGS } from '../field/strings'
import FieldApp from '../field/FieldApp'
import { AuthProvider } from '../context/AuthContext'

const CACHE = { generated_at: '2026-12-10T05:00:00Z', day: '2026-12-10', packs: [], pcpb: [], products: [], cycles: [] }

beforeEach(async () => {
  localStorage.clear()
  routes.get = { '/compliance/field-cache': CACHE }
  routes.post = {}
  vi.clearAllMocks()
  await outbox._reset()
})
afterEach(cleanup)

const login = () => {
  localStorage.setItem('token', 't1')
  localStorage.setItem('user', JSON.stringify({ id: 'u1', name: 'Jane Officer', role: 'field_officer', org_id: 'o1' }))
}
const renderField = (path = '/field') => render(
  <AuthProvider><MemoryRouter initialEntries={[path]}><Routes><Route path="/field/*" element={<FieldApp />} /></Routes></MemoryRouter></AuthProvider>)

describe('field outbox', () => {
  it('keeps records across reloads', async () => {
    const item = await outbox.add('scouting', { crop_cycle_id: 'c1', pest_name: 'Thrips', severity: 'low' })
    expect(item.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(item.record.id).toBe(item.id)
    expect(item.record.captured_at).toBeTruthy()
    await outbox._close() // simulate an app reload
    const pending = await outbox.pending()
    expect(pending.map((p) => p.id)).toEqual([item.id])
    expect(pending[0].record.pest_name).toBe('Thrips')
  })

  it('a failed rule refresh is reported, and the old rules are kept', async () => {
    await outbox.setMeta('fieldCache', { generated_at: '2026-12-01T00:00:00Z' })
    routes.get['/compliance/field-cache'] = Object.assign(new Error('Request failed with status code 404'), { response: { data: { error: 'Route not found' } } })
    const r = await syncNow(api)
    expect(r).toMatchObject({ ok: false, cacheError: 'Route not found' })
    expect((await outbox.getMeta('fieldCache')).generated_at).toBe('2026-12-01T00:00:00Z')
  })

  it('syncNow sends pending records once and marks them', async () => {
    const a = await outbox.add('scouting', { crop_cycle_id: 'c1', pest_name: 'Thrips', severity: 'low' })
    const b = await outbox.add('applications', { crop_cycle_id: 'c1', input_id: 'p1', applied_at: '2026-12-10T07:00:00Z' })
    routes.post['/farm-ops/sync'] = (url, body) => ({
      items: [{ kind: 'scouting', id: a.id, status: 'created' },
        { kind: 'applications', id: b.id, status: 'created', compliance: { verdict: 'red' } }],
    })
    const r = await syncNow(api)
    expect(r).toMatchObject({ ok: true, sent: 2, failed: 0 })
    const body = api.post.mock.calls.find((c) => c[0] === '/farm-ops/sync')[1]
    expect(body.scouting).toHaveLength(1)
    expect(body.applications[0].id).toBe(b.id)
    expect(await outbox.pending()).toEqual([])
    const synced = await outbox.get(b.id)
    expect(synced.status).toBe('synced')
    expect(synced.server.compliance.verdict).toBe('red')
    await syncNow(api)
    expect(api.post.mock.calls.filter((c) => c[0] === '/farm-ops/sync')).toHaveLength(1) // nothing left to send
    expect((await outbox.getMeta('fieldCache')).generated_at).toBe(CACHE.generated_at)
    expect((await outbox.getMeta('lastSync')).ok).toBe(true)
  })

  it('failed items stay pending with their error; server-rejected items are marked rejected', async () => {
    const a = await outbox.add('scouting', { crop_cycle_id: 'c1', pest_name: '', severity: 'low' })
    routes.post['/farm-ops/sync'] = new Error('Network Error')
    const r = await syncNow(api)
    expect(r.ok).toBe(false)
    const still = await outbox.get(a.id)
    expect(still.status).toBe('pending')
    expect(still.error).toMatch(/Network/)
    routes.post['/farm-ops/sync'] = { items: [{ kind: 'scouting', id: a.id, status: 'rejected', error: 'pest_name is required' }] }
    await syncNow(api)
    const rej = await outbox.get(a.id)
    expect(rej.status).toBe('rejected')
    expect(rej.error).toBe('pest_name is required')
  })

  it('uploads photos before syncing and sends the photo url', async () => {
    const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])], { type: 'image/jpeg' })
    const a = await outbox.add('scouting', { crop_cycle_id: 'c1', pest_name: 'Thrips', severity: 'low' }, blob)
    routes.post['/photos'] = { url: '/api/photos/abc' }
    routes.post['/farm-ops/sync'] = { items: [{ kind: 'scouting', id: a.id, status: 'created' }] }
    await syncNow(api)
    const body = api.post.mock.calls.find((c) => c[0] === '/farm-ops/sync')[1]
    expect(body.scouting[0].photo_url).toBe('/api/photos/abc')
  })
})

describe('field app', () => {
  it('home shows pending count and last sync', async () => {
    login()
    await outbox.add('scouting', { crop_cycle_id: 'c1', pest_name: 'Thrips', severity: 'low' })
    await outbox.setMeta('lastSync', { at: '2026-12-10T06:00:00Z', ok: true, sent: 3, failed: 0 })
    renderField()
    expect(await screen.findByText(/Jane Officer/)).toBeTruthy()
    expect(await screen.findByTestId('pending-count')).toHaveProperty('textContent', '1')
    expect(screen.getByTestId('last-sync').textContent).toMatch(/2026-12-10|09:00|06:00/)
    for (const label of ['Spray', 'Scouting', 'Harvest']) expect(screen.getByRole('link', { name: new RegExp(label) })).toBeTruthy()
  })

  it('only shows tiles the signed-in role may record', async () => {
    login()
    renderField()
    expect(await screen.findByRole('link', { name: /Spray/ })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Delivery/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Intake/ })).toBeNull()
    cleanup()
    localStorage.setItem('user', JSON.stringify({ id: 'u3', name: 'Pat Packhouse', role: 'packhouse', org_id: 'o1' }))
    renderField()
    expect(await screen.findByRole('link', { name: /Delivery/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Intake/ })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Spray/ })).toBeNull()
  })

  it('switch officer uses pin login and swaps the token', async () => {
    login()
    routes.post['/auth/pin-login'] = { token: 't2', refreshToken: 'r2', user: { id: 'u2', name: 'Peter Officer', role: 'field_officer', org_id: 'o1' } }
    renderField()
    fireEvent.click(await screen.findByRole('button', { name: /Switch officer|Badilisha afisa/ }))
    fireEvent.change(screen.getByLabelText(/Phone|Simu/), { target: { value: '0712345678' } })
    fireEvent.change(screen.getByLabelText(/PIN/), { target: { value: '1234' } })
    fireEvent.click(screen.getByRole('button', { name: /Sign in|Ingia/ }))
    await waitFor(() => expect(localStorage.getItem('token')).toBe('t2'))
    expect(api.post).toHaveBeenCalledWith('/auth/pin-login', { phone: '0712345678', pin: '1234' })
    expect(await screen.findByText(/Peter Officer/)).toBeTruthy()
  })

  it('shows a sign-in screen when nobody is signed in', async () => {
    renderField()
    expect(await screen.findByLabelText(/PIN/)).toBeTruthy()
  })

  it('all tiles have Swahili labels', () => {
    for (const [k, v] of Object.entries(STRINGS.en)) {
      expect(STRINGS.sw[k], k).toBeTruthy()
      expect(typeof STRINGS.sw[k]).toBe(typeof v)
    }
  })
})

describe('shared phone', () => {
  const U1 = { id: 'u1', name: 'Jane Officer', role: 'field_officer', org_id: 'o1' }
  const U2 = { id: 'u2', name: 'Peter Officer', role: 'field_officer', org_id: 'o1' }

  it("sync sends only the signed-in officer's records; others wait for their owner", async () => {
    localStorage.setItem('user', JSON.stringify(U1))
    const a = await queue('scouting', { crop_cycle_id: 'c1', pest_name: 'Thrips', severity: 'low' })
    localStorage.setItem('user', JSON.stringify(U2))
    const b = await queue('scouting', { crop_cycle_id: 'c1', pest_name: 'Aphids', severity: 'low' })
    expect(a.user_id).toBe('u1')
    routes.post['/farm-ops/sync'] = (url, body) => ({ items: body.scouting.map((r) => ({ kind: 'scouting', id: r.id, status: 'created' })) })
    await syncNow(api, U2)
    const sent = api.post.mock.calls.find((c) => c[0] === '/farm-ops/sync')[1]
    expect(sent.scouting.map((r) => r.id)).toEqual([b.id])
    expect((await outbox.get(a.id)).status).toBe('pending')
  })

  it("a cached rule set from another organisation is never shown", async () => {
    await outbox.setMeta('fieldCache', { generated_at: '2026-12-09T05:00:00Z', owner: { org_id: 'o2' }, packs: [], products: [], pcpb: [],
      cycles: [{ id: 'cx', crop: 'avocado', destination: 'EU', farmer_id: 'fx', farmer_name: 'Other Org Farmer', plot_name: 'P' }], lots: [] })
    login()
    renderField('/field/spray')
    expect(await screen.findByText(STRINGS.en.noCache)).toBeTruthy()
    expect(screen.queryByText(/Other Org Farmer/)).toBeNull()
  })

  it('records the server refuses are listed on home and the sync is not ok', async () => {
    login()
    const a = await queue('deliveries', { farmer_id: 'f1', crop_cycle_id: 'c1', quantity_kg: 5 })
    routes.post['/farm-ops/sync'] = () => ({ items: [{ kind: 'deliveries', id: a.id, status: 'rejected', error: 'Not allowed to record this' }] })
    const r = await syncNow(api, U1)
    expect(r.ok).toBe(false)
    renderField()
    expect(await screen.findByText(/Not allowed to record this/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: STRINGS.en.dismiss }))
    await waitFor(async () => expect(await outbox.get(a.id)).toBeUndefined())
  })
})

