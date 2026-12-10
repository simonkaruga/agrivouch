import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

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
import VerdictCard from '../components/VerdictCard'
import ReleasePanel from '../components/ReleasePanel'
import FarmOps from '../pages/farms/FarmOps'
import Compliance from '../pages/compliance/Compliance'
import Farmers from '../pages/farmers/Farmers'
import { AuthProvider } from '../context/AuthContext'

const RED = {
  verdict: 'red', earliestSafeHarvest: '2026-12-15', rulePackId: 'p', rulePackVersion: '2025.1', verified: false,
  reasons: [
    { code: 'country_suspension', severity: 'critical', message_en: 'mancozeb is suspended for imports into FR.', message_sw: 'mancozeb imesimamishwa kwa bidhaa zinazoingia FR.', source: 'FR Arrêté 2026-01', effective_from: '2026-01-05' },
    { code: 'unverified_rules', severity: 'info', message_en: 'These rules have not yet been verified.', message_sw: 'Kanuni hizi bado hazijathibitishwa.', source: 'Agrivouch rule-pack registry', effective_from: '2025-01-01' },
  ],
}

beforeEach(() => {
  localStorage.clear()
  routes.get = {}
  routes.post = {}
  vi.clearAllMocks()
})
afterEach(cleanup)

describe('VerdictCard', () => {
  it('shows red banner, reasons, sources and unverified badge', () => {
    render(<VerdictCard verdict={RED} />)
    expect(screen.getByRole('status').className).toMatch(/verdict-red/)
    expect(screen.getByText(/Do not spray/i)).toBeTruthy()
    expect(screen.getByText(/suspended for imports into FR/)).toBeTruthy()
    expect(screen.getByText(/FR Arrêté 2026-01/)).toBeTruthy()
    expect(screen.getByText(/2026-01-05/)).toBeTruthy()
    expect(screen.getByText(/Unverified rules/i)).toBeTruthy()
    expect(screen.getByText(/Earliest safe harvest/i).textContent).toMatch(/2026-12-15/)
  })

  it('shows Swahili when lang is sw', () => {
    localStorage.setItem('lang', 'sw')
    render(<VerdictCard verdict={RED} />)
    expect(screen.getByText(/imesimamishwa kwa bidhaa zinazoingia FR/)).toBeTruthy()
    expect(screen.queryByText(/suspended for imports into FR/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /English/i }))
    expect(screen.getByText(/suspended for imports into FR/)).toBeTruthy()
    expect(localStorage.getItem('lang')).toBe('en')
  })
})

describe('spray form', () => {
  it('blocks save on red until confirmed', async () => {
    routes.get = {
      '/farm-ops/cycles': [{ id: 'c1', status: 'active', farmer_name: 'Jane', crop: 'french_beans', destination: 'EU', destination_country: 'FR' }],
      '/farm-ops/inputs': [{ id: 'i1', trade_name: 'Ridomil', active_ingredient: 'mancozeb' }],
      '/farms': [],
    }
    routes.post = {
      '/compliance/guardrail': RED,
      '/farm-ops/applications': { id: 'a1', compliance: { status: 'fail', verdict: 'red', vouch_score: 0, violations: RED.reasons } },
    }
    render(<FarmOps />)
    await screen.findByText(/Spray Records/)
    fireEvent.click(screen.getByRole('button', { name: '+ Spray Record' }))
    const selects = await screen.findAllByRole('combobox')
    fireEvent.change(selects[0], { target: { value: 'c1' } })
    fireEvent.change(selects[1], { target: { value: 'i1' } })
    fireEvent.change(document.querySelector('input[type="datetime-local"]'), { target: { value: '2026-12-10T08:00' } })
    fireEvent.click(screen.getByRole('button', { name: /Check & Save/i }))
    await screen.findByText(/suspended for imports into FR/)
    expect(api.post.mock.calls.map((c) => c[0])).toEqual(['/compliance/guardrail'])
    fireEvent.click(screen.getByRole('button', { name: /Record anyway/i }))
    await waitFor(() => expect(api.post.mock.calls.map((c) => c[0])).toContain('/farm-ops/applications'))
  })
})

