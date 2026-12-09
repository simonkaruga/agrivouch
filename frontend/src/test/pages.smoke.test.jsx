import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor } from '@testing-library/react'

vi.mock('../api/client', () => {
  const get = vi.fn((url) => Promise.resolve({ data: /dashboard|stats|summary|verify|score|passport|readiness/.test(url) ? {} : [] }))
  const ok = vi.fn(() => Promise.resolve({ data: {} }))
  return { default: { get, post: ok, put: ok, patch: ok, delete: ok }, refreshSession: vi.fn() }
})

import App from '../App'

export const pages = [
  { path: '/', name: 'Dashboard' }, { path: '/farmers', name: 'Farmers' }, { path: '/farms', name: 'Farms' },
  { path: '/farm-ops', name: 'Farm Ops' }, { path: '/compliance', name: 'Compliance' }, { path: '/certification', name: 'Certification' },
  { path: '/quality', name: 'Quality' }, { path: '/traceability', name: 'Traceability' }, { path: '/packhouse', name: 'Packhouse' },
  { path: '/export-docs', name: 'Export Docs' }, { path: '/rejection', name: 'Rejections' }, { path: '/food-safety', name: 'Food Safety' },
  { path: '/workers', name: 'Workers' }, { path: '/training', name: 'Training' }, { path: '/logistics', name: 'Logistics' },
  { path: '/market', name: 'Market' }, { path: '/finance', name: 'Finance' }, { path: '/analytics', name: 'Analytics' },
  { path: '/ai', name: 'AI Assistant' }, { path: '/shock-radar', name: 'Shock Radar' }, { path: '/admin', name: 'Admin' },
  { path: '/weather', name: 'Weather' }, { path: '/esg', name: 'ESG' }, { path: '/agrovet', name: 'Agrovet' },
  { path: '/production', name: 'Production' }, { path: '/open-api', name: 'Open API' },
]

describe('every page renders for an admin', () => {
  let errors
  beforeEach(() => {
    localStorage.setItem('user', JSON.stringify({ id: 'u1', name: 'Admin', role: 'admin' }))
    localStorage.setItem('token', 't')
    errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => { cleanup(); errors.mockRestore() })

  for (const p of pages) {
    it(`${p.name} (${p.path})`, async () => {
      window.history.pushState({}, '', p.path)
      const { container } = render(<App />)
      await waitFor(() => expect(container.querySelector('main')).not.toBeNull())
      await new Promise(r => setTimeout(r, 50))
      expect(window.location.pathname).toBe(p.path)
      expect(errors.mock.calls.map(c => String(c[0]?.stack ?? c[0]).slice(0, 300))).toEqual([])
      const hrefs = [...container.querySelectorAll('nav a')].map(a => a.getAttribute('href'))
      expect(hrefs).toContain(p.path)
    })
  }
})
