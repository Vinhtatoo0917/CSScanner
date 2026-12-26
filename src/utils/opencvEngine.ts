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
  COLOR_RGBA2RGB: number
  COLOR_RGB2RGBA: number
  COLOR_RGB2Lab: number
  COLOR_Lab2RGB: number
  MORPH_CLOSE: number
  MORPH_OPEN: number
  MORPH_DILATE: number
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
  merge: (mv: any, dst: any) => void
  resize: (src: any, dst: any, dsize: any, fx: number, fy: number, interp: number) => void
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

/** Rejects ONLY a completely uncropped full-frame rectangle (all 4 corners glued to 0/1) */
function isFullScreenFrame(q: Quad): boolean {
  const eps = 0.012
  let exactCorners = 0
  for (const p of q) {
    const nearX = p.x <= eps || p.x >= 1 - eps
    const nearY = p.y <= eps || p.y >= 1 - eps
    if (nearX && nearY) exactCorners++
  }
  return exactCorners === 4 && quadArea(q) > 0.96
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

      if (area < totalArea * 0.16 || area > totalArea * 0.98) continue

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
 * Builds a 1-channel Paper-Similarity binary mask using ONLY the paper's own
 * color & variance sampled from the center of the image.
 * Immune to dark shadows outside the paper (unlike global Otsu, which gets
 * pulled up by black shadows and accidentally merges bright beige desks!).
 */
function buildPaperColorMask(
  imgData: Uint8ClampedArray,
  w: number,
  h: number
): Uint8Array {
  const x0 = Math.floor(w * 0.32)
  const x1 = Math.floor(w * 0.68)
  const y0 = Math.floor(h * 0.32)
  const y1 = Math.floor(h * 0.68)

  // Step 1: Collect center pixels and keep only the brightest 45% (pure paper, excludes dark text)
  const centerLums: number[] = []
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const p = (y * w + x) * 4
      centerLums.push((77 * imgData[p] + 150 * imgData[p + 1] + 29 * imgData[p + 2]) >> 8)
    }
  }
  centerLums.sort((a, b) => a - b)
  const brightCutoff = centerLums[Math.floor(centerLums.length * 0.55)] ?? 180

  let sumR = 0
  let sumG = 0
  let sumB = 0
  let paperCount = 0
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const p = (y * w + x) * 4
      const lum = (77 * imgData[p] + 150 * imgData[p + 1] + 29 * imgData[p + 2]) >> 8
      if (lum >= brightCutoff) {
        sumR += imgData[p]
        sumG += imgData[p + 1]
        sumB += imgData[p + 2]
        paperCount++
      }
    }
  }

  const pR = paperCount > 0 ? sumR / paperCount : 230
  const pG = paperCount > 0 ? sumG / paperCount : 230
  const pB = paperCount > 0 ? sumB / paperCount : 230
  const pLum = 0.299 * pR + 0.587 * pG + 0.114 * pB
  const pRB = pR - pB
  const pGB = pG - pB

  const pixelScore = (r: number, g: number, b: number): number => {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b
    const lumDrop = pLum > lum ? (pLum - lum) * 0.72 : 0
    // Strong chroma penalty separates neutral white paper from warm beige/tan/wood desks!
    const chromaShift =
      Math.abs(r - b - pRB) * 1.9 + Math.abs(g - b - pGB) * 1.05
    return lumDrop + chromaShift
  }

  // Step 2: Measure natural color spread of the paper itself (90th percentile among bright center pixels)
  const paperScores: number[] = []
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const p = (y * w + x) * 4
      const lum = (77 * imgData[p] + 150 * imgData[p + 1] + 29 * imgData[p + 2]) >> 8
      if (lum >= brightCutoff) {
        paperScores.push(pixelScore(imgData[p], imgData[p + 1], imgData[p + 2]))
      }
    }
  }
  paperScores.sort((a, b) => a - b)
  const paperP90 = paperScores[Math.floor(paperScores.length * 0.9)] ?? 8

  // Tight adaptive threshold anchored ONLY to the paper's own uniformity (14..26)
  const thresh = Math.max(14, Math.min(26, paperP90 + 9))

  const total = w * h
  const mask = new Uint8Array(total)
  for (let i = 0, p = 0; i < total; i++, p += 4) {
    const s = pixelScore(imgData[p], imgData[p + 1], imgData[p + 2])
    mask[i] = s <= thresh ? 255 : 0
  }
  return mask
}

