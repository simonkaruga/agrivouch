import { useEffect, useState } from 'react'
import api from '../../api/client'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts'

function ScoreCircle({ score }) {
  const cls = score >= 80 ? 'score-high' : score >= 50 ? 'score-mid' : 'score-low'
  return <div className={`score-circle ${cls}`}>{score ?? '—'}</div>
}

export default function Dashboard() {
  const [stats, setStats] = useState(null)
  const [dash, setDash] = useState(null)
  const [alerts, setAlerts] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api.get('/admin/stats'),
      api.get('/compliance/dashboard'),
      api.get('/compliance/alerts?status=pending'),
    ]).then(([s, d, a]) => {
      setStats(s.data); setDash(d.data); setAlerts(a.data.slice(0, 5))
    }).finally(() => setLoading(false))
  }, [])

  if (loading) return <div style={{ padding: 32 }}><div className="spinner" /></div>

  const chartData = [
    { name: 'Pass', value: parseInt(dash?.passed_checks || 0), color: '#1a7a3c' },
    { name: 'Warn', value: parseInt(dash?.warned_checks || 0), color: '#d97706' },
    { name: 'Fail', value: parseInt(dash?.failed_checks || 0), color: '#dc2626' },
  ]

  return (
    <div>
      <div className="page-header">
        <h1>Dashboard</h1>
        <span style={{ fontSize: 13, color: 'var(--gray-400)' }}>Phase 1 — Pilot</span>
      </div>

      <div className="stat-grid">
        {[
          { label: 'Farmers', value: stats?.farmers },
          { label: 'Farms', value: stats?.farms },
          { label: 'Lots', value: stats?.lots },
          { label: 'Consignments', value: stats?.consignments },
          { label: 'Pending Alerts', value: stats?.pending_alerts },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value">{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
        <div className="stat-card" style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <ScoreCircle score={dash?.avg_vouch_score} />
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Avg Vouch Score</div>
            <div className="label">Across all checks</div>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>Compliance Checks</h3>
          {dash?.total_applications > 0 ? (
            <ResponsiveContainer width="100%" height={180}>
              <BarChart data={chartData}>
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="value" radius={[4,4,0,0]}>
                  {chartData.map((d, i) => <Cell key={i} fill={d.color} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="empty-state">No applications recorded yet</div>
          )}
        </div>

        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>Pending Alerts</h3>
          {alerts.length === 0 ? (
            <div className="empty-state">No pending alerts 🎉</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {alerts.map(a => (
                <div key={a.id} style={{
                  padding: '10px 12px', borderRadius: 6,
                  background: a.type === 'banned_chemical' ? 'var(--red-light)' : 'var(--amber-light)',
                  fontSize: 13
                }}>
                  <div style={{ fontWeight: 700, marginBottom: 2 }}>{a.farmer_name}</div>
                  <div>{a.message_en}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
