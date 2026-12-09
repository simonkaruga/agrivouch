import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

const STATUS_COLOR = { draft: '#6b7280', approved: '#3b82f6', active: '#1a7a3c', completed: '#10b981', cancelled: '#ef4444' }

export default function Production() {
  const [plans, setPlans] = useState([])
  const [farms, setFarms] = useState([])
  const [summary, setSummary] = useState({})
  const [selected, setSelected] = useState(null)
  const [actuals, setActuals] = useState([])
  const [showPlan, setShowPlan] = useState(false)
  const [showActual, setShowActual] = useState(false)
  const [planForm, setPlanForm] = useState({ farm_id: '', crop: 'french_beans', season: '', target_area_ha: '', target_yield_kg: '', planting_date: '', harvest_date: '', notes: '' })
  const [actualForm, setActualForm] = useState({ actual_area_ha: '', actual_yield_kg: '', notes: '' })

  const load = () => Promise.all([
    api.get('/production').then(r => setPlans(r.data)),
    api.get('/production/dashboard/summary').then(r => setSummary(r.data)),
    api.get('/farms').then(r => setFarms(r.data)),
  ])

  useEffect(() => { load() }, [])

  const selectPlan = async (p) => {
    setSelected(p)
    const r = await api.get(`/production/${p.id}/actuals`)
    setActuals(r.data)
  }

  const createPlan = async () => {
    await api.post('/production', planForm)
    setShowPlan(false)
    load()
  }

  const createActual = async () => {
    await api.post(`/production/${selected.id}/actuals`, actualForm)
    setShowActual(false)
    selectPlan(selected)
  }

  const updateStatus = async (id, status) => {
    await api.patch(`/production/${id}/status`, { status })
    load()
  }

  const STATUS_NEXT = { draft: 'approved', approved: 'active', active: 'completed' }

  return (
    <div>
      <div className="page-header">
        <h1>Production Planning — M24</h1>
        <button className="btn-primary" onClick={() => setShowPlan(true)}>+ Plan</button>
      </div>

      <div className="stat-grid" style={{ marginBottom: 24 }}>
        {[
          { label: 'Active Plans', value: summary.active_plans },
          { label: 'Draft Plans', value: summary.draft_plans },
          { label: 'Completed', value: summary.completed_plans },
          { label: 'Planned Yield (kg)', value: summary.planned_yield_kg ? Number(summary.planned_yield_kg).toLocaleString() : 0 },
          { label: 'Planned Area (ha)', value: summary.planned_area_ha ? Number(summary.planned_area_ha).toFixed(1) : 0 },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value">{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>Plans</h3>
          {plans.length === 0 ? <div className="empty-state">No plans yet</div> : (
            <table className="table">
              <thead><tr><th>Farm</th><th>Crop</th><th>Season</th><th>Target (kg)</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {plans.map(p => (
                  <tr key={p.id} onClick={() => selectPlan(p)} style={{ cursor: 'pointer', background: selected?.id === p.id ? 'var(--green-light)' : '' }}>
                    <td>{p.farm_name || '—'}</td>
                    <td>{p.crop}</td>
                    <td style={{ fontSize: 12 }}>{p.season}</td>
                    <td>{p.target_yield_kg ? Number(p.target_yield_kg).toLocaleString() : '—'}</td>
                    <td>
                      <span style={{ background: STATUS_COLOR[p.status] + '22', color: STATUS_COLOR[p.status], padding: '2px 8px', borderRadius: 4, fontSize: 12, fontWeight: 700 }}>
                        {p.status}
                      </span>
                    </td>
                    <td>
                      {STATUS_NEXT[p.status] && (
                        <button className="btn-sm" onClick={e => { e.stopPropagation(); updateStatus(p.id, STATUS_NEXT[p.status]) }}>
                          → {STATUS_NEXT[p.status]}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <h3 style={{ fontSize: 15 }}>{selected ? `Actuals — ${selected.crop} / ${selected.season}` : 'Actuals'}</h3>
            {selected && <button className="btn-sm" onClick={() => setShowActual(true)}>+ Actual</button>}
          </div>
          {!selected ? <div className="empty-state">Select a plan</div> :
            actuals.length === 0 ? <div className="empty-state">No actuals recorded yet</div> : (
              <table className="table">
                <thead><tr><th>Area (ha)</th><th>Yield (kg)</th><th>Variance</th><th>Date</th></tr></thead>
                <tbody>
                  {actuals.map(a => (
                    <tr key={a.id}>
                      <td>{a.actual_area_ha ?? '—'}</td>
                      <td style={{ fontWeight: 600 }}>{a.actual_yield_kg ? Number(a.actual_yield_kg).toLocaleString() : '—'}</td>
                      <td style={{ color: a.variance_pct > 0 ? '#1a7a3c' : '#ef4444', fontWeight: 700 }}>
                        {a.variance_pct != null ? `${a.variance_pct > 0 ? '+' : ''}${a.variance_pct}%` : '—'}
                      </td>
                      <td style={{ fontSize: 12 }}>{a.recorded_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </div>
      </div>

      {showPlan && (
        <Modal title="New Production Plan" onClose={() => setShowPlan(false)}>
          <label>Farm</label>
          <select value={planForm.farm_id} onChange={e => setPlanForm(f => ({ ...f, farm_id: e.target.value }))}>
            <option value="">Select…</option>
            {farms.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <label>Crop</label>
          <select value={planForm.crop} onChange={e => setPlanForm(f => ({ ...f, crop: e.target.value }))}>
            {['french_beans','snow_peas','avocado','coffee'].map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          {[['season','Season (e.g. 2025A)'],['target_area_ha','Target Area (ha)'],['target_yield_kg','Target Yield (kg)']].map(([k,l]) => (
            <div key={k}><label>{l}</label><input value={planForm[k]} onChange={e => setPlanForm(f => ({ ...f, [k]: e.target.value }))} /></div>
          ))}
          <label>Planting Date</label>
          <input type="date" value={planForm.planting_date} onChange={e => setPlanForm(f => ({ ...f, planting_date: e.target.value }))} />
          <label>Harvest Date</label>
          <input type="date" value={planForm.harvest_date} onChange={e => setPlanForm(f => ({ ...f, harvest_date: e.target.value }))} />
          <label>Notes</label>
          <textarea value={planForm.notes} onChange={e => setPlanForm(f => ({ ...f, notes: e.target.value }))} rows={2} />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createPlan}>Create</button>
        </Modal>
      )}

      {showActual && (
        <Modal title="Record Actuals" onClose={() => setShowActual(false)}>
          <label>Actual Area (ha)</label>
          <input type="number" value={actualForm.actual_area_ha} onChange={e => setActualForm(f => ({ ...f, actual_area_ha: e.target.value }))} />
          <label>Actual Yield (kg)</label>
          <input type="number" value={actualForm.actual_yield_kg} onChange={e => setActualForm(f => ({ ...f, actual_yield_kg: e.target.value }))} />
          <label>Notes</label>
          <textarea value={actualForm.notes} onChange={e => setActualForm(f => ({ ...f, notes: e.target.value }))} rows={2} />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createActual}>Save</button>
        </Modal>
      )}
    </div>
  )
}