/**
 * Multi-pass OpenCV.js WASM A4 Detector:
 * Pass 1: Adaptive Paper-Color Chroma+Luminance Segmentation (separates white A4 paper cleanly
 *         from beige/wooden/textured/dark desks at ANY tilt angle and even when filling 85-95% of frame!).
 * Pass 2: Inverted 3-Channel RGB Canny interior polygon (for white paper on white desk).
 * Pass 3: Direct RGB Canny contour.
 * Pass 4: HoughLinesP 4-edge collinear regression (±38° tilt).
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

  const imgData = ctx.getImageData(0, 0, w, h).data
  const colorMaskData = buildPaperColorMask(imgData, w, h)

  const src = cv.imread(canvas)
  const colorMaskMat = cv.matFromArray(h, w, cv.CV_8UC1, colorMaskData)
  const channels = new cv.MatVector()
  const chClosed = new cv.Mat()
  const chBlur = new cv.Mat()
  const chEdge = new cv.Mat()
  const combinedEdges = cv.Mat.zeros(h, w, cv.CV_8UC1)
  const closedEdges = new cv.Mat()
  const invEdges = new cv.Mat()
  const dilatedEdges = new cv.Mat()
  const bigCloseKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(23, 23))
  const closeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(13, 13))
  const bridgeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9))
  const openKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9))
  const edgeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5))

  const bin = new cv.Mat()

  try {
    // Pass 1: Paper-Color Chroma+Luminance Mask -> big MORPH_CLOSE (fills logos/text inside paper)
    //         -> MORPH_OPEN (removes desk noise) -> Convex Hull 4-Corner Fit!
    cv.morphologyEx(colorMaskMat, bin, cv.MORPH_CLOSE, bigCloseKernel)
    cv.morphologyEx(bin, bin, cv.MORPH_OPEN, openKernel)
    const colorQuad = extractBestPaperQuad(cv, bin, w, h, false)
    if (colorQuad) return colorQuad

    // Build 3-channel RGB Canny edge map for edge-based fallback passes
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

    cv.morphologyEx(combinedEdges, closedEdges, cv.MORPH_CLOSE, bridgeKernel)
    cv.dilate(closedEdges, dilatedEdges, edgeKernel)

    // Pass 2: Inverted RGB edge interior polygon
    cv.bitwise_not(dilatedEdges, invEdges)
    const interiorQuad = extractBestPaperQuad(cv, invEdges, w, h, true)
    if (interiorQuad) return interiorQuad

    // Pass 3: Closed contour directly from RGB Canny edges
    const rgbContourQuad = extractBestPaperQuad(cv, dilatedEdges, w, h, true)
    if (rgbContourQuad) return rgbContourQuad

    // Pass 4: HoughLinesP 4-edge collinear regression
    const houghQuad = detectQuadViaHoughLines(cv, combinedEdges, w, h)
    if (houghQuad) return houghQuad

    return null
  } catch {
    return null
  } finally {
    src.delete()
    colorMaskMat.delete()
    channels.delete()
    chClosed.delete()
    chBlur.delete()
    chEdge.delete()
    combinedEdges.delete()
    closedEdges.delete()
    invEdges.delete()
    dilatedEdges.delete()
    bigCloseKernel.delete()
    closeKernel.delete()
    bridgeKernel.delete()
    openKernel.delete()
    edgeKernel.delete()
    bin.delete()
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

/**
 * Color-accurate Magic Color filter in CIE-LAB color space via OpenCV.js WASM:
 * - Illumination normalization, sharpening, and contrast curve run ONLY on the L (Lightness) channel
 *   -> eliminates 100% of cyan/magenta halos around red stamps & colored logos!
 * - True chroma (a, b) of red stamps & blue signatures is preserved accurately, while pure white
 *   paper background (L >= 242) is cleanly neutralized to snow-white #FFFFFF.
 */
