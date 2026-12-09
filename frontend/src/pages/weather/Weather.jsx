import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

const SEV_COLOR = { watch: '#3b82f6', warning: '#ef4444', advisory: '#f59e0b' }
const TYPE_ICON = { frost: '🧊', drought: '☀️', heavy_rain: '🌧️', hail: '⛈️', wind: '💨', heat_stress: '🌡️', flood: '🌊' }

export default function Weather() {
  const [tab, setTab] = useState('alerts')
  const [alerts, setAlerts] = useState([])
  const [readings, setReadings] = useState([])
  const [farms, setFarms] = useState([])
  const [dashboard, setDashboard] = useState({})
  const [showAlert, setShowAlert] = useState(false)
  const [showReading, setShowReading] = useState(false)
  const [alertForm, setAlertForm] = useState({ county: '', alert_type: 'heavy_rain', severity: 'advisory', title: '', description: '', valid_from: '', valid_to: '' })
  const [readingForm, setReadingForm] = useState({ farm_id: '', recorded_at: '', temp_c: '', humidity_pct: '', rainfall_mm: '', wind_kmh: '' })

  const load = () => Promise.all([
    api.get('/weather/alerts').then(r => setAlerts(r.data)),
    api.get('/weather/readings').then(r => setReadings(r.data)),
    api.get('/weather/dashboard').then(r => setDashboard(r.data)),
    api.get('/farms').then(r => setFarms(r.data)),
  ])

  useEffect(() => { load() }, [])

  const createAlert = async () => {
    await api.post('/weather/alerts', alertForm)
    setShowAlert(false)
    load()
  }

  const createReading = async () => {
    await api.post('/weather/readings', readingForm)
    setShowReading(false)
    load()
  }

  return (
    <div>
      <div className="page-header">
        <h1>Weather Intelligence — M20</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-primary" onClick={() => setShowAlert(true)}>+ Alert</button>
          <button className="btn-secondary" onClick={() => setShowReading(true)}>+ Reading</button>
        </div>
      </div>

      <div className="stat-grid" style={{ marginBottom: 24 }}>
        {[
          { label: 'Active Alerts', value: dashboard.active_alerts, color: '#ef4444' },
          { label: 'Warnings', value: dashboard.warnings, color: '#dc2626' },
          { label: 'Advisories', value: dashboard.advisories, color: '#f59e0b' },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value" style={{ color: s.color }}>{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {['alerts', 'readings'].map(t => (
          <button key={t} onClick={() => setTab(t)} className={tab === t ? 'btn-primary' : 'btn-secondary'} style={{ textTransform: 'capitalize' }}>{t}</button>
        ))}
      </div>

      {tab === 'alerts' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {alerts.length === 0 ? <div className="card"><div className="empty-state">No weather alerts</div></div> :
            alerts.map(a => (
              <div key={a.id} className="card" style={{ borderLeft: `4px solid ${SEV_COLOR[a.severity]}`, padding: '14px 18px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{TYPE_ICON[a.alert_type]} {a.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 2 }}>{a.county} · {a.alert_type.replace('_', ' ')} · Source: {a.source}</div>
                    {a.description && <div style={{ fontSize: 13, marginTop: 6 }}>{a.description}</div>}
                    <div style={{ fontSize: 12, marginTop: 6, color: 'var(--gray-400)' }}>
                      {new Date(a.valid_from).toLocaleDateString()} {a.valid_to ? `→ ${new Date(a.valid_to).toLocaleDateString()}` : ''}
                    </div>
                  </div>
                  <span style={{ background: SEV_COLOR[a.severity] + '22', color: SEV_COLOR[a.severity], padding: '3px 10px', borderRadius: 4, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>
                    {a.severity}
                  </span>
                </div>
              </div>
            ))}
        </div>
      )}

      {tab === 'readings' && (
        <div className="card">
          {readings.length === 0 ? <div className="empty-state">No readings yet</div> : (
            <table className="table">
              <thead><tr><th>Farm</th><th>Temp °C</th><th>Humidity %</th><th>Rainfall mm</th><th>Wind km/h</th><th>Recorded</th></tr></thead>
              <tbody>
                {readings.map(r => (
                  <tr key={r.id}>
                    <td>{r.farm_name || '—'}</td>
                    <td style={{ color: r.temp_c > 35 ? '#ef4444' : r.temp_c < 5 ? '#3b82f6' : 'inherit', fontWeight: 600 }}>{r.temp_c ?? '—'}</td>
                    <td>{r.humidity_pct ?? '—'}</td>
                    <td style={{ color: r.rainfall_mm > 50 ? '#ef4444' : 'inherit' }}>{r.rainfall_mm ?? '—'}</td>
                    <td>{r.wind_kmh ?? '—'}</td>
                    <td style={{ fontSize: 12 }}>{new Date(r.recorded_at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {showAlert && (
        <Modal title="New Weather Alert" onClose={() => setShowAlert(false)}>
          <label>County</label>
          <input value={alertForm.county} onChange={e => setAlertForm(f => ({ ...f, county: e.target.value }))} placeholder="e.g. Meru" />
          <label>Type</label>
          <select value={alertForm.alert_type} onChange={e => setAlertForm(f => ({ ...f, alert_type: e.target.value }))}>
            {['frost','drought','heavy_rain','hail','wind','heat_stress','flood'].map(t => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
          </select>
          <label>Severity</label>
          <select value={alertForm.severity} onChange={e => setAlertForm(f => ({ ...f, severity: e.target.value }))}>
            {['watch','warning','advisory'].map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <label>Title</label>
          <input value={alertForm.title} onChange={e => setAlertForm(f => ({ ...f, title: e.target.value }))} />
          <label>Description</label>
          <textarea value={alertForm.description} onChange={e => setAlertForm(f => ({ ...f, description: e.target.value }))} rows={2} />
          <label>Valid From</label>
          <input type="datetime-local" value={alertForm.valid_from} onChange={e => setAlertForm(f => ({ ...f, valid_from: e.target.value }))} />
          <label>Valid To</label>
          <input type="datetime-local" value={alertForm.valid_to} onChange={e => setAlertForm(f => ({ ...f, valid_to: e.target.value }))} />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createAlert}>Create</button>
        </Modal>
      )}

      {showReading && (
        <Modal title="Log Weather Reading" onClose={() => setShowReading(false)}>
          <label>Farm</label>
          <select value={readingForm.farm_id} onChange={e => setReadingForm(f => ({ ...f, farm_id: e.target.value }))}>
            <option value="">Select…</option>
            {farms.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <label>Recorded At</label>
          <input type="datetime-local" value={readingForm.recorded_at} onChange={e => setReadingForm(f => ({ ...f, recorded_at: e.target.value }))} />
          {[['temp_c','Temp °C'],['humidity_pct','Humidity %'],['rainfall_mm','Rainfall mm'],['wind_kmh','Wind km/h']].map(([k,l]) => (
            <div key={k}><label>{l}</label><input type="number" value={readingForm[k]} onChange={e => setReadingForm(f => ({ ...f, [k]: e.target.value }))} /></div>
          ))}
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createReading}>Log</button>
        </Modal>
      )}
    </div>
  )
}
