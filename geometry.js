// Centimetres. The screen is z=0. Viewer Z is positive, room Z is negative.
export const clamp = (v, l, h) => Math.max(l, Math.min(h, v))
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
  const anchors = [
    [33, 263],
    [127, 356],
    [234, 454],
    [93, 323],
    [10, 168],
    [168, 2],
    [6, 197],
  ].map(([i, j]) => {
    const p = pixel(i),
      q = pixel(j)
    if (!p || !q) return 0
    const length = Math.hypot(...p.map((a, k) => a - q[k]))
    return length > 8 ? length / width : 0
  })
  return {
    anchors,
    x: (0.5 * width - x) / span,
    y: (0.5 * height - y) / span,
    span: span / width,
    level: Math.abs(dy / dx),
    yaw: Math.abs(dz / dx),
    ratio: width / height,
  }
}
const median = (values) => {
  const a = values.slice().sort((x, y) => x - y),
    i = Math.floor(a.length / 2)
  return (a[i] + a[a.length - 1 - i]) / 2
}
// Compare each rigid span to that person's own neutral measurement.
// Median of ratios keeps one noisy eye corner from driving depth.
export function depthRatio(m, base) {
  const distances = [base.span / m.span]
  if (base.anchors && m.anchors)
    for (let i = 0; i < base.anchors.length; i++) {
      const scale = base.anchors[i] / m.anchors[i]
      if (Number.isFinite(scale) && scale > 0.35 && scale < 2.5) distances.push(scale)
    }
  const center = median(distances)
  const consistent = distances.filter((n) => Math.abs(n - center) < 0.035 * center)
  return clamp(
    consistent.length ? consistent.reduce((a, b) => a + b) / consistent.length : center,
    0.55,
    1.65,
  )
}
export function relative(m, base, distance, ipd) {
  const ratio = depthRatio(m, base)
  const scale = ipd / 10
  // Unproject the current midpoint at its estimated distance. Keep camera
  // offset from the screen centre in physical, rather than angular, units.
  const k = (m.span / base.span) * ratio
  return { x: (m.x * k - base.x) * scale, y: (m.y * k - base.y) * scale, z: distance * (ratio - 1) }
}
export function robustPose(frames) {
  const pose = {}
  for (const key of ['x', 'y', 'span']) pose[key] = median(frames.map((f) => f[key]))
  if (frames[0].anchors)
    pose.anchors = frames[0].anchors.map((_, i) => {
      const valid = frames.map((f) => f.anchors?.[i]).filter((n) => n > 0)
      return valid.length >= frames.length * 0.7 ? median(valid) : 0
    })
  return pose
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
    if (!m || m.level > 0.145 || m.yaw > 0.32 || m.span < 0.042) {
      this.reset()
      this.help = !m
        ? 'Поместите лицо в кадр'
        : m.span < 0.042
          ? 'Придвиньтесь к камере'
          : m.level > 0.145
            ? 'Выровняйте голову'
            : 'Поверните лицо к экрану'
      return null
    }
    const last = this.samples.at(-1)
    if (last && (t - last.t > 900 || last.ratio !== m.ratio)) this.reset()
    this.samples.push({ ...m, t })
    const frames = this.samples
    while (frames.length > 1) {
      const a = frames[0]
      if (Math.hypot(a.x - m.x, a.y - m.y) < 0.085 && Math.abs(a.span / m.span - 1) < 0.06) break
      frames.shift()
    }
    // Require elapsed time as well as distinct camera frames. Check for slow
    // motion across the interval, which can pass a simple dispersion gate.
    this.progress = Math.min(1, (t - frames[0].t) / 1200, frames.length / 8)
    this.help =
      this.progress < 0.15
        ? 'Смотрите на точку, держите голову ровно'
        : this.progress < 0.65
          ? 'Не двигайтесь'
          : 'Проверяем положение глаз…'
    if (this.progress < 1) return null
    const base = robustPose(frames)
    const good = frames.filter(
      (a) => Math.hypot(a.x - base.x, a.y - base.y) < 0.054 && Math.abs(depthRatio(a, base) - 1) < 0.03,
    )
    const n = Math.max(2, Math.floor(frames.length * 0.32))
    const a = robustPose(frames.slice(0, n)),
      b = robustPose(frames.slice(-n))
    if (
      good.length < frames.length * 0.82 ||
      Math.hypot(a.x - b.x, a.y - b.y) > 0.034 ||
      Math.abs(depthRatio(a, b) - 1) > 0.021
    ) {
      frames.splice(0, frames.length - n)
      this.progress = 0
      this.help = 'Замрите и смотрите в центр'
      return null
    }
    const reference = robustPose(good)
    // Robust per-axis deviation, kept only in memory for this calibration.
    const delta = good.map((f) => relative(f, reference, 1, 10))
    reference.noise = ['x', 'y', 'z'].map((k) => 1.4826 * median(delta.map((p) => Math.abs(p[k]))))
    reference.ratio = m.ratio
    return reference
  }
}
export function soften(value, threshold) {
  return value * (1 - Math.exp(-Math.abs(value) / threshold))
}
export function isHandheld(nav, coarse) {
  return (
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
    this.speed += alpha(2.4) * ((x - this.raw) / dt - this.speed)
    this.raw = x
    const cutoff = 0.75 + 7 * (1 - smooth) ** 2 + Math.min(15, Math.abs(this.speed) * 0.74)
    this.value += (x - this.value) * (smooth === 0 ? 1 : alpha(cutoff))
    return this.value
  }
}
// One Euro filtering plus a short, bounded velocity estimate between
// camera samples. No extrapolation across dropped frames or direction changes.
export class EyeTracker {
  constructor() {
    this.reset()
  }
  reset() {
    this.filters = [new Filter(), new Filter(), new Filter()]
    this.p = [0, 0, 0]
    this.v = [0, 0, 0]
    this.raw = [0, 0, 0]
    this.last = null
    this.pending = null
  }
  push(m, base, settings, t) {
    const sample = relative(m, base, settings.distance, settings.ipd)
    const data = [sample.x, sample.y, sample.z]
    if (!data.every(Number.isFinite)) return false
    const dt = this.last === null ? 1 / 30 : clamp((t - this.last) / 1000, 0.003, 1)
    const jump = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] - b[2]) * 0.62)
    // A very large jump needs confirmation from a second coherent frame.
    if (
      this.last !== null &&
      dt < 0.24 &&
      jump(data, this.raw) > 1.4 + dt * 85 &&
      (!this.pending || jump(data, this.pending) > 1.3 + dt * 40)
    ) {
      this.pending = data
      this.v.fill(0)
      return false
    }
    this.pending = null
    const smoothing = settings.smooth / 100
    for (let i = 0; i < 3; i++) {
      const depth = i === 2
      const uncertainty = (base.noise?.[i] || 0) * (depth ? settings.distance : settings.ipd / 10)
      const sigma = depth ? clamp(uncertainty, 0.095, 0.46) : clamp(uncertainty, 0.013, 0.087)
      const previous = this.p[i],
        difference = data[i] - previous
      const hold = clamp(Math.abs(difference) / (sigma * 3), 0, 1)
      // Suppress noise near *any* stationary pose, including off-centre.
      const stabilized = previous + difference * (1 - (1 - hold) * smoothing * 0.91)
      const smooth = clamp(smoothing + (depth ? 0.11 : 0), 0, 0.95)
      const pos = this.filters[i].update(stabilized, t, smooth)
      const instant = (pos - previous) / dt
      this.v[i] =
        this.last === null || dt > 0.105 || instant * this.v[i] < 0 || Math.abs(difference) < sigma * 1.6
          ? 0
          : clamp(this.v[i] * 0.32 + instant * 0.68, -65, 65)
      this.p[i] = pos
    }
    this.raw = data
    this.last = t
    return true
  }
  position(t, scale = 1) {
    const age = clamp((t - this.last) / 1000, 0, 0.09)
    const lead = Math.min(age, 0.023) * clamp((0.085 - age) / 0.055, 0, 1)
    const at = (i) => (this.p[i] + clamp(this.v[i] * lead * (i === 2 ? 0.35 : 1), -0.38, 0.38)) * scale
    return { x: at(0), y: at(1), z: at(2) }
  }
}
export function softLimit(value, extent) {
  const a = Math.abs(value) / extent
  return a < 0.55 ? value : Math.sign(value) * extent * (0.55 + 0.87 * Math.tanh((a - 0.55) / 0.87))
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

// A fixed point in front of the glass, expressed in the rotated phone's
// coordinate frame. Same physical scale along both axes. Rotation about
// the centre changes perpendicular distance as well as lateral position.
export function gyroPosition(basis, normal, rotation, radius, gain = 100) {
  const { x, y } = tilt(basis, normal, -rotation, 1)
  const sine = Math.hypot(x, y)
  const cosine = basis[2].reduce((sum, v, i) => sum + v * normal[i], 0)
  if (sine < 1e-10) return { x: 0, y: 0, z: 0 }
  // Beyond a grazing view the back of the display is no longer visible.
  const angle = Math.min(Math.atan2(sine, cosine) * gain / 100, Math.PI * 0.45)
  const scale = radius * Math.sin(angle) / sine
  return { x: x * scale, y: y * scale, z: radius * (Math.cos(angle) - 1) }
}

// iPhone 13 Pro and displays with the same 1170 x 2532, 460 ppi panel.
// Match the screen, not the browser viewport, which shrinks with Safari UI.
export function gyroWidth(screen, dpr, ua, measured) {
  const short = Math.min(screen.width, screen.height)
  const long = Math.max(screen.width, screen.height)
  return /iPhone/.test(ua) && short * dpr === 1170 && long * dpr === 2532
    ? 1170 * 2.54 / 460
    : measured
}
