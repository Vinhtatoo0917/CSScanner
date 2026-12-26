import type { Point, Quad } from '../types'

export type OpenCvStatus = 'idle' | 'loading' | 'ready' | 'failed'

// Minimal runtime typing for global window.cv loaded from OpenCV.js WASM
/* eslint-disable @typescript-eslint/no-explicit-any */
interface CvRuntime {
  Mat: any
  MatVector: any
  Size: any
  Scalar: any
  CV_32FC2: number
  COLOR_RGBA2GRAY: number
  COLOR_GRAY2RGBA: number
  MORPH_CLOSE: number
  MORPH_RECT: number
  RETR_EXTERNAL: number
  CHAIN_APPROX_SIMPLE: number
  THRESH_BINARY: number
  THRESH_OTSU: number
  ADAPTIVE_THRESH_GAUSSIAN_C: number
  INTER_LINEAR: number
  INTER_AREA: number
  BORDER_REPLICATE: number
  imread: (el: HTMLCanvasElement | HTMLImageElement) => any
  imshow: (el: HTMLCanvasElement, mat: any) => void
  matFromArray: (rows: number, cols: number, type: number, arr: number[]) => any
  cvtColor: (src: any, dst: any, code: number) => void
  resize: (src: any, dst: any, dsize: any, fx: number, fy: number, interp: number) => void
  GaussianBlur: (src: any, dst: any, ksize: any, sigmaX: number) => void
  Canny: (src: any, dst: any, t1: number, t2: number) => void
  getStructuringElement: (shape: number, ksize: any) => any
  morphologyEx: (src: any, dst: any, op: number, kernel: any) => void
  dilate: (src: any, dst: any, kernel: any) => void
  threshold: (src: any, dst: any, thresh: number, maxval: number, type: number) => number
  adaptiveThreshold: (
    src: any,
    dst: any,
    maxValue: number,
    adaptiveMethod: number,
    thresholdType: number,
    blockSize: number,
    C: number
  ) => void
  findContours: (src: any, contours: any, hierarchy: any, mode: number, method: number) => void
  contourArea: (contour: any) => number
  arcLength: (contour: any, closed: boolean) => number
  approxPolyDP: (contour: any, approx: any, epsilon: number, closed: boolean) => void
  isContourConvex: (contour: any) => boolean
  getPerspectiveTransform: (src: any, dst: any) => any
  warpPerspective: (
    src: any,
    dst: any,
    M: any,
    dsize: any,
    flags: number,
    borderMode: number,
    borderValue: any
  ) => void
  onRuntimeInitialized?: () => void
}
/* eslint-enable @typescript-eslint/no-explicit-any */

declare global {
  interface Window {
    cv?: CvRuntime
  }
}

const OPENCV_CDN_URLS = [
  'https://docs.opencv.org/4.10.0/opencv.js',
  'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js',
]

let status: OpenCvStatus = 'idle'
let loadPromise: Promise<boolean> | null = null
const listeners = new Set<(next: OpenCvStatus) => void>()

function setStatus(next: OpenCvStatus) {
  status = next
  listeners.forEach((cb) => cb(next))
}

export function getOpenCvStatus(): OpenCvStatus {
  return status
}

export function subscribeOpenCvStatus(cb: (next: OpenCvStatus) => void): () => void {
  listeners.add(cb)
  cb(status)
  return () => {
    listeners.delete(cb)
  }
}

export function isOpenCvReady(): boolean {
  return status === 'ready' && Boolean(window.cv && typeof window.cv.Mat === 'function')
}

function loadScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = url
    script.async = true
    script.crossOrigin = 'anonymous'
    script.onload = () => resolve()
    script.onerror = () => {
      script.remove()
      reject(new Error(`Failed to load ${url}`))
    }
    document.head.appendChild(script)
  })
}

function waitForCvRuntime(timeoutMs = 20000): Promise<boolean> {
  return new Promise((resolve) => {
    if (window.cv && typeof window.cv.Mat === 'function') {
      resolve(true)
      return
    }

    let settled = false
    const done = (ok: boolean) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      window.clearInterval(poll)
      resolve(ok)
    }

    if (window.cv) {
      const prev = window.cv.onRuntimeInitialized
      window.cv.onRuntimeInitialized = () => {
        prev?.()
        done(true)
      }
    }

    const poll = window.setInterval(() => {
      if (window.cv && typeof window.cv.Mat === 'function') {
        done(true)
      }
    }, 100)

    const timer = window.setTimeout(() => done(false), timeoutMs)
  })
}

/**
 * Loads OpenCV.js WASM in the background (with CDN fallback).
 * Safe to call multiple times; returns true if OpenCV is ready.
 */
export function initOpenCv(): Promise<boolean> {
  if (isOpenCvReady()) return Promise.resolve(true)
  if (loadPromise) return loadPromise

  setStatus('loading')

  loadPromise = (async () => {
    for (const url of OPENCV_CDN_URLS) {
      try {
        await loadScript(url)
        const ok = await waitForCvRuntime(20000)
        if (ok) {
          setStatus('ready')
          return true
        }
      } catch {
        // Try next CDN URL
      }
    }
    setStatus('failed')
    loadPromise = null
    return false
  })()

  return loadPromise
}

