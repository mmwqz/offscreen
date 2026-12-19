import { makeRoom } from './room.js'
import { camera, motion } from './tracking.js'
import { Filter, clamp, relative, tilt } from './geometry.js'
const $ = (id) => document.getElementById(id)
const stage = $('stage'),
  button = $('activate'),
  panel = $('panel')
let room,
  mode = 'head',
  phase = 'idle',
  session = 0,
  timer,
  face,
  base,
  normal,
  basis,
  lastFace = 0,
  lost = false
let samples = [],
  lastTick = performance.now(),
  lastDraw,
  frames = 0,
  reads = 0,
  statsTime = lastTick
const zero = () => ({ x: 0, y: 0, z: 0 })
let head = zero(),
  manual = zero(),
  view = zero(),
  inertia = zero()
const filters = [new Filter(), new Filter(), new Filter()]
const touch = matchMedia('(pointer:coarse)').matches
const defaults = {
  cm: touch ? 6.6 : 32,
  distance: touch ? 36 : 55,
  ipd: 63,
  smooth: 52,
  gain: 55,
  quality: 1.5,
  debug: false,
}
const key = 'offscreen-0.1'
let settings = { ...defaults }
try {
  Object.assign(settings, JSON.parse(localStorage.getItem(key)))
} catch {}
const sliders = [
  ['cm', touch ? 'Короткая сторона экрана' : 'Ширина окна', ' см', 4, 90, 0.1],
  ['distance', 'До глаз', ' см', 18, 120, 1],
  ['ipd', 'Межзрачковое расстояние', ' мм', 48, 80, 1],
  ['smooth', 'Сглаживание', '%', 0, 100, 1],
  ['gain', 'Влияние наклона', '%', 0, 100, 1],
]
for (const [id, title, unit, min, max, step] of sliders) {
  $('sliders').insertAdjacentHTML(
    'beforeend',
    '<label for="' +
      id +
      '">' +
      title +
      '<output id="' +
      id +
      'Val"></output></label><input id="' +
      id +
      '" type="range" min="' +
      min +
      '" max="' +
      max +
      '" step="' +
      step +
      '">',
  )
  $(id).oninput = () => {
    settings[id] = +$(id).value
    refresh()
  }
}
function refresh() {
  for (const [id, , unit] of sliders) {
    $(id).value = settings[id]
    $(id + 'Val').textContent = settings[id].toLocaleString('ru') + unit
  }
  $('quality').value = settings.quality
  $('debug').checked = settings.debug
  $('metrics').hidden = !settings.debug
  try {
    localStorage.setItem(key, JSON.stringify(settings))
  } catch {}
  resize()
}
$('debug').onchange = () => {
  settings.debug = $('debug').checked
  refresh()
}
$('quality').onchange = () => {
  settings.quality = +$('quality').value
  refresh()
}
$('reset').onclick = () => {
  settings = { ...defaults }
  refresh()
  calibrate()
}
function message(text, duration = 3200) {
  clearTimeout(timer)
  $('message').textContent = text
  $('message').hidden = !text
  if (text && duration)
    timer = setTimeout(() => {
      $('message').hidden = true
    }, duration)
}
function size() {
  const w = stage.clientWidth,
    h = stage.clientHeight
  const displayWidth = touch ? Math.min(screen.width, screen.height) : w
  const cm = settings.cm * (touch ? w / displayWidth : 1)
  return { w, h, cm }
}
function resize() {
  const { w, h, cm } = size()
  if (!w || !h) return
  room?.resize(w, h, cm, settings.distance, settings.quality)
  lastDraw = null
}
addEventListener('resize', resize)
addEventListener('orientationchange', () =>
  setTimeout(() => {
    resize()
    calibrate()
  }, 400),
)
function calibrate() {
  base = null
  samples = []
  face = null
  normal = basis?.[2]
  manual = zero()
  head = zero()
  inertia = zero()
  lastFace = performance.now()
  lost = false
  filters.forEach((f) => f.reset())
  if (phase === 'running' && mode !== 'motion')
    message('Посмотрите в центр экрана и замрите на секунду.', 0)
  else message('Вид по центру', 1200)
}
$('center').onclick = calibrate
function onFace(m, t) {
  reads++
  if (phase !== 'running') return
  if (!m) {
    if (!base) samples = []
    return
  }
  lastFace = performance.now()
  face = m
  if (!base) {
    samples.push(m)
    if (samples.length < 10) return
    const median = (k) => samples.map((o) => o[k]).sort((a, b) => a - b)[5]
    base = { x: median('x'), y: median('y'), span: median('span') }
    normal = basis?.[2]
    inertia = zero()
    message('Калибровка завершена', 1400)
  }
  if (lost) {
    lost = false
    message('Лицо в кадре', 1300)
  }
  const value = relative(face, base, settings.distance, settings.ipd)
  ;['x', 'y', 'z'].forEach((k, i) => (head[k] = filters[i].update(value[k], t, settings.smooth / 100)))
}
const cam = camera($('feed'), onFace, fail)
const sensor = motion((a) => {
  basis = a
  normal ??= a[2]
})
function sync() {
  document
    .querySelectorAll('[data-mode]')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)))
  const busy = phase !== 'idle'
  button.hidden = mode === 'static'
  button.classList.toggle('active', busy)
  button
    .querySelector('use')
    .setAttribute('href', busy ? '#close' : mode === 'motion' ? '#motion' : '#video')
  button.querySelector('span').textContent =
    phase === 'starting'
      ? 'Отменить'
      : busy
        ? 'Остановить'
        : { head: 'Включить камеру', motion: 'Включить наклон', hybrid: 'Включить гибрид' }[mode] || ''
  $('center').hidden = mode === 'static'
  $('hint').hidden = mode === 'static' || busy
  stage.classList.toggle('locked', mode === 'static' || busy)
}
function stop() {
  ++session
  cam.stop()
  sensor.stop()
  phase = 'idle'
  normal = basis = face = base = null
  samples = []
  lost = false
  head = zero()
  inertia = zero()
  manual = zero()
  filters.forEach((f) => f.reset())
  message('')
  sync()
}
function fail(reason) {
  stop()
  message(reason, 5300)
}
async function start() {
  const token = ++session
  phase = 'starting'
  sync()
  message(mode === 'motion' ? 'Ожидание данных о наклоне…' : 'Запуск трекинга…', 0)
  // Both permission requests originate in this click, as required on iOS.
  const tasks = []
  if (mode !== 'head') tasks.push(sensor.start())
  if (mode !== 'motion') tasks.push(cam.start())
  try {
    await Promise.all(tasks)
    if (token !== session) return
    phase = 'running'
    sync()
    calibrate()
  } catch (e) {
    if (token === session) fail(e.message)
  }
}
button.onclick = () => (phase === 'idle' ? start() : stop())
for (const b of document.querySelectorAll('[data-mode]'))
  b.onclick = () => {
    if (mode === b.dataset.mode) return
    stop()
    mode = b.dataset.mode
    sync()
    if (mode === 'motion') message('Поворачивайте телефон после включения наклона.')
    if (mode === 'hybrid') message('Понадобится доступ к камере и датчикам движения.')
  }
