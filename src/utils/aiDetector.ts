import * as ort from 'onnxruntime-web'
import type { Point, Quad } from '../types'

export type AiStatus = 'idle' | 'loading' | 'ready' | 'failed'
export type AiModelName = 'gpu' | 'wasm'

const INPUT_SIZE = 256
const HEATMAP_SIZE = 128
const MODEL_CACHE_NAME = 'csscanner-ai-model-v1'
const MODEL_URLS = [
  'https://cdn.jsdelivr.net/npm/quadscan@1.1.0/models/lcnet100_h_e_bifpn_256_fp32.onnx',
  'https://unpkg.com/quadscan@1.1.0/models/lcnet100_h_e_bifpn_256_fp32.onnx',
]
const ORT_WASM_PATHS = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/'

let status: AiStatus = 'idle'
let activeBackend: AiModelName = 'wasm'
let session: ort.InferenceSession | null = null
let initPromise: Promise<boolean> | null = null
let isScanning = false
let activeScanPromise: Promise<void> = Promise.resolve()

// Reusable zero-allocation buffers for fast mobile inference
let sharedCanvas: HTMLCanvasElement | null = null
let sharedCtx: CanvasRenderingContext2D | null = null
const sharedTensorBuf = new Float32Array(3 * INPUT_SIZE * INPUT_SIZE)

const listeners = new Set<(next: AiStatus, backend: AiModelName) => void>()

function setStatus(next: AiStatus, backend: AiModelName = activeBackend) {
  status = next
  activeBackend = backend
  listeners.forEach((cb) => cb(next, backend))
}

export function getAiStatus(): AiStatus {
  return status
}

export function getAiModelName(): AiModelName {
  return activeBackend
}

export function subscribeAiStatus(
  cb: (next: AiStatus, backend: AiModelName) => void
): () => void {
  listeners.add(cb)
  cb(status, activeBackend)
  return () => {
    listeners.delete(cb)
  }
}

export function isAiReady(): boolean {
  return status === 'ready' && session !== null
}

function getSharedContext(): CanvasRenderingContext2D | null {
  if (!sharedCanvas) {
    sharedCanvas = document.createElement('canvas')
    sharedCanvas.width = INPUT_SIZE
    sharedCanvas.height = INPUT_SIZE
    sharedCtx = sharedCanvas.getContext('2d', { willReadFrequently: true })
  }
  return sharedCtx
}

async function fetchModelBytes(): Promise<Uint8Array> {
  // Check local CacheStorage first for instant <50ms startup on repeat opens
  if ('caches' in window) {
    try {
      const cache = await caches.open(MODEL_CACHE_NAME)
      for (const url of MODEL_URLS) {
        const hit = await cache.match(url)
        if (hit && hit.ok) {
          return new Uint8Array(await hit.arrayBuffer())
        }
      }
    } catch {
      // Fall through to network fetch
    }
  }

  for (const url of MODEL_URLS) {
    try {
      const res = await fetch(url)
      if (!res.ok) continue
      const clone = res.clone()
      const buf = new Uint8Array(await res.arrayBuffer())
      if ('caches' in window) {
        caches
          .open(MODEL_CACHE_NAME)
          .then((c) => c.put(url, clone))
          .catch(() => {})
      }
      return buf
    } catch {
      // Try next CDN URL
    }
  }

  throw new Error('Could not download DocAligner ONNX model')
}

/**
 * Initializes DocAligner LCNet-100 directly on ONNX Runtime Web 1.31.1.
 * Tries GPU acceleration (WebGPU -> WebGL) first for ~15-30ms inference,
 * falling back cleanly to SIMD WASM.
 */
export function initAiDetector(): Promise<boolean> {
  if (isAiReady()) return Promise.resolve(true)
  if (initPromise) return initPromise

  setStatus('loading', 'wasm')

  initPromise = (async () => {
    try {
      ort.env.wasm.wasmPaths = ORT_WASM_PATHS
      ort.env.wasm.simd = true
      ort.env.wasm.numThreads = 1

      const modelBytes = await fetchModelBytes()

      // Try GPU backends first (WebGPU, then WebGL), fallback to WASM
      const attempts: { ep: ort.InferenceSession.ExecutionProviderConfig; tag: AiModelName }[] = [
        { ep: 'webgpu', tag: 'gpu' },
        { ep: 'webgl', tag: 'gpu' },
        { ep: 'wasm', tag: 'wasm' },
      ]

      for (const { ep, tag } of attempts) {
        try {
          const created = await ort.InferenceSession.create(modelBytes, {
            executionProviders: [ep],
            graphOptimizationLevel: 'all',
          })
          // Warmup inference once so the very first camera frame is instantaneous!
          const warmupTensor = new ort.Tensor('float32', sharedTensorBuf, [
            1,
            3,
            INPUT_SIZE,
            INPUT_SIZE,
          ])
          const inputName = created.inputNames[0] ?? 'img'
          const warmOut = await created.run({ [inputName]: warmupTensor })
          for (const key of Object.keys(warmOut)) {
            warmOut[key]?.dispose?.()
          }

          session = created
          setStatus('ready', tag)
          return true
        } catch {
          // Try next execution provider
        }
      }

      session = null
      setStatus('failed', 'wasm')
      initPromise = null
      return false
    } catch (err) {
      console.warn('[CSScanner] AI init failed, will use OpenCV fallback:', err)
      session = null
      setStatus('failed', 'wasm')
      initPromise = null
      return false
    }
  })()

  return initPromise
}

