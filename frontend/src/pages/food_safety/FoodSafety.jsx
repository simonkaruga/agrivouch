import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

function StatusBadge({ status }) {
  const map = { pass: 'badge-pass', fail: 'badge-fail', pending: 'badge-warn' }
  return <span className={`badge ${map[status] || 'badge-gray'}`}>{status}</span>
}

export default function FoodSafety() {
  const [tab, setTab] = useState('water')
  const [water, setWater] = useState([])
  const [pests, setPests] = useState([])
  const [dash, setDash] = useState({})
  const [farms, setFarms] = useState([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(null)
  const [form, setForm] = useState({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = () => Promise.all([
    api.get('/food-safety/water'),
    api.get('/food-safety/pest-surveillance'),
    api.get('/food-safety/dashboard'),
    api.get('/farms'),
  ]).then(([w, p, d, f]) => {
    setWater(w.data); setPests(p.data); setDash(d.data); setFarms(f.data)
  }).finally(() => setLoading(false))

  useEffect(() => { load() }, [])

  const saveWater = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try { await api.post('/food-safety/water', form); setShowModal(null); load() }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const savePest = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try { await api.post('/food-safety/pest-surveillance', form); setShowModal(null); load() }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  return (
    <div>
      <div className="page-header">
        <h1>Food Safety</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          {tab === 'water' && <button className="btn-primary btn-sm" onClick={() => { setForm({}); setError(''); setShowModal('water') }}>+ Water Test</button>}
          {tab === 'pests' && <button className="btn-primary btn-sm" onClick={() => { setForm({}); setError(''); setShowModal('pest') }}>+ Pest Record</button>}
        </div>
      </div>

      <div className="stat-grid" style={{ marginBottom: 20 }}>
        {[
          { label: 'Water Tests', value: dash.water_tests },
          { label: 'Water Failures', value: dash.water_failures },
          { label: 'Pest Records', value: dash.pest_records },
          { label: 'Pest Alerts', value: dash.pest_alerts },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value" style={{ fontSize: 24, color: (s.label.includes('Failure') || s.label.includes('Alert')) && s.value > 0 ? 'var(--red)' : 'var(--green)' }}>{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 4, marginBottom: 20 }}>
        {[{ key: 'water', label: `Water (${water.length})` }, { key: 'pests', label: `Pest Surveillance (${pests.length})` }].map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ background: tab === t.key ? 'var(--green)' : 'var(--white)', color: tab === t.key ? '#fff' : 'var(--gray-600)', border: '1px solid var(--gray-200)', borderRadius: 6, padding: '8px 16px', fontSize: 13, fontWeight: 600 }}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="card">
        {loading ? <div className="spinner" /> : (
          <>
            {tab === 'water' && (
              water.length === 0 ? <div className="empty-state">No water test records yet</div> : (
                <table>
                  <thead><tr><th>Farm</th><th>Source</th><th>Tested</th><th>Result</th><th>Notes</th></tr></thead>
                  <tbody>
                    {water.map(w => (
                      <tr key={w.id}>
                        <td style={{ fontWeight: 600 }}>{w.farm_name || '—'}</td>
                        <td style={{ textTransform: 'capitalize' }}>{w.source_type?.replace('_', ' ')}</td>
                        <td style={{ fontSize: 13 }}>{new Date(w.tested_at).toLocaleDateString()}</td>
                        <td><StatusBadge status={w.test_result || 'pending'} /></td>
                        <td style={{ fontSize: 13, color: 'var(--gray-600)' }}>{w.notes || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}
            {tab === 'pests' && (
              pests.length === 0 ? <div className="empty-state">No pest surveillance records yet</div> : (
                <table>
                  <thead><tr><th>Farm</th><th>Pest</th><th>Trap Count</th><th>Observed</th><th>Action</th><th>Alert</th></tr></thead>
                  <tbody>
                    {pests.map(p => (
                      <tr key={p.id}>
                        <td style={{ fontWeight: 600 }}>{p.farm_name || '—'}</td>
                        <td>{p.pest_name}</td>
                        <td>{p.trap_count ?? '—'}</td>
                        <td style={{ fontSize: 13 }}>{new Date(p.observed_at).toLocaleDateString()}</td>
                        <td style={{ fontSize: 13 }}>{p.action_taken || '—'}</td>
                        <td>{p.alert_raised ? <span className="badge badge-fail">Alert</span> : <span className="badge badge-gray">None</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}
          </>
        )}
      </div>

      {showModal === 'water' && (
        <Modal title="Water Test Record" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveWater}>
            <div className="form-row">
              <div className="form-group">
                <label>Farm *</label>
                <select value={form.farm_id || ''} onChange={e => setForm(f => ({ ...f, farm_id: e.target.value }))} required>
                  <option value="">Select farm…</option>
                  {farms.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label>Source Type *</label>
                <select value={form.source_type || ''} onChange={e => setForm(f => ({ ...f, source_type: e.target.value }))} required>
                  <option value="">Select…</option>
                  <option value="borehole">Borehole</option>
                  <option value="river">River</option>
                  <option value="dam">Dam</option>
                  <option value="municipal">Municipal</option>
                  <option value="rainwater">Rainwater</option>
                </select>
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Tested At *</label>
                <input type="date" value={form.tested_at || ''} onChange={e => setForm(f => ({ ...f, tested_at: e.target.value }))} required />
              </div>
              <div className="form-group">
                <label>Result</label>
                <select value={form.test_result || ''} onChange={e => setForm(f => ({ ...f, test_result: e.target.value }))}>
                  <option value="">Pending</option>
                  <option value="pass">Pass</option>
                  <option value="fail">Fail</option>
                </select>
              </div>
            </div>
            <div className="form-group">
              <label>Notes</label>
              <input value={form.notes || ''} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </form>
        </Modal>
      )}

      {showModal === 'pest' && (
        <Modal title="Pest Surveillance Record" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={savePest}>
            <div className="form-row">
              <div className="form-group">
                <label>Farm *</label>
                <select value={form.farm_id || ''} onChange={e => setForm(f => ({ ...f, farm_id: e.target.value }))} required>
                  <option value="">Select farm…</option>
                  {farms.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label>Pest Name *</label>
                <input value={form.pest_name || ''} onChange={e => setForm(f => ({ ...f, pest_name: e.target.value }))} placeholder="e.g. False Codling Moth" required />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Observed At *</label>
                <input type="date" value={form.observed_at || ''} onChange={e => setForm(f => ({ ...f, observed_at: e.target.value }))} required />
              </div>
              <div className="form-group">
                <label>Trap Count</label>
                <input type="number" value={form.trap_count || ''} onChange={e => setForm(f => ({ ...f, trap_count: e.target.value }))} />
              </div>
            </div>
            <div className="form-group">
              <label>Action Taken</label>
              <input value={form.action_taken || ''} onChange={e => setForm(f => ({ ...f, action_taken: e.target.value }))} />
            </div>
            <div className="form-group">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={form.alert_raised || false} onChange={e => setForm(f => ({ ...f, alert_raised: e.target.checked }))} style={{ width: 'auto' }} />
                Raise alert
              </label>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
