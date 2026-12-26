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
  RETR_LIST: number
  CHAIN_APPROX_SIMPLE: number
  THRESH_BINARY: number
  THRESH_OTSU: number
  ADAPTIVE_THRESH_GAUSSIAN_C: number
  INTER_LINEAR: number
  INTER_CUBIC: number
  BORDER_REPLICATE: number
  imread: (el: HTMLCanvasElement | HTMLImageElement) => any
  imshow: (el: HTMLCanvasElement, mat: any) => void
  matFromArray: (rows: number, cols: number, type: number, arr: number[] | Uint8Array) => any
  split: (src: any, mv: any) => void
  bitwise_or: (src1: any, src2: any, dst: any) => void
  bitwise_not: (src: any, dst: any) => void
  cvtColor: (src: any, dst: any, code: number) => void
  GaussianBlur: (src: any, dst: any, ksize: any, sigmaX: number) => void
  Canny: (src: any, dst: any, t1: number, t2: number) => void
  HoughLinesP: (
    image: any,
    lines: any,
    rho: number,
    theta: number,
    threshold: number,
    minLineLength: number,
    maxLineGap: number
  ) => void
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
/*  Geometry helpers                                                          */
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

function trimQuadSlightly(q: Quad, inset = 0.01): Quad {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4
  return [
    { x: q[0].x + (cx - q[0].x) * inset, y: q[0].y + (cy - q[0].y) * inset },
    { x: q[1].x + (cx - q[1].x) * inset, y: q[1].y + (cy - q[1].y) * inset },
    { x: q[2].x + (cx - q[2].x) * inset, y: q[2].y + (cy - q[2].y) * inset },
    { x: q[3].x + (cx - q[3].x) * inset, y: q[3].y + (cy - q[3].y) * inset },
  ]
}

/** Rejects false-positive quads that simply hug the entire outer camera frame */
function isFullScreenFrame(q: Quad): boolean {
  const eps = 0.018
  let borderCorners = 0
  for (const p of q) {
    if (p.x <= eps || p.x >= 1 - eps || p.y <= eps || p.y >= 1 - eps) {
      borderCorners++
    }
  }
  const area = quadArea(q)
  return borderCorners >= 3 && area > 0.87
}

interface LineSeg {
  x1: number
  y1: number
  x2: number
  y2: number
  len: number
}

function intersectLines(a: LineSeg, b: LineSeg): Point | null {
  const denom = (a.x1 - a.x2) * (b.y1 - b.y2) - (a.y1 - a.y2) * (b.x1 - b.x2)
  if (Math.abs(denom) < 1e-6) return null
  const t1 = a.x1 * a.y2 - a.y1 * a.x2
  const t2 = b.x1 * b.y2 - b.y1 * b.x2
  const px = (t1 * (b.x1 - b.x2) - (a.x1 - a.x2) * t2) / denom
  const py = (t1 * (b.y1 - b.y2) - (a.y1 - a.y2) * t2) / denom
  return { x: px, y: py }
}

/**
 * Finds the 4 dominant straight edges (Top, Bottom, Left, Right) from RGB Canny edges
 * using OpenCV HoughLinesP and intersects them to obtain razor-sharp A4 corners!
 * Works even on yellow wooden desks or when a white object sits next to the paper.
 */
