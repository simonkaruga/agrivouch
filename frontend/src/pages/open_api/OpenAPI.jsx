import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

export default function OpenAPI() {
  const [keys, setKeys] = useState([])
  const [docs, setDocs] = useState(null)
  const [usage, setUsage] = useState([])
  const [newKey, setNewKey] = useState(null)
  const [showCreate, setShowCreate] = useState(false)
  const [selectedKey, setSelectedKey] = useState(null)
  const [form, setForm] = useState({ name: '', scopes: ['read'], expires_at: '' })

  const load = () => Promise.all([
    api.get('/open/keys').then(r => setKeys(r.data)),
    api.get('/open/docs').then(r => setDocs(r.data)),
  ])

  useEffect(() => { load() }, [])

  const createKey = async () => {
    const r = await api.post('/open/keys', form)
    setNewKey(r.data)
    setShowCreate(false)
    load()
  }

  const revokeKey = async (id) => {
    if (!confirm('Revoke this API key? This cannot be undone.')) return
    await api.delete(`/open/keys/${id}`)
    load()
  }

  const viewUsage = async (key) => {
    setSelectedKey(key)
    const r = await api.get(`/open/keys/${key.id}/usage`)
    setUsage(r.data)
  }

  return (
    <div>
      <div className="page-header">
        <h1>Open APIs — M25</h1>
        <button className="btn-primary" onClick={() => setShowCreate(true)}>+ API Key</button>
      </div>

      {newKey && (
        <div style={{ background: '#fef3c7', border: '2px solid #f59e0b', borderRadius: 8, padding: '16px 20px', marginBottom: 20 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>⚠️ Copy your API key now — it will not be shown again</div>
          <code style={{ background: '#fff', padding: '8px 12px', borderRadius: 6, fontSize: 13, display: 'block', wordBreak: 'break-all' }}>
            {newKey.key}
          </code>
          <button className="btn-sm" style={{ marginTop: 8 }} onClick={() => { navigator.clipboard.writeText(newKey.key); }}>Copy</button>
          <button className="btn-sm" style={{ marginTop: 8, marginLeft: 8 }} onClick={() => setNewKey(null)}>Dismiss</button>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>API Keys</h3>
          {keys.length === 0 ? <div className="empty-state">No API keys yet</div> : (
            <table className="table">
              <thead><tr><th>Name</th><th>Prefix</th><th>Scopes</th><th>Last Used</th><th>Expires</th><th></th></tr></thead>
              <tbody>
                {keys.map(k => (
                  <tr key={k.id}>
                    <td style={{ fontWeight: 600 }}>{k.name}</td>
                    <td><code style={{ fontSize: 12 }}>{k.key_prefix}…</code></td>
                    <td style={{ fontSize: 12 }}>{(k.scopes || []).join(', ')}</td>
                    <td style={{ fontSize: 12 }}>{k.last_used_at ? new Date(k.last_used_at).toLocaleDateString() : 'Never'}</td>
                    <td style={{ fontSize: 12 }}>{k.expires_at ? new Date(k.expires_at).toLocaleDateString() : 'Never'}</td>
                    <td style={{ display: 'flex', gap: 4 }}>
                      <button className="btn-sm" onClick={() => viewUsage(k)}>Usage</button>
                      <button className="btn-sm" style={{ color: '#ef4444' }} onClick={() => revokeKey(k.id)}>Revoke</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>
            {selectedKey ? `Usage — ${selectedKey.name}` : 'API Documentation'}
          </h3>
          {!selectedKey && docs && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 12, color: 'var(--gray-400)', marginBottom: 4 }}>
                Base URL: <code>{docs.base_url}</code> · Auth: <code>X-Api-Key</code> header
              </div>
              {(docs.endpoints ?? []).map((e, i) => (
                <div key={i} style={{ padding: '10px 12px', background: 'var(--gray-50)', borderRadius: 6, fontSize: 13 }}>
                  <span style={{ background: '#1a7a3c', color: '#fff', padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 700, marginRight: 8 }}>{e.method}</span>
                  <code style={{ fontSize: 12 }}>{e.path}</code>
                  <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 4 }}>{e.description}</div>
                </div>
              ))}
            </div>
          )}
          {selectedKey && (
            <>
              <button className="btn-sm" style={{ marginBottom: 12 }} onClick={() => { setSelectedKey(null); setUsage([]) }}>← Back to docs</button>
              {usage.length === 0 ? <div className="empty-state">No usage recorded yet</div> : (
                <table className="table">
                  <thead><tr><th>Endpoint</th><th>Method</th><th>Status</th><th>ms</th><th>Time</th></tr></thead>
                  <tbody>
                    {usage.map((u, i) => (
                      <tr key={i}>
                        <td style={{ fontSize: 12 }}>{u.endpoint}</td>
                        <td style={{ fontSize: 12 }}>{u.method}</td>
                        <td style={{ color: u.status >= 400 ? '#ef4444' : '#1a7a3c', fontWeight: 700 }}>{u.status}</td>
                        <td style={{ fontSize: 12 }}>{u.duration_ms ?? '—'}</td>
                        <td style={{ fontSize: 12 }}>{new Date(u.created_at).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </div>
      </div>

      {showCreate && (
        <Modal title="Create API Key" onClose={() => setShowCreate(false)}>
          <label>Key Name</label>
          <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. Equity Bank Integration" />
          <label>Expires At (optional)</label>
          <input type="date" value={form.expires_at} onChange={e => setForm(f => ({ ...f, expires_at: e.target.value }))} />
          <label>Scopes</label>
          <select multiple value={form.scopes} onChange={e => setForm(f => ({ ...f, scopes: Array.from(e.target.selectedOptions, o => o.value) }))} style={{ height: 80 }}>
            {['read','finance','write','admin'].map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createKey}>Generate Key</button>
        </Modal>
      )}
    </div>
  )
}
