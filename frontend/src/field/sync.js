// Send the outbox to the server in one batch, then refresh the offline rule cache.
import * as outbox from './outbox'

const message = (e) => e?.response?.data?.error || e?.message || 'Sync failed'

// user: the signed-in officer. Only their records are sent; the rest wait for their owner.
export async function syncNow(api, user = {}) {
  const queued = await outbox.pending(user.id)
  const items = []
  let sent = 0
  let failed = 0
  let ok = true
  if (queued.length) {
    try {
      const body = {}
      for (const it of queued) {
        const record = { ...it.record }
        if (it.photoBlob && !record.photo_url) {
          try {
            const { data } = await api.post('/photos', it.photoBlob, { headers: { 'Content-Type': 'image/jpeg' } })
            record.photo_url = data.url
            await outbox.mark(it.id, 'pending', null, { record })
          } catch (e) {
            // A refused photo (too big, wrong type, no permission) fails only its own record.
            if (!(e?.response?.status < 500)) throw e
            failed++
            await outbox.mark(it.id, 'rejected', message(e))
            continue
          }
        }
        items.push(it)
        ;(body[it.kind] ||= []).push(record)
      }
      const { data } = items.length ? await api.post('/farm-ops/sync', body) : { data: { items: [] } }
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
      failed = queued.length
      for (const it of queued) if ((await outbox.get(it.id))?.status === 'pending') await outbox.mark(it.id, 'pending', message(e))
    }
  }
  // Keep the cached rules if the refresh fails, but say so: old rules on the phone must not look fresh.
  let cacheError = null
  try {
    const { data } = await api.get('/compliance/field-cache')
    await outbox.setMeta('fieldCache', user.org_id ? { ...data, owner: { user_id: user.id ?? null, org_id: user.org_id } } : data)
  } catch (e) {
    ok = false
    cacheError = message(e)
  }
  if (failed) ok = false // refused or unsent records must not look like a clean sync
  const result = { at: new Date().toISOString(), ok, sent, failed, cacheError }
  await outbox.setMeta('lastSync', result)
  return result
}
