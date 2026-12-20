import { measurement, axes } from './geometry.js'

let modelPromise
async function softwareDetector() {
  const api = await import('./vendor/face-api.esm.js')
  await api.tf.setBackend('cpu')
  await api.tf.ready()
  const url = new URL('./vendor', location.href).href
  await Promise.all([
    api.nets.tinyFaceDetector.loadFromUri(url),
    api.nets.faceLandmark68TinyNet.loadFromUri(url),
  ])
  const config = new api.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.38 })
  return async (video) => {
    const found = await api.detectSingleFace(video, config).withFaceLandmarks(true)
    if (!found) return null
    const points = found.landmarks.positions
    const normalized = (i) => ({
      x: points[i].x / video.videoWidth,
      y: points[i].y / video.videoHeight,
      z: 0,
    })
    return {
      127: normalized(0),
      356: normalized(16),
      234: normalized(1),
      454: normalized(15),
      93: normalized(2),
      323: normalized(14),
      168: normalized(27),
      2: normalized(33),
      33: normalized(36),
      133: normalized(39),
      362: normalized(42),
      263: normalized(45),
    }
  }
}
async function loadDetector() {
  const gl = document.createElement('canvas').getContext('webgl2')
  if (!gl) return softwareDetector()
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  try {
    const primary = await mediapipe()
    let fallback
    return (video, t) => {
      if (fallback) return fallback.then((run) => run(video))
      try {
        return primary.detectForVideo(video, t).faceLandmarks[0]
      } catch (err) {
        console.warn(err)
        fallback = softwareDetector()
        return fallback.then((run) => run(video))
      }
    }
  } catch (err) {
    console.warn(err)
    return softwareDetector()
  }
}
async function mediapipe() {
  const { FilesetResolver, FaceLandmarker } = await import('./vendor/vision_bundle.mjs')
  const files = await FilesetResolver.forVisionTasks(new URL('./vendor', location.href).href)
  return FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: new URL('./vendor/face.task', location.href).href, delegate: 'CPU' },
    runningMode: 'VIDEO',
    numFaces: 1,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  })
}
export function camera(video, onFace, onFailure) {
  let stream,
    run = 0,
    timer,
    frameId
  function stop() {
    ++run
    clearTimeout(timer)
    if (frameId !== undefined) video.cancelVideoFrameCallback?.(frameId)
    frameId = undefined
    stream?.getTracks().forEach((t) => t.stop())
    video.srcObject = null
    stream = null
  }
  async function start(getStream = (options) => navigator.mediaDevices.getUserMedia(options)) {
    stop()
    const token = run
    if (!isSecureContext || !navigator.mediaDevices?.getUserMedia)
      throw Error('Для камеры откройте сайт через HTTPS или localhost.')
    let source
    try {
      source = await getStream({
        video: {
          facingMode: 'user',
          width: { ideal: 960 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      })
    } catch (error) {
      throw Error(
        error.name === 'NotAllowedError'
          ? 'Нет доступа к камере. Разрешите его в браузере или тяните сцену для обзора.'
          : 'Камера недоступна. Проверьте подключение и закройте другие программы с камерой.',
      )
    }
    if (token !== run) {
      source.getTracks().forEach((t) => t.stop())
      return
    }
    stream = source
    source.getVideoTracks()[0].onended = () => {
      if (token === run) onFailure('Камера отключена.')
    }
    video.srcObject = stream
    video.muted = true
    try {
      await video.play()
      if (token !== run) return
      const detector = await (modelPromise ??= loadDetector().catch((e) => {
        modelPromise = null
        throw e
      }))
      let lastTime = -1
      async function read() {
        if (token !== run) return
        const now = performance.now()
        if (video.readyState >= 2 && video.currentTime !== lastTime) {
          lastTime = video.currentTime
          try {
            const points = await detector(video, now)
            if (token !== run) return
            onFace(points ? measurement(points, video.videoWidth, video.videoHeight) : null, now)
          } catch (err) {
            if (token !== run) return
            console.warn(err)
            onFailure('Не удалось обработать видео. Попробуйте перезапустить камеру.')
            return
          }
        }
        if (token !== run) return
        if (video.requestVideoFrameCallback) {
          // Exactly one outstanding callback. The timeout covers Safari
          // temporarily withholding presentation callbacks on hidden video.
          let used = false
          const next = () => {
            if (used || token !== run) return
            used = true
            clearTimeout(timer)
            video.cancelVideoFrameCallback?.(frameId)
            read()
          }
          frameId = video.requestVideoFrameCallback(next)
          timer = setTimeout(next, 125)
        } else timer = setTimeout(read, Math.max(4, 28 - (performance.now() - now)))
      }
      read()
    } catch (error) {
      if (token !== run) return
      console.warn(error)
      throw Error(
        'Не удалось запустить трекинг. Проверьте загрузку файлов модели и поддержку WebAssembly.',
      )
    }
  }
  return { start, stop }
}
export function motion(onAxes) {
  const orientation = window.DeviceOrientationEvent
  let run = 0,
    abort
  function stop() {
    ++run
    abort?.()
    abort = null
    removeEventListener('deviceorientation', listen)
  }
  function listen(e) {
    if (!Number.isFinite(e.beta) || !Number.isFinite(e.gamma)) return
    onAxes(axes(e))
  }
  async function start() {
    stop()
    const token = run
    if (!orientation || !isSecureContext) throw Error('Откройте ссылку по HTTPS на телефоне с гироскопом.')
    if (typeof orientation.requestPermission === 'function') {
      try {
        if ((await orientation.requestPermission()) !== 'granted') throw Error()
      } catch {
        throw Error('Нет разрешения на движение и ориентацию. Проверьте настройки браузера.')
      }
    }
    if (token !== run) return
    await new Promise((resolve, reject) => {
      function first(e) {
        if (!Number.isFinite(e.beta) || !Number.isFinite(e.gamma)) return
        abort()
        resolve()
      }
      const timer = setTimeout(() => {
        abort()
        reject(Error('Нет данных о наклоне. Откройте сайт в браузере телефона и разрешите доступ к движению.'))
      }, 3500)
      abort = () => {
        removeEventListener('deviceorientation', first)
        clearTimeout(timer)
        resolvePending()
      }
      function resolvePending() {
        if (token !== run) resolve()
      }
      addEventListener('deviceorientation', listen)
      addEventListener('deviceorientation', first)
    })
  }
  return { start, stop }
}