document.addEventListener('visibilitychange', () => {
  if (document.hidden && phase !== 'idle') stop()
})
addEventListener('pagehide', stop)
function openPanel(prefs) {
  $('heading').textContent = prefs ? 'Настройки' : 'Как это работает'
  $('prefs').hidden = !prefs
  $('about').hidden = prefs
  panel.showModal()
}
$('options').onclick = () => openPanel(true)
$('help').onclick = () => openPanel(false)
$('dismiss').onclick = () => panel.close()
panel.onclick = (e) => {
  if (e.target === panel) {
    const r = panel.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      panel.close()
  }
}
const full = $('fullscreen')
if (!document.fullscreenEnabled && !document.webkitFullscreenEnabled) full.hidden = true
full.onclick = async () => {
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement)
      await (document.exitFullscreen || document.webkitExitFullscreen).call(document)
    else
      await (
        document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen
      ).call(document.documentElement)
  } catch {
    message('Полный экран недоступен. Добавьте приложение на экран «Домой».')
  }
}
for (const name of ['fullscreenchange', 'webkitfullscreenchange'])
  document.addEventListener(name, () => {
    const on = !!(document.fullscreenElement || document.webkitFullscreenElement)
    full.querySelector('use').setAttribute('href', on ? '#exit' : '#expand')
    full.title = on ? 'Выйти из полноэкранного режима' : 'На весь экран'
    full.setAttribute('aria-label', full.title)
  })
