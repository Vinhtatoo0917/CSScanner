import { Quadscan } from 'quadscan'
import type { Quad } from '../types'

export type AiStatus = 'idle' | 'loading' | 'ready' | 'failed'

let status: AiStatus = 'idle'
let scanner: Quadscan | null = null
let initPromise: Promise<boolean> | null = null
const listeners = new Set<(next: AiStatus) => void>()

function setStatus(next: AiStatus) {
  status = next
  listeners.forEach((cb) => cb(next))
}

export function getAiStatus(): AiStatus {
  return status
}

export function subscribeAiStatus(cb: (next: AiStatus) => void): () => void {
  listeners.add(cb)
  cb(status)
  return () => {
    listeners.delete(cb)
  }
}

export function isAiReady(): boolean {
  return status === 'ready' && scanner !== null
}

/**
 * Pre-loads the DocAligner ONNX neural network (LCNet-100, ~4.5MB, cached by browser)
 * in the background so document detection runs instantaneously on capture.
 */
export function initAiDetector(): Promise<boolean> {
  if (isAiReady()) return Promise.resolve(true)
  if (initPromise) return initPromise

  setStatus('loading')

  initPromise = (async () => {
    try {
      const instance = new Quadscan({ model: 'lcnet' })
      await instance.initialize()
      scanner = instance
      setStatus('ready')
      return true
    } catch (err) {
      console.warn('[CSScanner] AI DocAligner init failed, will use OpenCV fallback:', err)
      scanner = null
      setStatus('failed')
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

export interface AiQuadResult {
  quad: Quad
  confidence: number
}

/**
 * Runs DocAligner neural network to predict the exact 4 corners of an A4 document
 * regardless of tilt angle, bright beige desks, shadows, or cluttered backgrounds.
 */
export async function detectA4QuadWithAI(
  img: HTMLImageElement
): Promise<AiQuadResult | null> {
  if (!isAiReady() || !scanner) return null
  if (img.naturalWidth < 32 || img.naturalHeight < 32) return null

  try {
    const result = await scanner.scan(img, {
      mode: 'detect',
      minDetectionConfidence: 0.3,
    })

    if (!result.success || !result.corners) {
      return null
    }

    const w = img.naturalWidth
    const h = img.naturalHeight
    const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
    const norm = (pt: { x: number; y: number }) => ({
      x: clamp01(pt.x / w),
      y: clamp01(pt.y / h),
    })

    const quad: Quad = [
      norm(result.corners.topLeft),
      norm(result.corners.topRight),
      norm(result.corners.bottomRight),
      norm(result.corners.bottomLeft),
    ]

    // Tiny 0.5% inward trim to eliminate any stray 1px background fringe
    const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4
    const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4
    const inset = 0.005
    const trimmed: Quad = [
      { x: quad[0].x + (cx - quad[0].x) * inset, y: quad[0].y + (cy - quad[0].y) * inset },
      { x: quad[1].x + (cx - quad[1].x) * inset, y: quad[1].y + (cy - quad[1].y) * inset },
      { x: quad[2].x + (cx - quad[2].x) * inset, y: quad[2].y + (cy - quad[2].y) * inset },
      { x: quad[3].x + (cx - quad[3].x) * inset, y: quad[3].y + (cy - quad[3].y) * inset },
    ]

    return {
      quad: trimmed,
      confidence: result.confidence ?? 0.9,
    }
  } catch (err) {
    console.warn('[CSScanner] AI detection error:', err)
    return null
  }
}
