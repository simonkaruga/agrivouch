import { useEffect, useState } from 'react'
import api from '../../api/client'
import { useAuth } from '../../context/AuthContext'

function StatusBadge({ status }) {
  const map = { pass: 'badge-pass', warn: 'badge-warn', fail: 'badge-fail' }
  return <span className={`badge ${map[status] || 'badge-gray'}`}>{status}</span>
}

function RulePackConsole({ packs, onChange }) {
  const current = packs.filter(p => !p.effective_to)
  const [packId, setPackId] = useState('')
  const [csv, setCsv] = useState('')
  const [pcpb, setPcpb] = useState('')
  const [rows, setRows] = useState([])
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const target = packId || current[0]?.id || ''

  const run = async (fn) => {
    setBusy(true); setRows([]); setMsg('')
    try { setMsg(await fn()); onChange() }
    catch (e) { setRows(e.response?.data?.rows ?? []); setMsg(e.response?.data?.error || 'Request failed') }
    finally { setBusy(false) }
  }
  const importMrl = () => run(async () => {
    const { data } = await api.post(`/compliance/rule-packs/${target}/import`, { csv })
    setCsv(''); return `Imported version ${data.version} (unverified). It now applies from today.`
  })
  const importPcpb = () => run(async () => {
    const { data } = await api.post('/compliance/pcpb/import', { csv: pcpb })
    setPcpb(''); return `${data.imported} PCPB registration rows imported.`
  })

  return (
    <div className="card" style={{ marginTop: 16, background: 'var(--gray-50)' }}>
      <h3 style={{ marginTop: 0 }}>Rule pack console (platform admin)</h3>
      <p style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 0 }}>Whole files only: any bad line rejects the import. See docs/rule-pack-import.md for the templates.</p>
      {msg && <div className={`alert-banner ${rows.length || /fail|reject/i.test(msg) ? 'error' : 'success'}`}>{msg}
        {rows.length > 0 && <ul className="row-errors">{rows.map(r => <li key={r.row}>Line {r.row}: {r.message}</li>)}</ul>}
      </div>}
      <div className="form-row">
        <div className="form-group">
          <label htmlFor="mrl-pack">Pack to replace</label>
          <select id="mrl-pack" value={target} onChange={e => setPackId(e.target.value)}>
            {current.map(p => <option key={p.id} value={p.id}>{p.crop.replace('_', ' ')} → {p.destination} ({p.version})</option>)}
          </select>
        </div>
      </div>
      <div className="form-group">
        <label htmlFor="mrl-csv">MRL CSV</label>
        <textarea id="mrl-csv" rows={5} value={csv} onChange={e => setCsv(e.target.value)} style={{ fontFamily: 'monospace', fontSize: 12 }}
          placeholder="active_ingredient,status,mrl_mg_kg,phi_days,source,source_url,effective_from" />
      </div>
      <button className="btn-primary btn-sm" onClick={importMrl} disabled={busy || !csv.trim() || !target}>Import new version</button>
      <div className="form-group" style={{ marginTop: 16 }}>
        <label htmlFor="pcpb-csv">PCPB register CSV</label>
        <textarea id="pcpb-csv" rows={4} value={pcpb} onChange={e => setPcpb(e.target.value)} style={{ fontFamily: 'monospace', fontSize: 12 }}
          placeholder="active_ingredient,crop,registered,reg_no,trade_name" />
      </div>
      <button className="btn-secondary btn-sm" onClick={importPcpb} disabled={busy || !pcpb.trim()}>Import PCPB register</button>
    </div>
  )
}

export default function Compliance() {
  const { user } = useAuth() ?? {}
  const isPlatform = user?.org_type === 'agrivouch'
  const [tab, setTab] = useState('checks')
  const [checks, setChecks] = useState([])
  const [alerts, setAlerts] = useState([])
  const [rulePacks, setRulePacks] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('')

  const reloadPacks = () => api.get('/compliance/rule-packs').then(r => setRulePacks(r.data))
  const verify = async (id) => { await api.post(`/compliance/rule-packs/${id}/verify`); reloadPacks() }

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
              <>
                <table>
                  <thead><tr><th>Crop</th><th>Destination</th><th>Version</th><th>In force</th><th>Status</th><th>Notes</th>{isPlatform && <th></th>}</tr></thead>
                  <tbody>
                    {rulePacks.map(p => (
                      <tr key={p.id} style={p.effective_to ? { opacity: 0.55 } : undefined}>
                        <td style={{ fontWeight: 600, textTransform: 'capitalize' }}>{p.crop.replace('_',' ')}</td>
                        <td><span className="badge badge-info">{p.destination}</span></td>
                        <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{p.version}</td>
                        <td style={{ fontSize: 13 }}>{new Date(p.effective_from).toLocaleDateString()}{p.effective_to ? ` – ${new Date(p.effective_to).toLocaleDateString()}` : ' – now'}</td>
                        <td>{p.verification_status === 'verified'
                          ? <span className="badge badge-pass" title={p.verified_at ? `Verified ${new Date(p.verified_at).toLocaleDateString()}` : ''}>Verified</span>
                          : <span className="badge-unverified">Unverified</span>}</td>
                        <td style={{ fontSize: 12, color: 'var(--gray-600)' }}>{p.notes ?? '—'}</td>
                        {isPlatform && <td>{p.verification_status !== 'verified' && <button className="btn-secondary btn-sm" onClick={() => verify(p.id)}>Verify</button>}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {isPlatform && <RulePackConsole packs={rulePacks} onChange={reloadPacks} />}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
