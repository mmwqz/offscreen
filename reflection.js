import { entrance, end, clamp } from './geometry.js'

// A small dynamic light map, shared by WebGL and the software renderer.
// Mirror the lit openings in the ground, then intersect rays from the eye
// to their virtual corners with the floor. All coordinates here are in cm.
function sheet(w, h) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  return canvas.getContext('2d', { alpha: false })
}
export function floorLight() {
  const sheetWidth = 144,
    sheetHeight = 208
  const mirror = sheet(sheetWidth, sheetHeight),
    rough = sheet(42, 48),
    result = sheet(256, 320)
  const texture = sheet(256, 320)
  // Fixed grain, not per-frame noise: fine variations in the floor polish.
  let seed = 137
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  texture.fillStyle = '#eeeeee'
  texture.fillRect(0, 0, 256, 320)
  for (let k = 0; k < 11000; k++) {
    texture.fillStyle = 'rgba(40,40,40,' + rand() * 0.32 + ')'
    texture.fillRect(rand() * 256, rand() * 320, rand() * 12, 0.75)
  }
  const columns = [
    [-1.57, 6.2, 0.365],
    [1.93, 8.48, 0.41],
  ]
  function draw(e, d, tall) {
    const height = d.height,
      width = d.width,
      length = (end - entrance) * d.depth
    const cameraHeight = e.y + height * 0.5
    mirror.fillStyle = '#030405'
    mirror.fillRect(0, 0, sheetWidth, sheetHeight)
    function poly(color, ...points) {
      mirror.fillStyle = color
      mirror.beginPath()
      for (const [x, y, z] of points) {
        const f = cameraHeight / (cameraHeight + height * y)
        const u = 0.5 + (e.x + (x * d.sx - e.x) * f) / width
        const v = 1 - (-e.z + ((z - entrance) * d.depth + e.z) * f) / length
        mirror.lineTo(u * sheetWidth, v * sheetHeight)
      }
      mirror.closePath()
      mirror.fill()
    }
    if (cameraHeight > 0.01) {
      const wall = (x, z1, z2, min, max, color) =>
        poly(color, [x, min, z1], [x, min, z2], [x, max, z2], [x, max, z1])
      const front = (z, x1, x2, min, max, color) =>
        poly(color, [x1, min, z], [x2, min, z], [x2, max, z], [x1, max, z])
      front(end, -3.35, 3.35, 0, 1, '#343c46')
      front(end, -3.35, 3.35, 0, 0.009, '#f8cb8f')
      wall(3.35, entrance, end, 0, 1, '#292d31')
      wall(-3.35, entrance, end, 0, 1, '#20242a')
      const h = tall ? 12.2 : 3.64
      for (let i = 0; i < 4; i++) {
        const left = 5.02 + i * 1.965
        wall(-3.35, left + 0.275, left + 1.69, 0.38 / h, 1 - 0.45 / h, '#e6f4ff')
      }
      for (let i = 0; i < 3; i++) {
        const a = 7.72 + i * 1.343 + 0.14,
          b = a + 1.063
        poly('#fbfaff', [-1.99, 1, a], [1.23, 1, a], [1.23, 1, b], [-1.99, 1, b])
      }
      for (let i = 1; i >= 0; i--) {
        const [x, z, r] = columns[i]
        wall(x - r, z, z + r * 2, 0, 1, '#111419')
        wall(x + r, z, z + r * 2, 0, 1, '#14171a')
        front(z, x - r, x + r, 0, 1, '#06080a')
        front(z, x - r, x + r, 0.187, 0.187 + 0.103 / h, '#8e4117')
      }
    }
    rough.drawImage(mirror.canvas, 0, 0, 42, 48)
    result.drawImage(rough.canvas, 0, 0, 256, 320)
    result.globalAlpha = 0.38
    result.drawImage(mirror.canvas, 0, 0, 256, 320)
    result.globalAlpha = 1
    result.globalCompositeOperation = 'multiply'
    result.drawImage(texture.canvas, 0, 0)
    result.globalCompositeOperation = 'source-over'
    return clamp(0.085 + 0.12 * (1 - cameraHeight / e.z), 0.075, 0.2)
  }
  return { image: result.canvas, draw }
}