export function enhanceMagicColorWithOpenCV(
  sourceCanvas: HTMLCanvasElement
): HTMLCanvasElement | null {
  if (!isOpenCvReady() || !window.cv) return null
  const cv = window.cv
  if (
    cv.COLOR_RGBA2RGB === undefined ||
    cv.COLOR_RGB2Lab === undefined ||
    cv.COLOR_Lab2RGB === undefined ||
    cv.COLOR_RGB2RGBA === undefined
  ) {
    return null
  }

  const w = sourceCanvas.width
  const h = sourceCanvas.height
  if (w < 32 || h < 32) return null

  const src = cv.imread(sourceCanvas)
  const rgb = new cv.Mat()
  const lab = new cv.Mat()
  const channels = new cv.MatVector()
  const smallL = new cv.Mat()
  const dilL = new cv.Mat()
  const smoothSmallL = new cv.Mat()
  const bgL = new cv.Mat()
  const mergedLab = new cv.Mat()
  const outRgb = new cv.Mat()
  const outRgba = new cv.Mat()

  const sw = Math.max(32, Math.round(w / 4))
  const sh = Math.max(32, Math.round(h / 4))
  const dilSize = Math.max(9, (Math.round(Math.min(sw, sh) * 0.08) | 1))
  const blurSize = Math.max(15, (Math.round(Math.min(sw, sh) * 0.14) | 1))
  const dilKernel = cv.getStructuringElement(
    cv.MORPH_RECT,
    new cv.Size(dilSize, dilSize)
  )

  let L: ReturnType<CvRuntime['imread']> | null = null
  let A: ReturnType<CvRuntime['imread']> | null = null
  let B: ReturnType<CvRuntime['imread']> | null = null
  let earlyFreed = false
  const mergeVec = new cv.MatVector()

  try {
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB)
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab)
    cv.split(lab, channels)
    L = channels.get(0)
    A = channels.get(1)
    B = channels.get(2)

    // Estimate smooth illumination surface ONLY on L channel (never touches a/b chroma!)
    cv.resize(L, smallL, new cv.Size(sw, sh), 0, 0, cv.INTER_LINEAR)
    cv.morphologyEx(smallL, dilL, cv.MORPH_DILATE, dilKernel)
    cv.GaussianBlur(dilL, smoothSmallL, new cv.Size(blurSize, blurSize), 0)
    cv.resize(smoothSmallL, bgL, new cv.Size(w, h), 0, 0, cv.INTER_LINEAR)

    // Free intermediate mats early to keep peak WASM RAM low on iPhone/mobile browsers
    src.delete()
    rgb.delete()
    lab.delete()
    smallL.delete()
    dilL.delete()
    smoothSmallL.delete()
    dilKernel.delete()
    earlyFreed = true

    const lData: Uint8Array = L.data
    const bgData: Uint8Array = bgL.data
    const aData: Uint8Array = A.data
    const bData: Uint8Array = B.data
    const total = w * h

    // Step 1: Normalize L against smooth background paper lightness
    const normL = new Uint8Array(total)
    for (let i = 0; i < total; i++) {
      const bgVal = bgData[i] > 55 ? bgData[i] : 55
      const v = (lData[i] * 255) / bgVal
      normL[i] = v > 255 ? 255 : v | 0
    }

    // Step 2: Unsharp mask ONLY on L channel (crisp text, zero color fringing)
    const sharpL = new Uint8Array(normL)
    for (let y = 1; y < h - 1; y++) {
      const row = y * w
      for (let x = 1; x < w - 1; x++) {
        const i = row + x
        const c = normL[i]
        if (c >= 246) continue
        const avg = (normL[i - 1] + normL[i + 1] + normL[i - w] + normL[i + w]) * 0.25
        const v = c + (c - avg) * 0.85
        sharpL[i] = v < 0 ? 0 : v > 255 ? 255 : v | 0
      }
    }

    // Step 3: Estimate paper's slight tint on a/b (median near neutral) so white paper becomes pure neutral
    let sumA = 0
    let sumB = 0
    let paperPx = 0
    for (let i = 0; i < total; i += 8) {
      if (sharpL[i] >= 232) {
        sumA += aData[i]
        sumB += bData[i]
        paperPx++
      }
    }
    const paperA = paperPx > 50 ? sumA / paperPx : 128
    const paperB = paperPx > 50 ? sumB / paperPx : 128

    // Step 4: Precompute L ink LUT (paper >= 234 -> 255; text darkened cleanly without shifting hue)
    const inkLut = new Uint8Array(256)
    for (let v = 0; v < 256; v++) {
      if (v >= 234) {
        inkLut[v] = 255
      } else if (v <= 48) {
        inkLut[v] = 0
      } else {
        const t = (v - 48) / (234 - 48)
        inkLut[v] = Math.round(255 * Math.pow(t, 2.35))
      }
    }

    // Step 5: Write enhanced L and true-hue a/b (vivid stamps, pure white neutral paper!)
    for (let i = 0; i < total; i++) {
      const sl = sharpL[i]
      // Relative chroma from paper white (high for red stamps, blue pens, colored logos)
      const da = aData[i] - paperA
      const db = bData[i] - paperB
      const chroma = Math.hypot(da, db)

      if (sl >= 236 && chroma < 14) {
        // Pure white paper background -> snow white & neutral
        lData[i] = 255
        aData[i] = 128
        bData[i] = 128
      } else if (chroma >= 14) {
        // Colored stamp / signature / logo -> preserve true hue & gentle lightness curve!
        // Use softer lightness curve so red stamps stay vivid red instead of turning black!
        const stampL = sl >= 240 ? 255 : Math.max(25, Math.round(255 * Math.pow(sl / 240, 1.35)))
        lData[i] = stampL
        const boost = 1.2
        const na = 128 + da * boost
        const nb = 128 + db * boost
        aData[i] = na < 0 ? 0 : na > 255 ? 255 : na | 0
        bData[i] = nb < 0 ? 0 : nb > 255 ? 255 : nb | 0
      } else {
        // Neutral black/gray text -> crisp dark ink, neutral chroma (zero color fringe!)
        lData[i] = inkLut[sl]
        aData[i] = 128
        bData[i] = 128
      }
    }

    mergeVec.push_back(L)
    mergeVec.push_back(A)
    mergeVec.push_back(B)
    cv.merge(mergeVec, mergedLab)
    cv.cvtColor(mergedLab, outRgb, cv.COLOR_Lab2RGB)
    cv.cvtColor(outRgb, outRgba, cv.COLOR_RGB2RGBA)

    const out = document.createElement('canvas')
    out.width = w
    out.height = h
    cv.imshow(out, outRgba)
    return out
  } catch (err) {
    console.warn('[CSScanner] OpenCV LAB Magic Color failed, using fallback:', err)
    return null
  } finally {
    if (!earlyFreed) {
      src.delete()
      rgb.delete()
      lab.delete()
      smallL.delete()
      dilL.delete()
      smoothSmallL.delete()
      dilKernel.delete()
    }
    channels.delete()
    bgL.delete()
    mergedLab.delete()
    outRgb.delete()
    outRgba.delete()
    mergeVec.delete()
    if (L) L.delete()
    if (A) A.delete()
    if (B) B.delete()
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

/**
 * Post-crop Auto-Deskew: measures the median tilt of horizontal text/table lines
 * via OpenCV HoughLinesP and smoothly rotates the page back to exact 0.0°
 * when a subtle 0.5°..7° residual skew is detected.
 */
export function deskewCanvasWithOpenCV(
  sourceCanvas: HTMLCanvasElement
): HTMLCanvasElement {
  if (!isOpenCvReady() || !window.cv) return sourceCanvas
  const cv = window.cv

  const w0 = sourceCanvas.width
  const h0 = sourceCanvas.height
  if (w0 < 120 || h0 < 120) return sourceCanvas

  const maxSide = 480
  const scale = Math.min(1, maxSide / Math.max(w0, h0))
  const w = Math.max(64, Math.round(w0 * scale))
  const h = Math.max(64, Math.round(h0 * scale))

  const probe = document.createElement('canvas')
  probe.width = w
  probe.height = h
  const pCtx = probe.getContext('2d')
  if (!pCtx) return sourceCanvas
  pCtx.drawImage(sourceCanvas, 0, 0, w, h)

  const src = cv.imread(probe)
  const gray = new cv.Mat()
  const edges = new cv.Mat()
  const lines = new cv.Mat()

  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)
    cv.Canny(gray, edges, 50, 150)
    const minLen = Math.round(w * 0.2)
    cv.HoughLinesP(edges, lines, 1, Math.PI / 360, 45, minLen, 12)

    const angles: { deg: number; weight: number }[] = []
    for (let i = 0; i < lines.rows; i++) {
      const x1 = lines.data32S[i * 4]
      const y1 = lines.data32S[i * 4 + 1]
      const x2 = lines.data32S[i * 4 + 2]
      const y2 = lines.data32S[i * 4 + 3]

      // Ignore lines glued to the outer 2% border
      if (y1 < h * 0.02 || y1 > h * 0.98) continue

      const dx = x2 - x1
      const dy = y2 - y1
      const len = Math.hypot(dx, dy)
      if (len < minLen) continue

      let deg = (Math.atan2(dy, dx) * 180) / Math.PI
      if (deg > 90) deg -= 180
      if (deg < -90) deg += 180

      if (Math.abs(deg) <= 7.5) {
        angles.push({ deg, weight: len })
      }
    }

    if (angles.length < 3) return sourceCanvas

    // Weighted median angle
    angles.sort((a, b) => a.deg - b.deg)
    const totalWeight = angles.reduce((s, a) => s + a.weight, 0)
    let acc = 0
    let medianDeg = 0
    for (const a of angles) {
      acc += a.weight
      if (acc >= totalWeight * 0.5) {
        medianDeg = a.deg
        break
      }
    }

    // Only correct noticeable subtle skew (0.45° .. 6.5°)
    if (Math.abs(medianDeg) < 0.45 || Math.abs(medianDeg) > 6.5) {
      return sourceCanvas
    }

    const out = document.createElement('canvas')
    out.width = w0
    out.height = h0
    const ctx = out.getContext('2d')
    if (!ctx) return sourceCanvas

    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w0, h0)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.translate(w0 / 2, h0 / 2)
    ctx.rotate((-medianDeg * Math.PI) / 180)
    ctx.drawImage(sourceCanvas, -w0 / 2, -h0 / 2)
    return out
  } catch {
    return sourceCanvas
  } finally {
    src.delete()
    gray.delete()
    edges.delete()
    lines.delete()
  }
}
