import { useMemo, useState } from 'react'
import { useField } from './context'
import { useCache, Select, Input, Screen, cycleOptions, nowLocal, toIso, queue } from './common'

export default function Delivery() {
  const { t, refresh } = useField()
  const cache = useCache()
  const [form, setForm] = useState({ delivered_at: nowLocal() })
  const [msg, setMsg] = useState(null)
  const set = (k) => (v) => { setForm((f) => ({ ...f, [k]: v, ...(k === 'farmer_id' ? { crop_cycle_id: '' } : {}) })); setMsg(null) }
  const farmers = useMemo(() => [...new Map((cache?.cycles ?? []).map((c) => [c.farmer_id, c.farmer_name])).entries()]
    .map(([value, label]) => ({ value, label })), [cache])
  if (!cache) return null
  const cycles = (cache.cycles ?? []).filter((c) => c.farmer_id === form.farmer_id)
  const save = async () => {
    if (!form.farmer_id || !form.crop_cycle_id || !(Number(form.quantity_kg) > 0)) return setMsg({ error: t.required })
    await queue('deliveries', { farmer_id: form.farmer_id, crop_cycle_id: form.crop_cycle_id, delivered_at: toIso(form.delivered_at),
      quantity_kg: Number(form.quantity_kg), price_per_kg: form.price_per_kg ? Number(form.price_per_kg) : null,
      grade: form.grade || null, lot_id: form.lot_id || null }, { refresh })
    setForm({ delivered_at: nowLocal() }); setMsg({ ok: t.saved })
  }
  return (
    <Screen title={t.delivery}>
      <Select label={t.farmer} value={form.farmer_id} onChange={set('farmer_id')} options={farmers} required />
      <Select label={t.cycle} value={form.crop_cycle_id} onChange={set('crop_cycle_id')} options={cycleOptions(cycles)} required />
      <Input label={t.quantity} type="number" inputMode="decimal" min="0" step="0.1" value={form.quantity_kg} onChange={set('quantity_kg')} required />
      <Input label={t.price} type="number" inputMode="decimal" min="0" step="0.01" value={form.price_per_kg} onChange={set('price_per_kg')} />
      <Input label={t.grade} value={form.grade} onChange={set('grade')} />
      <Select label={t.lot} value={form.lot_id} onChange={set('lot_id')} options={(cache.lots ?? []).map((l) => ({ value: l.id, label: l.lot_code }))} />
      <Input label={t.when} type="datetime-local" value={form.delivered_at} onChange={set('delivered_at')} required />
      {msg?.error && <div className="field-error" role="alert">{msg.error}</div>}
      {msg?.ok && <div className="field-ok" role="status">{msg.ok}</div>}
      <button className="field-btn field-btn-primary" type="button" onClick={save}>{t.save}</button>
    </Screen>
  )
}
