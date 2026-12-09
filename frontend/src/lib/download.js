import api from '../api/client'

/** Download an authenticated file (PDF, zip) through the API client and save it with the server's filename. */
export async function download(url, fallbackName) {
  const res = await api.get(url, { responseType: 'blob' })
  const disposition = res.headers?.['content-disposition'] ?? ''
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName
  const href = URL.createObjectURL(res.data)
  const a = Object.assign(document.createElement('a'), { href, download: name })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
  return { name, sha256: res.headers?.['x-document-sha256'] ?? null }
}
