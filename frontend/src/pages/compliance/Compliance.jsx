import { useEffect, useState } from 'react'
import api from '../../api/client'

function StatusBadge({ status }) {
  const map = { pass: 'badge-pass', warn: 'badge-warn', fail: 'badge-fail' }
  return <span className={`badge ${map[status] || 'badge-gray'}`}>{status}</span>
}

export default function Compliance() {
  const [tab, setTab] = useState('checks')
  const [checks, setChecks] = useState([])
  const [alerts, setAlerts] = useState([])
  const [rulePacks, setRulePacks] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('')

  useEffect(() => {
    Promise.all([
      api.get('/compliance/checks'),
      api.get('/compliance/alerts'),
      api.get('/compliance/rule-packs'),
    ]).then(([c, a, r]) => {
      setChecks(c.data); setAlerts(a.data); setRulePacks(r.data)
    }).finally(() => setLoading(false))
  }, [])

  const filteredChecks = checks.filter(c =>
    !filter || c.status === filter
  )

  const tabs = [
    { key: 'checks', label: `Checks (${checks.length})` },
    { key: 'alerts', label: `Alerts (${alerts.length})` },
    { key: 'packs', label: `Rule Packs (${rulePacks.length})` },
  ]

  return (
    <div>
      <div className="page-header">
        <h1>Compliance</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          {tab === 'checks' && (
            <select value={filter} onChange={e => setFilter(e.target.value)} style={{ width: 'auto', padding: '8px 12px', fontSize: 13 }}>
              <option value="">All statuses</option>
              <option value="pass">Pass</option>
              <option value="warn">Warn</option>
              <option value="fail">Fail</option>
            </select>
          )}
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
            {tab === 'checks' && (
              filteredChecks.length === 0 ? <div className="empty-state">No compliance checks yet. Record a spray application to trigger a check.</div> : (
                <table>
                  <thead><tr><th>Farmer</th><th>Farm</th><th>Product</th><th>Crop → Dest</th><th>Applied</th><th>Status</th><th>Score</th><th>Violations</th></tr></thead>
                  <tbody>
                    {filteredChecks.map(c => (
                      <tr key={c.id}>
                        <td style={{ fontWeight: 600 }}>{c.farmer_name}</td>
                        <td>{c.farm_name}</td>
                        <td>{c.trade_name || c.active_ingredient || '—'}</td>
                        <td style={{ fontSize: 13 }}>{c.crop?.replace('_',' ')} → {c.destination}</td>
                        <td style={{ fontSize: 13 }}>{new Date(c.applied_at).toLocaleDateString()}</td>
                        <td><StatusBadge status={c.status} /></td>
                        <td>
                          <span style={{ fontWeight: 800, color: c.vouch_score >= 80 ? 'var(--green)' : c.vouch_score >= 50 ? 'var(--amber)' : 'var(--red)' }}>
                            {c.vouch_score}
                          </span>
                        </td>
                        <td style={{ fontSize: 12, maxWidth: 280 }}>
                          {c.violations?.filter(v => v.severity !== 'info').map((v, i) => (
                            <div key={i} style={{ color: v.severity === 'critical' ? 'var(--red)' : 'var(--amber)', marginBottom: 2 }}>
                              ⚠️ {v.message_en ?? v.message}
                            </div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}

            {tab === 'alerts' && (
              alerts.length === 0 ? <div className="empty-state">No alerts</div> : (
                <table>
                  <thead><tr><th>Farmer</th><th>Type</th><th>Message</th><th>Channel</th><th>Status</th><th>Created</th></tr></thead>
                  <tbody>
                    {alerts.map(a => (
                      <tr key={a.id}>
                        <td style={{ fontWeight: 600 }}>{a.farmer_name || '—'}</td>
                        <td><span className={`badge ${a.type === 'banned_chemical' ? 'badge-fail' : 'badge-warn'}`}>{a.type.replace('_',' ')}</span></td>
                        <td style={{ fontSize: 13, maxWidth: 320 }}>{a.message_en}</td>
                        <td><span className="badge badge-gray">{a.channel}</span></td>
                        <td><span className={`badge ${a.status === 'sent' ? 'badge-pass' : a.status === 'failed' ? 'badge-fail' : 'badge-warn'}`}>{a.status}</span></td>
                        <td style={{ fontSize: 13, color: 'var(--gray-400)' }}>{new Date(a.created_at).toLocaleDateString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}

            {tab === 'packs' && (
              <table>
                <thead><tr><th>Crop</th><th>Destination</th><th>Version</th><th>Effective From</th><th>Banned Chemicals</th><th>MRL Rules</th><th>Notes</th></tr></thead>
                <tbody>
                  {rulePacks.map(p => (
                    <tr key={p.id}>
                      <td style={{ fontWeight: 600, textTransform: 'capitalize' }}>{p.crop.replace('_',' ')}</td>
                      <td><span className="badge badge-info">{p.destination}</span></td>
                      <td>{p.version}</td>
                      <td style={{ fontSize: 13 }}>{new Date(p.effective_from).toLocaleDateString()}</td>
                      <td>{p.rules?.banned_chemicals?.length ?? 0}</td>
                      <td>{p.rules?.mrls?.length ?? 0}</td>
                      <td style={{ fontSize: 12, color: 'var(--gray-600)' }}>{p.notes ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>
    </div>
  )
}
