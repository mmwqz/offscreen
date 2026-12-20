import { floorLight } from './reflection.js'
import * as T from './vendor/three.module.min.js'
import { frustum, dimensions, entrance } from './geometry.js'

// A narrow contact shadow and reflected lip live in wall UV space, so
// their apparent thickness changes separately on each side as the eye moves.
function lining(img, side) {
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  const c = canvas.getContext('2d')
  c.drawImage(img, 0, 0)
  const gradient = c.createLinearGradient(0, 0, side ? img.width : 0, side ? 0 : img.height)
  for (const [at, color] of [
    [0, '#00000000'],
    [0.83, '#14182100'],
    [0.938, '#12151c38'],
    [0.977, '#10111775'],
    [0.984, '#0e1114ab'],
    [0.986, '#0e1114d9'],
    [0.989, '#ede5d84d'],
    [0.996, '#171a1d1a'],
    [1, '#ebe6dc59'],
  ])
    gradient.addColorStop(at, color)
  c.fillStyle = gradient
  c.fillRect(0, 0, img.width, img.height)
  return canvas
}
function stencil(img, aspect) {
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  const c = canvas.getContext('2d')
  c.drawImage(img, 0, 0)
  c.translate(img.width * 0.5, img.height * 0.49)
  // Keep the room number square on both tall and wide screens.
  const scale = Math.min(0.197, 0.34 / aspect) / 302
  c.scale(img.width * scale, img.height * scale * aspect)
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
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true })
  const portrait = () => stage.clientHeight > stage.clientWidth * 1.22
  let tall = portrait(),
    pending = false
  async function surfaces(vertical) {
    return Promise.all(
      faces.map(async (f, i) => {
        const img = new Image()
        img.src = './room/' + (vertical ? 'p' : '') + i + '.jpg'
        await img.decode()
        return [0, 1, 3, 4].includes(i) ? lining(img, i >= 3) : img
      }),
    )
  }
  let textures = await surfaces(tall),
    aspect = 0
  faces.forEach((f, i) => (f.image = textures[i]))
  const light = floorLight()
  const sheen = { ...faces[0], image: light.image, reflection: true, opacity: 0 }
  const engine = gl ? webgl(canvas, gl, [...faces, sheen]) : software(canvas, faces, sheen)
  stage.append(canvas)
  let d, lastEye
  function apply() {
    faces[2].image = stencil(textures[2], aspect)
    engine.refresh?.()
    if (lastEye) {
      sheen.opacity = light.draw(lastEye, d, tall)
      engine.draw(lastEye, d)
    }
  }
  async function switchTextures() {
    if (pending || portrait() === tall) return
    pending = true
    const next = portrait()
    try {
      const set = await surfaces(next)
      if (next !== portrait()) return
      textures = set
      tall = next
      faces.forEach((f, i) => (f.image = textures[i]))
      apply()
    } catch (e) {
      console.warn(e)
    } finally {
      pending = false
    }
  }
  canvas.addEventListener('webglcontextrestored', () => {
    if (lastEye) apply()
  })
  return {
    resize(w, h, cm, quality) {
      d = dimensions(w, h, cm)
      engine.resize(w, h, d, quality)
      if (aspect !== w / h) {
        aspect = w / h
        apply()
      }
      switchTextures()
    },
    draw(eye) {
      lastEye = eye
      sheen.opacity = light.draw(eye, d, tall)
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
    if (f.reflection) {
      map.generateMipmaps = false
      map.minFilter = T.LinearFilter
    }
    map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())
    map.needsUpdate = true
    const material = new T.MeshBasicMaterial({ map, side: T.DoubleSide })
    if (f.reflection) {
      material.transparent = true
      material.depthWrite = false
      material.blending = T.AdditiveBlending
      material.forceSinglePass = true
      material.polygonOffset = true
      material.polygonOffsetFactor = -1
      material.polygonOffsetUnits = -1
    }
    room.add(new T.Mesh(geom, material))
  }
  return {
    refresh() {
      room.children.forEach((mesh, i) => {
        const map = mesh.material.map
        if (map.image !== faces[i].image) {
          map.image = faces[i].image
          map.needsUpdate = true
        }
      })
    },
    resize(w, h, d, q) {
      renderer.setPixelRatio(Math.min(devicePixelRatio, q, Math.sqrt(4e6 / (w * h))))
      renderer.setSize(w, h, false)
      room.scale.set(d.sx, d.sy, -d.depth)
      room.position.z = d.depth * entrance
    },
    draw(eye, d) {
      camera.position.set(eye.x, eye.y, eye.z)
      camera.projectionMatrix.makePerspective(...frustum(eye, d.width, d.height))
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
      const sheen = room.children.at(-1).material
      sheen.map.needsUpdate = true
      sheen.opacity = faces.at(-1).opacity * 0.6
      renderer.render(scene, camera)
    },
  }
}
// Software projection for browsers with hardware acceleration disabled.
// Each axis-aligned wall is drawn in strips of constant depth.
function software(canvas, faces, sheen) {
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
      const eye = [e.x / d.sx, e.y / d.sy, entrance - e.z / d.depth]
      const project = ([x, y, z]) => {
        const f = e.z / (e.z + (z - entrance) * d.depth)
        return [w / 2 + k * (e.x + (x * d.sx - e.x) * f), h / 2 - k * (e.y + (y * d.sy - e.y) * f)]
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      c.fillStyle = '#262626'
      c.fillRect(0, 0, w, h)
      for (const { o, u, v, n, image, reflection } of [
        faces[0],
        sheen,
        ...faces.slice(1, 5),
        ...faces.slice(9),
        ...faces.slice(5, 9),
      ]) {
        if (n.reduce((a, t, i) => a + t * (eye[i] - o[i]), 0) <= 0) continue
        c.globalAlpha = reflection ? sheen.opacity : 1
        c.globalCompositeOperation = reflection ? 'screen' : 'source-over'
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
              Math.sign(b - y) * (reflection ? 1 : 2),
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
