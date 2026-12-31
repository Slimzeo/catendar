const turn = 2 * Math.PI
const clamp = (n: number) => Math.min(1, Math.max(0, n))

// A periodic latitude field. Keep the bands broad enough for a small task
// marker, with a different angle, flow and colour on each globe.
function landscape(index: number) {
  const phase = (index * .61803399 % 1) * turn
  const bands = [4, 6, 2, 3][index & 3]
  const warp = [.16, .32, .68, .94][index & 3]
  return (u: number, v: number) => {
    const longitude = u * turn + phase
    const latitude = v * turn
    const stream = latitude * bands + phase + warp * (
      Math.sin(longitude * 2 + latitude * 3) + .48 * Math.cos(longitude * 3 - latitude * 5)
    )
    return Math.sin(stream) * .58 + Math.sin(stream * 2 + .45) * .26 + Math.sin(5 * stream) * .16
  }
}

// Bound the cache by bytes, not tasks. Only numeric maps survive a view change,
// never canvas elements, image contexts, titles or references to live tasks.
const cache = new Map<string, Float32Array>()
const budget = 8 * 1024 * 1024
let bytes = 0
function cached(key: string, build: () => Float32Array) {
  let data = cache.get(key)
  if (data) cache.delete(key)
  else {
    data = build()
    bytes += data.buffer.byteLength
    while (bytes > budget && cache.size) {
      const oldest = cache.keys().next().value!
      bytes -= cache.get(oldest)!.buffer.byteLength
      cache.delete(oldest)
    }
  }
  cache.set(key, data)
  return data
}

// Screen-space light, grain and longitude are static. The same projection
// serves every task of this size and tilt, even across Board/Graph visits.
function projection(size: number, tilt: number) {
  const radius = size / 2
  const sin = Math.sin(tilt), cos = Math.cos(tilt)
  const map = new Float32Array(size * size * 5)
  let count = 0, seed = 421
  for (let row = 0; row < size; row++) {
    const y = 1 - (row + .5) / radius
    for (let col = 0; col < size; col++) {
      const x = (col + .5) / radius - 1
      const squared = x * x + y * y
      const alpha = clamp((1 - Math.sqrt(squared)) * radius + .5)
      if (!alpha) continue
      const z = Math.sqrt(Math.max(0, 1 - squared))
      const incidence = -.56 * x + .63 * y + .535 * z
      const light = clamp((incidence + .37) / 1.37)
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      map[count++] = (row * size + col) * 4
      map[count++] = Math.atan2(x * cos + y * sin, z) / turn + .5
      map[count++] = Math.asin(Math.max(-1, Math.min(1, y * cos - x * sin))) / Math.PI + .5
      map[count++] = light * (1.68 - .68 * light) + (seed / 4294967296 - .5) * .086 + (1-z) ** 3 * .11
      map[count++] = alpha * 255
    }
  }
  return map.subarray(0, count)
}

const width = 72, height = 36, stride = width + 1
function longitudeMap(index: number) {
  const field = landscape(index)
  const values = new Float32Array(stride * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x <= width; x++) {
      values[y * stride + x] = field(x / width, y / (height - 1) * .5 - .25)
    }
  }
  return values
}

function planetRenderer(canvas: HTMLCanvasElement, color: string, index: number, diameter: number, animated: boolean) {
  const size = Math.min(animated ? 128 : 400, Math.max(24, Math.ceil(diameter * 2)))
  canvas.width = canvas.height = size
  // These small animated surfaces are filled from CPU pixels and copied
  // into the flight layer. Avoid a GPU round trip per planet in WebKit.
  const context = canvas.getContext('2d', { willReadFrequently: animated })
  if (!context) return null
  const image = context.createImageData(size, size)
  const rgba = image.data
  const [red, green, blue] = [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16))
  const shade = Math.min(1, 155 / (red * .32 + green * .56 + blue * .12))
  const tilt = (index * 5 % 9 - 4) * .135
  const samples = size > 160 ? projection(size, tilt) : cached('p' + size + '/' + tilt, () => projection(size, tilt))
  const map = animated ? cached('m' + index, () => longitudeMap(index)) : null
  const field = landscape(index)
  const period = 18500 + (index % 7) * 1480
  const interval = Math.min(145, Math.max(64, period / (turn * diameter)))
  const phase = (index * .61803398875 % 1) * interval
  let lastSample = -1
  function render(elapsed: number) {
    const frame = Math.floor((elapsed + phase) / interval)
    if (frame === lastSample) return
    lastSample = frame
    const offset = (elapsed % period) / period * width
    for (let i = 0; i < samples.length; i += 5) {
      const pixel = samples[i], u = samples[i + 1], v = samples[i + 2]
      let grain: number
      if (map) {
        const x = u * width - offset
        const col = Math.floor(x), fraction = x - col
        const y = v * (height - 1), row = Math.min(height - 2, Math.floor(y))
        const at = row * stride + (col < 0 ? col + width : col)
        const top = map[at] + (map[at + 1] - map[at]) * fraction
        const bottom = map[at + stride] + (map[at + stride + 1] - map[at + stride]) * fraction
        grain = top + (bottom - top) * (y - row)
      } else grain = field(u, v * .5 - .25)
      const light = clamp(samples[i + 3] + grain * .135)
      const pigment = (.29 + light * .65) * shade
      const tint = 66 * light * light
      rgba[pixel] = red * pigment + tint + 13
      rgba[pixel + 1] = green * pigment + tint + 12
      rgba[pixel + 2] = blue * pigment + tint + 19
      rgba[pixel + 3] = samples[i + 4]
    }
    context!.putImageData(image, 0, 0)
  }
  if (animated) return render
  render(0)
  return null
}

export function createPlanetSurface(canvas: HTMLCanvasElement, color: string, index: number, diameter: number) {
  return planetRenderer(canvas, color, index, diameter, true)
}

export function paintPlanet(canvas: HTMLCanvasElement, color: string, index: number, diameter: number) {
  planetRenderer(canvas, color, index, diameter, false)
}
