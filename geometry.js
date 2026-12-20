// Centimetres. The screen is z=0. Viewer Z is positive, room Z is negative.
export const clamp = (v, l, h) => Math.max(l, Math.min(h, v))
export function frustum(eye, w, h, n = 0.2) {
  const k = n / eye.z
  return [(-w / 2 - eye.x) * k, (w / 2 - eye.x) * k, (h / 2 - eye.y) * k, (-h / 2 - eye.y) * k, n, 1500]
}
// The physical aperture lies in the display plane. Dimensions stay fixed
// when the measured eye distance changes. Coordinates in centimetres.
export const entrance = 3.96,
  end = 14
export function dimensions(w, h, cm) {
  const width = cm,
    height = (cm * h) / w
  return {
    width,
    height,
    sx: width / 6.7,
    sy: height / 3.64,
    depth: (1.55 * Math.max(width, height)) / (end - entrance),
  }
}
export function measurement(points, width, height) {
  // Midpoints between inner and outer canthi track the orbits rather than
  // pupil motion. Use the same positions for the 68-point CPU detector.
  const pixel = (i) => {
    const a = points[i]
    return a ? [a.x * width, a.y * height, (a.z || 0) * width] : null
  }
  const a = pixel(33),
    b = pixel(263),
    c = pixel(133),
    d = pixel(362)
  if (!a || !b) return null
  const midpoint = (p, q) => p.map((x, i) => (x + q[i]) / 2)
  const left = c && d ? midpoint(a, c) : a,
    right = c && d ? midpoint(b, d) : b
  const [x, y] = midpoint(left, right)
  const [dx, dy, dz] = right.map((n, i) => n - left[i])
  const span = Math.hypot(dx, dy, dz) / (c && d ? 1 : 1.5)
  if (!Number.isFinite(span + x + y) || span < 12 || Math.abs(dx) < span * 0.65) return null
  return {
    x: (0.5 * width - x) / span,
    y: (0.5 * height - y) / span,
    span: span / width,
    level: Math.abs(dy / dx),
    yaw: Math.abs(dz / dx),
    ratio: width / height,
  }
}
export function relative(m, base, distance, ipd) {
  const scale = ipd / 10
  return {
    x: (m.x - base.x) * scale,
    y: (m.y - base.y) * scale,
    z: distance * (clamp(base.span / m.span, 0.55, 1.65) - 1),
  }
}
const median = (values) => {
  const a = values.slice().sort((x, y) => x - y),
    i = Math.floor(a.length / 2)
  return (a[i] + a[a.length - 1 - i]) / 2
}
export function robustPose(frames) {
  const center = {}
  for (const key of ['x', 'y', 'span']) center[key] = median(frames.map((f) => f[key]))
  return center
}
export class Calibration {
  constructor() {
    this.reset()
  }
  reset() {
    this.samples = []
    this.progress = 0
    this.help = 'Смотрите на точку, держите голову ровно'
  }
  add(m, t) {
    if (!m || m.level > 0.17 || m.yaw > 0.38) {
      this.reset()
      this.help = m ? 'Поверните лицо к экрану' : 'Поместите лицо в кадр'
      return null
    }
    const last = this.samples.at(-1)
    if (last && (t - last.t > 850 || last.ratio !== m.ratio)) this.reset()
    this.samples.push({ ...m, t })
    // Shrink the window until it contains only one stationary pose.
    while (this.samples.length > 1) {
      const a = this.samples[0]
      if (Math.hypot(a.x - m.x, a.y - m.y) < 0.085 && Math.abs(a.span / m.span - 1) < 0.05) break
      this.samples.shift()
    }
    this.progress = Math.min(1, (t - this.samples[0].t) / 950, this.samples.length / 6)
    this.help = this.progress < 0.15 ? 'Смотрите на точку, держите голову ровно' : 'Замрите на секунду'
    if (this.progress < 1) return null
    const base = robustPose(this.samples)
    const good = this.samples.filter(
      (a) => Math.hypot(a.x - base.x, a.y - base.y) < 0.05 && Math.abs(a.span / base.span - 1) < 0.035,
    )
    if (good.length < 0.8 * this.samples.length) {
      this.reset()
      this.help = 'Удерживайте телефон и голову неподвижно'
      return null
    }
    return { ...robustPose(good), ratio: m.ratio }
  }
}
export function soften(value, threshold) {
  return value * (1 - Math.exp(-Math.abs(value) / threshold))
}
export function canUseMotion(nav, coarse) {
  return !(
    coarse ||
    (nav.maxTouchPoints > 0 && /Macintosh/.test(nav.userAgent)) ||
    nav.userAgentData?.mobile ||
    /iPhone|iPod|iPad|Android|Mobile/i.test(nav.userAgent)
  )
}
export class Filter {
  constructor() {
    this.reset()
  }
  reset() {
    this.value = 0
    this.speed = 0
    this.last = null
    this.raw = 0
  }
  update(x, t, smooth) {
    const dt = clamp((t - (this.last ?? t - 16)) / 1000, 0.001, 0.12)
    this.last = t
    const alpha = (f) => 1 - 1 / (1 + 2 * Math.PI * f * dt)
    this.speed += alpha(1.5) * ((x - this.raw) / dt - this.speed)
    this.raw = x
    const cutoff = 0.9 + 12 * (1 - smooth) ** 2 + Math.min(7, Math.abs(this.speed) * 0.16)
    this.value += (x - this.value) * (smooth === 0 ? 1 : alpha(cutoff))
    return this.value
  }
}
// DeviceOrientation intrinsic Z-X'-Y'' rotation. Project starting normal
// into the current phone frame, then rotate for landscape.
export function axes({ alpha, beta, gamma }) {
  const [a, b, g] = [alpha || 0, beta, gamma].map((v) => (v * Math.PI) / 180)
  const [sa, sb, sg] = [a, b, g].map(Math.sin),
    [ca, cb, cg] = [a, b, g].map(Math.cos)
  return [
    [ca * cg - sa * sb * sg, sa * cg + ca * sb * sg, -cb * sg],
    [-sa * cb, ca * cb, sb],
    [ca * sg + sa * sb * cg, sa * sg - ca * sb * cg, cb * cg],
  ]
}
export function tilt(current, normal, angle, distance) {
  const dot = (a) => a.reduce((s, n, i) => s + n * normal[i], 0),
    x = dot(current[0]),
    y = dot(current[1])
  const a = (angle * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a)
  return { x: (c * x + s * y) * distance, y: (-s * x + c * y) * distance, z: 0 }
}
