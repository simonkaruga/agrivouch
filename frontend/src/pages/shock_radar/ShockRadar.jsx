import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

const SEVERITY_COLORS = { low: '#3b82f6', medium: '#f59e0b', high: '#ef4444', critical: '#7f1d1d' }
const TYPE_ICONS = { rule_change: '📋', mrl_update: '⚗️', market_disruption: '📉', weather: '🌩️', disease_outbreak: '🦠', logistics_disruption: '🚚', other: '⚠️' }

export default function ShockRadar() {
  const [events, setEvents] = useState([])
  const [summary, setSummary] = useState({})
  const [selected, setSelected] = useState(null)
  const [flagged, setFlagged] = useState([])
  const [showNew, setShowNew] = useState(false)
  const [form, setForm] = useState({
    event_type: 'rule_change', title: '', description: '', severity: 'medium',
    affected_crops: '', affected_markets: '', source: '', effective_from: '', effective_to: ''
  })

  const load = () => Promise.all([
    api.get('/shock-radar').then(r => setEvents(r.data)),
    api.get('/shock-radar/dashboard/summary').then(r => setSummary(r.data)),
  ])

  useEffect(() => { load() }, [])

  const selectEvent = async (e) => {
    setSelected(e)
    const r = await api.get(`/shock-radar/${e.id}/flagged`)
    setFlagged(r.data)
  }

  const createEvent = async () => {
    const payload = {
      ...form,
      affected_crops: form.affected_crops ? form.affected_crops.split(',').map(s => s.trim()) : null,
      affected_markets: form.affected_markets ? form.affected_markets.split(',').map(s => s.trim()) : null,
    }
    await api.post('/shock-radar', payload)
    setShowNew(false)
    load()
  }

  const flagConsignments = async (id) => {
    const r = await api.post(`/shock-radar/${id}/flag-consignments`, {})
    alert(`Flagged ${r.data.flagged} consignment(s)`)
    if (selected?.id === id) {
      const r2 = await api.get(`/shock-radar/${id}/flagged`)
      setFlagged(r2.data)
    }
    load()
  }

  const updateStatus = async (id, status) => {
    await api.patch(`/shock-radar/${id}/status`, { status })
    load()
  }

  return (
    <div>
      <div className="page-header">
        <h1>Shock Radar — M19</h1>
        <button className="btn-primary" onClick={() => setShowNew(true)}>+ Event</button>
      </div>

      <div className="stat-grid" style={{ marginBottom: 24 }}>
        {[
          { label: 'Active Events', value: summary.active_events, color: '#ef4444' },
          { label: 'Critical', value: summary.critical_events, color: '#7f1d1d' },
          { label: 'Monitoring', value: summary.monitoring_events, color: '#f59e0b' },
          { label: 'Resolved', value: summary.resolved_events, color: '#1a7a3c' },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value" style={{ color: s.color }}>{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>Events</h3>
          {events.length === 0 ? <div className="empty-state">No events</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {events.map(e => (
                <div key={e.id} onClick={() => selectEvent(e)}
                  style={{ padding: '12px 14px', borderRadius: 8, cursor: 'pointer',
                    border: `2px solid ${selected?.id === e.id ? SEVERITY_COLORS[e.severity] : 'var(--border)'}`,
                    background: selected?.id === e.id ? SEVERITY_COLORS[e.severity] + '11' : '' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{TYPE_ICONS[e.event_type]} {e.title}</div>
                    <span style={{ background: SEVERITY_COLORS[e.severity] + '22', color: SEVERITY_COLORS[e.severity], padding: '2px 8px', borderRadius: 4, fontSize: 11, fontWeight: 700 }}>
                      {e.severity}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 4 }}>{e.event_type.replace('_', ' ')} · {e.status}</div>
                  {e.description && <div style={{ fontSize: 12, marginTop: 4 }}>{e.description}</div>}
                  <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                    <button className="btn-sm" onClick={ev => { ev.stopPropagation(); flagConsignments(e.id) }}>Flag Consignments</button>
                    {e.status === 'active' && <button className="btn-sm" onClick={ev => { ev.stopPropagation(); updateStatus(e.id, 'monitoring') }}>→ Monitoring</button>}
                    {e.status === 'monitoring' && <button className="btn-sm" onClick={ev => { ev.stopPropagation(); updateStatus(e.id, 'resolved') }}>→ Resolved</button>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>
            {selected ? `Flagged Consignments — ${selected.title}` : 'Flagged Consignments'}
          </h3>
          {!selected ? <div className="empty-state">Select an event</div> :
            flagged.length === 0 ? <div className="empty-state">No consignments flagged yet</div> : (
              <table className="table">
                <thead><tr><th>Consignment</th><th>Destination</th><th>Status</th><th>Flagged</th></tr></thead>
                <tbody>
                  {flagged.map(f => (
                    <tr key={f.consignment_id}>
                      <td>{f.consignment_code}</td>
                      <td>{f.destination}</td>
                      <td>{f.consignment_status}</td>
                      <td style={{ fontSize: 12 }}>{new Date(f.flagged_at).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </div>
      </div>

      {showNew && (
        <Modal title="New Shock Event" onClose={() => setShowNew(false)}>
          <label>Type</label>
          <select value={form.event_type} onChange={e => setForm(f => ({ ...f, event_type: e.target.value }))}>
            {['rule_change','mrl_update','market_disruption','weather','disease_outbreak','logistics_disruption','other'].map(t => (
              <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>
            ))}
          </select>
          <label>Title</label>
          <input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
          <label>Description</label>
          <textarea value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} rows={2} />
          <label>Severity</label>
          <select value={form.severity} onChange={e => setForm(f => ({ ...f, severity: e.target.value }))}>
            {['low','medium','high','critical'].map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <label>Affected Crops (comma-separated)</label>
          <input value={form.affected_crops} onChange={e => setForm(f => ({ ...f, affected_crops: e.target.value }))} placeholder="french_beans, avocado" />
          <label>Affected Markets (comma-separated)</label>
          <input value={form.affected_markets} onChange={e => setForm(f => ({ ...f, affected_markets: e.target.value }))} placeholder="EU, UK" />
          <label>Source</label>
          <input value={form.source} onChange={e => setForm(f => ({ ...f, source: e.target.value }))} placeholder="KEPHIS, EU Commission..." />
          <label>Effective From</label>
          <input type="date" value={form.effective_from} onChange={e => setForm(f => ({ ...f, effective_from: e.target.value }))} />
          <label>Effective To</label>
          <input type="date" value={form.effective_to} onChange={e => setForm(f => ({ ...f, effective_to: e.target.value }))} />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createEvent}>Create</button>
        </Modal>
      )}
    </div>
  )
}