function detectQuadViaHoughLines(
  cv: CvRuntime,
  edgesMat: ReturnType<CvRuntime['imread']>,
  w: number,
  h: number
): Quad | null {
  const lines = new cv.Mat()
  try {
    const minLen = Math.round(Math.min(w, h) * 0.2)
    const maxGap = Math.round(Math.min(w, h) * 0.08)
    cv.HoughLinesP(edgesMat, lines, 1, Math.PI / 180, 38, minLen, maxGap)

    const topCands: LineSeg[] = []
    const bottomCands: LineSeg[] = []
    const leftCands: LineSeg[] = []
    const rightCands: LineSeg[] = []

    const margin = 0.012
    for (let i = 0; i < lines.rows; i++) {
      const x1 = lines.data32S[i * 4] / w
      const y1 = lines.data32S[i * 4 + 1] / h
      const x2 = lines.data32S[i * 4 + 2] / w
      const y2 = lines.data32S[i * 4 + 3] / h

      // Ignore lines glued right to the outer 1.2% camera frame border
      if (
        (x1 < margin && x2 < margin) ||
        (x1 > 1 - margin && x2 > 1 - margin) ||
        (y1 < margin && y2 < margin) ||
        (y1 > 1 - margin && y2 > 1 - margin)
      ) {
        continue
      }

      const dx = x2 - x1
      const dy = y2 - y1
      const len = Math.hypot(dx, dy)
      const angleDeg = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI)
      const mx = (x1 + x2) / 2
      const my = (y1 + y2) / 2

      const seg: LineSeg = { x1, y1, x2, y2, len }

      // Nearly horizontal (within 38 deg of horizontal — supports angled shots!)
      if (angleDeg <= 38 || angleDeg >= 142) {
        if (my < 0.42) topCands.push(seg)
        else if (my > 0.58) bottomCands.push(seg)
      }
      // Nearly vertical (within 38 deg of vertical — supports angled shots!)
      else if (angleDeg >= 52 && angleDeg <= 128) {
        if (mx < 0.42) leftCands.push(seg)
        else if (mx > 0.58) rightCands.push(seg)
      }
    }

    // Merge all collinear segments near the best seed edge via weighted least-squares regression
    // to eliminate 1-2 degree quantization skew!
    const fitEdge = (
      arr: LineSeg[],
      isHorizontal: boolean,
      scoreFn: (s: LineSeg) => number
    ): LineSeg | null => {
      if (arr.length === 0) return null
      const seed = arr.reduce((best, cur) => (scoreFn(cur) > scoreFn(best) ? cur : best))
      const seedPos = isHorizontal ? (seed.y1 + seed.y2) / 2 : (seed.x1 + seed.x2) / 2

      // Collect all segments within 2.5% perpendicular distance of seed
      const inliers = arr.filter((s) => {
        const pos = isHorizontal ? (s.y1 + s.y2) / 2 : (s.x1 + s.x2) / 2
        return Math.abs(pos - seedPos) < 0.028
      })

      if (inliers.length <= 1) return seed

      // Weighted linear regression: y = a*x + b (horizontal) or x = a*y + b (vertical)
      let sw = 0
      let su = 0
      let sv = 0
      let suu = 0
      let suv = 0
      for (const s of inliers) {
        const wgt = s.len
        const pts: [number, number][] = isHorizontal
          ? [
              [s.x1, s.y1],
              [s.x2, s.y2],
            ]
          : [
              [s.y1, s.x1],
              [s.y2, s.x2],
            ]
        for (const [u, v] of pts) {
          sw += wgt
          su += wgt * u
          sv += wgt * v
          suu += wgt * u * u
          suv += wgt * u * v
        }
      }

      const denom = sw * suu - su * su
      if (Math.abs(denom) < 1e-8) return seed
      const slope = (sw * suv - su * sv) / denom
      const intercept = (sv - slope * su) / sw

      // Reject extreme slopes (> 38 degrees)
      if (Math.abs(slope) > 0.8) return seed

      if (isHorizontal) {
        return { x1: 0, y1: intercept, x2: 1, y2: slope + intercept, len: 1 }
      }
      return { x1: intercept, y1: 0, x2: slope + intercept, y2: 1, len: 1 }
    }

    const rawTop = fitEdge(topCands, true, (s) => s.len * (1.25 - (s.y1 + s.y2) / 2))
    const rawBottom = fitEdge(bottomCands, true, (s) => s.len * (0.25 + (s.y1 + s.y2) / 2))
    const leftLine = fitEdge(leftCands, false, (s) => s.len * (1.25 - (s.x1 + s.x2) / 2))
    const rightLine = fitEdge(rightCands, false, (s) => s.len * (0.25 + (s.x1 + s.x2) / 2))

    // If top or bottom edge is clipped at the camera border, allow border fallback when the other 3 sides are strong
    const topLine =
      rawTop ??
      (rawBottom && leftLine && rightLine
        ? { x1: 0, y1: 0.01, x2: 1, y2: 0.01, len: 1 }
        : null)
    const bottomLine =
      rawBottom ??
      (topLine && leftLine && rightLine
        ? { x1: 0, y1: 0.99, x2: 1, y2: 0.99, len: 1 }
        : null)

    if (!topLine || !bottomLine || !leftLine || !rightLine) {
      return null
    }

    const tl = intersectLines(topLine, leftLine)
    const tr = intersectLines(topLine, rightLine)
    const br = intersectLines(bottomLine, rightLine)
    const bl = intersectLines(bottomLine, leftLine)

    if (!tl || !tr || !br || !bl) return null

    const clamp = (p: Point): Point => ({
      x: Math.max(0, Math.min(1, p.x)),
      y: Math.max(0, Math.min(1, p.y)),
    })

    const quad: Quad = [clamp(tl), clamp(tr), clamp(br), clamp(bl)]
    const area = quadArea(quad)
    const topW = Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y)
    const leftH = Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y)

    if (
      area < 0.2 ||
      area > 0.93 ||
      topW < 0.3 ||
      leftH < 0.3 ||
      isFullScreenFrame(quad)
    ) {
      return null
    }

    return trimQuadSlightly(quad, 0.014)
  } catch {
    return null
  } finally {
    lines.delete()
  }
}

