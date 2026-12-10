import { useState } from 'react'
import { useField } from './context'
import { useCache, Select, Input, Screen, nowLocal, toIso, queue } from './common'

export default function Intake() {
  const { t, refresh } = useField()
  const cache = useCache()
  const [form, setForm] = useState({ received_at: nowLocal() })
  const [msg, setMsg] = useState(null)
  const set = (k) => (v) => { setForm((f) => ({ ...f, [k]: v })); setMsg(null) }
  if (!cache) return null
  const num = (v) => (v === '' || v === undefined ? null : Number(v))
  const save = async () => {
    if (!form.lot_id || !(Number(form.gross_weight_kg) > 0)) return setMsg({ error: t.required })
    await queue('intakes', { lot_id: form.lot_id, received_at: toIso(form.received_at), gross_weight_kg: Number(form.gross_weight_kg),
      accepted_kg: num(form.accepted_kg), rejected_kg: num(form.rejected_kg), rejection_reason: form.rejection_reason || null,
      grade: form.grade || null, notes: form.notes || null }, { refresh })
    setForm({ received_at: nowLocal() }); setMsg({ ok: t.saved })
  }
  return (
    <Screen title={t.intake}>
      <Select label={t.lot} value={form.lot_id} onChange={set('lot_id')} required
        options={(cache.lots ?? []).map((l) => ({ value: l.id, label: `${l.lot_code} · ${String(l.crop).replace(/_/g, ' ')}` }))} />
      <Input label={t.gross} type="number" inputMode="decimal" min="0" step="0.1" value={form.gross_weight_kg} onChange={set('gross_weight_kg')} required />
      <Input label={t.accepted} type="number" inputMode="decimal" min="0" step="0.1" value={form.accepted_kg} onChange={set('accepted_kg')} />
      <Input label={t.rejectedKg} type="number" inputMode="decimal" min="0" step="0.1" value={form.rejected_kg} onChange={set('rejected_kg')} />
      <Input label={t.reason} value={form.rejection_reason} onChange={set('rejection_reason')} />
      <Input label={t.grade} value={form.grade} onChange={set('grade')} />
      <Input label={t.when} type="datetime-local" value={form.received_at} onChange={set('received_at')} required />
      {msg?.error && <div className="field-error" role="alert">{msg.error}</div>}
      {msg?.ok && <div className="field-ok" role="status">{msg.ok}</div>}
      <button className="field-btn field-btn-primary" type="button" onClick={save}>{t.save}</button>
    </Screen>
  )
}
