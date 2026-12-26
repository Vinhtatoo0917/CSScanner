import { Quadscan } from 'quadscan'
import type { Quad } from '../types'

export type AiStatus = 'idle' | 'loading' | 'ready' | 'failed'
export type AiModelName = 'fastvit' | 'lcnet'

let status: AiStatus = 'idle'
let activeModel: AiModelName = 'fastvit'
let scanner: Quadscan | null = null
let initPromise: Promise<boolean> | null = null
let isScanning = false
let activeScanPromise: Promise<void> = Promise.resolve()
const listeners = new Set<(next: AiStatus, model: AiModelName) => void>()

function setStatus(next: AiStatus, model: AiModelName = activeModel) {
  status = next
  activeModel = model
  listeners.forEach((cb) => cb(next, model))
}

export function getAiStatus(): AiStatus {
  return status
}

export function getAiModelName(): AiModelName {
  return activeModel
}

export function subscribeAiStatus(
  cb: (next: AiStatus, model: AiModelName) => void
): () => void {
  listeners.add(cb)
  cb(status, activeModel)
  return () => {
    listeners.delete(cb)
  }
}

export function isAiReady(): boolean {
  return status === 'ready' && scanner !== null
}

/**
 * Pre-loads the DocAligner ONNX neural network:
 * Tries FastViT-T8 first (Apple Vision Transformer backbone — highest corner accuracy),
 * falls back automatically to LCNet-100 if FastViT cannot be fetched.
 */
export function initAiDetector(): Promise<boolean> {
  if (isAiReady()) return Promise.resolve(true)
  if (initPromise) return initPromise

  setStatus('loading', 'fastvit')

  initPromise = (async () => {
    for (const preset of ['fastvit', 'lcnet'] as const) {
      try {
        const instance = new Quadscan({ model: preset })
        await instance.initialize()
        scanner = instance
        setStatus('ready', preset)
        return true
      } catch (err) {
        console.warn(`[CSScanner] AI DocAligner (${preset}) failed:`, err)
      }
    }
    scanner = null
    setStatus('failed', 'lcnet')
    initPromise = null
    return false
  })()

  return initPromise
}

export async function waitAiBrief(maxMs = 5000): Promise<boolean> {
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
 * Runs DocAligner neural network on an HTMLImageElement or HTMLCanvasElement
 * to predict the exact 4 corners of an A4 document.
 */
export async function detectA4QuadWithAI(
  source: HTMLImageElement | HTMLCanvasElement,
  options?: { trimInset?: number; minConfidence?: number; skipIfBusy?: boolean }
): Promise<AiQuadResult | null> {
  if (!isAiReady() || !scanner) return null
  if (options?.skipIfBusy && isScanning) return null

  const w =
    source instanceof HTMLImageElement ? source.naturalWidth : source.width
  const h =
    source instanceof HTMLImageElement ? source.naturalHeight : source.height
  if (w < 32 || h < 32) return null

  // Serialize ONNX InferenceSession calls so capture NEVER collides with live preview ("Session already started")
  let releaseLock!: () => void
  const prevLock = activeScanPromise
  activeScanPromise = new Promise<void>((resolve) => {
    releaseLock = resolve
  })

  await prevLock
  if (!isAiReady() || !scanner) {
    releaseLock()
    return null
  }

  isScanning = true
  try {
    const result = await scanner.scan(source, {
      mode: 'detect',
      minDetectionConfidence: options?.minConfidence ?? 0.25,
    })

    if (!result.success || !result.corners) {
      return null
    }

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

    const inset = options?.trimInset ?? 0.005
    if (inset <= 0) {
      return { quad, confidence: result.confidence ?? 0.9 }
    }

    const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4
    const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4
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
  } finally {
    isScanning = false
    releaseLock()
  }
}
