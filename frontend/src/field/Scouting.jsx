import { useState } from 'react'
import { useField } from './context'
import { useCache, Select, Input, PhotoInput, Screen, cycleOptions, nowLocal, toIso, queue } from './common'
import { currentPosition } from './geo'

export default function Scouting() {
  const { t, refresh } = useField()
  const cache = useCache()
  const [form, setForm] = useState({ observed_at: nowLocal(), severity: '' })
  const [photo, setPhoto] = useState(null)
  const [msg, setMsg] = useState(null)
  const set = (k) => (v) => { setForm((f) => ({ ...f, [k]: v })); setMsg(null) }
  if (!cache) return null
  const save = async () => {
    if (!form.crop_cycle_id || !form.pest_name?.trim() || !form.severity) return setMsg({ error: t.required })
    const pos = await currentPosition(4000)
    await queue('scouting', { crop_cycle_id: form.crop_cycle_id, pest_name: form.pest_name.trim(), severity: form.severity,
      notes: form.notes || null, observed_at: toIso(form.observed_at), geo_lat: pos?.lat ?? null, geo_lng: pos?.lng ?? null }, { photo, refresh })
    setForm({ observed_at: nowLocal(), severity: '' }); setPhoto(null); setMsg({ ok: t.saved })
  }
  return (
    <Screen title={t.scouting}>
      <Select label={t.cycle} value={form.crop_cycle_id} onChange={set('crop_cycle_id')} options={cycleOptions(cache.cycles)} required />
      <Input label={t.pest} value={form.pest_name} onChange={set('pest_name')} required />
      <div className="field-label">{t.severity} *</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
        {['low', 'medium', 'high'].map((s) => (
          <button key={s} type="button" aria-pressed={form.severity === s} onClick={() => set('severity')(s)}
            className={`field-btn ${form.severity === s ? 'field-btn-primary' : ''}`}>{t[s]}</button>
        ))}
      </div>
      <Input label={t.when} type="datetime-local" value={form.observed_at} onChange={set('observed_at')} required />
      <Input label={t.notes} value={form.notes} onChange={set('notes')} />
      <PhotoInput onChange={setPhoto} />
      {msg?.error && <div className="field-error" role="alert">{msg.error}</div>}
      {msg?.ok && <div className="field-ok" role="status">{msg.ok}</div>}
      <button className="field-btn field-btn-primary" type="button" onClick={save}>{t.save}</button>
    </Screen>
  )
}
