// Centimetres. The screen is z=0. Viewer Z is positive, room Z is negative.
export const clamp = (v, l, h) => Math.max(l, Math.min(h, v))
export function frustum(eye, w, h, n = 0.2) {
  const k = n / eye.z
  return [(-w / 2 - eye.x) * k, (w / 2 - eye.x) * k, (h / 2 - eye.y) * k, (-h / 2 - eye.y) * k, n, 1500]
}
export function dimensions(w, h, cm, reference) {
  const aspect = w / h,
    width = cm,
    height = width / aspect
  // Scale the model once for the viewport. Never refit on a tracked movement.
  const extent = Math.min(1.12, aspect * 0.85)
  return { width, height, xy: width / (extent * 4.2), depth: reference / 4.2 }
}
export function measurement(points, width, height) {
  // Outer eye corners sit ~1.5 inter-pupil distances apart. Use corner
  // midpoints for position and 3D span for mild yaw compensation.
  const a = points[33],
    b = points[263],
    span = Math.hypot((a.x - b.x) * width, (a.y - b.y) * height, (a.z - b.z) * width)
  if (!Number.isFinite(span) || span < 14) return null
  return {
    x: ((0.5 - (a.x + b.x) * 0.5) * width) / span,
    y: ((0.5 - (a.y + b.y) * 0.5) * height) / span,
    span: span / width,
  }
}
export function relative(m, base, distance, ipd) {
  return {
    x: (m.x - base.x) * ipd * 0.15,
    y: (m.y - base.y) * ipd * 0.15,
    z: distance * (clamp(base.span / m.span, 0.5, 1.9) - 1),
  }
}
export class Filter {
  constructor() {
    this.reset()
  }
  reset() {
    this.value = 0
    this.speed = 0
    this.last = null
  }
  update(x, t, smooth) {
    const dt = clamp((t - (this.last ?? t - 16)) / 1000, 0.001, 0.12)
    this.last = t
    const alpha = (f) => 1 - 1 / (1 + 2 * Math.PI * f * dt)
    this.speed += alpha(1.5) * ((x - this.value) / dt - this.speed)
    const cutoff = 1.1 + 10 * (1 - smooth) ** 2 + Math.abs(this.speed) * 0.097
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