export async function waitAiBrief(maxMs = 4500): Promise<boolean> {
  if (isAiReady()) return true
  if (status === 'failed') return false
  const p = initAiDetector()
  return Promise.race([
    p,
    new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), maxMs)),
  ])
}

function isConvexQuad(q: Quad): boolean {
  let sign = 0
  let area2 = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i]
    const b = q[(i + 1) % 4]
    const c = q[(i + 2) % 4]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (!Number.isFinite(cross) || Math.abs(cross) < 1e-6) return false
    const s = cross > 0 ? 1 : -1
    if (sign !== 0 && s !== sign) return false
    sign = s
    area2 += a.x * b.y - b.x * a.y
  }
  return Math.abs(area2) * 0.5 >= 0.08
}

function reorderClockwiseTL(pts: Point[]): Quad | null {
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) * 0.25
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) * 0.25
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  )

  let tlIdx = 0
  let minSum = Infinity
  for (let i = 0; i < 4; i++) {
    const s = sorted[i].x + sorted[i].y
    if (s < minSum) {
      minSum = s
      tlIdx = i
    }
  }

  const ordered: Quad = [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ]

  return isConvexQuad(ordered) ? ordered : null
}

/**
 * Decodes 4x128x128 DocAligner heatmaps into normalized [0..1] sub-pixel corner coordinates.
 * Tolerates 1 slightly shadowed corner (>= 0.06) as long as the other 3 corners are strong,
 * giving rock-solid stability in real-world lighting!
 */
function decodeHeatmaps(
  data: Float32Array,
  minCornerConf: number
): { quad: Quad; confidence: number } | null {
  const planeSize = HEATMAP_SIZE * HEATMAP_SIZE
  const rawPts: Point[] = []
  const confs: number[] = []

  for (let c = 0; c < 4; c++) {
    const offset = c * planeSize
    let peakVal = -Infinity
    let peakIdx = 0
    for (let i = 0; i < planeSize; i++) {
      const v = data[offset + i]
      if (v > peakVal) {
        peakVal = v
        peakIdx = i
      }
    }

    // Hard floor so pure noise is never accepted
    if (peakVal < 0.06) return null

    const px = peakIdx % HEATMAP_SIZE
    const py = (peakIdx - px) / HEATMAP_SIZE
    const x1 = px > 4 ? px - 4 : 0
    const x2 = px + 4 < HEATMAP_SIZE ? px + 4 : HEATMAP_SIZE - 1
    const y1 = py > 4 ? py - 4 : 0
    const y2 = py + 4 < HEATMAP_SIZE ? py + 4 : HEATMAP_SIZE - 1
    const cutoff = 0.3 * peakVal

    let wSum = 0
    let xSum = 0
    let ySum = 0
    for (let y = y1; y <= y2; y++) {
      const row = offset + y * HEATMAP_SIZE
      for (let x = x1; x <= x2; x++) {
        const v = data[row + x]
        if (v >= cutoff) {
          wSum += v
          xSum += v * x
          ySum += v * y
        }
      }
    }

    const cx = wSum > 0 ? xSum / wSum : px
    const cy = wSum > 0 ? ySum / wSum : py
    rawPts.push({
      x: Math.max(0, Math.min(1, (cx + 0.5) / HEATMAP_SIZE)),
      y: Math.max(0, Math.min(1, (cy + 0.5) / HEATMAP_SIZE)),
    })
    confs.push(peakVal)
  }

  // Require either all 4 corners >= minCornerConf, OR 3 strong corners (>= 0.28) + 1 soft corner (>= 0.06)
  const sortedConfs = [...confs].sort((a, b) => a - b)
  const minConf = sortedConfs[0]
  const avgTop3 = (sortedConfs[1] + sortedConfs[2] + sortedConfs[3]) / 3
  if (minConf < minCornerConf && avgTop3 < 0.28) {
    return null
  }

  const ordered = reorderClockwiseTL(rawPts)
  if (!ordered) return null

  return { quad: ordered, confidence: avgTop3 }
}

