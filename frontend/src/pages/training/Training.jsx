import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

export default function Training() {
  const [tab, setTab] = useState('lessons')
  const [lessons, setLessons] = useState([])
  const [scores, setScores] = useState([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [form, setForm] = useState({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = () => Promise.all([
    api.get('/training/lessons'),
    api.get('/training/farm-scores'),
  ]).then(([l, s]) => { setLessons(l.data); setScores(s.data) })
  .finally(() => setLoading(false))

  useEffect(() => { load() }, [])

  const save = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try { await api.post('/training/lessons', form); setShowAdd(false); load() }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const CATEGORY_COLORS = {
    spray_safety: 'badge-fail', mrl_compliance: 'badge-warn', harvest_quality: 'badge-info',
    food_safety: 'badge-info', record_keeping: 'badge-gray', eudr: 'badge-warn', general: 'badge-gray'
  }

  return (
    <div>
      <div className="page-header">
        <h1>Training & Learning</h1>
        {tab === 'lessons' && <button className="btn-primary btn-sm" onClick={() => { setForm({}); setError(''); setShowAdd(true) }}>+ Add Lesson</button>}
      </div>

      <div style={{ display: 'flex', gap: 4, marginBottom: 20 }}>
        {[
          { key: 'lessons', label: `Lessons (${lessons.length})` },
          { key: 'scores', label: `Farm Scores (${scores.length})` },
        ].map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ background: tab === t.key ? 'var(--green)' : 'var(--white)', color: tab === t.key ? '#fff' : 'var(--gray-600)', border: '1px solid var(--gray-200)', borderRadius: 6, padding: '8px 16px', fontSize: 13, fontWeight: 600 }}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="card">
        {loading ? <div className="spinner" /> : (
          <>
            {tab === 'lessons' && (
              lessons.length === 0 ? <div className="empty-state">No lessons yet</div> : (
                <table>
                  <thead><tr><th>Title (EN)</th><th>Title (SW)</th><th>Category</th><th>Channel</th></tr></thead>
                  <tbody>
                    {lessons.map(l => (
                      <tr key={l.id}>
                        <td style={{ fontWeight: 600 }}>{l.title_en}</td>
                        <td style={{ fontSize: 13, color: 'var(--gray-600)' }}>{l.title_sw || '—'}</td>
                        <td><span className={`badge ${CATEGORY_COLORS[l.category] || 'badge-gray'}`}>{l.category?.replace(/_/g, ' ')}</span></td>
                        <td><span className="badge badge-gray">{l.channel}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}

            {tab === 'scores' && (
              scores.length === 0 ? <div className="empty-state">No farm scores yet. Scores are calculated from Vouch Score and training completion.</div> : (
                <table>
                  <thead><tr><th>Farm</th><th>Farmer</th><th>Vouch Score</th><th>Lessons Done</th><th>Spray Records</th><th>Harvests</th></tr></thead>
                  <tbody>
                    {scores.map(s => (
                      <tr key={s.farm_id}>
                        <td style={{ fontWeight: 600 }}>{s.farm_name}</td>
                        <td>{s.farmer_name}</td>
                        <td>
                          <span style={{ fontWeight: 800, color: s.avg_vouch_score >= 80 ? 'var(--green)' : s.avg_vouch_score >= 50 ? 'var(--amber)' : 'var(--red)' }}>
                            {s.avg_vouch_score ?? '—'}
                          </span>
                        </td>
                        <td>{s.lessons_completed}</td>
                        <td>{s.spray_records}</td>
                        <td>{s.harvest_records}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}
          </>
        )}
      </div>

      {showAdd && (
        <Modal title="Add Training Lesson" onClose={() => setShowAdd(false)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={save}>
            <div className="form-row">
              <div className="form-group">
                <label>Title (English) *</label>
                <input value={form.title_en || ''} onChange={e => setForm(f => ({ ...f, title_en: e.target.value }))} required />
              </div>
              <div className="form-group">
                <label>Title (Swahili)</label>
                <input value={form.title_sw || ''} onChange={e => setForm(f => ({ ...f, title_sw: e.target.value }))} />
              </div>
            </div>
            <div className="form-group">
              <label>Content (English) *</label>
              <textarea value={form.content_en || ''} onChange={e => setForm(f => ({ ...f, content_en: e.target.value }))} rows={3} required />
            </div>
            <div className="form-group">
              <label>Content (Swahili)</label>
              <textarea value={form.content_sw || ''} onChange={e => setForm(f => ({ ...f, content_sw: e.target.value }))} rows={3} />
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Category *</label>
                <select value={form.category || ''} onChange={e => setForm(f => ({ ...f, category: e.target.value }))} required>
                  <option value="">Select…</option>
                  <option value="spray_safety">Spray Safety</option>
                  <option value="mrl_compliance">MRL Compliance</option>
                  <option value="harvest_quality">Harvest Quality</option>
                  <option value="food_safety">Food Safety</option>
                  <option value="record_keeping">Record Keeping</option>
                  <option value="eudr">EUDR</option>
                  <option value="general">General</option>
                </select>
              </div>
              <div className="form-group">
                <label>Channel *</label>
                <select value={form.channel || ''} onChange={e => setForm(f => ({ ...f, channel: e.target.value }))} required>
                  <option value="">Select…</option>
                  <option value="app">App</option>
                  <option value="sms">SMS</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="voice">Voice</option>
                </select>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowAdd(false)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Add Lesson'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