const fingers = new Map()
function gesture() {
  const a = [...fingers.values()]
  const [p, q = p] = a
  return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, d: Math.hypot(p.x - q.x, p.y - q.y) }
}
function allowed() {
  return mode !== 'static' && phase === 'idle'
}
stage.onpointerdown = (e) => {
  if (!allowed()) return
  stage.setPointerCapture(e.pointerId)
  fingers.set(e.pointerId, e)
}
stage.onlostpointercapture =
  stage.onpointercancel =
  stage.onpointerup =
    (e) => fingers.delete(e.pointerId)
stage.onpointermove = (e) => {
  if (!allowed() || !fingers.has(e.pointerId)) return
  const before = gesture()
  fingers.set(e.pointerId, e)
  const after = gesture(),
    s = size()
  manual.x += (((after.x - before.x) * s.cm) / s.w) * 1.35
  manual.y -= (((after.y - before.y) * s.cm) / s.w) * 1.35
  manual.z -= ((after.d - before.d) * settings.distance) / s.w
  limit(manual)
}
stage.onwheel = (e) => {
  if (!allowed() || e.ctrlKey) return
  e.preventDefault()
  manual.z += e.deltaY * 0.035
  limit(manual)
}
stage.onkeydown = (e) => {
  if (!allowed()) return
  const { cm } = size()
  if (e.key === 'Home') calibrate()
  if (e.key === 'ArrowRight') manual.x += cm * 0.06
  if (e.key === 'ArrowLeft') manual.x -= cm * 0.06
  if (e.key === 'ArrowUp') manual.y += cm * 0.06
  if (e.key === 'ArrowDown') manual.y -= cm * 0.06
  limit(manual)
}
function limit(v) {
  const { w, h, cm } = size()
  v.x = clamp(v.x, -cm * 0.73, cm * 0.73)
  v.y = clamp(v.y, ((-cm * h) / w) * 0.7, ((cm * h) / w) * 0.7)
  v.z = clamp(v.z, -settings.distance * 0.46, settings.distance * 0.76)
  return v
}
function tick(t) {
  const dt = clamp((t - lastTick) / 1000, 0, 0.1)
  lastTick = t
  let target = allowed() ? manual : zero()
  if (phase === 'running') {
    const turn =
      basis && normal
        ? tilt(
            basis,
            normal,
            -(screen.orientation?.angle ?? window.orientation ?? 0),
            (settings.distance * settings.gain) / 100,
          )
        : zero()
    if (mode === 'motion') target = turn
    else {
      if (t - lastFace > 550 && !lost) {
        lost = true
        message('Лицо вне кадра. Посмотрите на камеру.', 0)
      }
      if (!lost && base) {
        target = { ...head }
        if (mode === 'hybrid') {
          // High-pass tilt only. The camera already sees sustained relative displacement.
          for (const k of ['x', 'y']) {
            inertia[k] += (turn[k] - inertia[k]) * (1 - Math.exp(-dt / 0.135))
            target[k] += 0.52 * (turn[k] - inertia[k])
          }
        }
      }
    }
  }
  limit(target)
  const mix = 1 - Math.exp(-dt / (lost ? 0.22 : phase === 'running' ? 0.022 : 0.068))
  for (const k of ['x', 'y', 'z']) view[k] += (target[k] - view[k]) * mix
  const eye = { x: view.x, y: view.y, z: settings.distance + view.z }
  if (room && (!lastDraw || ['x', 'y', 'z'].some((k) => Math.abs(eye[k] - lastDraw[k]) > 0.002))) {
    room.draw(eye)
    lastDraw = eye
  }
  frames++
  if (t - statsTime >= 800) {
    const hz = (n) => Math.round((n * 1000) / (t - statsTime))
    if (settings.debug)
      $('metrics').textContent =
        (room?.name || '…') +
        ' · ' +
        hz(frames) +
        ' Гц · Камера ' +
        hz(reads) +
        ' Гц\n' +
        ['x', 'y', 'z'].map((k) => k.toUpperCase() + ' ' + eye[k].toFixed(1)).join('  ') +
        ' см'
    frames = reads = 0
    statsTime = t
  }
  requestAnimationFrame(tick)
}
refresh()
sync()
makeRoom(stage)
  .then((r) => {
    room = r
    resize()
    if ($('message').textContent === 'Загрузка комнаты…') message('')
    requestAnimationFrame(tick)
  })
  .catch((e) => {
    console.error(e)
    message('Не удалось открыть комнату. Запустите сайт через локальный сервер.', 0)
  })
$('offline').textContent = 'Офлайн-копия пока не готова.'
if ('serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker
    .register('./sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then(() => ($('offline').textContent = 'Файлы для работы офлайн сохранены.'))
    .catch(() => {})
}
