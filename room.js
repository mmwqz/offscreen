// Centimetres. Positive z points behind the display. Profile and light maps
// are generated together with tools/niche.cpp. The narrow edge is the unit.
const lips = [0.021, 0.042, 0.03, 0.048]
const stops = [0, 0.155, 0.352, 0.513, 1]
const atlasWidth = 1792,
  atlasHeight = 3472

export function shaft(width, height, distance) {
  const scale = Math.min(width, height)
  const depth = 0.57 * distance
  let w = width,
    h = height
  return lips.map((lip, i) => {
    const z = depth * stops[i]
    const outer = { w, h, z }
    w -= 2 * lip * scale
    h -= 2 * lip * scale
    return { outer, opening: { w, h, z }, back: { w, h, z: depth * stops[i + 1] } }
  })
}

export function project(section, eye, width, height, pixels) {
  const k = eye.z / (eye.z + section.z)
  const cx = width / 2 + eye.x * (1 - k) * pixels
  const cy = height / 2 - eye.y * (1 - k) * pixels
  const x = (section.w * pixels * k) / 2,
    y = (section.h * pixels * k) / 2
  return [cx - x, cy - y, cx + x, cy + y]
}

// Each level is swept along a quarter circle at the leading edge. Shared
// cross sections keep mitres closed when viewed from extremely oblique angles.
export function model(width, height, distance, tall) {
  const sections = shaft(width, height, distance)
  const scale = Math.min(width, height)
  const bands = []
  sections.forEach(({ outer, opening, back }, i) => {
    const radius = scale * 0.0043
    const points = [{ ...outer, v: 0 }]
    for (let j = 0; j <= 4; j++) {
      const t = (j * Math.PI) / 8
      const extra = radius * (1 - Math.sin(t))
      const dz = radius * (1 - Math.cos(t))
      const v =
        j < 2
          ? 0.36 * (1 - extra / (lips[i] * scale))
          : j === 2
            ? 0.36
            : 0.36 + (0.64 * dz) / (back.z - opening.z)
      points.push({ w: opening.w + 2 * extra, h: opening.h + 2 * extra, z: opening.z + dz, v })
    }
    points.push({ ...back, v: 1 })
    for (let j = 1; j < points.length; j++) {
      const a = points[j - 1],
        b = points[j]
      const faces = []
      for (let side = 0; side < 4; side++) {
        const short = !!(side % 2) !== tall
        const pair = side >> 1
        const x = 8 + (short ? pair * 896 : 0),
          w = short ? 880 : 1776
        const y = 8 + 220 * (i * 3 + (short ? 2 : pair))
        const coord = side % 2 ? 'h' : 'w'
        const uv = (p) => {
          const inset = ((1 - p[coord] / outer[coord]) * w) / 2
          return [x + inset, y + p.v * 204, w - inset * 2]
        }
        faces.push([uv(a), uv(b)])
      }
      bands.push({ a, b, faces })
    }
  })
  return { bands, back: sections.at(-1).back, tall }
}

export function triangles(scene) {
  const data = []
  function quad(corners) {
    for (const i of [0, 1, 2, 2, 1, 3]) data.push(...corners[i])
  }
  const corner = (p, i, u, v) => [
    (i === 0 || i === 3 ? -0.5 : 0.5) * p.w,
    (i < 2 ? -0.5 : 0.5) * p.h,
    p.z,
    u / atlasWidth,
    v / atlasHeight,
  ]
  for (const { a, b, faces } of scene.bands) {
    faces.forEach(([[u, v, w], [x, y, l]], i) => {
      const j = (i + 1) % 4
      quad([corner(a, i, u, v), corner(a, j, u + w, v), corner(b, i, x, y), corner(b, j, x + l, y)])
    })
  }
  const panel = (i, s, t) =>
    corner(scene.back, i, 8 + 1650 * (scene.tall ? t : s), 2648 + 816 * (scene.tall ? s : t))
  quad([panel(0, 0, 0), panel(1, 1, 0), panel(3, 0, 1), panel(2, 1, 1)])
  return new Float32Array(data)
}

