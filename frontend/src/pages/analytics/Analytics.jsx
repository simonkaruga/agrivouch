import { useEffect, useState } from 'react'
import api from '../../api/client'
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip,
  ResponsiveContainer, Cell, Legend
} from 'recharts'

const RISK_COLOR = { high: '#ef4444', medium: '#f59e0b', low: '#1a7a3c' }

export default function Analytics() {
  const [tab, setTab] = useState('exporter')
  const [exporter, setExporter] = useState(null)
  const [trend, setTrend] = useState([])
  const [topFarms, setTopFarms] = useState([])
  const [rejTrend, setRejTrend] = useState([])
  const [regulator, setRegulator] = useState(null)
  const [earlyWarning, setEarlyWarning] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api.get('/analytics/exporter').then(r => setExporter(r.data)),
      api.get('/analytics/compliance-trend').then(r => setTrend(r.data)),
      api.get('/analytics/top-farms').then(r => setTopFarms(r.data)),
      api.get('/analytics/rejection-trend').then(r => setRejTrend(r.data)),
      api.get('/analytics/regulator').then(r => setRegulator(r.data)),
      api.get('/analytics/early-warning').then(r => setEarlyWarning(r.data.features || [])),
    ]).finally(() => setLoading(false))
  }, [])

  if (loading) return <div style={{ padding: 32 }}><div className="spinner" /></div>

  const lotsByStatus = exporter?.lots_by_status || []

  return (
    <div>
      <div className="page-header">
        <h1>Analytics — M11</h1>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
        {['exporter', 'regulator', 'early-warning'].map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={tab === t ? 'btn-primary' : 'btn-secondary'}
            style={{ textTransform: 'capitalize' }}>{t.replace('-', ' ')}</button>
        ))}
      </div>

      {tab === 'exporter' && (
        <>
          <div className="stat-grid" style={{ marginBottom: 24 }}>
            {[
              { label: 'Farmers', value: exporter?.overview?.farmers },
              { label: 'Farms', value: exporter?.overview?.farms },
              { label: 'Lots', value: exporter?.overview?.lots },
              { label: 'Consignments', value: exporter?.overview?.consignments },
              { label: 'Workers', value: exporter?.overview?.workers },
              { label: 'Avg Vouch Score', value: exporter?.compliance?.avg_vouch_score },
              { label: 'Open Incidents', value: exporter?.incidents?.open_incidents },
              { label: 'Trained Farmers', value: exporter?.training?.trained_farmers },
            ].map(s => (
              <div className="stat-card" key={s.label}>
                <div className="value">{s.value ?? 0}</div>
                <div className="label">{s.label}</div>
              </div>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginBottom: 20 }}>
            <div className="card">
              <h3 style={{ marginBottom: 16, fontSize: 15 }}>Compliance Trend (12 months)</h3>
              {trend.length === 0 ? <div className="empty-state">No data yet</div> : (
                <ResponsiveContainer width="100%" height={200}>
                  <LineChart data={trend}>
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip /><Legend />
                    <Line type="monotone" dataKey="avg_score" stroke="#1a7a3c" name="Avg Score" dot={false} strokeWidth={2} />
                    <Line type="monotone" dataKey="passed" stroke="#3b82f6" name="Passed" dot={false} />
                    <Line type="monotone" dataKey="failed" stroke="#ef4444" name="Failed" dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
            <div className="card">
              <h3 style={{ marginBottom: 16, fontSize: 15 }}>Lots by Status</h3>
              {lotsByStatus.length === 0 ? <div className="empty-state">No lots yet</div> : (
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={lotsByStatus}>
                    <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" radius={[4,4,0,0]}>
                      {lotsByStatus.map((_, i) => <Cell key={i} fill={['#1a7a3c','#3b82f6','#f59e0b','#ef4444','#8b5cf6','#10b981'][i % 6]} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
            <div className="card">
              <h3 style={{ marginBottom: 16, fontSize: 15 }}>Top Farms by Vouch Score</h3>
              {topFarms.length === 0 ? <div className="empty-state">No farm data yet</div> : (
                <table className="table">
                  <thead><tr><th>Farm</th><th>Avg Score</th><th>Checks</th></tr></thead>
                  <tbody>
                    {topFarms.map(f => (
                      <tr key={f.id}>
                        <td>{f.name}</td>
                        <td><span style={{ fontWeight: 700, color: f.avg_score >= 80 ? '#1a7a3c' : f.avg_score >= 50 ? '#d97706' : '#ef4444' }}>{f.avg_score}</span></td>
                        <td>{f.checks}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="card">
              <h3 style={{ marginBottom: 16, fontSize: 15 }}>Rejection Trend (12 months)</h3>
              {rejTrend.length === 0 ? <div className="empty-state">No incidents yet</div> : (
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={rejTrend}>
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#ef4444" radius={[4,4,0,0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </>
      )}

      {tab === 'regulator' && regulator && (
        <>
          <div className="stat-grid" style={{ marginBottom: 24 }}>
            {[
              { label: 'Farms', value: regulator.sector?.farms },
              { label: 'Farmers', value: regulator.sector?.farmers },
              { label: 'Total Ha', value: Number(regulator.sector?.total_ha || 0).toFixed(1) },
              { label: 'Crop Cycles', value: regulator.sector?.crop_cycles },
              { label: 'Avg Vouch Score', value: regulator.compliance?.avg_vouch_score },
              { label: 'Counties Covered', value: regulator.compliance?.counties_covered },
              { label: 'Trained Farmers', value: regulator.training?.trained_farmers },
              { label: 'Training Completions', value: regulator.training?.completions },
            ].map(s => (
              <div className="stat-card" key={s.label}>
                <div className="value">{s.value ?? 0}</div>
                <div className="label">{s.label}</div>
              </div>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
            <div className="card">
              <h3 style={{ marginBottom: 16, fontSize: 15 }}>EUDR Status</h3>
              {(regulator.eudr_by_status || []).length === 0 ? <div className="empty-state">No EUDR checks yet</div> : (
                <table className="table">
                  <thead><tr><th>Status</th><th>Plots</th></tr></thead>
                  <tbody>
                    {regulator.eudr_by_status.map(e => (
                      <tr key={e.status}>
                        <td style={{ textTransform: 'capitalize', fontWeight: 600,
                          color: e.status === 'pass' ? '#1a7a3c' : e.status === 'fail' ? '#ef4444' : '#d97706' }}>
                          {e.status}
                        </td>
                        <td>{e.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="card">
              <h3 style={{ marginBottom: 16, fontSize: 15 }}>Compliance Summary</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {[
                  { label: 'Passed checks', value: regulator.compliance?.passed, color: '#1a7a3c' },
                  { label: 'Failed checks', value: regulator.compliance?.failed, color: '#ef4444' },
                ].map(s => (
                  <div key={s.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: 'var(--gray-50)', borderRadius: 6 }}>
                    <span style={{ fontSize: 13 }}>{s.label}</span>
                    <span style={{ fontWeight: 700, color: s.color }}>{s.value ?? 0}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'early-warning' && (
        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>Early-Warning Map — Farm Risk Tiers</h3>
          {earlyWarning.length === 0 ? <div className="empty-state">No farm data yet</div> : (
            <table className="table">
              <thead>
                <tr><th>Farm</th><th>Farmer</th><th>County</th><th>Risk</th><th>Vouch Score</th><th>Fails</th><th>Warns</th><th>Last Check</th></tr>
              </thead>
              <tbody>
                {earlyWarning.map(f => (
                  <tr key={f.farm_id}>
                    <td style={{ fontWeight: 600 }}>{f.farm_name}</td>
                    <td>{f.farmer_name}</td>
                    <td>{f.county || '—'}</td>
                    <td>
                      <span style={{
                        background: RISK_COLOR[f.risk_tier] + '22',
                        color: RISK_COLOR[f.risk_tier],
                        padding: '2px 8px', borderRadius: 4, fontSize: 12, fontWeight: 700,
                        textTransform: 'uppercase'
                      }}>{f.risk_tier}</span>
                    </td>
                    <td style={{ fontWeight: 700 }}>{f.avg_vouch_score ?? '—'}</td>
                    <td style={{ color: '#ef4444', fontWeight: f.failed_checks > 0 ? 700 : 400 }}>{f.failed_checks}</td>
                    <td style={{ color: '#d97706' }}>{f.warned_checks}</td>
                    <td style={{ fontSize: 12 }}>{f.last_check ? new Date(f.last_check).toLocaleDateString() : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}
