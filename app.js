import { makeRoom } from './room.js'
import { camera, motion } from './tracking.js'
import { EyeTracker, softLimit, clamp, tilt, Calibration, isHandheld, gyroPosition, gyroWidth } from './geometry.js'
// The gyro-only recess has its own fixed scale, independent of camera calibration.
const gyroRadius = 36
const route = () => ['#gyro', '#gyro-test'].includes(location.hash) ? 'motion' : 'head'
const $ = (id) => document.getElementById(id)
const stage = $('stage'),
  button = $('activate'),
  panel = $('panel')
let room,
  mode = route(),
  phase = 'idle',
  session = 0,
  timer,
  base,
  normal,
  basis,
  lastFace = 0,
  lost = false
let lastTick = performance.now(),
  lastDraw,
  frames = 0,
  reads = 0,
  statsTime = lastTick
const zero = () => ({ x: 0, y: 0, z: 0 })
let manual = zero(),
  view = zero(),
  inertia = zero()
const tracker = new EyeTracker()
let resumeAt = 0
const touch = isHandheld(navigator, matchMedia('(pointer:coarse)').matches)
const mobile = touch || matchMedia('(max-width: 590px), (max-height: 480px) and (max-width: 980px)').matches
for (const element of document.querySelectorAll('[data-mode="hybrid"], #hybridHelp')) {
  if (mobile) element.remove()
  else element.hidden = false
}
const calibration = new Calibration()
const defaults = {
  cm: touch ? 6.6 : 32,
  distance: touch ? 36 : 55,
  ipd: 63,
  smooth: 64,
  sensitivity: 100,
  ambient: true,
  gain: 55,
  gyroGain: 100,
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
  ['distance', 'До глаз при калибровке', ' см', 18, 120, 1],
  ['ipd', 'Межзрачковое расстояние', ' мм', 48, 80, 1],
  ['smooth', 'Сглаживание', '%', 0, 100, 1],
  ['sensitivity', 'Чувствительность', '%', 25, 100, 1],
  ['gain', 'Влияние наклона', '%', 0, 100, 1],
  ['gyroGain', 'Масштаб поворота', '%', 20, 160, 1],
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
$('cm').insertAdjacentHTML(
  'afterend',
  '<div class="guide"><div id="ruler"></div><small id="rulerText"></small></div>',
)
function refresh() {
  for (const [id, , unit] of sliders) {
    $(id).value = settings[id]
    $(id + 'Val').textContent = settings[id].toLocaleString('ru') + unit
  }
  $('quality').value = settings.quality
  $('debug').checked = settings.debug || location.hash === '#gyro-test'
  $('ambient').checked = settings.ambient
  if (!settings.ambient) $('light').style.opacity = '0'
  $('metrics').hidden = !$('debug').checked
  try {
    localStorage.setItem(key, JSON.stringify(settings))
  } catch {}
  resize()
}
$('ambient').onchange = () => {
  settings.ambient = $('ambient').checked
  refresh()
}
$('debug').onchange = () => {
  if (location.hash === '#gyro-test') history.replaceState(null, '', '#gyro')
  settings.debug = $('debug').checked
  refresh()
}
$('quality').onchange = () => {
  settings.quality = +$('quality').value
  refresh()
}
$('reset').onclick = () => {
  if (mode === 'motion') {
    for (const id of ['gyroGain', 'quality', 'debug']) settings[id] = defaults[id]
  } else settings = { ...defaults }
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
  const displayWidth = touch ? Math.min(screen.width, screen.height) || w : w
  const short = mode === 'motion'
    ? gyroWidth(screen, window.devicePixelRatio, navigator.userAgent, settings.cm)
    : settings.cm
  const cm = short * (touch ? w / displayWidth : 1)
  return { w, h, cm }
}
function resize() {
  const { w, h, cm } = size()
  if (!w || !h) return
  const pixels = w / cm
  const length = pixels > Math.min(171, w * 0.36) ? 1 : 2
  $('ruler').style.width = pixels * length + 'px'
  $('rulerText').textContent =
    'Подстройте ширину так, чтобы отрезок по линейке был ровно ' + length + ' см.'
  room?.resize(w, h, cm, settings.quality, mode === 'motion' ? gyroRadius : settings.distance)
  lastDraw = null
  renderGyro()
}
addEventListener('resize', resize)
let rotateTimer
function rotate() {
  clearTimeout(rotateTimer)
  rotateTimer = setTimeout(() => {
    resize()
    if (phase === 'running' && mode !== 'motion') calibrate()
    else manual = zero()
  }, 350)
}
addEventListener('orientationchange', rotate)
screen.orientation?.addEventListener?.('change', rotate)

let hideTimer
function showUI() {
  clearTimeout(hideTimer)
  document.body.classList.remove('clear')
  if (phase === 'running' && (mode === 'motion' || base) && !lost && !panel.open) {
    hideTimer = setTimeout(() => {
      if (!panel.open && !lost && phase === 'running' && (base || mode === 'motion')) {
        document.body.classList.add('clear')
      }
    }, 3300)
  }
}
document.addEventListener('pointerdown', showUI, true)
document.addEventListener('keydown', showUI, true)
stage.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' && phase === 'running') showUI()
})
panel.addEventListener('close', () => {
  showUI()
  if (!base && phase === 'running' && mode !== 'motion') calibrate()
})
function calibrate() {
  base = null
  calibration.reset()
  normal = basis?.[2]
  renderGyro()
  manual = zero()
  inertia = zero()
  lastFace = performance.now()
  lost = false
  tracker.reset()
  showUI()
  const capture = phase === 'running' && mode !== 'motion'
  $('reticle').hidden = !capture
  $('reticle').style.setProperty('--arc', '0deg')
  if (capture) message(calibration.help, 0)
  else if (mode === 'motion' && phase === 'running') message('Центр задан. Слегка наклоните телефон.', 1900)
  else message('Вид по центру', 1200)
}
$('center').onclick = calibrate
const sample = document.createElement('canvas')
sample.width = 12
sample.height = 8
const sampler = sample.getContext('2d', { willReadFrequently: true })
let sampledAt = -1000
function adaptLight(t) {
  if (!settings.ambient || t - sampledAt < 720 || $('feed').readyState < 2) return
  sampledAt = t
  // A low-resolution, local estimate only. No frames are persisted.
  try {
    sampler.drawImage($('feed'), 0, 0, 12, 8)
    const data = sampler.getImageData(0, 0, 12, 8).data
    let r = 0,
      g = 0,
      b = 0
    for (let i = 0; i < data.length; i += 4) {
      r += data[i]
      g += data[i + 1]
      b += data[i + 2]
    }
    const brightness = (0.21 * r + 0.72 * g + 0.07 * b) / 96
    const warmth = (r - b) / 96
    const tint = warmth > 0 ? '255,163,76' : '127,183,255'
    const strength = clamp(Math.abs(warmth) / 570, 0, 0.074)
    const darkness = clamp((132 - brightness) / 545, 0, 0.185)
    $('light').style.backgroundColor = 'rgba(' + tint + ',' + strength + ')'
    $('light').style.opacity = '1'
    $('light').style.setProperty('--shade', darkness)
  } catch {}
}
function onFace(m, t) {
  reads++
  if (phase !== 'running') return
  adaptLight(t)
  if (m && base && m.ratio !== base.ratio) calibrate()
  if (m && (m.yaw > 0.86 || m.level > 0.8)) m = null
  if (!base) {
    if (panel.open) {
      calibration.reset()
      return
    }
    base = calibration.add(m, t)
    $('reticle').style.setProperty('--arc', calibration.progress * 360 + 'deg')
    if (!base) {
      if ($('message').textContent !== calibration.help || $('message').hidden)
        message(calibration.help, 0)
      return
    }
    resumeAt = performance.now()
    $('reticle').hidden = true
    normal = basis?.[2]
    inertia = zero()
    message(
      touch
        ? 'Готово. Коснитесь экрана, чтобы вернуть кнопки.'
        : 'Готово. Двигайте мышью, чтобы вернуть кнопки.',
      2400,
    )
    showUI()
  }
  if (!m) return
  if (lost) {
    lost = false
    resumeAt = performance.now()
    tracker.reset()
    inertia = zero()
    normal = basis?.[2]
    message('Лицо в кадре', 1300)
    showUI()
  }
  if (tracker.push(m, base, settings, t)) lastFace = performance.now()
}
const cam = camera($('feed'), onFace, fail)
let maxDraw = 0
function drawView(radius, threshold) {
  const eye = { x: view.x, y: view.y, z: radius + view.z }
  if (!room || (lastDraw && Math.abs(eye.x - lastDraw.x) <= threshold &&
    Math.abs(eye.y - lastDraw.y) <= threshold && Math.abs(eye.z - lastDraw.z) <= threshold)) return
  room.draw(eye)
  lastDraw = eye
}
// Submit the new perspective as soon as the orientation arrives. The
// compositor still decides when the canvas actually appears on the display.
function renderGyro() {
  if (mode !== 'motion' || phase !== 'running' || !basis || !normal) return
  const angle = screen.orientation?.angle ?? window.orientation ?? 0
  view = gyroPosition(basis, normal, angle, gyroRadius, settings.gyroGain)
  drawView(gyroRadius, 0)
}
const sensor = motion((a) => {
  basis = a
  normal ??= a[2]
  if (mode === 'motion' && phase === 'running') {
    reads++
    const start = performance.now()
    renderGyro()
    maxDraw = Math.max(maxDraw, performance.now() - start)
  }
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
        : { head: 'Включить камеру', motion: 'Включить гироскоп', hybrid: 'Включить гибрид' }[mode] || ''
  const gyro = mode === 'motion'
  $('center').hidden = mode === 'static' || (gyro && phase !== 'running')
  $('hint').hidden = !allowed()
  stage.classList.toggle('locked', !allowed())
  for (const [id] of sliders) {
    const hide = gyro ? id !== 'gyroGain' : id === 'gyroGain' || (id === 'gain' && mode !== 'hybrid')
    $(id).hidden = hide
    $(id).previousElementSibling.hidden = hide
  }
  $('gyroScaleHelp').hidden = !gyro
  document.querySelector('.guide').hidden = gyro
  $('ambient').parentElement.hidden = gyro
  $('gyroHint').hidden = !gyro || busy
}
function stop() {
  ++session
  cam.stop()
  sensor.stop()
  fingers.clear()
  reads = maxDraw = 0
  statsTime = performance.now()
  frames = 0
  clearTimeout(hideTimer)
  document.body.classList.remove('clear')
  $('reticle').hidden = true
  $('light').style.opacity = '0'
  sampler.clearRect(0, 0, 12, 8)
  phase = 'idle'
  normal = basis = base = null
  lost = false
  inertia = zero()
  manual = zero()
  tracker.reset()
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
function selectMode(next) {
  if (mode === next) return
  stop()
  mode = next
  sync()
  resize()
  if (mode === 'hybrid') message('Понадобится доступ к камере и датчикам движения.')
}
for (const b of document.querySelectorAll('[data-mode]')) {
  b.onclick = () => {
    selectMode(b.dataset.mode)
    const url = new URL(location.href)
    url.hash = mode === 'motion' ? 'gyro' : ''
    if (url.href !== location.href) {
      history.replaceState(null, '', url)
      refresh()
    }
  }
}
addEventListener('hashchange', () => {
  selectMode(route())
  refresh()
})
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
  return (mode === 'head' || mode === 'hybrid') && phase === 'idle'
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
  manual.x += (((after.x - before.x) * s.cm) / s.w) * 0.85
  manual.y -= (((after.y - before.y) * s.cm) / s.w) * 0.85
  manual.z -= ((after.d - before.d) * settings.distance * 0.52) / s.w
  limit(manual)
}
stage.onwheel = (e) => {
  if (!allowed() || e.ctrlKey) return
  e.preventDefault()
  manual.z += e.deltaY * 0.018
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
function updateView(t, dt) {
  let target = allowed()
    ? {
        x: (manual.x * settings.sensitivity) / 100,
        y: (manual.y * settings.sensitivity) / 100,
        z: (manual.z * settings.sensitivity) / 100,
      }
    : zero()
  if (phase === 'running') {
    const angle = screen.orientation?.angle ?? window.orientation ?? 0
    if (base && t - lastFace > 550 && !lost) {
      lost = true
      showUI()
      message('Лицо вне кадра. Посмотрите на камеру.', 0)
    }
    if (!lost && base) {
      target = tracker.position(t, settings.sensitivity / 100)
      if (mode === 'hybrid' && basis && normal) {
        const turn = tilt(basis, normal, -angle, (settings.distance * settings.gain) / 100)
        // High-pass tilt only. The camera already sees sustained relative displacement.
        for (const k of ['x', 'y']) {
          inertia[k] += (turn[k] - inertia[k]) * (1 - Math.exp(-dt / 0.135))
          target[k] += 0.52 * (turn[k] - inertia[k])
        }
      }
    }
  }
  if (phase === 'running' && base) {
    const { w, h, cm } = size()
    target.x = softLimit(target.x, cm)
    target.y = softLimit(target.y, (cm * h) / w)
  } else if (allowed()) limit(target)
  const easing = lost ? 0.235 : phase !== 'running' ? 0.092
    : !base ? 0.12 : t - resumeAt < 210 ? 0.078 : 0.021
  const mix = 1 - Math.exp(-dt / easing)
  for (const k of ['x', 'y', 'z']) view[k] += (target[k] - view[k]) * mix
  drawView(mode === 'motion' ? gyroRadius : settings.distance, 0.002)
}
function tick(t) {
  const dt = clamp((t - lastTick) / 1000, 0, 0.1)
  lastTick = t
  const gyro = mode === 'motion'
  if (!gyro || phase !== 'running') updateView(t, dt)
  frames++
  if (t - statsTime >= 800) {
    const eye = lastDraw || { x: 0, y: 0, z: gyroRadius }
    const hz = (n) => Math.round((n * 1000) / (t - statsTime))
    if (!$('metrics').hidden && gyro) {
      const deg = Math.atan2(Math.hypot(view.x, view.y), eye.z) * 180 / Math.PI
      $('metrics').textContent = 'Кадры ' + hz(frames) + ' Гц · Датчик ' + hz(reads) + ' Гц\n' +
        'Наклон сцены ' + deg.toFixed(1) + '° · ' + settings.gyroGain + '%\n' +
        (reads ? 'Расчёт и Canvas ≤ ' + (Math.ceil(maxDraw * 10) / 10) + ' мс' : 'Ожидание данных')
    } else if (settings.debug)
      $('metrics').textContent =
        (room?.name || '…') +
        ' · ' +
        hz(frames) +
        ' Гц · Камера ' +
        hz(reads) +
        ' Гц\n' +
        ['x', 'y', 'z'].map((k) => k.toUpperCase() + ' ' + eye[k].toFixed(1)).join('  ') +
        ' см'
    frames = reads = maxDraw = 0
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
    if ($('message').textContent === 'Загрузка сцены…') message('')
    requestAnimationFrame(tick)
  })
  .catch((e) => {
    console.error(e)
    message('Не удалось открыть сцену. Запустите сайт через локальный сервер.', 0)
  })