// One mesh and one atlas. The homogeneous divide projects through the
// physical display rectangle and provides perspective-correct surface UVs.
function gpu(gl) {
  const program = gl.createProgram()
  function shader(type, source) {
    const s = gl.createShader(type)
    gl.shaderSource(s, source)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s))
    gl.attachShader(program, s)
    gl.deleteShader(s)
  }
  shader(
    gl.VERTEX_SHADER,
    `#version 300 es
    in vec3 position;
    in vec2 uv;
    uniform vec3 eye;
    uniform vec2 extent;
    out vec2 tex;
    void main() {
      vec2 p = (position.xy * eye.z + eye.xy * position.z) / extent;
      gl_Position = vec4(2.0*p.x,-2.0*p.y,position.z-eye.z,position.z+eye.z);
      tex = uv;
    }`,
  )
  shader(
    gl.FRAGMENT_SHADER,
    `#version 300 es
    precision highp float;
    uniform sampler2D stone;
    in vec2 tex;
    out vec4 color;
    void main() { color = texture(stone,tex); }`,
  )
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  gl.enable(gl.DEPTH_TEST)
  gl.depthFunc(gl.LEQUAL)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  for (const [name, n, start] of [
    ['position', 3, 0],
    ['uv', 2, 12],
  ]) {
    const loc = gl.getAttribLocation(program, name)
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 20, start)
  }
  const eye = gl.getUniformLocation(program, 'eye')
  const extent = gl.getUniformLocation(program, 'extent')
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 3)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
  if (aniso)
    gl.texParameterf(
      gl.TEXTURE_2D,
      aniso.TEXTURE_MAX_ANISOTROPY_EXT,
      Math.min(4, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),
    )
  let image, count
  return {
    setup(scene, atlas, w, h) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      gl.uniform2f(extent, w, h)
      const mesh = triangles(scene)
      count = mesh.length / 5
      gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW)
      if (atlas !== image) {
        image = atlas
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
        gl.generateMipmap(gl.TEXTURE_2D)
      }
    },
    draw(e) {
      gl.clear(gl.DEPTH_BUFFER_BIT | gl.COLOR_BUFFER_BIT)
      gl.uniform3f(eye, e.x, -e.y, e.z)
      gl.drawArrays(gl.TRIANGLES, 0, count)
    },
  }
}