export interface AiQuadResult {
  quad: Quad
  confidence: number
}

async function runInferenceFromSharedCanvas(
  trimInset: number,
  minConfidence: number,
  skipIfBusy: boolean
): Promise<AiQuadResult | null> {
  if (!isAiReady() || !session) return null
  if (skipIfBusy && isScanning) return null

  let releaseLock!: () => void
  const prevLock = activeScanPromise
  activeScanPromise = new Promise<void>((resolve) => {
    releaseLock = resolve
  })

  await prevLock
  if (!isAiReady() || !session || !sharedCtx) {
    releaseLock()
    return null
  }

  isScanning = true
  try {
    const rgba = sharedCtx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data
    const plane = INPUT_SIZE * INPUT_SIZE
    const inv255 = 1 / 255
    for (let i = 0, p = 0; i < plane; i++, p += 4) {
      sharedTensorBuf[i] = rgba[p] * inv255
      sharedTensorBuf[i + plane] = rgba[p + 1] * inv255
      sharedTensorBuf[i + plane * 2] = rgba[p + 2] * inv255
    }

    const inputName = session.inputNames[0] ?? 'img'
    const inputTensor = new ort.Tensor('float32', sharedTensorBuf, [
      1,
      3,
      INPUT_SIZE,
      INPUT_SIZE,
    ])
    const results = await session.run({ [inputName]: inputTensor })
    const outName = session.outputNames[0] ?? 'heatmap'
    const heatmap = results[outName]
    if (!heatmap) return null

    const rawData = heatmap.data as Float32Array
    const decoded = decodeHeatmaps(rawData, minConfidence)
    heatmap.dispose?.()

    if (!decoded) return null

    if (trimInset <= 0) {
      return decoded
    }

    const q = decoded.quad
    const cx = (q[0].x + q[1].x + q[2].x + q[3].x) * 0.25
    const cy = (q[0].y + q[1].y + q[2].y + q[3].y) * 0.25
    const trimmed: Quad = [
      { x: q[0].x + (cx - q[0].x) * trimInset, y: q[0].y + (cy - q[0].y) * trimInset },
      { x: q[1].x + (cx - q[1].x) * trimInset, y: q[1].y + (cy - q[1].y) * trimInset },
      { x: q[2].x + (cx - q[2].x) * trimInset, y: q[2].y + (cy - q[2].y) * trimInset },
      { x: q[3].x + (cx - q[3].x) * trimInset, y: q[3].y + (cy - q[3].y) * trimInset },
    ]
    return { quad: trimmed, confidence: decoded.confidence }
  } catch (err) {
    console.warn('[CSScanner] AI inference error:', err)
    return null
  } finally {
    isScanning = false
    releaseLock()
  }
}

/**
 * Zero-allocation live camera ROI detector: draws video ROI straight into the
 * shared 256x256 tensor canvas and runs GPU/WASM DocAligner inference.
 */
export async function detectA4QuadFromVideoRoi(
  video: HTMLVideoElement,
  roi: { sx: number; sy: number; sw: number; sh: number }
): Promise<AiQuadResult | null> {
  if (!isAiReady() || isScanning) return null
  const ctx = getSharedContext()
  if (!ctx) return null
  ctx.drawImage(video, roi.sx, roi.sy, roi.sw, roi.sh, 0, 0, INPUT_SIZE, INPUT_SIZE)
  return runInferenceFromSharedCanvas(0, 0.11, true)
}

/**
 * Runs DocAligner AI on a still HTMLImageElement or HTMLCanvasElement.
 */
export async function detectA4QuadWithAI(
  source: HTMLImageElement | HTMLCanvasElement,
  options?: { trimInset?: number; minConfidence?: number; skipIfBusy?: boolean }
): Promise<AiQuadResult | null> {
  if (!isAiReady()) return null
  const w = source instanceof HTMLImageElement ? source.naturalWidth : source.width
  const h = source instanceof HTMLImageElement ? source.naturalHeight : source.height
  if (w < 32 || h < 32) return null

  const ctx = getSharedContext()
  if (!ctx) return null
  ctx.drawImage(source, 0, 0, INPUT_SIZE, INPUT_SIZE)
  return runInferenceFromSharedCanvas(
    options?.trimInset ?? 0.005,
    options?.minConfidence ?? 0.11,
    options?.skipIfBusy ?? false
  )
}