function extractBestPaperQuad(
  cv: CvRuntime,
  binaryMat: ReturnType<CvRuntime['imread']>,
  w: number,
  h: number,
  useListMode: boolean
): Quad | null {
  const contours = new cv.MatVector()
  const hierarchy = new cv.Mat()
  const totalArea = w * h

  try {
    cv.findContours(
      binaryMat,
      contours,
      hierarchy,
      useListMode ? cv.RETR_LIST : cv.RETR_EXTERNAL,
      cv.CHAIN_APPROX_SIMPLE
    )

    const candidates: { idx: number; area: number; coversCenter: boolean }[] = []
    for (let i = 0; i < contours.size(); i++) {
      const cnt = contours.get(i)
      const area = cv.contourArea(cnt)
      const rect = cv.boundingRect(cnt)
      cnt.delete()

      if (area < totalArea * 0.16 || area > totalArea * 0.89) continue

      const coversCenter =
        rect.x <= w * 0.52 &&
        rect.x + rect.width >= w * 0.48 &&
        rect.y <= h * 0.52 &&
        rect.y + rect.height >= h * 0.48

      if (!coversCenter) continue
      candidates.push({ idx: i, area, coversCenter })
    }

    candidates.sort((a, b) => b.area - a.area)

    for (const c of candidates.slice(0, 6)) {
      const cnt = contours.get(c.idx)
      try {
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
              if (isFullScreenFrame(ordered)) continue
              const topW = Math.hypot(ordered[1].x - ordered[0].x, ordered[1].y - ordered[0].y)
              const leftH = Math.hypot(ordered[3].x - ordered[0].x, ordered[3].y - ordered[0].y)
              if (topW > 0.25 && leftH > 0.25) {
                return trimQuadSlightly(ordered, 0.01)
              }
            }
          } finally {
            approx.delete()
          }
        }

        const rawPts: Point[] = []
        const numPts = cnt.rows
        const step = Math.max(1, Math.floor(numPts / 180))
        for (let j = 0; j < numPts; j += step) {
          rawPts.push({
            x: Math.max(0, Math.min(1, cnt.data32S[j * 2] / w)),
            y: Math.max(0, Math.min(1, cnt.data32S[j * 2 + 1] / h)),
          })
        }

        const hull = convexHull(rawPts)
        const fitted = fitMaxQuadOnHull(hull)
        if (fitted && !isFullScreenFrame(fitted)) {
          const qArea = quadArea(fitted)
          const fillRatio = (c.area / totalArea) / Math.max(0.001, qArea)
          const topW = Math.hypot(fitted[1].x - fitted[0].x, fitted[1].y - fitted[0].y)
          const leftH = Math.hypot(fitted[3].x - fitted[0].x, fitted[3].y - fitted[0].y)
          if (fillRatio >= 0.74 && qArea >= 0.16 && topW > 0.25 && leftH > 0.25) {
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
 * Multi-pass OpenCV.js WASM A4 Detector:
 * Pass 1: 3-Channel RGB Morphological Close + Canny + RETR_LIST contour (catches white paper vs yellow wood via Blue channel!).
 * Pass 2: HoughLinesP 4-Edge Line Intersector on RGB Canny edges (catches exact 4 straight sides even if a corner has a shadow gap or white surface nearby!).
 * Pass 3: Paper-Whiteness Otsu segmentation (fallback for dark desks, strictly rejecting full-screen false positives).
 */
export function detectA4QuadWithOpenCV(img: HTMLImageElement): Quad | null {
  if (!isOpenCvReady() || !window.cv) return null
  const cv = window.cv

  const maxSide = 460
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(64, Math.round(img.naturalWidth * scale))
  const h = Math.max(64, Math.round(img.naturalHeight * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, w, h)

  const src = cv.imread(canvas)
  const channels = new cv.MatVector()
  const chClosed = new cv.Mat()
  const chBlur = new cv.Mat()
  const chEdge = new cv.Mat()
  const combinedEdges = cv.Mat.zeros(h, w, cv.CV_8UC1)
  const closedEdges = new cv.Mat()
  const invEdges = new cv.Mat()
  const dilatedEdges = new cv.Mat()
  const closeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(13, 13))
  const bridgeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9))
  const openKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7))
  const edgeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5))

  let whiteMat: ReturnType<CvRuntime['matFromArray']> | null = null
  const bin = new cv.Mat()

  try {
    // Build 3-channel RGB Canny edge map (white paper vs yellow wood shows strong edge in Blue channel!)
    cv.split(src, channels)
    for (let c = 0; c < 3; c++) {
      const ch = channels.get(c)
      try {
        cv.morphologyEx(ch, chClosed, cv.MORPH_CLOSE, closeKernel)
        cv.GaussianBlur(chClosed, chBlur, new cv.Size(5, 5), 0)
        cv.Canny(chBlur, chEdge, 22, 72)
        cv.bitwise_or(combinedEdges, chEdge, combinedEdges)
      } finally {
        ch.delete()
      }
    }

    // Bridge small corner gaps in RGB edges
    cv.morphologyEx(combinedEdges, closedEdges, cv.MORPH_CLOSE, bridgeKernel)
    cv.dilate(closedEdges, dilatedEdges, edgeKernel)

    // Pass 1 (Rotation-invariant — works for ANY angled/tilted shot!):
    // Invert edge walls so the paper interior becomes one solid white polygon at any tilt angle.
    cv.bitwise_not(dilatedEdges, invEdges)
    const interiorQuad = extractBestPaperQuad(cv, invEdges, w, h, true)
    if (interiorQuad) return interiorQuad

    // Pass 2: Closed contour directly from RGB Canny edges (also rotation-invariant!)
    const rgbContourQuad = extractBestPaperQuad(cv, dilatedEdges, w, h, true)
    if (rgbContourQuad) return rgbContourQuad

    // Pass 3: HoughLinesP 4-edge line intersection (up to ±38° tilt)
    const houghQuad = detectQuadViaHoughLines(cv, combinedEdges, w, h)
    if (houghQuad) return houghQuad

    // Pass 4: Paper-Whiteness Otsu fallback (for clean dark/wooden desks at any tilt)
    const imgData = ctx.getImageData(0, 0, w, h).data
    const whiteness = new Uint8Array(w * h)
    for (let i = 0, p = 0; i < whiteness.length; i++, p += 4) {
      const r = imgData[p]
      const g = imgData[p + 1]
      const b = imgData[p + 2]
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b
      whiteness[i] = (maxC * 0.2 + minC * 0.8) | 0
    }
    whiteMat = cv.matFromArray(h, w, cv.CV_8UC1, whiteness)
    cv.morphologyEx(whiteMat, chClosed, cv.MORPH_CLOSE, closeKernel)
    cv.GaussianBlur(chClosed, chBlur, new cv.Size(5, 5), 0)
    cv.threshold(chBlur, bin, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU)
    cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, closeKernel)
    cv.morphologyEx(bin, bin, cv.MORPH_OPEN, openKernel)
    const whiteQuad = extractBestPaperQuad(cv, bin, w, h, false)
    if (whiteQuad) return whiteQuad

    return null
  } catch {
    return null
  } finally {
    src.delete()
    channels.delete()
    chClosed.delete()
    chBlur.delete()
    chEdge.delete()
    combinedEdges.delete()
    closedEdges.delete()
    invEdges.delete()
    dilatedEdges.delete()
    closeKernel.delete()
    bridgeKernel.delete()
    openKernel.delete()
    edgeKernel.delete()
    bin.delete()
    if (whiteMat) whiteMat.delete()
  }
}

export function warpPerspectiveWithOpenCV(
  img: HTMLImageElement,
  quad: Quad,
  maxOutputDim = 1850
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
      cv.INTER_CUBIC ?? cv.INTER_LINEAR,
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
