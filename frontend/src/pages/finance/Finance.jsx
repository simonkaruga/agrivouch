import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

const STATUS_COLORS = { draft: '#6b7280', shared: '#3b82f6', under_review: '#f59e0b', approved: '#1a7a3c', declined: '#ef4444', expired: '#9ca3af' }

export default function Finance() {
  const [packages, setPackages] = useState([])
  const [farmers, setFarmers] = useState([])
  const [passport, setPassport] = useState(null)
  const [showNew, setShowNew] = useState(false)
  const [form, setForm] = useState({ farmer_id: '', package_type: 'credit_score', shared_with: '', valid_until: '' })

  const load = () => Promise.all([
    api.get('/finance').then(r => setPackages(r.data)),
    api.get('/farmers').then(r => setFarmers(r.data)),
  ])

  useEffect(() => { load() }, [])

  const createPackage = async () => {
    await api.post('/finance', form)
    setShowNew(false)
    load()
  }

  const updateStatus = async (id, status) => {
    await api.patch(`/finance/${id}/status`, { status })
    load()
  }

  const viewPassport = async (farmer_id) => {
    const r = await api.get(`/finance/passport/${farmer_id}`)
    setPassport(r.data)
  }

  const exportPackage = async (id) => {
    const r = await api.get(`/finance/${id}/export`)
    const blob = new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = `finance-package-${id}.json`; a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div>
      <div className="page-header">
        <h1>Finance Enablement — M10</h1>
        <button className="btn-primary" onClick={() => setShowNew(true)}>+ Finance Package</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 20 }}>
        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>Finance Packages</h3>
          {packages.length === 0 ? <div className="empty-state">No packages yet</div> : (
            <table className="table">
              <thead><tr><th>Farmer</th><th>Type</th><th>Shared With</th><th>Status</th><th>Valid Until</th><th></th></tr></thead>
              <tbody>
                {packages.map(p => (
                  <tr key={p.id}>
                    <td>
                      <button className="btn-link" onClick={() => viewPassport(p.farmer_id)}>{p.farmer_name}</button>
                    </td>
                    <td style={{ fontSize: 12 }}>{p.package_type.replace('_', ' ')}</td>
                    <td style={{ fontSize: 12 }}>{p.shared_with || '—'}</td>
                    <td>
                      <span style={{ background: STATUS_COLORS[p.status] + '22', color: STATUS_COLORS[p.status], padding: '2px 8px', borderRadius: 4, fontSize: 12, fontWeight: 700 }}>
                        {p.status}
                      </span>
                    </td>
                    <td style={{ fontSize: 12 }}>{p.valid_until || '—'}</td>
                    <td>
                      {p.status === 'draft' && <button className="btn-sm" onClick={() => updateStatus(p.id, 'shared')}>Share</button>}
                      {p.status === 'shared' && <button className="btn-sm" onClick={() => updateStatus(p.id, 'under_review')}>Mark Review</button>}
                      {['shared','under_review','approved'].includes(p.status) && (
                        <button className="btn-sm" style={{ marginLeft: 4 }} onClick={() => exportPackage(p.id)}>Export</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>Financial Passport</h3>
          {!passport ? <div className="empty-state">Click a farmer name to view passport</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{passport.farmer?.name}</div>
              <div style={{ fontSize: 12, color: 'var(--gray-400)' }}>{passport.farmer?.location_name}</div>
              <div className="stat-card" style={{ padding: '10px 14px' }}>
                <div style={{ fontSize: 12, color: 'var(--gray-400)' }}>Deliveries</div>
                <div style={{ fontWeight: 700 }}>{passport.deliveries?.deliveries ?? 0} deliveries · {Number(passport.deliveries?.total_kg || 0).toLocaleString()} kg</div>
                <div style={{ fontSize: 12 }}>KES {Number(passport.deliveries?.total_value || 0).toLocaleString()} total value</div>
              </div>
              <div className="stat-card" style={{ padding: '10px 14px' }}>
                <div style={{ fontSize: 12, color: 'var(--gray-400)' }}>Compliance</div>
                <div style={{ fontWeight: 700 }}>Vouch Score: {passport.compliance?.avg_vouch_score ?? '—'}</div>
                <div style={{ fontSize: 12 }}>{passport.compliance?.passed ?? 0} passed · {passport.compliance?.failed ?? 0} failed</div>
              </div>
              <div className="stat-card" style={{ padding: '10px 14px' }}>
                <div style={{ fontSize: 12, color: 'var(--gray-400)' }}>Training</div>
                <div style={{ fontWeight: 700 }}>{passport.training?.lessons_completed ?? 0} lessons completed</div>
              </div>
            </div>
          )}
        </div>
      </div>

      {showNew && (
        <Modal title="New Finance Package" onClose={() => setShowNew(false)}>
          <label>Farmer</label>
          <select value={form.farmer_id} onChange={e => setForm(f => ({ ...f, farmer_id: e.target.value }))}>
            <option value="">Select…</option>
            {farmers.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <label>Package Type</label>
          <select value={form.package_type} onChange={e => setForm(f => ({ ...f, package_type: e.target.value }))}>
            {['credit_score','invoice_finance','insurance','input_credit'].map(t => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
          </select>
          <label>Share With (institution name)</label>
          <input value={form.shared_with} onChange={e => setForm(f => ({ ...f, shared_with: e.target.value }))} placeholder="e.g. Equity Bank" />
          <label>Valid Until</label>
          <input type="date" value={form.valid_until} onChange={e => setForm(f => ({ ...f, valid_until: e.target.value }))} />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createPackage}>Build Package</button>
        </Modal>
      )}
    </div>
  )
}
