import { describe, it, expect } from 'vitest'
import { evaluateSpray } from '@shared/compliance/evaluateSpray.js'

describe('shared evaluator', () => {
  it('runs in the browser bundle', () => {
    const pack = { id: 'p', version: '1', effective_from: '2026-01-01', verification_status: 'verified', rules: { default_mrl_mg_kg: 0.01,
      substances: [{ active_ingredient: 'chlorpyrifos', status: 'banned', mrl_mg_kg: 0.01, phi_days: null, source: 'EU Reg 2020/1085', effective_from: '2020-11-13' }] } }
    const v = evaluateSpray({ activeIngredient: 'Chlorpyrifos 48EC', crop: 'french_beans', destination: 'EU', appliedAt: '2026-12-01', plannedHarvestAt: '2026-12-20', pack, pcpb: [] })
    expect(v.verdict).toBe('red')
  })
})
