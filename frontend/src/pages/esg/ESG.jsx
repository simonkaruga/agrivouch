import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts'

export default function ESG() {
  const [tab, setTab] = useState('reports')
  const [reports, setReports] = useState([])
  const [carbon, setCarbon] = useState([])
  const [farms, setFarms] = useState([])
  const [dashboard, setDashboard] = useState({})
  const [showReport, setShowReport] = useState(false)
  const [showCarbon, setShowCarbon] = useState(false)
  const [reportForm, setReportForm] = useState({ report_type: 'full_esg', period_start: '', period_end: '' })
  const [carbonForm, setCarbonForm] = useState({ farm_id: '', activity: 'fertiliser', quantity: '', unit: 'kg', co2e_kg: '', recorded_at: '', notes: '' })

  const load = () => Promise.all([
    api.get('/esg/reports').then(r => setReports(r.data)),
    api.get('/esg/carbon').then(r => setCarbon(r.data)),
    api.get('/esg/dashboard').then(r => setDashboard(r.data)),
    api.get('/farms').then(r => setFarms(r.data)),
  ])

  useEffect(() => { load() }, [])

  const createReport = async () => {
    await api.post('/esg/reports', reportForm)
    setShowReport(false)
    load()
  }

  const createCarbon = async () => {
    await api.post('/esg/carbon', carbonForm)
    setShowCarbon(false)
    load()
  }

  const updateStatus = async (id, status) => {
    await api.patch(`/esg/reports/${id}/status`, { status })
    load()
  }

  const STATUS_COLOR = { draft: '#6b7280', submitted: '#3b82f6', verified: '#f59e0b', published: '#1a7a3c' }
  const carbonChart = dashboard.carbon_by_activity || []

  return (
    <div>
      <div className="page-header">
        <h1>Sustainability & ESG — M22</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-primary" onClick={() => setShowReport(true)}>+ ESG Report</button>
          <button className="btn-secondary" onClick={() => setShowCarbon(true)}>+ Carbon Record</button>
        </div>
      </div>

      <div className="stat-grid" style={{ marginBottom: 24 }}>
        {[
          { label: 'Draft', value: dashboard.reports?.draft },
          { label: 'Submitted', value: dashboard.reports?.submitted },
          { label: 'Verified', value: dashboard.reports?.verified },
          { label: 'Published', value: dashboard.reports?.published },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value">{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {['reports', 'carbon'].map(t => (
          <button key={t} onClick={() => setTab(t)} className={tab === t ? 'btn-primary' : 'btn-secondary'} style={{ textTransform: 'capitalize' }}>{t}</button>
        ))}
      </div>

      {tab === 'reports' && (
        <div className="card">
          {reports.length === 0 ? <div className="empty-state">No ESG reports yet</div> : (
            <table className="table">
              <thead><tr><th>Type</th><th>Period</th><th>Status</th><th>Verified By</th><th></th></tr></thead>
              <tbody>
                {reports.map(r => (
                  <tr key={r.id}>
                    <td style={{ textTransform: 'capitalize' }}>{r.report_type.replace('_', ' ')}</td>
                    <td style={{ fontSize: 12 }}>{r.period_start} → {r.period_end}</td>
                    <td>
                      <span style={{ background: STATUS_COLOR[r.status] + '22', color: STATUS_COLOR[r.status], padding: '2px 8px', borderRadius: 4, fontSize: 12, fontWeight: 700 }}>
                        {r.status}
                      </span>
                    </td>
                    <td style={{ fontSize: 12 }}>{r.verified_by || '—'}</td>
                    <td style={{ display: 'flex', gap: 4 }}>
                      {r.status === 'draft' && <button className="btn-sm" onClick={() => updateStatus(r.id, 'submitted')}>Submit</button>}
                      {r.status === 'submitted' && <button className="btn-sm" onClick={() => updateStatus(r.id, 'verified')}>Verify</button>}
                      {r.status === 'verified' && <button className="btn-sm" onClick={() => updateStatus(r.id, 'published')}>Publish</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'carbon' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
          <div className="card">
            <h3 style={{ marginBottom: 16, fontSize: 15 }}>CO₂e by Activity (kg)</h3>
            {carbonChart.length === 0 ? <div className="empty-state">No carbon records yet</div> : (
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={carbonChart}>
                  <XAxis dataKey="activity" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="total_co2e_kg" radius={[4,4,0,0]}>
                    {carbonChart.map((_, i) => <Cell key={i} fill={['#1a7a3c','#3b82f6','#f59e0b','#ef4444','#8b5cf6','#10b981'][i % 6]} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="card">
            <h3 style={{ marginBottom: 16, fontSize: 15 }}>Carbon Records</h3>
            {carbon.length === 0 ? <div className="empty-state">No records yet</div> : (
              <table className="table">
                <thead><tr><th>Farm</th><th>Activity</th><th>Qty</th><th>CO₂e kg</th><th>Date</th></tr></thead>
                <tbody>
                  {carbon.map(c => (
                    <tr key={c.id}>
                      <td>{c.farm_name || '—'}</td>
                      <td>{c.activity}</td>
                      <td>{c.quantity} {c.unit}</td>
                      <td style={{ fontWeight: 600 }}>{c.co2e_kg ?? '—'}</td>
                      <td style={{ fontSize: 12 }}>{c.recorded_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {showReport && (
        <Modal title="New ESG Report" onClose={() => setShowReport(false)}>
          <label>Report Type</label>
          <select value={reportForm.report_type} onChange={e => setReportForm(f => ({ ...f, report_type: e.target.value }))}>
            {['carbon','water','biodiversity','social','full_esg'].map(t => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
          </select>
          <label>Period Start</label>
          <input type="date" value={reportForm.period_start} onChange={e => setReportForm(f => ({ ...f, period_start: e.target.value }))} />
          <label>Period End</label>
          <input type="date" value={reportForm.period_end} onChange={e => setReportForm(f => ({ ...f, period_end: e.target.value }))} />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createReport}>Create</button>
        </Modal>
      )}

      {showCarbon && (
        <Modal title="Log Carbon Record" onClose={() => setShowCarbon(false)}>
          <label>Farm</label>
          <select value={carbonForm.farm_id} onChange={e => setCarbonForm(f => ({ ...f, farm_id: e.target.value }))}>
            <option value="">Select…</option>
            {farms.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <label>Activity</label>
          <select value={carbonForm.activity} onChange={e => setCarbonForm(f => ({ ...f, activity: e.target.value }))}>
            {['fertiliser','fuel','transport','cold_storage','packaging','other'].map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          {[['quantity','Quantity'],['unit','Unit'],['co2e_kg','CO₂e (kg)']].map(([k,l]) => (
            <div key={k}><label>{l}</label><input value={carbonForm[k]} onChange={e => setCarbonForm(f => ({ ...f, [k]: e.target.value }))} /></div>
          ))}
          <label>Date</label>
          <input type="date" value={carbonForm.recorded_at} onChange={e => setCarbonForm(f => ({ ...f, recorded_at: e.target.value }))} />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createCarbon}>Log</button>
        </Modal>
      )}
    </div>
  )
}