// Same trapezoids and baked materials when WebGL is unavailable. Rotate the
// drawing axes for each wall. Constant-depth rows are affine in screen space.
function software(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false })
  let scene, atlas, pixels
  const rotate = [
    [1, 0, 0, 1],
    [0, 1, -1, 0],
    [-1, 0, 0, -1],
    [0, -1, 1, 0],
  ]
  function local([l, t, r, b], i) {
    if (i === 1) return [t, -r, b]
    if (i === 2) return [-r, -b, -l]
    if (i === 3) return [-b, l, -t]
    return [l, t, r]
  }
  function wall(i, a, b, [[u, v, sw], [x, y, ew]], near, far) {
    const [l, t, r] = local(a, i),
      [L, T, R] = local(b, i)
    const span = T - t
    if (span <= 0.0001) return
    ctx.setTransform(...rotate[i], 0, 0)
    if (near === far) {
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(l - 0.8, t - 0.6)
      ctx.lineTo(r + 0.8, t - 0.6)
      ctx.lineTo(R + 0.8, T + 0.55)
      ctx.lineTo(L - 0.8, T + 0.55)
      ctx.closePath()
      ctx.clip()
      ctx.drawImage(atlas, u - 1, v, sw + 2, y - v, l - 0.8, t - 0.6, r - l + 1.6, span + 1.15)
      ctx.restore()
      return
    }
    const n = Math.ceil(span)
    for (let j = 0; j < n; j++) {
      const t0 = j / n,
        t1 = (j + 1) / n,
        f = (j + 0.5) / n
      const k0 = (t0 * near) / (far + (near - far) * t0)
      const k1 = (t1 * near) / (far + (near - far) * t1)
      const src = (k0 + k1) / 2
      const start = l + (L - l) * f
      ctx.drawImage(
        atlas,
        u + (x - u) * src,
        v + (y - v) * k0,
        sw + (ew - sw) * src,
        (y - v) * (k1 - k0),
        start - 0.75,
        t + span * t0 - 0.5,
        r + (R - r) * f - start + 1.5,
        span / n + 1,
      )
    }
  }
  return {
    setup(mesh, image, w) {
      scene = mesh
      atlas = image
      pixels = canvas.width / w
    },
    draw(e) {
      const rect = (p) => project(p, e, canvas.width, canvas.height, pixels)
      ctx.save()
      ctx.fillStyle = '#787777'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      let a = rect(scene.bands[0].a)
      let l = 0,
        t = 0,
        r = canvas.width,
        b = canvas.height
      for (const band of scene.bands) {
        const q = rect(band.b)
        if (q[0] < a[0] || q[1] < a[1] || q[2] > a[2] || q[3] > a[3]) {
          ctx.resetTransform()
          ctx.beginPath()
          ctx.rect(a[0], a[1], a[2] - a[0], a[3] - a[1])
          ctx.clip()
        }
        for (let i = 0; i < 4; i++) wall(i, a, q, band.faces[i], e.z + band.a.z, e.z + band.b.z)
        a = q
        l = Math.max(l, a[0])
        t = Math.max(t, a[1])
        r = Math.min(r, a[2])
        b = Math.min(b, a[3])
        if (l >= r || t >= b) {
          ctx.restore()
          return
        }
      }
      ctx.resetTransform()
      if (scene.tall) ctx.setTransform(0, 1, 1, 0, 0, 0)
      const [x, y, X, Y] = scene.tall ? [a[1], a[0], a[3], a[2]] : a
      ctx.drawImage(atlas, 8, 2648, 1650, 816, x, y, X - x, Y - y)
      ctx.restore()
    },
  }
}

export async function makeRoom(stage) {
  let canvas = document.createElement('canvas'),
    engine,
    current,
    lastEye,
    size
  const images = new Map()
  function texture(tall) {
    if (!images.has(tall)) {
      const img = new Image()
      img.src = new URL(tall ? './portrait.webp' : './landscape.webp', import.meta.url).href
      images.set(
        tall,
        img
          .decode()
          .then(() => ({ tall, img }))
          .catch((error) => {
            images.delete(tall)
            throw error
          }),
      )
    }
    return images.get(tall)
  }
  const portrait = (w, h) => h > w * 1.12
  const tall = portrait(stage.clientWidth, stage.clientHeight)
  current = await texture(tall).catch(() => texture(!tall))
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, depth: true })
  function fallback() {
    if (gl) {
      const replacement = document.createElement('canvas')
      if (canvas.isConnected) canvas.replaceWith(replacement)
      canvas = replacement
    }
    engine = software(canvas)
  }
  try {
    if (gl && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= atlasHeight) engine = gpu(gl)
    else fallback()
  } catch (error) {
    console.warn(error)
    fallback()
  }
  stage.append(canvas)
  function apply() {
    const { w, h, cm, quality, distance } = size
    const scale = Math.min(window.devicePixelRatio || 1, quality, Math.sqrt(4200000 / (w * h)))
    const width = Math.round(w * scale),
      height = Math.round(h * scale)
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    const ch = (cm * height) / width
    engine.setup(model(cm, ch, distance, current.tall), current.img, cm, ch)
    if (lastEye) engine.draw(lastEye)
  }
  if (gl && canvas === gl.canvas) {
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault()
      fallback()
      if (size) apply()
    })
  }
  return {
    name: 'Бетонная ниша',
    resize(w, h, cm, quality, distance) {
      size = { w, h, cm, quality, distance }
      apply()
      const wanted = portrait(w, h)
      if (wanted !== current.tall) {
        texture(wanted)
          .then((asset) => {
            if (portrait(size.w, size.h) !== wanted || current === asset) return
            current = asset
            apply()
          })
          .catch(console.warn)
      }
    },
    draw(eye) {
      lastEye = eye
      engine.draw(eye)
    },
  }
}
