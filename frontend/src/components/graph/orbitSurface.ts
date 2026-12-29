const turn = 2 * Math.PI
const clamp = (n: number) => Math.min(1, Math.max(0, n))
const smooth = (n: number) => n * n * (3 - 2 * n)

// One tileable field of turbulence shared by every planet. All octave periods
// divide 256 so a full rotation is seamless, even after warping the coordinates.
function sample(tile: Float32Array, x: number, y: number, mask = 255) {
  const col = Math.floor(x), row = Math.floor(y)
  const u = smooth(x - col), v = smooth(y - row)
  const left = col & mask, right = (col + 1) & mask
  const top = (row & mask) << 8, bottom = ((row + 1) & mask) << 8
  return (1 - v) * (tile[top + left] * (1 - u) + tile[top + right] * u)
    + v * (tile[bottom + left] * (1 - u) + tile[bottom + right] * u)
}

let noise: Float32Array | undefined
function turbulence() {
  if (noise) return noise
  let seed = 131
  const lattice = Float32Array.from({ length: 256 * 256 }, () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 2147483648 - 1
  })
  const tile = new Float32Array(lattice.length)
  for (let period = 32, strength = .72; period >= 1; period /= 2, strength *= .56) {
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        tile[y * 256 + x] += strength * sample(lattice, x / period, y / period, 256 / period - 1)
      }
    }
  }
  noise = tile
  return tile
}

// Longitude and latitude are measured in turns. Use a different portion of
// the field for each task so revisiting a day preserves its geography.
function landscape(index: number) {
  const field = turbulence()
  const material = index & 3
  const phase = (index * .61803399 % 1) * turn
  const center = .055 * Math.sin(phase)
  const storm = .072 * Math.cos(phase)
  return (u: number, v: number) => {
    const x = u * 256 + (index * 53 & 255), y = v * 256 + (index * 101 & 255)
    const flow = sample(field, x, y)
    const clouds = sample(field, x * 2 + flow * 21, y * 2 + 37)
    const mist = sample(field, x * 4 - 31, y * 4 + clouds * 17)

    if (material < 2) {
      // Jet streams bend around an elliptical storm cell.
      const dx = Math.sin((u - storm) * turn)
      const dy = (v - center) * 11
      const d2 = dx * dx + dy * dy
      const eddy = Math.exp(-d2 * (material === 1 ? 5 : 12))
      const swirl = eddy * (material === 1 ? 4 : 2)
      const bend = dy * (Math.cos(swirl) - 1) + dx * Math.sin(swirl)
      const band = v + .016 * flow + .004 * clouds + .002 * mist + bend / 11
      const latitude = band * turn
      const belts = .19 * Math.sin(6 * latitude + phase) + .15 * Math.cos(12 * latitude + 1)
        + .073 * Math.sin(26 * latitude) + .05 * Math.sin(53 * latitude + phase)
      const eye = .18 * eddy - .57 * eddy ** 5
      return clamp(.48 + belts + .10 * clouds + .14 * mist + eye)
    }

    const rock = .7 * flow + .58 * clouds + .36 * mist
    if (material === 2) {
      const fractures = Math.max(0, 1 - 5 * Math.abs(rock))
      const cap = clamp((Math.abs(v) - .13 + .05 * clouds) * 11)
      return clamp(.48 + .24 * flow + .2 * clouds + .39 * fractures + .45 * cap + .1 * mist)
    }
    const mineral = Math.cos(10 * rock + 2 * clouds)
    return clamp(.38 + .45 * rock + .12 * mineral + .23 * mist)
  }
}

// Roll off highlights smoothly on pale task colors, preserving the cloud detail.
function exposure(value: number) {
  return value < 195 ? value : 255 - 3600 / (value - 135)
}

