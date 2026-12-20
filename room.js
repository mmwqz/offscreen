// Orthogonal stepped shaft. All depths and eye coordinates are in cm.
// Each cross section has a front rim and four reveals extending away
// from the glass. Parallel sections stay rectangular under off-axis projection.
const levels = 17
export function shaft(width, height, distance) {
  const sections = []
  let w = width, h = height
  for (let i = 0; i < levels; i++) {
    const z = i * distance * 0.114
    const short = Math.min(w, h)
    const lip = i === 0 ? 0.021 : 0.033
    const outer = { w, h, z }
    // Ease toward the display aspect as the steps recede.
    const blend = i === 0 ? 0 : 0.68
    w -= 2 * lip * (short + (w - short) * blend)
    h -= 2 * lip * (short + (h - short) * blend)
    sections.push({ outer, opening: { w, h, z }, back: { w, h, z: (i + 1) * distance * 0.114 } })
  }
  return sections
}

export function project(section, eye, width, height, pixels) {
  const k = eye.z / (eye.z + section.z)
  const cx = width / 2 + eye.x * (1 - k) * pixels
  const cy = height / 2 - eye.y * (1 - k) * pixels
  const x = section.w * pixels * k / 2, y = section.h * pixels * k / 2
  return [cx - x, cy - y, cx + x, cy + y]
}

// Directional skylight, ambient occlusion and attenuation are fixed to
// the surfaces. Only their projected positions change with the viewer.
function palette(i) {
  const light = Math.exp(-Math.pow(i / 6.7, 1.74))
  const color = (v) => {
    const l = light * v
    return 'rgb(' + [26 + l * 175, 28 + l * 189, 37 + l * 203].map(Math.round).join(',') + ')'
  }
  return {
    front: [color(0.953), color(1.028), color(1.078)],
    rim: color(1.115),
    sides: [0.797, 0.821, 0.953, 0.892].map((v) =>
      [color(v + 0.055), color(v), color(v - 0.046), color(v - 0.182)]),
    shadow: color(0.66),
  }
}

function fill(ctx, r, paint) {
  ctx.fillStyle = paint
  ctx.fillRect(r[0], r[1], r[2] - r[0], r[3] - r[1])
}
function corner(ctx, r, i) {
  ctx.lineTo(r[i === 1 || i === 2 ? 2 : 0], r[i >= 2 ? 3 : 1])
}
function reveal(ctx, a, b, side, colors) {
  const horizontal = side % 2 === 0
  const j = (side + 1) % 4
  // Hide the back-facing wall when the viewpoint passes its edge.
  if ((b[j] - a[j]) * (j < 2 ? 1 : -1) < 0.01) return
  const grad = horizontal
    ? ctx.createLinearGradient(0, a[j], 0, b[j])
    : ctx.createLinearGradient(a[j], 0, b[j], 0)
  grad.addColorStop(0, colors[0])
  grad.addColorStop(0.14, colors[1])
  grad.addColorStop(0.74, colors[2])
  grad.addColorStop(1, colors[3])
  ctx.beginPath()
  corner(ctx, a, side)
  corner(ctx, a, j)
  corner(ctx, b, j)
  corner(ctx, b, side)
  ctx.closePath()
  ctx.fillStyle = grad
  ctx.fill()
}

export async function makeRoom(stage) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { alpha: false })
  stage.append(canvas)
  let sections, pixels
  const shades = Array.from({ length: levels }, (_, i) => palette(i))
  function resize(w, h, cm, quality, distance) {
    const scale = Math.min(window.devicePixelRatio || 1, quality, Math.sqrt(4200000 / (w * h)))
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
    pixels = canvas.width / cm
    sections = shaft(cm, canvas.height / pixels, distance)
  }
  function draw(eye) {
    const rect = (s) => project(s, eye, canvas.width, canvas.height, pixels)
    ctx.save()
    let left = 0, top = 0, right = canvas.width, bottom = canvas.height
    for (let i = 0; i < sections.length; i++) {
      const part = sections[i], shade = shades[i]
      const outer = rect(part.outer), a = rect(part.opening), b = rect(part.back)
      const g = ctx.createLinearGradient(0, outer[1], 0, outer[3])
      g.addColorStop(0, shade.front[0])
      g.addColorStop(0.42, shade.front[1])
      g.addColorStop(1, shade.front[2])
      // Paint only the rim. Avoid repeated full-screen gradient fills on mobile.
      ctx.beginPath()
      ctx.rect(outer[0], outer[1], outer[2] - outer[0], outer[3] - outer[1])
      ctx.rect(a[0] + 1, a[1] + 1, a[2] - a[0] - 2, a[3] - a[1] - 2)
      ctx.fillStyle = g
      ctx.fill('evenodd')
      const edge = Math.min(1.4, (a[0] - outer[0]) * 0.11)
      ctx.lineWidth = edge * 2
      ctx.strokeStyle = shade.rim
      ctx.strokeRect(a[0], a[1], a[2] - a[0], a[3] - a[1])
      fill(ctx, a, shade.shadow)
      // A closer opening occludes everything behind it, including on
      // extreme off-axis views. Clip only where the far opening crosses it.
      if (b[0] < a[0] || b[1] < a[1] || b[2] > a[2] || b[3] > a[3]) {
        ctx.beginPath()
        ctx.rect(a[0], a[1], a[2] - a[0], a[3] - a[1])
        ctx.clip()
      }
      for (let side = 0; side < 4; side++) reveal(ctx, a, b, side, shade.sides[side])
      // At a steep viewing angle a near wall can hide all remaining levels.
      left = Math.max(left, a[0], b[0])
      top = Math.max(top, a[1], b[1])
      right = Math.min(right, a[2], b[2])
      bottom = Math.min(bottom, a[3], b[3])
      if (right <= left || bottom <= top) break
      if (i === sections.length - 1) fill(ctx, b, '#1a1c25')
    }
    ctx.restore()
  }
  return { name: 'Шахта', resize, draw }
}
