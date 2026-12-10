// Spray: check the planned spray against the rules cached on the phone, then queue the record.
// The server re-checks on sync and its verdict is the one kept; the list below shows both.
import { useEffect, useMemo, useState } from 'react'
import { evaluateSpray } from '@shared/compliance/evaluateSpray.js'
import { normaliseCrop } from '@shared/compliance/normalise.js'
import VerdictCard from '../components/VerdictCard'
import * as outbox from './outbox'
import { useField } from './context'
import { useCache, Select, Input, PhotoInput, Screen, cycleOptions, nowLocal, toIso, queue } from './common'
import { currentPosition } from './geo'
import { farmDateTime } from '../lib/date'

const findPack = (packs = [], crop, destination) =>
  packs.find((p) => normaliseCrop(p.crop) === normaliseCrop(crop) && p.destination === destination) ?? null

function Recent({ t }) {
  const [items, setItems] = useState([])
  useEffect(() => {
    outbox.all().then((all) => setItems(all.filter((i) => i.kind === 'applications').reverse().slice(0, 10)))
  }, [])
  if (!items.length) return null
  return (
    <div>
      <h3 style={{ fontSize: 17, margin: '8px 0' }}>{t.recent}</h3>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
        {items.map((i) => {
          const server = i.server?.compliance?.verdict
          return (
            <li key={i.id} className="field-status" style={{ display: 'block' }}>
              <div><strong>{i.meta?.productName ?? i.record.input_id}</strong> · {farmDateTime(i.record.applied_at)}</div>
              <div className="field-note">{t.offlineCheck}: {i.meta?.offlineVerdict ?? '—'}
                {i.status === 'pending' && ` · ${t.waiting}`}
                {i.status === 'rejected' && ` · ${t.rejected}: ${i.error}`}</div>
              {server && (
                <div className={server === 'red' ? 'field-error' : server === 'amber' ? 'field-note' : 'field-ok'}>
                  {t.serverRecheck}: {server}{server !== i.meta?.offlineVerdict ? ' ⚠' : ''}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export default function Spray() {
  const { t, refresh } = useField()
  const cache = useCache()
  const [form, setForm] = useState({ applied_at: nowLocal() })
  const [verdict, setVerdict] = useState(null)
  const [photo, setPhoto] = useState(null)
  const [saved, setSaved] = useState(false)
  const set = (k) => (v) => { setForm((f) => ({ ...f, [k]: v })); setVerdict(null); setSaved(false) }

  const cycle = useMemo(() => cache?.cycles?.find((c) => c.id === form.crop_cycle_id), [cache, form.crop_cycle_id])
  const product = useMemo(() => cache?.products?.find((p) => p.id === form.input_id), [cache, form.input_id])

  if (!cache) return null
  if (!cache.generated_at) return <Screen title={t.spray}><div className="field-error">{t.noCache}</div></Screen>

  const check = () => {
    if (!cycle || !product) return
    setVerdict(evaluateSpray({
      activeIngredient: product.active_ingredient || product.trade_name, crop: cycle.crop, destination: cycle.destination,
      destinationCountry: cycle.destination_country, appliedAt: toIso(form.applied_at), plannedHarvestAt: cycle.expected_harvest_at,
      pack: findPack(cache.packs, cycle.crop, cycle.destination), pcpb: cache.pcpb ?? [],
    }))
  }
  const save = async () => {
    const pos = await currentPosition(4000)
    await queue('applications', {
      crop_cycle_id: cycle.id, input_id: product.id, applied_at: toIso(form.applied_at),
      rate_per_ha: form.rate_per_ha ? Number(form.rate_per_ha) : null, unit: form.unit || null, reason: form.reason || null,
      geo_lat: pos?.lat ?? null, geo_lng: pos?.lng ?? null,
    }, { photo, meta: { offlineVerdict: verdict.verdict, productName: product.trade_name, rulePackVersion: verdict.rulePackVersion }, refresh })
    setSaved(true); setVerdict(null); setForm({ applied_at: nowLocal() }); setPhoto(null)
  }

  return (
    <Screen title={t.spray}>
      <div className="field-note">{t.cacheDate} {farmDateTime(cache.generated_at)}</div>
      <Select label={t.cycle} value={form.crop_cycle_id} onChange={set('crop_cycle_id')} options={cycleOptions(cache.cycles)} required />
      <Select label={t.product} value={form.input_id} onChange={set('input_id')} required
        options={(cache.products ?? []).map((p) => ({ value: p.id, label: `${p.trade_name}${p.active_ingredient ? ` (${p.active_ingredient})` : ''}` }))} />
      <Input label={t.when} type="datetime-local" value={form.applied_at} onChange={set('applied_at')} required />
      <Input label={t.reason} value={form.reason} onChange={set('reason')} />
      <PhotoInput onChange={setPhoto} />
      {saved && <div className="field-ok" role="status">{t.saved}</div>}
      {!verdict && <button className="field-btn field-btn-primary" type="button" onClick={check} disabled={!cycle || !product}>{t.check}</button>}
      {verdict && <VerdictCard verdict={verdict} />}
      {verdict && verdict.verdict !== 'red' && <button className="field-btn field-btn-primary" type="button" onClick={save}>{t.save}</button>}
      {verdict && verdict.verdict === 'red' && <button className="field-btn field-btn-danger" type="button" onClick={save}>{t.recordAnyway}</button>}
      <Recent t={t} key={saved ? 'after' : 'before'} />
    </Screen>
  )
}
