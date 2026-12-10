// Shrink a camera photo on the phone before it is queued: long side at most 1280 px, JPEG at most
// 300 KB, stepping quality down (then size) until it fits. Canvas and image loading are injectable for tests.
const MAX_SIDE = 1280
const MAX_BYTES = 300 * 1024

const defaults = {
  createCanvas: () => document.createElement('canvas'),
  loadImage: (blob) => (typeof createImageBitmap === 'function' ? createImageBitmap(blob) : new Promise((resolve, reject) => {
    const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = URL.createObjectURL(blob)
  })),
}
const toBlob = (canvas, q) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q))

export async function compressPhoto(file, deps = {}) {
  const { createCanvas, loadImage } = { ...defaults, ...deps }
  const img = await loadImage(file)
  let scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height))
  const canvas = createCanvas()
  let out = null
  for (let attempt = 0; attempt < 8; attempt++) {
    canvas.width = Math.round(img.width * scale)
    canvas.height = Math.round(img.height * scale)
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
    for (let q = 0.8; q >= 0.45; q = Math.round((q - 0.1) * 100) / 100) {
      out = await toBlob(canvas, q)
      if (out && out.size <= MAX_BYTES) return out
    }
    scale *= 0.8
  }
  return out
}
