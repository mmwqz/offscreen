import * as T from './vendor/three.module.min.js'
import { frustum, dimensions } from './geometry.js'

function stencil(img) {
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  const c = canvas.getContext('2d')
  c.drawImage(img, 0, 0)
  c.translate(img.width * 0.5, img.height * 0.49)
  c.scale(img.width / 1742, img.height / 946)
  c.globalCompositeOperation = 'multiply'
  c.fillStyle = '#303131'
  c.globalAlpha = 0.91
  c.beginPath()
  c.roundRect(-148, -155, 176, 302, 86)
  c.roundRect(-96, -105, 72, 202, 36)
  c.fill('evenodd')
  c.fill(new Path2D('M50 -106 L108 -150 H152 V142 H97 V-79 L50 -47 Z'))
  return canvas
}
export async function makeRoom(stage) {
  const faces = await fetch('./room/geometry.json').then((r) => r.json())
  await Promise.all(
    faces.map(async (f, i) => {
      const image = new Image()
      image.src = './room/' + i + '.jpg'
      await image.decode()
      f.image = i === 2 ? stencil(image) : image
    }),
  )
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true })
  const engine = gl ? webgl(canvas, gl, faces) : software(canvas, faces)
  stage.append(canvas)
  let d
  return {
    resize(w, h, cm, reference, quality) {
      d = dimensions(w, h, cm, reference)
      engine.resize(w, h, d, quality)
    },
    draw(eye) {
      engine.draw(eye, d)
    },
    name: gl ? 'WebGL 2' : 'Canvas 2D',
  }
}
function webgl(canvas, context, faces) {
  const renderer = new T.WebGLRenderer({ canvas, context, antialias: true, alpha: false })
  const camera = new T.PerspectiveCamera(),
    scene = new T.Scene()
  const room = new T.Group()
  scene.add(room)
  for (const f of faces) {
    const o = new T.Vector3(...f.o),
      u = new T.Vector3(...f.u),
      v = new T.Vector3(...f.v)
    const coords = [o, o.clone().add(u), o.clone().add(v), o.clone().add(u).add(v)]
    const geom = new T.BufferGeometry().setFromPoints(coords)
    geom.setIndex([0, 2, 1, 1, 2, 3])
    geom.setAttribute('uv', new T.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0], 2))
    const map = new T.Texture(f.image)
    map.colorSpace = T.SRGBColorSpace
    map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())
    map.needsUpdate = true
    room.add(new T.Mesh(geom, new T.MeshBasicMaterial({ map, side: T.DoubleSide })))
  }
  return {
    resize(w, h, d, q) {
      renderer.setPixelRatio(Math.min(devicePixelRatio, q, Math.sqrt(4e6 / (w * h))))
      renderer.setSize(w, h, false)
      room.scale.set(d.xy, d.xy, -d.depth)
      room.position.z = d.depth * 4.2
    },
    draw(eye, d) {
      camera.position.set(eye.x, eye.y, eye.z)
      camera.projectionMatrix.makePerspective(...frustum(eye, d.width, d.height))
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
      renderer.render(scene, camera)
    },
  }
}
// Software projection for browsers with hardware acceleration disabled.
// Each axis-aligned wall is drawn in strips of constant depth.
function software(canvas, faces) {
  const c = canvas.getContext('2d', { alpha: false })
  return {
    resize(w, h, d, q) {
      const s = Math.min(devicePixelRatio, q, 1.4)
      canvas.width = w * s
      canvas.height = h * s
    },
    draw(e, d) {
      const w = canvas.width,
        h = canvas.height,
        k = w / d.width
      const eye = [e.x / d.xy, e.y / d.xy, 4.2 - e.z / d.depth]
      const project = ([x, y, z]) => {
        const f = e.z / (e.z + (z - 4.2) * d.depth)
        return [w / 2 + k * (e.x + (x * d.xy - e.x) * f), h / 2 - k * (e.y + (y * d.xy - e.y) * f)]
      }
      c.fillStyle = '#262626'
      c.fillRect(0, 0, w, h)
      for (const { o, u, v, n, image } of faces) {
        if (n.reduce((a, t, i) => a + t * (eye[i] - o[i]), 0) <= 0) continue
        const at = (s, t) => project(o.map((x, i) => x + u[i] * s + v[i] * t))
        const [x, y] = at(0, 0),
          [a, b] = at(1, 1)
        if (!u[2] && !v[2]) {
          c.drawImage(image, x, y, a - x, b - y)
          continue
        }
        const horizontal = !!v[2],
          len = Math.ceil(Math.abs(horizontal ? b - y : a - x))
        for (let i = 0; i < len; i++) {
          const near = o[2] - eye[2],
            far = near + u[2] + v[2]
          const t = (i * near) / ((len - i) * far + i * near)
          if (horizontal) {
            const [l, top] = at(0, t),
              [r] = at(1, t)
            c.drawImage(
              image,
              0,
              t * (image.height - 1),
              image.width,
              1,
              l,
              Math.floor(top),
              r - l,
              Math.sign(b - y) * 2,
            )
          } else {
            const [left, top] = at(t, 0),
              [, bot] = at(t, 1)
            c.drawImage(
              image,
              t * (image.width - 1),
              0,
              1,
              image.height,
              Math.floor(left),
              top,
              Math.sign(a - x) * 2,
              bot - top,
            )
          }
        }
      }
    },
  }
}