function planetRenderer(canvas: HTMLCanvasElement, color: string, index: number, diameter: number, animated: boolean) {
  const size = Math.min(animated ? 192 : 400, Math.max(24, Math.ceil(diameter * 2)))
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) return null
  const image = context.createImageData(size, size)
  const rgba = image.data
  const [red, green, blue] = [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16))
  const illumination = Math.min(1, 134 / (red * .32 + green * .56 + blue * .12))
  const heightAt = landscape(index)
  const tilt = ((index * .381966 % 1) - .5) * 1.04
  const sin = Math.sin(tilt), cos = Math.cos(tilt)
  const radius = size / 2

  function illuminate(pixel: number, height: number, light: number, rim: number, shine: number) {
    const pigment = (.54 + height) * light * illumination + .44 * rim
    const pearl = (height * height * 93 + 4) * light + shine
    rgba[pixel] = exposure(red * pigment + pearl + 94 * rim + 5)
    rgba[pixel + 1] = exposure(green * pigment + pearl + 128 * rim + 6)
    rgba[pixel + 2] = exposure(blue * pigment + pearl + 165 * rim + 13)
  }

  // Static miniatures need no texture or animation state. For rotating planets,
  // bake the full longitude range once and move its UV under a fixed light.
  const width = Math.max(72, Math.min(288, size * 2)), rows = width / 2
  const stride = width + 1
  const texture = new Float32Array(animated ? stride * rows : 0)
  const samples = new Float32Array(animated ? size * size * 7 : 0)
  let count = 0
  if (animated) {
    for (let y = 0; y < rows; y++) {
      const offset = y * stride
      for (let x = 0; x < width; x++) texture[offset + x] = heightAt(x / width, y / (rows - 1) * .5 - .25)
      texture[offset + width] = texture[offset]
    }
  }
  for (let row = 0; row < size; row++) {
    const y = 1 - (row + .5) / radius
    for (let col = 0; col < size; col++) {
      const x = (col + .5) / radius - 1
      const squared = x * x + y * y
      const alpha = clamp((1 - Math.sqrt(squared)) * radius + .5)
      if (!alpha) continue
      const z = Math.sqrt(Math.max(0, 1 - squared))
      const u = Math.atan2(x * cos + y * sin, z) / turn + .5
      const v = Math.asin(Math.max(-1, Math.min(1, y * cos - x * sin))) / turn
      const incidence = -.595 * x + .55 * y + .585 * z
      const sun = clamp((incidence + .24) / 1.22)
      const light = .072 + 1.03 * sun * (1.56 - .56 * sun)
      const rim = (1 - z) ** 2 * (1 - .71 * z) * (.45 + 1.32 * clamp(incidence + .12))
      const shine = 16 * Math.max(0, -.335 * x + .309 * y + .89 * z) ** 16
      const pixel = (row * size + col) * 4
      rgba[pixel + 3] = Math.round(255 * alpha)
      if (animated) {
        const ty = (v * 2 + .5) * (rows - 1)
        const top = Math.min(rows - 2, Math.floor(ty))
        samples[count++] = pixel
        samples[count++] = u * width
        samples[count++] = top * stride
        samples[count++] = ty - top
        samples[count++] = light
        samples[count++] = rim
        samples[count++] = shine
      } else {
        illuminate(pixel, heightAt(u, v), light, rim, shine)
      }
    }
  }
  if (!animated) {
    context.putImageData(image, 0, 0)
    return null
  }
  const period = 12800 + (index % 7) * 1180
  const interval = Math.min(125, Math.max(48, period / (turn * diameter)))
  const phase = (index * .61803398875 % 1) * interval
  let lastSample = -1
  return (elapsed: number) => {
    const frame = Math.floor((elapsed + phase) / interval)
    if (frame === lastSample) return
    lastSample = frame
    const offset = (elapsed % period) / period * width
    for (let i = 0; i < count; i += 7) {
      const longitude = samples[i + 1] - offset
      const column = Math.floor(longitude)
      const fraction = longitude - column
      const at = samples[i + 2] + (column < 0 ? column + width : column)
      const top = texture[at] + (texture[at + 1] - texture[at]) * fraction
      const bottom = texture[at + stride] + (texture[at + stride + 1] - texture[at + stride]) * fraction
      const height = top + (bottom - top) * samples[i + 3]
      illuminate(samples[i], height, samples[i + 4], samples[i + 5], samples[i + 6])
    }
    context.putImageData(image, 0, 0)
  }
}

export function createPlanetSurface(canvas: HTMLCanvasElement, color: string, index: number, diameter: number) {
  return planetRenderer(canvas, color, index, diameter, true)
}

export function paintPlanet(canvas: HTMLCanvasElement, color: string, index: number, diameter: number) {
  planetRenderer(canvas, color, index, diameter, false)
}
