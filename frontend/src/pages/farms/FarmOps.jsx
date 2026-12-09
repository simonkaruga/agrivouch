import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'
import VerdictCard from '../../components/VerdictCard'

function StatusBadge({ status }) {
  const map = { pass: 'badge-pass', warn: 'badge-warn', fail: 'badge-fail' }
  return <span className={`badge ${map[status] || 'badge-gray'}`}>{status}</span>
}

export default function FarmOps() {
  const [tab, setTab] = useState('cycles')
  const [cycles, setCycles] = useState([])
  const [applications, setApplications] = useState([])
  const [harvests, setHarvests] = useState([])
  const [inputs, setInputs] = useState([])
  const [plots, setPlots] = useState([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(null)
  const [form, setForm] = useState({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [lastCheck, setLastCheck] = useState(null)
  const [verdict, setVerdict] = useState(null) // pre-spray guardrail result for the current form

  const load = async () => {
    const [c, a, h, i, f] = await Promise.all([
      api.get('/farm-ops/cycles'),
      api.get('/farm-ops/applications'),
      api.get('/farm-ops/harvests'),
      api.get('/farm-ops/inputs'),
      api.get('/farms'),
    ])
    setCycles(c.data); setApplications(a.data); setHarvests(h.data); setInputs(i.data)
    // load plots for each farm
    const allPlots = []
    await Promise.all(f.data.map(async farm => {
      const pr = await api.get(`/farms/${farm.id}/plots`)
      pr.data.forEach(p => allPlots.push({ ...p, farm_name: farm.name }))
    }))
    setPlots(allPlots)
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  const openModal = type => {
    setForm({})
    setError('')
    setLastCheck(null)
    setVerdict(null)
    setShowModal(type)
  }

  const saveCycle = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try {
      await api.post('/farm-ops/cycles', form)
      setShowModal(null); load()
    } catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const sprayKey = (f) => `${f.crop_cycle_id}|${f.input_id}|${f.applied_at}`

  // Save without re-checking (used directly by "Record anyway" after a red verdict).
  const recordApplication = async () => {
    setError(''); setSaving(true)
    try {
      const applied_at = form.applied_at ? new Date(form.applied_at).toISOString() : form.applied_at
      const r = await api.post('/farm-ops/applications', { ...form, applied_at })
      setLastCheck(r.data.compliance)
      load()
    } catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  // Guardrail first: nothing is recorded unless the verdict is not red, or the user confirms.
  const saveApplication = async e => {
    e.preventDefault(); setError(''); setLastCheck(null)
    if (!form.input_id) { setError('Choose the product that was (or will be) sprayed'); return }
    setSaving(true)
    let v
    try {
      const applied_at = form.applied_at ? new Date(form.applied_at).toISOString() : undefined
      v = (await api.post('/compliance/guardrail', { crop_cycle_id: form.crop_cycle_id, input_id: form.input_id, applied_at })).data
      setVerdict({ ...v, key: sprayKey(form) })
    } catch (err) { setError(err.response?.data?.error || 'Could not check this spray'); setSaving(false); return }
    setSaving(false)
    if (v.verdict !== 'red') await recordApplication()
  }

  const saveHarvest = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try {
      await api.post('/farm-ops/harvests', form)
      setShowModal(null); load()
    } catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const tabs = [
    { key: 'cycles', label: 'Crop Cycles' },
    { key: 'applications', label: 'Spray Records' },
    { key: 'harvests', label: 'Harvests' },
  ]

  return (
    <div>
      <div className="page-header">
        <h1>Farm Operations</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-secondary btn-sm" onClick={() => openModal('cycle')}>+ Crop Cycle</button>
          <button className="btn-primary btn-sm" onClick={() => openModal('application')}>+ Spray Record</button>
          <button className="btn-secondary btn-sm" onClick={() => openModal('harvest')}>+ Harvest</button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 4, marginBottom: 20 }}>
        {tabs.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ background: tab === t.key ? 'var(--green)' : 'var(--white)', color: tab === t.key ? '#fff' : 'var(--gray-600)', border: '1px solid var(--gray-200)', borderRadius: 6, padding: '8px 16px', fontSize: 13, fontWeight: 600 }}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="card">
        {loading ? <div className="spinner" /> : (
          <>
            {tab === 'cycles' && (
              cycles.length === 0 ? <div className="empty-state">No crop cycles yet</div> : (
                <table>
                  <thead><tr><th>Crop</th><th>Variety</th><th>Destination</th><th>Plot</th><th>Farm</th><th>Farmer</th><th>Planted</th><th>Expected Harvest</th><th>Status</th></tr></thead>
                  <tbody>
                    {cycles.map(c => (
                      <tr key={c.id}>
                        <td style={{ fontWeight: 600, textTransform: 'capitalize' }}>{c.crop.replace('_', ' ')}</td>
                        <td>{c.variety || '—'}</td>
                        <td><span className="badge badge-info">{c.destination}</span></td>
                        <td>{c.plot_name}</td>
                        <td>{c.farm_name}</td>
                        <td>{c.farmer_name}</td>
                        <td style={{ fontSize: 13 }}>{c.planted_at ? new Date(c.planted_at).toLocaleDateString() : '—'}</td>
                        <td style={{ fontSize: 13 }}>{c.expected_harvest_at ? new Date(c.expected_harvest_at).toLocaleDateString() : '—'}</td>
                        <td><span className={`badge ${c.status === 'active' ? 'badge-pass' : 'badge-gray'}`}>{c.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}

            {tab === 'applications' && (
              applications.length === 0 ? <div className="empty-state">No spray records yet</div> : (
                <table>
                  <thead><tr><th>Product</th><th>Active Ingredient</th><th>Crop</th><th>Destination</th><th>Applied</th><th>Rate</th><th>Compliance</th><th>Vouch Score</th></tr></thead>
                  <tbody>
                    {applications.map(a => (
                      <tr key={a.id}>
                        <td style={{ fontWeight: 600 }}>{a.trade_name || '—'}</td>
                        <td style={{ fontSize: 13 }}>{a.active_ingredient || '—'}</td>
                        <td style={{ textTransform: 'capitalize' }}>{a.crop?.replace('_', ' ')}</td>
                        <td><span className="badge badge-info">{a.destination}</span></td>
                        <td style={{ fontSize: 13 }}>{new Date(a.applied_at).toLocaleDateString()}</td>
                        <td style={{ fontSize: 13 }}>{a.rate_per_ha ? `${a.rate_per_ha} ${a.unit || ''}` : '—'}</td>
                        <td>{a.compliance ? <StatusBadge status={a.compliance.status} /> : '—'}</td>
                        <td>{a.compliance?.vouch_score ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}

            {tab === 'harvests' && (
              harvests.length === 0 ? <div className="empty-state">No harvests recorded yet</div> : (
                <table>
                  <thead><tr><th>Crop</th><th>Destination</th><th>Harvested</th><th>Quantity (kg)</th><th>Grade</th></tr></thead>
                  <tbody>
                    {harvests.map(h => (
                      <tr key={h.id}>
                        <td style={{ fontWeight: 600, textTransform: 'capitalize' }}>{h.crop?.replace('_', ' ')}</td>
                        <td><span className="badge badge-info">{h.destination}</span></td>
                        <td style={{ fontSize: 13 }}>{new Date(h.harvested_at).toLocaleDateString()}</td>
                        <td>{h.quantity_kg}</td>
                        <td>{h.grade || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}
          </>
        )}
      </div>

      {/* Add Crop Cycle Modal */}
      {showModal === 'cycle' && (
        <Modal title="New Crop Cycle" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveCycle}>
            <div className="form-group">
              <label>Plot *</label>
              <select value={form.plot_id || ''} onChange={e => setForm(f => ({ ...f, plot_id: e.target.value }))} required>
                <option value="">Select plot…</option>
                {cycles.length === 0 && plots.length === 0 && <option disabled>Load farms first</option>}
                {plots.map(p => <option key={p.id} value={p.id}>{p.farm_name} — {p.name}</option>)}
              </select>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Crop *</label>
                <select value={form.crop || ''} onChange={e => setForm(f => ({ ...f, crop: e.target.value }))} required>
                  <option value="">Select…</option>
                  <option value="french_beans">French Beans</option>
                  <option value="snow_peas">Snow Peas</option>
                  <option value="avocado">Avocado</option>
                  <option value="flowers">Flowers</option>
                  <option value="coffee">Coffee</option>
                </select>
              </div>
              <div className="form-group">
                <label>Destination *</label>
                <select value={form.destination || ''} onChange={e => setForm(f => ({ ...f, destination: e.target.value }))} required>
                  <option value="">Select…</option>
                  <option value="EU">EU</option>
                  <option value="UK">UK</option>
                  <option value="UAE">UAE</option>
                  <option value="KE">Kenya (domestic)</option>
                </select>
              </div>
              <div className="form-group">
                <label>Importing country</label>
                <input value={form.destination_country || ''} maxLength={2} placeholder="e.g. FR, NL, DE"
                  onChange={e => setForm(f => ({ ...f, destination_country: e.target.value.toUpperCase() || undefined }))} />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Planted Date</label>
                <input type="date" value={form.planted_at || ''} onChange={e => setForm(f => ({ ...f, planted_at: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>Expected Harvest</label>
                <input type="date" value={form.expected_harvest_at || ''} onChange={e => setForm(f => ({ ...f, expected_harvest_at: e.target.value }))} />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Create Cycle'}</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Add Spray Application Modal */}
      {showModal === 'application' && (
        <Modal title="Record Spray Application" onClose={() => { setShowModal(null); setLastCheck(null) }}>
          {error && <div className="alert-banner error">{error}</div>}
          {verdict && <VerdictCard verdict={verdict} />}
          {verdict?.verdict === 'red' && !lastCheck && verdict.key === sprayKey(form) && (
            <div className="alert-banner error" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <span>This spray breaks the rules above. Record it only if it has already happened.</span>
              <button type="button" className="btn-danger btn-sm" onClick={recordApplication} disabled={saving}>Record anyway</button>
            </div>
          )}
          {lastCheck && (
            <div className={`alert-banner ${lastCheck.status === 'fail' ? 'error' : lastCheck.status === 'warn' ? 'warn' : 'success'}`}>
              Spray recorded. Compliance {lastCheck.verdict?.toUpperCase() ?? lastCheck.status.toUpperCase()}, Vouch Score {lastCheck.vouch_score}, written to the ledger.
            </div>
          )}
          <form onSubmit={saveApplication}>
            <div className="form-group">
              <label>Crop Cycle *</label>
              <select value={form.crop_cycle_id || ''} onChange={e => setForm(f => ({ ...f, crop_cycle_id: e.target.value }))} required>
                <option value="">Select cycle…</option>
                {cycles.filter(c => c.status === 'active').map(c => (
                  <option key={c.id} value={c.id}>{c.farmer_name} — {c.crop.replace('_',' ')} → {c.destination}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>Product</label>
              <select value={form.input_id || ''} onChange={e => setForm(f => ({ ...f, input_id: e.target.value }))}>
                <option value="">Select product…</option>
                {inputs.map(i => <option key={i.id} value={i.id}>{i.trade_name} ({i.active_ingredient})</option>)}
              </select>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Date & Time *</label>
                <input type="datetime-local" value={form.applied_at || ''} onChange={e => setForm(f => ({ ...f, applied_at: e.target.value }))} required />
              </div>
              <div className="form-group">
                <label>Rate per Ha</label>
                <input type="number" step="0.01" value={form.rate_per_ha || ''} onChange={e => setForm(f => ({ ...f, rate_per_ha: e.target.value }))} />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Unit</label>
                <select value={form.unit || ''} onChange={e => setForm(f => ({ ...f, unit: e.target.value }))}>
                  <option value="">—</option>
                  <option value="L/ha">L/ha</option>
                  <option value="kg/ha">kg/ha</option>
                  <option value="ml/ha">ml/ha</option>
                  <option value="g/ha">g/ha</option>
                </select>
              </div>
              <div className="form-group">
                <label>Reason</label>
                <input value={form.reason || ''} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))} placeholder="e.g. aphid control" />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => { setShowModal(null); setLastCheck(null); setVerdict(null) }}>Close</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Checking…' : 'Check & Save'}</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Add Harvest Modal */}
      {showModal === 'harvest' && (
        <Modal title="Record Harvest" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveHarvest}>
            <div className="form-group">
              <label>Crop Cycle *</label>
              <select value={form.crop_cycle_id || ''} onChange={e => setForm(f => ({ ...f, crop_cycle_id: e.target.value }))} required>
                <option value="">Select cycle…</option>
                {cycles.filter(c => c.status === 'active').map(c => (
                  <option key={c.id} value={c.id}>{c.farmer_name} — {c.crop.replace('_',' ')}</option>
                ))}
              </select>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Harvest Date *</label>
                <input type="datetime-local" value={form.harvested_at || ''} onChange={e => setForm(f => ({ ...f, harvested_at: e.target.value }))} required />
              </div>
              <div className="form-group">
                <label>Quantity (kg) *</label>
                <input type="number" step="0.1" value={form.quantity_kg || ''} onChange={e => setForm(f => ({ ...f, quantity_kg: e.target.value }))} required />
              </div>
            </div>
            <div className="form-group">
              <label>Grade</label>
              <select value={form.grade || ''} onChange={e => setForm(f => ({ ...f, grade: e.target.value }))}>
                <option value="">—</option>
                <option value="Grade 1">Grade 1</option>
                <option value="Grade 2">Grade 2</option>
                <option value="Export">Export</option>
                <option value="Domestic">Domestic</option>
              </select>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Record Harvest'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
