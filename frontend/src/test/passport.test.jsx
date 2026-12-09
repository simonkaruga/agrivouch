import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

const PASSPORT = {
  lot_code: 'LOT-123', crop: 'french_beans', destination: 'EU', destination_country: 'NL', status: 'packed', vouch_score: 92,
  release: { decision: 'RELEASE', decided_at: '2026-12-10T09:00:00Z' },
  origin: [{ county: 'Kirinyaga', farmer_name: 'John Kamau', farm_name: 'Kamau Farm' }, { county: 'Meru' }],
  ledger: { events: 4, verified: true }, issued_by: 'Fresh Exporters Ltd',
}

vi.mock('../api/client', () => {
  const get = vi.fn((url) => url === '/public/v/TESTCODE'
    ? Promise.resolve({ data: PASSPORT })
    : Promise.reject(Object.assign(new Error('nf'), { response: { status: 404, data: { error: 'Not found' } } })))
  return { default: { get }, refreshSession: vi.fn() }
})

import App from '../App'

describe('public Vouched Lot passport', () => {
  beforeEach(() => localStorage.clear())
  afterEach(cleanup)

  it('renders without login and shows release, origin and proof', async () => {
    window.history.pushState({}, '', '/v/TESTCODE')
    const { container } = render(<App />)
    expect(await screen.findByText('LOT-123')).toBeTruthy()
    expect(window.location.pathname).toBe('/v/TESTCODE')
    expect(container.querySelector('nav')).toBeNull()
    expect(screen.getByText(/Released for export/i)).toBeTruthy()
    expect(screen.getByText(/Kirinyaga/)).toBeTruthy()
    expect(screen.getByText(/John Kamau/)).toBeTruthy()
    expect(screen.getByText(/Meru/)).toBeTruthy()
    expect(screen.getByText(/Fresh Exporters Ltd/)).toBeTruthy()
    expect(screen.getByText(/4 recorded events/i)).toBeTruthy()
    expect(screen.getByText(/Records verified/i)).toBeTruthy()
  })

  it('shows a plain not-found message for unknown codes', async () => {
    window.history.pushState({}, '', '/v/NOPE')
    render(<App />)
    expect(await screen.findByText(/passport not found/i)).toBeTruthy()
  })
})
