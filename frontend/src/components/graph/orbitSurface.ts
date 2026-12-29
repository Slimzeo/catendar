const turn = Math.PI * 2
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function createPlanetSurface(canvas: HTMLCanvasElement, color: string, index: number, diameter: number) {
  const size = Math.min(52, Math.max(24, Math.ceil(diameter * 2)))
  const mapWidth = 128
  const mapHeight = 48
  const stride = mapWidth + 1
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) return null
  const image = context.createImageData(size, size)
  const [red, green, blue] = [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16))
  const seed = index * 1.61 + .4
  const period = 7200 + index % 4 * 650
  const texture = new Float32Array(stride * mapHeight)
  for (let row = 0; row < mapHeight; row++) {
    const latitude = (row / (mapHeight - 1) - .5) * Math.PI
    const warp = .57 * Math.sin(latitude * 2.5)
    const bend = .19 * Math.sin(8 * latitude + seed)
    const nearStrength = Math.exp(-((latitude - .25 - .12 * Math.sin(seed)) ** 2) / .08)
    const farStrength = Math.exp(-((latitude + .34) ** 2) / .08)
    for (let column = 0; column < mapWidth; column++) {
      const longitude = column / mapWidth * turn
      const terrain = Math.cos(longitude + seed + warp) +
        .44 * Math.sin(2 * longitude + 3 * latitude - seed) + .22 * Math.cos(4 * longitude - 2 * latitude)
      const nearPatch = Math.max(0, Math.cos(longitude - (Math.PI - .55) + bend)) ** 13 *
        nearStrength
      const farPatch = Math.max(0, Math.cos(longitude - .51 - bend)) ** 10 *
        farStrength
      texture[row * stride + column] = clamp(.39 + .17 * Math.tanh(2 * terrain) +
        .09 * Math.sin(11 * latitude + Math.sin(longitude + seed)) + .67 * nearPatch + .57 * farPatch, 0, 1)
    }
    texture[row * stride + mapWidth] = texture[row * stride]; // Wrap the seam during interpolation.
  }

  const tilt = (index % 3 - 1) * .23 + .08
  const sin = Math.sin(tilt)
  const cos = Math.cos(tilt)
  const radius = size / 2 - .5
  const pixels: { pixel: number; longitude: number; row: number; shade: number; shine: number }[] = []
  for (let row = 0; row < size; row++) {
    const y = (size / 2 - row - .5) / radius
    for (let column = 0; column < size; column++) {
      const x = (column + .5 - size / 2) / radius
      const distance = Math.hypot(x, y)
      const alpha = clamp((1 - distance) * radius + .5, 0, 1)
      if (!alpha) continue
      const z = Math.sqrt(Math.max(0, 1 - distance * distance))
      const longitude = Math.atan2(x * cos + y * sin, z)
      const latitude = Math.asin(clamp(y * cos - x * sin, -1, 1))
      const light = Math.max(0, -.43 * x + .49 * y + .75 * z)
      const pixel = (row * size + column) * 4
      image.data[pixel + 3] = Math.round(255 * alpha)
      pixels.push({
        pixel,
        longitude: (.5 + longitude / turn) * mapWidth,
        row: Math.round((.5 + latitude / Math.PI) * (mapHeight - 1)) * stride,
        shade: .37 + .63 * light,
        shine: 29 * light ** 8
      })
    }
  }

  // Keep the lamp and limb fixed. Move the sampled longitude continuously under them.
  // At this resolution the equator takes this long to travel half a CSS pixel.
  // Stagger texture uploads across planets while positions keep display cadence.
  const interval = Math.min(120, period / (Math.PI * diameter * 2))
  const phase = (index * .61803398875 % 1) * interval
  let lastSample = -1
  const render = (elapsed: number) => {
    const sampleIndex = Math.floor((elapsed + phase) / interval)
    if (sampleIndex === lastSample) return
    lastSample = sampleIndex
    const offset = (elapsed % period) / period * mapWidth
    for (const sample of pixels) {
      const longitude = sample.longitude - offset
      const column = Math.floor(longitude)
      const fraction = longitude - column
      const at = sample.row + (column < 0 ? column + mapWidth : column)
      const surface = texture[at] + (texture[at + 1] - texture[at]) * fraction
      const pigment = (.64 + .69 * surface) * sample.shade
      const highlight = sample.shine + (9 + 53 * surface ** 2) * sample.shade
      const pixel = sample.pixel
      image.data[pixel] = red * pigment + highlight
      image.data[pixel + 1] = green * pigment + highlight
      image.data[pixel + 2] = blue * pigment + highlight
    }
    context.putImageData(image, 0, 0)
  }
  return render
}