function orderQuadClockwise(points: Point[]): Quad {
  const cx = points.reduce((s, p) => s + p.x, 0) / 4
  const cy = points.reduce((s, p) => s + p.y, 0) / 4
  const sorted = [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  )

  // Rotate so top-left (min x + y) is index 0
  let tlIdx = 0
  let minSum = Infinity
  for (let i = 0; i < 4; i++) {
    const s = sorted[i].x + sorted[i].y
    if (s < minSum) {
      minSum = s
      tlIdx = i
    }
  }

  return [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ]
}

function findLargestQuadFromBinary(
  cv: CvRuntime,
  binaryMat: ReturnType<CvRuntime['imread']>,
  w: number,
  h: number
): Quad | null {
  const contours = new cv.MatVector()
  const hierarchy = new cv.Mat()
  const totalArea = w * h

  try {
    cv.findContours(
      binaryMat,
      contours,
      hierarchy,
      cv.RETR_EXTERNAL,
      cv.CHAIN_APPROX_SIMPLE
    )

    // Collect contours sorted by area descending
    const candidates: { idx: number; area: number }[] = []
    for (let i = 0; i < contours.size(); i++) {
      const cnt = contours.get(i)
      const area = cv.contourArea(cnt)
      cnt.delete()
      if (area >= totalArea * 0.14 && area <= totalArea * 0.96) {
        candidates.push({ idx: i, area })
      }
    }

    candidates.sort((a, b) => b.area - a.area)

    for (const c of candidates.slice(0, 6)) {
      const cnt = contours.get(c.idx)
      const peri = cv.arcLength(cnt, true)

      for (const epsFactor of [0.02, 0.03, 0.04, 0.05]) {
        const approx = new cv.Mat()
        try {
          cv.approxPolyDP(cnt, approx, epsFactor * peri, true)
          if (approx.rows === 4 && cv.isContourConvex(approx)) {
            const pts: Point[] = []
            for (let j = 0; j < 4; j++) {
              pts.push({
                x: Math.max(0, Math.min(1, approx.data32S[j * 2] / w)),
                y: Math.max(0, Math.min(1, approx.data32S[j * 2 + 1] / h)),
              })
            }
            const ordered = orderQuadClockwise(pts)
            // Reject degenerate narrow slivers
            const topW = Math.hypot(ordered[1].x - ordered[0].x, ordered[1].y - ordered[0].y)
            const leftH = Math.hypot(ordered[3].x - ordered[0].x, ordered[3].y - ordered[0].y)
            if (topW > 0.2 && leftH > 0.2) {
              return ordered
            }
          }
        } finally {
          approx.delete()
        }
      }
      cnt.delete()
    }

    return null
  } finally {
    contours.delete()
    hierarchy.delete()
  }
}

/**
 * High-accuracy A4 paper detection powered by OpenCV.js WASM:
 * Pass 1: Morphological closing (erases inner text) -> GaussianBlur -> Canny -> findContours -> approxPolyDP
 * Pass 2: Otsu binary threshold -> Morphological closing -> findContours -> approxPolyDP
 */
export function detectA4QuadWithOpenCV(img: HTMLImageElement): Quad | null {
  if (!isOpenCvReady() || !window.cv) return null
  const cv = window.cv

  const maxSide = 480
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(64, Math.round(img.naturalWidth * scale))
  const h = Math.max(64, Math.round(img.naturalHeight * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, w, h)

  const src = cv.imread(canvas)
  const gray = new cv.Mat()
  const closed = new cv.Mat()
  const blurred = new cv.Mat()
  const edges = new cv.Mat()
  const dilated = new cv.Mat()
  const otsu = new cv.Mat()
  const closeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(11, 11))
  const edgeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5))

  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)

    // Morphological closing wipes away interior text so only the A4 paper silhouette remains!
    cv.morphologyEx(gray, closed, cv.MORPH_CLOSE, closeKernel)
    cv.GaussianBlur(closed, blurred, new cv.Size(5, 5), 0)

    // Pass 1: Canny edge detection (works even on wood/light tables)
    cv.Canny(blurred, edges, 35, 110)
    cv.dilate(edges, dilated, edgeKernel)
    const cannyQuad = findLargestQuadFromBinary(cv, dilated, w, h)
    if (cannyQuad) return cannyQuad

    // Pass 2: Softer Canny thresholds for low-contrast paper edges
    cv.Canny(blurred, edges, 20, 65)
    cv.dilate(edges, dilated, edgeKernel)
    const softQuad = findLargestQuadFromBinary(cv, dilated, w, h)
    if (softQuad) return softQuad

    // Pass 3: Otsu paper mask (great on dark desks)
    cv.threshold(blurred, otsu, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU)
    cv.morphologyEx(otsu, otsu, cv.MORPH_CLOSE, closeKernel)
    const otsuQuad = findLargestQuadFromBinary(cv, otsu, w, h)
    if (otsuQuad) return otsuQuad

    return null
  } catch {
    return null
  } finally {
    src.delete()
    gray.delete()
    closed.delete()
    blurred.delete()
    edges.delete()
    dilated.delete()
    otsu.delete()
    closeKernel.delete()
    edgeKernel.delete()
  }
}

