// Send the outbox to the server in one batch, then refresh the offline rule cache.
import * as outbox from './outbox'

const message = (e) => e?.response?.data?.error || e?.message || 'Sync failed'

export async function syncNow(api) {
  const items = await outbox.pending()
  let sent = 0
  let failed = 0
  let ok = true
  if (items.length) {
    try {
      const body = {}
      for (const it of items) {
        const record = { ...it.record }
        if (it.photoBlob && !record.photo_url) {
          const { data } = await api.post('/photos', it.photoBlob, { headers: { 'Content-Type': 'image/jpeg' } })
          record.photo_url = data.url
          await outbox.mark(it.id, 'pending', null, { record })
        }
        ;(body[it.kind] ||= []).push(record)
      }
      const { data } = await api.post('/farm-ops/sync', body)
      const byId = new Map((data.items ?? []).map((r) => [r.id, r]))
      for (const it of items) {
        const r = byId.get(it.id)
        if (!r) { failed++; await outbox.mark(it.id, 'pending', 'No answer from server'); continue }
        if (r.status === 'rejected') { failed++; await outbox.mark(it.id, 'rejected', r.error) } else {
          sent++
          await outbox.mark(it.id, 'synced', null, { server: r })
        }
      }
    } catch (e) {
      ok = false
      failed = items.length
      for (const it of items) await outbox.mark(it.id, 'pending', message(e))
    }
  }
  // Keep the cached rules if the refresh fails, but say so: old rules on the phone must not look fresh.
  let cacheError = null
  try {
    const { data } = await api.get('/compliance/field-cache')
    await outbox.setMeta('fieldCache', data)
  } catch (e) {
    ok = false
    cacheError = message(e)
  }
  const result = { at: new Date().toISOString(), ok, sent, failed, cacheError }
  await outbox.setMeta('lastSync', result)
  return result
}
