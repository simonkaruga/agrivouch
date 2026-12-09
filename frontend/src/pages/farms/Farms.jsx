import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

export default function Farms() {
  const [farms, setFarms] = useState([])
  const [farmers, setFarmers] = useState([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [showPlot, setShowPlot] = useState(null) // farm object
  const [form, setForm] = useState({ farmer_id: '', name: '', village: '', county: '' })
  const [plotForm, setPlotForm] = useState({ name: '', area_ha: '', land_evidence: 'chiefs_letter', trust_level: 3, lat: '', lng: '' })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = () => Promise.all([
    api.get('/farms'),
    api.get('/farmers')
  ]).then(([f, fa]) => { setFarms(f.data); setFarmers(fa.data) }).finally(() => setLoading(false))

  useEffect(() => { load() }, [])

  const save = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try {
      await api.post('/farms', form)
      setShowAdd(false)
      setForm({ farmer_id: '', name: '', village: '', county: '' })
      load()
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save')
    } finally { setSaving(false) }
  }

  const savePlot = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try {
      await api.post(`/farms/${showPlot.id}/plots`, plotForm)
      setShowPlot(null)
      setPlotForm({ name: '', area_ha: '', land_evidence: 'chiefs_letter', trust_level: 3, lat: '', lng: '' })
      load()
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save plot')
    } finally { setSaving(false) }
  }

  return (
    <div>
      <div className="page-header">
        <h1>Farms ({farms.length})</h1>
        <button className="btn-primary" onClick={() => setShowAdd(true)}>+ Add Farm</button>
      </div>

      <div className="card">
        {loading ? <div className="spinner" /> : farms.length === 0 ? (
          <div className="empty-state">No farms registered yet</div>
        ) : (
          <table>
            <thead>
              <tr><th>Farm</th><th>Farmer</th><th>Village</th><th>County</th><th>Plots</th><th>Added</th><th></th></tr>
            </thead>
            <tbody>
              {farms.map(f => (
                <tr key={f.id}>
                  <td style={{ fontWeight: 600 }}>{f.name}</td>
                  <td>{f.farmer_name}</td>
                  <td>{f.village || '—'}</td>
                  <td>{f.county || '—'}</td>
                  <td>{f.plot_count}</td>
                  <td style={{ color: 'var(--gray-400)', fontSize: 13 }}>{new Date(f.created_at).toLocaleDateString()}</td>
                  <td>
                    <button className="btn-secondary btn-sm" onClick={() => { setShowPlot(f); setError('') }}>+ Plot</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showAdd && (
        <Modal title="Add Farm" onClose={() => setShowAdd(false)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={save}>
            <div className="form-group">
              <label>Farmer *</label>
              <select value={form.farmer_id} onChange={e => setForm(f => ({ ...f, farmer_id: e.target.value }))} required>
                <option value="">Select farmer…</option>
                {farmers.map(f => <option key={f.id} value={f.id}>{f.name} — {f.phone || f.location_name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label>Farm Name *</label>
              <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Village</label>
                <input value={form.village} onChange={e => setForm(f => ({ ...f, village: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>County</label>
                <input value={form.county} onChange={e => setForm(f => ({ ...f, county: e.target.value }))} />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowAdd(false)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Add Farm'}</button>
            </div>
          </form>
        </Modal>
      )}

      {showPlot && (
        <Modal title={`Add Plot — ${showPlot.name}`} onClose={() => setShowPlot(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={savePlot}>
            <div className="form-row">
              <div className="form-group">
                <label>Plot Name *</label>
                <input value={plotForm.name} onChange={e => setPlotForm(f => ({ ...f, name: e.target.value }))} required />
              </div>
              <div className="form-group">
                <label>Area (ha)</label>
                <input type="number" step="0.01" value={plotForm.area_ha} onChange={e => setPlotForm(f => ({ ...f, area_ha: e.target.value }))} />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Land Evidence</label>
                <select value={plotForm.land_evidence} onChange={e => setPlotForm(f => ({ ...f, land_evidence: e.target.value }))}>
                  <option value="title_deed">Title Deed</option>
                  <option value="lease">Lease</option>
                  <option value="chiefs_letter">Chief's Letter</option>
                  <option value="cooperative_endorsement">Cooperative Endorsement</option>
                  <option value="field_verification">Field Verification</option>
                </select>
              </div>
              <div className="form-group">
                <label>Trust Level (1–5)</label>
                <select value={plotForm.trust_level} onChange={e => setPlotForm(f => ({ ...f, trust_level: parseInt(e.target.value) }))}>
                  {[1,2,3,4,5].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Latitude</label>
                <input type="number" step="0.000001" value={plotForm.lat} onChange={e => setPlotForm(f => ({ ...f, lat: e.target.value }))} placeholder="e.g. -0.4833" />
              </div>
              <div className="form-group">
                <label>Longitude</label>
                <input type="number" step="0.000001" value={plotForm.lng} onChange={e => setPlotForm(f => ({ ...f, lng: e.target.value }))} placeholder="e.g. 37.2833" />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowPlot(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Add Plot'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
