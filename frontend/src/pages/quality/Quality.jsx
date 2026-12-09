import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

function StatusBadge({ status }) {
  const map = { passed: 'badge-pass', failed: 'badge-fail', pending: 'badge-warn', submitted: 'badge-info', results_received: 'badge-info' }
  return <span className={`badge ${map[status] || 'badge-gray'}`}>{status?.replace(/_/g, ' ')}</span>
}

export default function Quality() {
  const [tab, setTab] = useState('samples')
  const [samples, setSamples] = useState([])
  const [farms, setFarms] = useState([])
  const [lots, setLots] = useState([])
  const [dash, setDash] = useState({})
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(null)
  const [form, setForm] = useState({})
  const [resultForm, setResultForm] = useState({ residues: [] })
  const [selectedSample, setSelectedSample] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = () => Promise.all([
    api.get('/quality/samples'),
    api.get('/quality/dashboard'),
    api.get('/farms'),
    api.get('/traceability/lots'),
  ]).then(([s, d, f, l]) => {
    setSamples(s.data); setDash(d.data); setFarms(f.data); setLots(l.data)
  }).finally(() => setLoading(false))

  useEffect(() => { load() }, [])

  const saveSample = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try { await api.post('/quality/samples', form); setShowModal(null); load() }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const saveResults = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try {
      await api.patch(`/quality/samples/${selectedSample.id}/results`, { results: resultForm })
      setShowModal(null); setSelectedSample(null); load()
    }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const addResidue = () => setResultForm(f => ({ ...f, residues: [...f.residues, { active_ingredient: '', detected_mg_kg: '', mrl_mg_kg: '' }] }))
  const updateResidue = (i, field, val) => setResultForm(f => {
    const r = [...f.residues]; r[i] = { ...r[i], [field]: val }; return { ...f, residues: r }
  })

  return (
    <div>
      <div className="page-header">
        <h1>Quality & Lab</h1>
        {tab === 'samples' && <button className="btn-primary btn-sm" onClick={() => { setForm({}); setError(''); setShowModal('sample') }}>+ Request Sample</button>}
      </div>

      <div className="stat-grid" style={{ marginBottom: 20 }}>
        {[
          { label: 'Total Samples', value: dash.total_samples },
          { label: 'Passed', value: dash.passed },
          { label: 'Failed', value: dash.failed },
          { label: 'Pending', value: dash.pending },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value" style={{ fontSize: 24, color: s.label === 'Failed' && s.value > 0 ? 'var(--red)' : 'var(--green)' }}>{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </div>

      <div className="card">
        {loading ? <div className="spinner" /> : samples.length === 0 ? (
          <div className="empty-state">No lab samples yet. Request a sample to track residue results.</div>
        ) : (
          <table>
            <thead><tr><th>Ref</th><th>Crop</th><th>Farm</th><th>Lot</th><th>Lab</th><th>Sampled</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {samples.map(s => (
                <tr key={s.id}>
                  <td style={{ fontFamily: 'monospace', fontWeight: 700 }}>{s.sample_ref}</td>
                  <td style={{ textTransform: 'capitalize' }}>{s.crop?.replace('_', ' ')}</td>
                  <td>{s.farm_name || '—'}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{s.lot_code || '—'}</td>
                  <td style={{ fontSize: 13 }}>{s.lab_name || '—'}</td>
                  <td style={{ fontSize: 13 }}>{new Date(s.sampled_at).toLocaleDateString()}</td>
                  <td><StatusBadge status={s.status} /></td>
                  <td>
                    {(s.status === 'pending' || s.status === 'submitted') && (
                      <button className="btn-secondary btn-sm" onClick={() => { setSelectedSample(s); setResultForm({ residues: [] }); setError(''); setShowModal('results') }}>
                        Enter Results
                      </button>
                    )}
                    {s.results && (
                      <span style={{ fontSize: 12, color: 'var(--gray-400)' }}>{s.results.residues?.length ?? 0} residues</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showModal === 'sample' && (
        <Modal title="Request Lab Sample" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveSample}>
            <div className="form-row">
              <div className="form-group">
                <label>Sample Ref *</label>
                <input value={form.sample_ref || ''} onChange={e => setForm(f => ({ ...f, sample_ref: e.target.value }))} placeholder="e.g. LAB-2026-001" required />
              </div>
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
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Farm</label>
                <select value={form.farm_id || ''} onChange={e => setForm(f => ({ ...f, farm_id: e.target.value }))}>
                  <option value="">Select farm…</option>
                  {farms.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label>Lot</label>
                <select value={form.lot_id || ''} onChange={e => setForm(f => ({ ...f, lot_id: e.target.value }))}>
                  <option value="">Select lot…</option>
                  {lots.map(l => <option key={l.id} value={l.id}>{l.lot_code}</option>)}
                </select>
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Sampled At *</label>
                <input type="date" value={form.sampled_at || ''} onChange={e => setForm(f => ({ ...f, sampled_at: e.target.value }))} required />
              </div>
              <div className="form-group">
                <label>Lab Name</label>
                <input value={form.lab_name || ''} onChange={e => setForm(f => ({ ...f, lab_name: e.target.value }))} placeholder="e.g. Intertek Nairobi" />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Request Sample'}</button>
            </div>
          </form>
        </Modal>
      )}

      {showModal === 'results' && selectedSample && (
        <Modal title={`Enter Results — ${selectedSample.sample_ref}`} onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveResults}>
            <div style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <label style={{ margin: 0 }}>Residues detected</label>
                <button type="button" className="btn-secondary btn-sm" onClick={addResidue}>+ Add Residue</button>
              </div>
              {resultForm.residues.map((r, i) => (
                <div key={i} className="form-row" style={{ marginBottom: 8 }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <input placeholder="Active ingredient" value={r.active_ingredient} onChange={e => updateResidue(i, 'active_ingredient', e.target.value)} />
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <input type="number" step="0.001" placeholder="Detected mg/kg" value={r.detected_mg_kg} onChange={e => updateResidue(i, 'detected_mg_kg', parseFloat(e.target.value))} />
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <input type="number" step="0.001" placeholder="MRL mg/kg" value={r.mrl_mg_kg} onChange={e => updateResidue(i, 'mrl_mg_kg', parseFloat(e.target.value))} />
                  </div>
                </div>
              ))}
              {resultForm.residues.length === 0 && <div style={{ fontSize: 13, color: 'var(--gray-400)' }}>No residues detected — result will be marked as passed.</div>}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save Results'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
