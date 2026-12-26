import type { Point, Quad } from '../types'

export type OpenCvStatus = 'idle' | 'loading' | 'ready' | 'failed'

/* eslint-disable @typescript-eslint/no-explicit-any */
interface CvRuntime {
  Mat: any
  MatVector: any
  Size: any
  Scalar: any
  CV_8UC1: number
  CV_32FC2: number
  COLOR_RGBA2GRAY: number
  COLOR_GRAY2RGBA: number
  MORPH_CLOSE: number
  MORPH_OPEN: number
  MORPH_RECT: number
  RETR_EXTERNAL: number
  CHAIN_APPROX_SIMPLE: number
  THRESH_BINARY: number
  THRESH_OTSU: number
  ADAPTIVE_THRESH_GAUSSIAN_C: number
  INTER_LINEAR: number
  BORDER_REPLICATE: number
  imread: (el: HTMLCanvasElement | HTMLImageElement) => any
  imshow: (el: HTMLCanvasElement, mat: any) => void
  matFromArray: (rows: number, cols: number, type: number, arr: number[] | Uint8Array) => any
  cvtColor: (src: any, dst: any, code: number) => void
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
  boundingRect: (contour: any) => { x: number; y: number; width: number; height: number }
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

/** Waits briefly for OpenCV if it is currently finishing download */
export async function waitOpenCvBrief(maxMs = 2500): Promise<boolean> {
  if (isOpenCvReady()) return true
  if (status === 'failed') return false
  const p = initOpenCv()
  return Promise.race([
    p,
    new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), maxMs)),
  ])
}

/* -------------------------------------------------------------------------- */
/*  Geometry helpers: Convex Hull & Max-Area 4-Corner Fitting                 */
/* -------------------------------------------------------------------------- */

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

function quadArea(pts: Quad): number {
  return (
    0.5 *
    Math.abs(
      pts[0].x * pts[1].y -
        pts[1].x * pts[0].y +
        pts[1].x * pts[2].y -
        pts[2].x * pts[1].y +
        pts[2].x * pts[3].y -
        pts[3].x * pts[2].y +
        pts[3].x * pts[0].y -
        pts[0].x * pts[3].y
    )
  )
}

function convexHull(points: Point[]): Point[] {
  if (points.length <= 3) return points
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x))
  const lower: Point[] = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop()
    }
    lower.push(p)
  }
  const upper: Point[] = []
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop()
    }
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

function orderQuadClockwise(points: Point[]): Quad {
  const cx = points.reduce((s, p) => s + p.x, 0) / 4
  const cy = points.reduce((s, p) => s + p.y, 0) / 4
  const sorted = [...points].sort(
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

  return [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ]
}

function fitMaxQuadOnHull(hull: Point[]): Quad | null {
  const n = hull.length
  if (n < 4) return null

  let idx: [number, number, number, number] = [
    0,
    Math.floor(n / 4),
    Math.floor(n / 2),
    Math.floor((3 * n) / 4),
  ]

  const areaOf = (a: number, b: number, c: number, d: number) =>
    quadArea([hull[a], hull[b], hull[c], hull[d]])

  let improved = true
  let iter = 0
  while (improved && iter < 8) {
    improved = false
    iter++
    for (let k = 0; k < 4; k++) {
      let bestPos = idx[k]
      let bestArea = areaOf(idx[0], idx[1], idx[2], idx[3])
      for (let candidate = 0; candidate < n; candidate++) {
        if (
          candidate === idx[0] ||
          candidate === idx[1] ||
          candidate === idx[2] ||
          candidate === idx[3]
        ) {
          continue
        }
        const trial: [number, number, number, number] = [...idx]
        trial[k] = candidate
        const a = areaOf(trial[0], trial[1], trial[2], trial[3])
        if (a > bestArea) {
          bestArea = a
          bestPos = candidate
          improved = true
        }
      }
      idx[k] = bestPos
    }
  }

  return orderQuadClockwise(idx.map((i) => hull[i]))
}

function trimQuadSlightly(q: Quad, inset = 0.012): Quad {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4
  return [
    { x: q[0].x + (cx - q[0].x) * inset, y: q[0].y + (cy - q[0].y) * inset },
    { x: q[1].x + (cx - q[1].x) * inset, y: q[1].y + (cy - q[1].y) * inset },
    { x: q[2].x + (cx - q[2].x) * inset, y: q[2].y + (cy - q[2].y) * inset },
    { x: q[3].x + (cx - q[3].x) * inset, y: q[3].y + (cy - q[3].y) * inset },
  ]
}

/**
 * Extracts the best 4-corner paper quadrilateral from a binary mask or edge map.
 * Uses BOTH approxPolyDP (exact 4 vertices) AND convex-hull max-quad fitting so
 * slight shadows, fingers, or curled corners never break A4 detection!
 */
function extractBestPaperQuad(
  cv: CvRuntime,
  binaryMat: ReturnType<CvRuntime['imread']>,
  w: number,
  h: number,
  requireCenterCoverage: boolean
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

    const candidates: { idx: number; area: number; coversCenter: boolean }[] = []
    for (let i = 0; i < contours.size(); i++) {
      const cnt = contours.get(i)
      const area = cv.contourArea(cnt)
      const rect = cv.boundingRect(cnt)
      cnt.delete()

      if (area < totalArea * 0.12 || area > totalArea * 0.96) continue

      const coversCenter =
        rect.x <= w * 0.52 &&
        rect.x + rect.width >= w * 0.48 &&
        rect.y <= h * 0.52 &&
        rect.y + rect.height >= h * 0.48

      if (requireCenterCoverage && !coversCenter) continue
      candidates.push({ idx: i, area, coversCenter })
    }

    // Prefer contours covering the center, then largest area
    candidates.sort((a, b) => {
      if (a.coversCenter !== b.coversCenter) return a.coversCenter ? -1 : 1
      return b.area - a.area
    })

    for (const c of candidates.slice(0, 5)) {
      const cnt = contours.get(c.idx)
      try {
        // 1) Try exact 4-point polygon approximation first
        const peri = cv.arcLength(cnt, true)
        for (const epsFactor of [0.02, 0.03, 0.04]) {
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
              const topW = Math.hypot(ordered[1].x - ordered[0].x, ordered[1].y - ordered[0].y)
              const leftH = Math.hypot(ordered[3].x - ordered[0].x, ordered[3].y - ordered[0].y)
              if (topW > 0.22 && leftH > 0.22) {
                return trimQuadSlightly(ordered, 0.01)
              }
            }
          } finally {
            approx.delete()
          }
        }

        // 2) Fallback: Convex Hull + Max-Area 4-Corner Fit (handles curled corners / fingers!)
        const rawPts: Point[] = []
        const numPts = cnt.rows
        const step = Math.max(1, Math.floor(numPts / 200))
        for (let j = 0; j < numPts; j += step) {
          rawPts.push({
            x: Math.max(0, Math.min(1, cnt.data32S[j * 2] / w)),
            y: Math.max(0, Math.min(1, cnt.data32S[j * 2 + 1] / h)),
          })
        }

        const hull = convexHull(rawPts)
        const fitted = fitMaxQuadOnHull(hull)
        if (fitted) {
          const qArea = quadArea(fitted)
          const fillRatio = (c.area / totalArea) / Math.max(0.001, qArea)
          const topW = Math.hypot(fitted[1].x - fitted[0].x, fitted[1].y - fitted[0].y)
          const leftH = Math.hypot(fitted[3].x - fitted[0].x, fitted[3].y - fitted[0].y)
          // Must fill at least 70% of its fitted quad to confirm it's a rectangular paper sheet
          if (fillRatio >= 0.7 && qArea >= 0.14 && topW > 0.22 && leftH > 0.22) {
            return trimQuadSlightly(fitted, 0.012)
          }
        }
      } finally {
        cnt.delete()
      }
    }

    return null
  } finally {
    contours.delete()
    hierarchy.delete()
  }
}