/**
 * Hardware-speed perspective correction using OpenCV WASM warpPerspective.
 */
export function warpPerspectiveWithOpenCV(
  img: HTMLImageElement,
  quad: Quad,
  maxOutputDim = 1500
): HTMLCanvasElement | null {
  if (!isOpenCvReady() || !window.cv) return null
  const cv = window.cv

  const srcW = img.naturalWidth
  const srcH = img.naturalHeight

  const srcCanvas = document.createElement('canvas')
  srcCanvas.width = srcW
  srcCanvas.height = srcH
  const sCtx = srcCanvas.getContext('2d')
  if (!sCtx) return null
  sCtx.drawImage(img, 0, 0)

  const p0 = { x: quad[0].x * srcW, y: quad[0].y * srcH }
  const p1 = { x: quad[1].x * srcW, y: quad[1].y * srcH }
  const p2 = { x: quad[2].x * srcW, y: quad[2].y * srcH }
  const p3 = { x: quad[3].x * srcW, y: quad[3].y * srcH }

  const widthTop = Math.hypot(p1.x - p0.x, p1.y - p0.y)
  const widthBottom = Math.hypot(p2.x - p3.x, p2.y - p3.y)
  const heightLeft = Math.hypot(p3.x - p0.x, p3.y - p0.y)
  const heightRight = Math.hypot(p2.x - p1.x, p2.y - p1.y)

  let outW = Math.max(100, Math.round(Math.max(widthTop, widthBottom)))
  let outH = Math.max(100, Math.round(Math.max(heightLeft, heightRight)))

  // Snap near-A4 detections cleanly to exact A4 proportions (1 : 1.414)
  const A4_RATIO = 1.4142
  const aspect = outH >= outW ? outH / outW : outW / outH
  if (Math.abs(aspect - A4_RATIO) < 0.25) {
    if (outH >= outW) {
      outW = Math.round(outH / A4_RATIO)
    } else {
      outH = Math.round(outW / A4_RATIO)
    }
  }

  const scale = Math.min(1, maxOutputDim / Math.max(outW, outH))
  outW = Math.max(100, Math.round(outW * scale))
  outH = Math.max(100, Math.round(outH * scale))

  const src = cv.imread(srcCanvas)
  const dst = new cv.Mat()
  const srcTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
    p0.x,
    p0.y,
    p1.x,
    p1.y,
    p2.x,
    p2.y,
    p3.x,
    p3.y,
  ])
  const dstTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
    0,
    0,
    outW - 1,
    0,
    outW - 1,
    outH - 1,
    0,
    outH - 1,
  ])
  const M = cv.getPerspectiveTransform(srcTri, dstTri)

  try {
    cv.warpPerspective(
      src,
      dst,
      M,
      new cv.Size(outW, outH),
      cv.INTER_LINEAR,
      cv.BORDER_REPLICATE,
      new cv.Scalar()
    )
    const outCanvas = document.createElement('canvas')
    outCanvas.width = outW
    outCanvas.height = outH
    cv.imshow(outCanvas, dst)
    return outCanvas
  } catch {
    return null
  } finally {
    src.delete()
    dst.delete()
    srcTri.delete()
    dstTri.delete()
    M.delete()
  }
}

/**
 * Photocopy-crisp Gaussian adaptive threshold in OpenCV WASM for B&W scans.
 */
export function applyBwAdaptiveWithOpenCV(
  sourceCanvas: HTMLCanvasElement
): HTMLCanvasElement | null {
  if (!isOpenCvReady() || !window.cv) return null
  const cv = window.cv

  const src = cv.imread(sourceCanvas)
  const gray = new cv.Mat()
  const bw = new cv.Mat()
  const rgba = new cv.Mat()

  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)
    const blockSize = Math.max(15, ((Math.min(sourceCanvas.width, sourceCanvas.height) * 0.025) | 1))
    cv.adaptiveThreshold(
      gray,
      bw,
      255,
      cv.ADAPTIVE_THRESH_GAUSSIAN_C,
      cv.THRESH_BINARY,
      blockSize % 2 === 0 ? blockSize + 1 : blockSize,
      11
    )
    cv.cvtColor(bw, rgba, cv.COLOR_GRAY2RGBA)

    const out = document.createElement('canvas')
    out.width = sourceCanvas.width
    out.height = sourceCanvas.height
    cv.imshow(out, rgba)
    return out
  } catch {
    return null
  } finally {
    src.delete()
    gray.delete()
    bw.delete()
    rgba.delete()
  }
}