describe('ReleasePanel', () => {
  it('lists blockers for HOLD', async () => {
    routes.get = {
      '/traceability/lots/L1/release': {
        decision: 'HOLD', score: 42, verified: true, rulePackVersion: '2025.1',
        components: { spray: 0, lab: 50, intake: 100, records: 100, consent: 100 },
        blockers: [
          { code: 'spray_red', message_en: 'A spray of lambda-cyhalothrin breaks the rules for this lot (phi_violation).', message_sw: 'x' },
          { code: 'consent_revoked', message_en: '1 supplying farmer(s) have no active consent for their records to be used.', message_sw: 'y' },
        ],
      },
      '/traceability/lots/L1': { id: 'L1', passport_code: 'ABCDEFGHJK', passport_url: '/v/ABCDEFGHJK' },
    }
    render(<MemoryRouter><ReleasePanel kind="lot" id="L1" /></MemoryRouter>)
    expect(await screen.findByText('HOLD')).toBeTruthy()
    expect(screen.getByText(/breaks the rules for this lot/)).toBeTruthy()
    expect(screen.getByText(/no active consent/)).toBeTruthy()
    expect(screen.getByText(/42/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Run mock recall/i })).toBeTruthy()
    expect((await screen.findByRole('link', { name: /passport/i })).getAttribute('href')).toBe('/v/ABCDEFGHJK')
  })
})

describe('rule pack console', () => {
  it('shows import row errors', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 'u', name: 'Platform', role: 'admin', org_type: 'agrivouch' }))
    routes.get = {
      '/compliance/rule-packs': [{ id: 'p1', crop: 'french_beans', destination: 'EU', version: '2025.1', effective_from: '2025-01-01', verification_status: 'unverified' }],
    }
    routes.post = {
      '/compliance/rule-packs/p1/import': Object.assign(new Error('422'), { response: { status: 422, data: { error: 'Import rejected', rows: [
        { row: 3, message: 'mrl_mg_kg must be a number for approved substances' }, { row: 5, message: 'duplicate of line 2 (abamectin)' }] } } }),
    }
    render(<AuthProvider><Compliance /></AuthProvider>)
    fireEvent.click(await screen.findByRole('button', { name: /Rule Packs/i }))
    expect(screen.getByText(/Unverified/i)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/MRL CSV/i), { target: { value: 'active_ingredient,status\nx,y' } })
    fireEvent.click(screen.getByRole('button', { name: /Import new version/i }))
    expect(await screen.findByText(/Line 3/)).toBeTruthy()
    expect(screen.getByText(/mrl_mg_kg must be a number/)).toBeTruthy()
    expect(screen.getByText(/Line 5/)).toBeTruthy()
  })
})

describe('farmer messages', () => {
  it('messages tab lists SMS and USSD rows', async () => {
    routes.get['/farmers/f1/messages'] = [
      { id: 'm2', channel: 'ussd', direction: 'in', status: 'received', body: '1', template: 'Mavuno ya mwisho', created_at: '2026-12-10T08:05:00Z' },
      { id: 'm1', channel: 'sms', direction: 'out', status: 'logged', body: 'Agrivouch: tumepokea kg 120 za French beans', created_at: '2026-12-10T08:00:00Z' },
    ]
    routes.get['/farmers/f1'] = { id: 'f1', name: 'John Kamau', phone: '+254711000001', language: 'sw', farms: [] }
    routes.get['/farmers'] = [{ id: 'f1', name: 'John Kamau', phone: '+254711000001', language: 'sw', farm_count: 1, created_at: '2026-12-01T00:00:00Z' }]
    render(<MemoryRouter><Farmers /></MemoryRouter>)
    fireEvent.click(await screen.findByText('John Kamau'))
    fireEvent.click(await screen.findByRole('tab', { name: /messages/i }))
    expect(await screen.findByText(/tumepokea kg 120/)).toBeTruthy()
    expect(screen.getByText('USSD')).toBeTruthy()
    expect(screen.getByText('SMS')).toBeTruthy()
    expect(screen.getByText('logged')).toBeTruthy()
    expect(screen.getByText('received')).toBeTruthy()
  })
})
