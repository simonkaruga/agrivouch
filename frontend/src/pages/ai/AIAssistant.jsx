import { useEffect, useState, useRef } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

export default function AIAssistant() {
  const [tab, setTab] = useState('chat')
  const [riskLotId, setRiskLotId] = useState('')
  const [riskResult, setRiskResult] = useState(null)
  const [riskLoading, setRiskLoading] = useState(false)
  const [conversations, setConversations] = useState([])
  const [pestIds, setPestIds] = useState([])
  const [farmers, setFarmers] = useState([])
  const [farms, setFarms] = useState([])
  const [activeConv, setActiveConv] = useState(null)
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [showNewConv, setShowNewConv] = useState(false)
  const [showPestId, setShowPestId] = useState(false)
  const [convForm, setConvForm] = useState({ farmer_id: '', language: 'en', channel: 'app' })
  const [pestForm, setPestForm] = useState({ farmer_id: '', farm_id: '', photo_url: '' })
  const messagesEndRef = useRef(null)

  const load = () => Promise.all([
    api.get('/ai/conversations').then(r => setConversations(r.data)),
    api.get('/ai/pest-ids').then(r => setPestIds(r.data)),
    api.get('/farmers').then(r => setFarmers(r.data)),
    api.get('/farms').then(r => setFarms(r.data)),
  ])

  useEffect(() => { load() }, [])
  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [activeConv])

  const startConversation = async () => {
    const r = await api.post('/ai/conversations', convForm)
    setActiveConv(r.data)
    setShowNewConv(false)
    load()
  }

  const sendMessage = async () => {
    if (!message.trim() || !activeConv) return
    setSending(true)
    const r = await api.post(`/ai/conversations/${activeConv.id}/message`, { text: message, language: activeConv.language })
    setActiveConv(r.data.conversation)
    setMessage('')
    setSending(false)
  }

  const submitPestId = async () => {
    await api.post('/ai/pest-ids', pestForm)
    setShowPestId(false)
    load()
  }

  const messages = activeConv?.messages || []

  return (
    <div>
      <div className="page-header">
        <h1>AI Assistant — M12</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-primary" onClick={() => setShowNewConv(true)}>+ New Chat</button>
          <button className="btn-secondary" onClick={() => setShowPestId(true)}>🔍 Pest ID</button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {['chat', 'pest-id', 'risk'].map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={tab === t ? 'btn-primary' : 'btn-secondary'}
            style={{ textTransform: 'capitalize' }}>{t === 'pest-id' ? 'Pest ID' : t === 'risk' ? 'Risk Prediction' : 'Chat'}</button>
        ))}
      </div>

      {tab === 'chat' && (
        <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr', gap: 20, height: 520 }}>
          <div className="card" style={{ overflowY: 'auto', padding: 0 }}>
            {conversations.length === 0 ? <div className="empty-state" style={{ padding: 20 }}>No conversations</div> : (
              conversations.map(c => (
                <div key={c.id} onClick={() => setActiveConv(c)}
                  style={{ padding: '12px 16px', cursor: 'pointer', borderBottom: '1px solid var(--border)',
                    background: activeConv?.id === c.id ? 'var(--green-light)' : '' }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{c.channel} · {c.language.toUpperCase()}</div>
                  <div style={{ fontSize: 11, color: 'var(--gray-400)' }}>{new Date(c.updated_at).toLocaleDateString()}</div>
                  <div style={{ fontSize: 12, marginTop: 2 }}>{(c.messages || []).length} messages</div>
                </div>
              ))
            )}
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', padding: 0 }}>
            {!activeConv ? (
              <div className="empty-state" style={{ flex: 1 }}>Select or start a conversation</div>
            ) : (
              <>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', fontSize: 13, fontWeight: 600 }}>
                  {activeConv.channel} · {activeConv.language === 'sw' ? 'Swahili' : 'English'}
                </div>
                <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {messages.length === 0 && <div className="empty-state">Send a message to start</div>}
                  {messages.map((m, i) => (
                    <div key={i} style={{
                      alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                      background: m.role === 'user' ? '#145c2d' : 'var(--gray-100)',
                      color: m.role === 'user' ? '#fff' : 'inherit',
                      padding: '8px 12px', borderRadius: 10, maxWidth: '75%', fontSize: 13
                    }}>{m.text}</div>
                  ))}
                  <div ref={messagesEndRef} />
                </div>
                <div style={{ padding: '12px 16px', borderTop: '1px solid var(--border)', display: 'flex', gap: 8 }}>
                  <input value={message} onChange={e => setMessage(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && sendMessage()}
                    placeholder={activeConv.language === 'sw' ? 'Andika ujumbe...' : 'Ask about spray, MRL, EUDR...'}
                    style={{ flex: 1 }} />
                  <button className="btn-primary" onClick={sendMessage} disabled={sending}>
                    {sending ? '...' : 'Send'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'pest-id' && (
        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>Pest Identifications</h3>
          {pestIds.length === 0 ? <div className="empty-state">No pest IDs yet</div> : (
            <table className="table">
              <thead><tr><th>Farmer</th><th>Pest</th><th>Confidence</th><th>Advice (EN)</th><th>Date</th></tr></thead>
              <tbody>
                {pestIds.map(p => (
                  <tr key={p.id}>
                    <td>{p.farmer_name || '—'}</td>
                    <td style={{ fontWeight: 600 }}>{p.pest_name}</td>
                    <td>{p.confidence}%</td>
                    <td style={{ fontSize: 12 }}>{p.advice_en}</td>
                    <td style={{ fontSize: 12 }}>{new Date(p.created_at).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'risk' && (
        <div className="card" style={{ maxWidth: 560 }}>
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>Lot Rejection Risk Prediction</h3>
          <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
            <input
              value={riskLotId}
              onChange={e => setRiskLotId(e.target.value)}
              placeholder="Paste lot ID…"
              style={{ flex: 1 }}
            />
            <button className="btn-primary" disabled={riskLoading || !riskLotId}
              onClick={async () => {
                setRiskLoading(true)
                try { const r = await api.get(`/ai/risk/${riskLotId}`); setRiskResult(r.data) }
                catch { setRiskResult({ error: 'Lot not found or no compliance data' }) }
                finally { setRiskLoading(false) }
              }}>
              {riskLoading ? '…' : 'Predict'}
            </button>
          </div>
          {riskResult && !riskResult.error && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{
                  background: riskResult.risk_level === 'high' ? '#ef444422' : riskResult.risk_level === 'medium' ? '#f59e0b22' : '#1a7a3c22',
                  color: riskResult.risk_level === 'high' ? '#ef4444' : riskResult.risk_level === 'medium' ? '#d97706' : '#1a7a3c',
                  padding: '4px 14px', borderRadius: 6, fontWeight: 700, fontSize: 15, textTransform: 'uppercase'
                }}>{riskResult.risk_level} risk</span>
                <span style={{ fontSize: 13 }}>Vouch Score: <strong>{riskResult.avg_vouch_score}</strong></span>
              </div>
              <div style={{ fontSize: 13, color: 'var(--gray-600)', fontStyle: 'italic' }}>{riskResult.recommendation}</div>
              {riskResult.factors.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
                  {riskResult.factors.map((f, i) => <li key={i}>{f}</li>)}
                </ul>
              )}
            </div>
          )}
          {riskResult?.error && <div style={{ color: '#ef4444', fontSize: 13 }}>{riskResult.error}</div>}
        </div>
      )}

      {showNewConv && (
        <Modal title="New Conversation" onClose={() => setShowNewConv(false)}>
          <label>Farmer (optional)</label>
          <select value={convForm.farmer_id} onChange={e => setConvForm(f => ({ ...f, farmer_id: e.target.value }))}>
            <option value="">None</option>
            {farmers.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <label>Language</label>
          <select value={convForm.language} onChange={e => setConvForm(f => ({ ...f, language: e.target.value }))}>
            <option value="en">English</option>
            <option value="sw">Swahili</option>
          </select>
          <label>Channel</label>
          <select value={convForm.channel} onChange={e => setConvForm(f => ({ ...f, channel: e.target.value }))}>
            {['app','whatsapp','sms'].map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={startConversation}>Start</button>
        </Modal>
      )}

      {showPestId && (
        <Modal title="Submit Pest Photo" onClose={() => setShowPestId(false)}>
          <label>Farmer</label>
          <select value={pestForm.farmer_id} onChange={e => setPestForm(f => ({ ...f, farmer_id: e.target.value }))}>
            <option value="">Select…</option>
            {farmers.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <label>Farm</label>
          <select value={pestForm.farm_id} onChange={e => setPestForm(f => ({ ...f, farm_id: e.target.value }))}>
            <option value="">Select…</option>
            {farms.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <label>Photo URL (or upload path)</label>
          <input value={pestForm.photo_url} onChange={e => setPestForm(f => ({ ...f, photo_url: e.target.value }))} placeholder="https://..." />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={submitPestId}>Identify</button>
        </Modal>
      )}
    </div>
  )
}