/**
 * Multi-pass OpenCV.js WASM A4 Paper Detector:
 * Pass 1: Paper-Whiteness channel (0.25*maxRGB + 0.75*minRGB) + Otsu + Morphology -> cleanly separates white A4 paper from wooden, colored, or dark tables!
 * Pass 2: Grayscale Morphological Close + Canny Edge Detection (handles light/white tables).
 * Pass 3: Grayscale Otsu fallback.
 */
export function detectA4QuadWithOpenCV(img: HTMLImageElement): Quad | null {
  if (!isOpenCvReady() || !window.cv) return null
  const cv = window.cv

  const maxSide = 440
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(64, Math.round(img.naturalWidth * scale))
  const h = Math.max(64, Math.round(img.naturalHeight * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, w, h)

  // Compute Paper-Whiteness channel: high for white/neutral paper, low for wood/colored/dark surfaces
  const imgData = ctx.getImageData(0, 0, w, h).data
  const whiteness = new Uint8Array(w * h)
  for (let i = 0, p = 0; i < whiteness.length; i++, p += 4) {
    const r = imgData[p]
    const g = imgData[p + 1]
    const b = imgData[p + 2]
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b
    whiteness[i] = (maxC * 0.25 + minC * 0.75) | 0
  }

  const src = cv.imread(canvas)
  const whiteMat = cv.matFromArray(h, w, cv.CV_8UC1, whiteness)
  const gray = new cv.Mat()
  const closed = new cv.Mat()
  const blurred = new cv.Mat()
  const bin = new cv.Mat()
  const edges = new cv.Mat()
  const dilated = new cv.Mat()
  const closeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(13, 13))
  const openKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7))
  const edgeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5))

  try {
    // Pass 1: Whiteness segmentation (best for white A4 on wooden, dark, or colored desks)
    cv.morphologyEx(whiteMat, closed, cv.MORPH_CLOSE, closeKernel)
    cv.GaussianBlur(closed, blurred, new cv.Size(5, 5), 0)
    cv.threshold(blurred, bin, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU)
    cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, closeKernel)
    cv.morphologyEx(bin, bin, cv.MORPH_OPEN, openKernel)
    const whiteQuad = extractBestPaperQuad(cv, bin, w, h, true)
    if (whiteQuad) return whiteQuad

    // Pass 2: Canny Edge Detection on closed grayscale (handles white paper on light gray/white desks)
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)
    cv.morphologyEx(gray, closed, cv.MORPH_CLOSE, closeKernel)
    cv.GaussianBlur(closed, blurred, new cv.Size(5, 5), 0)
    cv.Canny(blurred, edges, 30, 95)
    cv.dilate(edges, dilated, edgeKernel)
    const cannyQuad = extractBestPaperQuad(cv, dilated, w, h, true)
    if (cannyQuad) return cannyQuad

    // Pass 3: Soft Canny without center restriction
    cv.Canny(blurred, edges, 18, 60)
    cv.dilate(edges, dilated, edgeKernel)
    const softQuad = extractBestPaperQuad(cv, dilated, w, h, false)
    if (softQuad) return softQuad

    return null
  } catch {
    return null
  } finally {
    src.delete()
    whiteMat.delete()
    gray.delete()
    closed.delete()
    blurred.delete()
    bin.delete()
    edges.delete()
    dilated.delete()
    closeKernel.delete()
    openKernel.delete()
    edgeKernel.delete()
  }
}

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
    const blockSize = Math.max(15, (Math.min(sourceCanvas.width, sourceCanvas.height) * 0.025) | 1)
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
