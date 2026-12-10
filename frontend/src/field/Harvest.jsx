import { useState } from 'react'
import { useField } from './context'
import { useCache, Select, Input, PhotoInput, Screen, cycleOptions, nowLocal, toIso, queue } from './common'
import { currentPosition } from './geo'

export default function Harvest() {
  const { t, refresh } = useField()
  const cache = useCache()
  const [form, setForm] = useState({ harvested_at: nowLocal() })
  const [photo, setPhoto] = useState(null)
  const [msg, setMsg] = useState(null)
  const set = (k) => (v) => { setForm((f) => ({ ...f, [k]: v })); setMsg(null) }
  if (!cache) return null
  const save = async () => {
    if (!form.crop_cycle_id || !(Number(form.quantity_kg) > 0)) return setMsg({ error: t.required })
    const pos = await currentPosition(4000)
    await queue('harvests', { crop_cycle_id: form.crop_cycle_id, harvested_at: toIso(form.harvested_at), quantity_kg: Number(form.quantity_kg),
      grade: form.grade || null, geo_lat: pos?.lat ?? null, geo_lng: pos?.lng ?? null }, { photo, refresh })
    setForm({ harvested_at: nowLocal() }); setPhoto(null); setMsg({ ok: t.saved })
  }
  return (
    <Screen title={t.harvest}>
      <Select label={t.cycle} value={form.crop_cycle_id} onChange={set('crop_cycle_id')} options={cycleOptions(cache.cycles)} required />
      <Input label={t.quantity} type="number" inputMode="decimal" min="0" step="0.1" value={form.quantity_kg} onChange={set('quantity_kg')} required />
      <Input label={t.grade} value={form.grade} onChange={set('grade')} />
      <Input label={t.when} type="datetime-local" value={form.harvested_at} onChange={set('harvested_at')} required />
      <PhotoInput onChange={setPhoto} />
      {msg?.error && <div className="field-error" role="alert">{msg.error}</div>}
      {msg?.ok && <div className="field-ok" role="status">{msg.ok}</div>}
      <button className="field-btn field-btn-primary" type="button" onClick={save}>{t.save}</button>
    </Screen>
  )
}
