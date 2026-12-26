import type { FilterType, Point, Quad, RotationDegrees } from '../types'
import { detectA4QuadWithAI } from './aiDetector'
import {
  applyBwAdaptiveWithOpenCV,
  deskewCanvasWithOpenCV,
  detectA4QuadWithOpenCV,
  enhanceMagicColorWithOpenCV,
  warpPerspectiveWithOpenCV,
} from './opencvEngine'

export const FULL_QUAD: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]

export const DEFAULT_INSET_QUAD: Quad = [
  { x: 0.06, y: 0.08 },
  { x: 0.94, y: 0.08 },
  { x: 0.94, y: 0.92 },
  { x: 0.06, y: 0.92 },
]

export interface QuadDetectionResult {
  quad: Quad
  detected: boolean
  engine?: 'ai' | 'opencv' | 'fallback'
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = (err) => reject(err)
    img.src = src
  })
}

export async function normalizeSourceImage(
  fileOrDataUrl: File | Blob | string,
  maxDimension = 1600
): Promise<string> {
  let url: string
  let shouldRevoke = false

  if (typeof fileOrDataUrl === 'string') {
    url = fileOrDataUrl
  } else {
    url = URL.createObjectURL(fileOrDataUrl)
    shouldRevoke = true
  }

  try {
    const img = await loadImage(url)
    const { naturalWidth: w, naturalHeight: h } = img
    const scale = Math.min(1, maxDimension / Math.max(w, h))
    const targetW = Math.max(1, Math.round(w * scale))
    const targetH = Math.max(1, Math.round(h * scale))

    const canvas = document.createElement('canvas')
    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Không thể khởi tạo Canvas 2D')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, targetW, targetH)

    return canvas.toDataURL('image/jpeg', 0.92)
  } finally {
    if (shouldRevoke) {
      URL.revokeObjectURL(url)
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  A4 Document Quad Detector (Sobel Edge + Center Paper Flood-Fill + Hull)   */
/* -------------------------------------------------------------------------- */

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

function quadAreaShoelace(pts: Quad): number {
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

/** Andrew's monotone chain convex hull */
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

/**
 * Finds the 4 vertices on a convex hull that maximize the inscribed quadrilateral area,
 * then orders them clockwise starting from top-left: [TL, TR, BR, BL].
 */
function fitBestQuadOnHull(hull: Point[]): Quad | null {
  const n = hull.length
  if (n < 4) return null

  // Initialize 4 indices spaced around the hull
  let idx: [number, number, number, number] = [
    0,
    Math.floor(n / 4),
    Math.floor(n / 2),
    Math.floor((3 * n) / 4),
  ]

  const areaOf = (a: number, b: number, c: number, d: number) =>
    quadAreaShoelace([hull[a], hull[b], hull[c], hull[d]])

  // Coordinate ascent over hull vertices (converges to global optimum on convex hulls in ~3 passes)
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

  // Order the 4 chosen corners clockwise: TL, TR, BR, BL
  const corners = idx.map((i) => hull[i])
  const cx = corners.reduce((s, p) => s + p.x, 0) / 4
  const cy = corners.reduce((s, p) => s + p.y, 0) / 4

  // Sort clockwise by angle around centroid
  corners.sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx))

  // Rotate array so the corner closest to top-left (min x + y) is index 0
  let tlIdx = 0
  let minSum = Infinity
  for (let i = 0; i < 4; i++) {
    const s = corners[i].x + corners[i].y
    if (s < minSum) {
      minSum = s
      tlIdx = i
    }
  }

  return [
    corners[tlIdx],
    corners[(tlIdx + 1) % 4],
    corners[(tlIdx + 2) % 4],
    corners[(tlIdx + 3) % 4],
  ]
}

/**
 * High-accuracy post-capture A4 document detector.
 * Combines 3x3 smoothing, Sobel edge barrier, Otsu + center paper luminance
 * flood-fill, and convex-hull maximum-area quadrilateral fitting.
 */
function detectQuadFromImageData(
  data: Uint8ClampedArray,
  w: number,
  h: number
): QuadDetectionResult {
  const total = w * h
  const rawGray = new Uint8Array(total)
  const hist = new Uint32Array(256)

  for (let i = 0, p = 0; i < total; i++, p += 4) {
    const r = data[p]
    const g = data[p + 1]
    const b = data[p + 2]
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b
    const whiteness = (maxC * 0.25 + minC * 0.75) | 0
    rawGray[i] = whiteness
    hist[whiteness]++
  }

  // 3x3 box blur to suppress text lines & sensor noise while keeping paper borders sharp
  const gray = new Uint8Array(total)
  for (let y = 1; y < h - 1; y++) {
    const row = y * w
    for (let x = 1; x < w - 1; x++) {
      const i = row + x
      gray[i] =
        (rawGray[i - w - 1] +
          rawGray[i - w] +
          rawGray[i - w + 1] +
          rawGray[i - 1] +
          rawGray[i] +
          rawGray[i + 1] +
          rawGray[i + w - 1] +
          rawGray[i + w] +
          rawGray[i + w + 1]) /
        9
    }
  }

  // Otsu threshold
  let sum = 0
  for (let t = 0; t < 256; t++) sum += t * hist[t]
  let sumB = 0
  let wB = 0
  let maxVar = 0
  let otsuThresh = 135

  for (let t = 0; t < 256; t++) {
    wB += hist[t]
    if (wB === 0) continue
    const wF = total - wB
    if (wF === 0) break
    sumB += t * hist[t]
    const mB = sumB / wB
    const mF = (sum - sumB) / wF
    const between = wB * wF * (mB - mF) * (mB - mF)
    if (between > maxVar) {
      maxVar = between
      otsuThresh = t
    }
  }

  // Estimate paper luminance from the center 30% of the image (80th percentile = paper, ignores dark text)
  const centerHist = new Uint32Array(256)
  let centerCount = 0
  const xStart = Math.floor(w * 0.35)
  const xEnd = Math.floor(w * 0.65)
  const yStart = Math.floor(h * 0.35)
  const yEnd = Math.floor(h * 0.65)
  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      centerHist[gray[y * w + x]]++
      centerCount++
    }
  }
  let acc = 0
  let paperLum = 200
  for (let t = 0; t < 256; t++) {
    acc += centerHist[t]
    if (acc >= centerCount * 0.8) {
      paperLum = t
      break
    }
  }

  // Compute Sobel gradient magnitude to reinforce paper border separation
  const grad = new Uint8Array(total)
  for (let y = 1; y < h - 1; y++) {
    const row = y * w
    for (let x = 1; x < w - 1; x++) {
      const i = row + x
      const gx =
        -gray[i - w - 1] +
        gray[i - w + 1] -
        2 * gray[i - 1] +
        2 * gray[i + 1] -
        gray[i + w - 1] +
        gray[i + w + 1]
      const gy =
        -gray[i - w - 1] -
        2 * gray[i - w] -
        gray[i - w + 1] +
        gray[i + w - 1] +
        2 * gray[i + w] +
        gray[i + w + 1]
      const mag = Math.min(255, (Math.abs(gx) + Math.abs(gy)) >> 2)
      grad[i] = mag
    }
  }

  // Choose effective threshold between Otsu and paper luminance drop
  const paperThreshold =
    maxVar >= 300
      ? Math.max(otsuThresh, paperLum - 52)
      : Math.max(85, paperLum - 38)

  const mask = new Uint8Array(total)
  for (let i = 0; i < total; i++) {
    // Allow text inside paper if it's surrounded, or mark bright non-border pixels
    mask[i] = gray[i] >= paperThreshold && grad[i] < 48 ? 1 : 0
  }

  // Find brightest clean paper seed near center
  const cx = w >> 1
  const cy = h >> 1
  let seed = -1
  for (let r = 0; r <= Math.min(w, h) * 0.2 && seed === -1; r += 2) {
    for (let dy = -r; dy <= r && seed === -1; dy += 2) {
      for (let dx = -r; dx <= r; dx += 2) {
        const sx = cx + dx
        const sy = cy + dy
        if (sx > 2 && sx < w - 3 && sy > 2 && sy < h - 3 && mask[sy * w + sx]) {
          seed = sy * w + sx
          break
        }
      }
    }
  }

  if (seed === -1) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  // BFS flood-fill ONLY the connected A4 paper sheet
  const visited = new Uint8Array(total)
  const queue = new Int32Array(total)
  let qHead = 0
  let qTail = 0
  visited[seed] = 1
  queue[qTail++] = seed

  const boundaryPts: Point[] = []
  let blobPixels = 0
  let borderTouches = 0

  while (qHead < qTail) {
    const idx = queue[qHead++]
    const y = (idx / w) | 0
    const x = idx - y * w
    blobPixels++

    if (x <= 1 || x >= w - 2 || y <= 1 || y >= h - 2) {
      borderTouches++
    }

    let isBoundary = false
    const neighbors = [
      x > 0 ? idx - 1 : -1,
      x < w - 1 ? idx + 1 : -1,
      y > 0 ? idx - w : -1,
      y < h - 1 ? idx + w : -1,
    ]

    for (const n of neighbors) {
      if (n === -1 || !mask[n]) {
        isBoundary = true
      } else if (!visited[n]) {
        visited[n] = 1
        queue[qTail++] = n
      }
    }

    if (isBoundary) {
      boundaryPts.push({ x: x / w, y: y / h })
    }
  }

  const areaRatio = blobPixels / total
  const perimeter = 2 * (w + h)

  // If paper fills almost the entire frame (>92%) or bleeds heavily into all edges
  if (areaRatio > 0.92 || borderTouches > perimeter * 0.42) {
    return { quad: FULL_QUAD, detected: false }
  }

  if (areaRatio < 0.12 || boundaryPts.length < 20) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  // Compute convex hull of the paper sheet and fit the exact 4 corners
  const hull = convexHull(boundaryPts)
  const fittedQuad = fitBestQuadOnHull(hull)
  if (!fittedQuad) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  const quadArea = quadAreaShoelace(fittedQuad)
  // Rectangularity check: an A4 sheet fills most of its convex hull quad
  if (quadArea < 0.14 || areaRatio / quadArea < 0.58) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  // Slight 0.5% inward inset to trim dark desk fringe at paper border
  const midX = (fittedQuad[0].x + fittedQuad[1].x + fittedQuad[2].x + fittedQuad[3].x) / 4
  const midY = (fittedQuad[0].y + fittedQuad[1].y + fittedQuad[2].y + fittedQuad[3].y) / 4
  const trimmed: Quad = [
    { x: fittedQuad[0].x + (midX - fittedQuad[0].x) * 0.012, y: fittedQuad[0].y + (midY - fittedQuad[0].y) * 0.012 },
    { x: fittedQuad[1].x + (midX - fittedQuad[1].x) * 0.012, y: fittedQuad[1].y + (midY - fittedQuad[1].y) * 0.012 },
    { x: fittedQuad[2].x + (midX - fittedQuad[2].x) * 0.012, y: fittedQuad[2].y + (midY - fittedQuad[2].y) * 0.012 },
    { x: fittedQuad[3].x + (midX - fittedQuad[3].x) * 0.012, y: fittedQuad[3].y + (midY - fittedQuad[3].y) * 0.012 },
  ]

  return { quad: trimmed, detected: true }
}

export function detectDocumentQuadWithConfidence(
  img: HTMLImageElement
): QuadDetectionResult {
  // Primary sync: OpenCV.js WASM
  const cvQuad = detectA4QuadWithOpenCV(img)
  if (cvQuad) {
    return { quad: cvQuad, detected: true, engine: 'opencv' }
  }

  // Fallback: Built-in JS Sobel + Convex Hull detector
  const maxSide = 280
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(32, Math.round(img.naturalWidth * scale))
  const h = Math.max(32, Math.round(img.naturalHeight * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return { quad: DEFAULT_INSET_QUAD, detected: false, engine: 'fallback' }

  ctx.drawImage(img, 0, 0, w, h)
  const { data } = ctx.getImageData(0, 0, w, h)
  return { ...detectQuadFromImageData(data, w, h), engine: 'fallback' }
}

/**
 * Best-available async document 4-corner detector:
 * 1) AI DocAligner neural network (ONNX Runtime Web) — handles tilted shots, beige desks, shadows
 * 2) OpenCV.js WASM fallback
 * 3) Built-in JS fallback
 */
export async function detectDocumentQuadBestAsync(
  img: HTMLImageElement
): Promise<QuadDetectionResult> {
  const aiRes = await detectA4QuadWithAI(img)
  if (aiRes) {
    return { quad: aiRes.quad, detected: true, engine: 'ai' }
  }
  return detectDocumentQuadWithConfidence(img)
}

export function detectDocumentQuad(img: HTMLImageElement): Quad {
  return detectDocumentQuadWithConfidence(img).quad
}

/* -------------------------------------------------------------------------- */
/*  Perspective Warp (snaps cleanly to A4 proportions when close to A4)       */
/* -------------------------------------------------------------------------- */

function solveLinearSystem8(A: number[][], b: number[]): number[] | null {
  const n = 8
  const M = A.map((row, i) => [...row, b[i]])

  for (let col = 0; col < n; col++) {
    let pivotRow = col
    let maxAbs = Math.abs(M[col][col])
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col])
      if (val > maxAbs) {
        maxAbs = val
        pivotRow = r
      }
    }
    if (maxAbs < 1e-10) return null

    if (pivotRow !== col) {
      const tmp = M[col]
      M[col] = M[pivotRow]
      M[pivotRow] = tmp
    }

    const pivot = M[col][col]
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const factor = M[r][col]
      if (factor === 0) continue
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j]
      }
    }
  }

  return M.map((row) => row[n])
}

function computeHomography(dst: Point[], src: Point[]): number[] | null {
  const A: number[][] = []
  const b: number[] = []

  for (let i = 0; i < 4; i++) {
    const u = dst[i].x
    const v = dst[i].y
    const x = src[i].x
    const y = src[i].y

    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x])
    b.push(x)
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y])
    b.push(y)
  }

  const h = solveLinearSystem8(A, b)
  if (!h) return null
  return [...h, 1]
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function isAxisAlignedRect(quad: Quad): boolean {
  const eps = 0.004
  return (
    Math.abs(quad[0].x - quad[3].x) < eps &&
    Math.abs(quad[1].x - quad[2].x) < eps &&
    Math.abs(quad[0].y - quad[1].y) < eps &&
    Math.abs(quad[2].y - quad[3].y) < eps
  )
}

export function warpPerspective(
  img: HTMLImageElement,
  quad: Quad,
  maxOutputDim = 1500
): HTMLCanvasElement {
  const srcW = img.naturalWidth
  const srcH = img.naturalHeight

  if (isAxisAlignedRect(quad)) {
    const sx = Math.max(0, Math.round(quad[0].x * srcW))
    const sy = Math.max(0, Math.round(quad[0].y * srcH))
    const sw = Math.max(10, Math.round((quad[1].x - quad[0].x) * srcW))
    const sh = Math.max(10, Math.round((quad[3].y - quad[0].y) * srcH))

    const scale = Math.min(1, maxOutputDim / Math.max(sw, sh))
    const outW = Math.max(50, Math.round(sw * scale))
    const outH = Math.max(50, Math.round(sh * scale))

    const outCanvas = document.createElement('canvas')
    outCanvas.width = outW
    outCanvas.height = outH
    const outCtx = outCanvas.getContext('2d')
    if (!outCtx) throw new Error('Không thể khởi tạo Canvas đích')
    outCtx.imageSmoothingEnabled = true
    outCtx.imageSmoothingQuality = 'high'
    outCtx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH)
    return outCanvas
  }

  // Primary: OpenCV WASM warpPerspective (fast C++ homography)
  const cvWarped = warpPerspectiveWithOpenCV(img, quad, maxOutputDim)
  if (cvWarped) {
    return cvWarped
  }

  const srcPts: Point[] = quad.map((p) => ({
    x: p.x * srcW,
    y: p.y * srcH,
  }))

  const widthTop = dist(srcPts[0], srcPts[1])
  const widthBottom = dist(srcPts[3], srcPts[2])
  const heightLeft = dist(srcPts[0], srcPts[3])
  const heightRight = dist(srcPts[1], srcPts[2])

  let outW = Math.max(100, Math.round(Math.max(widthTop, widthBottom)))
  let outH = Math.max(100, Math.round(Math.max(heightLeft, heightRight)))

  // If proportions are close to A4 (within 18%), normalize to crisp A4 ratio (1 : 1.414)
  const A4_RATIO = 1.4142
  const aspect = outH >= outW ? outH / outW : outW / outH
  if (Math.abs(aspect - A4_RATIO) < 0.24) {
    if (outH >= outW) {
      outW = Math.round(outH / A4_RATIO)
    } else {
      outH = Math.round(outW / A4_RATIO)
    }
  }

  const scale = Math.min(1, maxOutputDim / Math.max(outW, outH))
  outW = Math.max(100, Math.round(outW * scale))
  outH = Math.max(100, Math.round(outH * scale))

  const srcCanvas = document.createElement('canvas')
  srcCanvas.width = srcW
  srcCanvas.height = srcH
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true })
  if (!srcCtx) throw new Error('Không thể khởi tạo Canvas nguồn')
  srcCtx.drawImage(img, 0, 0)
  const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data

  const dstPts: Point[] = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ]

  const H = computeHomography(dstPts, srcPts)

  const outCanvas = document.createElement('canvas')
  outCanvas.width = outW
  outCanvas.height = outH
  const outCtx = outCanvas.getContext('2d')
  if (!outCtx) throw new Error('Không thể khởi tạo Canvas đích')

  if (!H) {
    outCtx.drawImage(img, 0, 0, outW, outH)
    return outCanvas
  }

  const outImg = outCtx.createImageData(outW, outH)
  const outData = outImg.data

  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H
  const maxSrcX = srcW - 2
  const maxSrcY = srcH - 2

  for (let v = 0; v < outH; v++) {
    let dstIdx = v * outW * 4
    const h1v = h1 * v + h2
    const h4v = h4 * v + h5
    const h7v = h7 * v + h8

    for (let u = 0; u < outW; u++) {
      const denom = h6 * u + h7v
      const sx = (h0 * u + h1v) / denom
      const sy = (h3 * u + h4v) / denom

      if (sx >= 0 && sx <= maxSrcX && sy >= 0 && sy <= maxSrcY) {
        const x0 = sx | 0
        const y0 = sy | 0
        const fx = sx - x0
        const fy = sy - y0
        const fx1 = 1 - fx
        const fy1 = 1 - fy

        const w00 = fx1 * fy1
        const w10 = fx * fy1
        const w01 = fx1 * fy
        const w11 = fx * fy

        const idx00 = (y0 * srcW + x0) * 4
        const idx10 = idx00 + 4
        const idx01 = idx00 + srcW * 4
        const idx11 = idx01 + 4

        outData[dstIdx] =
          srcData[idx00] * w00 +
          srcData[idx10] * w10 +
          srcData[idx01] * w01 +
          srcData[idx11] * w11
        outData[dstIdx + 1] =
          srcData[idx00 + 1] * w00 +
          srcData[idx10 + 1] * w10 +
          srcData[idx01 + 1] * w01 +
          srcData[idx11 + 1] * w11
        outData[dstIdx + 2] =
          srcData[idx00 + 2] * w00 +
          srcData[idx10 + 2] * w10 +
          srcData[idx01 + 2] * w01 +
          srcData[idx11 + 2] * w11
        outData[dstIdx + 3] = 255
      } else {
        const cx = Math.max(0, Math.min(srcW - 1, Math.round(sx)))
        const cy = Math.max(0, Math.min(srcH - 1, Math.round(sy)))
        const idx = (cy * srcW + cx) * 4
        outData[dstIdx] = srcData[idx]
        outData[dstIdx + 1] = srcData[idx + 1]
        outData[dstIdx + 2] = srcData[idx + 2]
        outData[dstIdx + 3] = 255
      }
      dstIdx += 4
    }
  }

  outCtx.putImageData(outImg, 0, 0)
  return outCanvas
}

/* -------------------------------------------------------------------------- */
/*  Scanner-Grade Clear Document Enhancement (Local-Max Paper Illumination)   */
/* -------------------------------------------------------------------------- */

/**
 * Estimates the smooth illumination / paper-background surface via a fast
 * separable morphological dilation (local max) on a 1/4-resolution copy.
 * Unlike local-mean, local-max ignores dark text completely — producing pure
 * snow-white paper with zero gray halos around paragraphs!
 */
function estimatePaperBackground(
  sourceCanvas: HTMLCanvasElement,
  w: number,
  h: number
): Uint8ClampedArray {
  const sw = Math.max(32, Math.round(w / 4))
  const sh = Math.max(32, Math.round(h / 4))

  const small = document.createElement('canvas')
  small.width = sw
  small.height = sh
  const sCtx = small.getContext('2d', { willReadFrequently: true })!
  sCtx.drawImage(sourceCanvas, 0, 0, sw, sh)
  const srcImg = sCtx.getImageData(0, 0, sw, sh)
  const src = srcImg.data

  const radius = Math.max(5, Math.round(Math.min(sw, sh) * 0.04))

  // Horizontal max pass
  const tmp = new Uint8ClampedArray(src.length)
  for (let y = 0; y < sh; y++) {
    const row = y * sw * 4
    for (let x = 0; x < sw; x++) {
      const x1 = x > radius ? x - radius : 0
      const x2 = x + radius < sw ? x + radius : sw - 1
      let mr = 0
      let mg = 0
      let mb = 0
      for (let k = x1; k <= x2; k++) {
        const idx = row + k * 4
        if (src[idx] > mr) mr = src[idx]
        if (src[idx + 1] > mg) mg = src[idx + 1]
        if (src[idx + 2] > mb) mb = src[idx + 2]
      }
      const dst = row + x * 4
      tmp[dst] = mr
      tmp[dst + 1] = mg
      tmp[dst + 2] = mb
      tmp[dst + 3] = 255
    }
  }

  // Vertical max pass
  const dilated = new Uint8ClampedArray(src.length)
  for (let y = 0; y < sh; y++) {
    const y1 = y > radius ? y - radius : 0
    const y2 = y + radius < sh ? y + radius : sh - 1
    for (let x = 0; x < sw; x++) {
      let mr = 0
      let mg = 0
      let mb = 0
      for (let k = y1; k <= y2; k++) {
        const idx = (k * sw + x) * 4
        if (tmp[idx] > mr) mr = tmp[idx]
        if (tmp[idx + 1] > mg) mg = tmp[idx + 1]
        if (tmp[idx + 2] > mb) mb = tmp[idx + 2]
      }
      const dst = (y * sw + x) * 4
      dilated[dst] = mr
      dilated[dst + 1] = mg
      dilated[dst + 2] = mb
      dilated[dst + 3] = 255
    }
  }

  // 2-pass separable box blur (~Gaussian) on the 1/4-res dilated background
  // to completely eliminate square-tile artifacts ("ô đen đen") on white paper!
  const blurRadius = Math.max(8, Math.round(radius * 1.4))
  let cur = dilated
  let nxt = new Uint8ClampedArray(src.length)

  for (let pass = 0; pass < 2; pass++) {
    // Horizontal blur
    for (let y = 0; y < sh; y++) {
      const row = y * sw * 4
      let sr = 0
      let sg = 0
      let sb = 0
      const winStart = 0
      const winEnd = Math.min(sw - 1, blurRadius)
      let count = winEnd - winStart + 1
      for (let k = winStart; k <= winEnd; k++) {
        const idx = row + k * 4
        sr += cur[idx]
        sg += cur[idx + 1]
        sb += cur[idx + 2]
      }
      for (let x = 0; x < sw; x++) {
        const dst = row + x * 4
        nxt[dst] = (sr / count) | 0
        nxt[dst + 1] = (sg / count) | 0
        nxt[dst + 2] = (sb / count) | 0
        nxt[dst + 3] = 255

        const addX = x + blurRadius + 1
        if (addX < sw) {
          const idx = row + addX * 4
          sr += cur[idx]
          sg += cur[idx + 1]
          sb += cur[idx + 2]
          count++
        }
        const remX = x - blurRadius
        if (remX >= 0) {
          const idx = row + remX * 4
          sr -= cur[idx]
          sg -= cur[idx + 1]
          sb -= cur[idx + 2]
          count--
        }
      }
    }

    // Vertical blur
    const tmpSwap = cur
    cur = nxt
    nxt = tmpSwap

    for (let x = 0; x < sw; x++) {
      let sr = 0
      let sg = 0
      let sb = 0
      const winEnd = Math.min(sh - 1, blurRadius)
      let count = winEnd + 1
      for (let k = 0; k <= winEnd; k++) {
        const idx = (k * sw + x) * 4
        sr += cur[idx]
        sg += cur[idx + 1]
        sb += cur[idx + 2]
      }
      for (let y = 0; y < sh; y++) {
        const dst = (y * sw + x) * 4
        nxt[dst] = (sr / count) | 0
        nxt[dst + 1] = (sg / count) | 0
        nxt[dst + 2] = (sb / count) | 0
        nxt[dst + 3] = 255

        const addY = y + blurRadius + 1
        if (addY < sh) {
          const idx = (addY * sw + x) * 4
          sr += cur[idx]
          sg += cur[idx + 1]
          sb += cur[idx + 2]
          count++
        }
        const remY = y - blurRadius
        if (remY >= 0) {
          const idx = (remY * sw + x) * 4
          sr -= cur[idx]
          sg -= cur[idx + 1]
          sb -= cur[idx + 2]
          count--
        }
      }
    }

    const tmpSwap2 = cur
    cur = nxt
    nxt = tmpSwap2
  }

  sCtx.putImageData(new ImageData(cur, sw, sh), 0, 0)

  // Smooth bilinear upscale back to full resolution via Canvas 2D GPU
  const bgCanvas = document.createElement('canvas')
  bgCanvas.width = w
  bgCanvas.height = h
  const bgCtx = bgCanvas.getContext('2d', { willReadFrequently: true })!
  bgCtx.imageSmoothingEnabled = true
  bgCtx.imageSmoothingQuality = 'high'
  bgCtx.drawImage(small, 0, 0, w, h)
  return bgCtx.getImageData(0, 0, w, h).data
}

/** Fast luminance-guided 3x3 unsharp mask for razor-sharp scanned text */
function sharpenText(data: Uint8ClampedArray, w: number, h: number, strength = 0.55): void {
  const lum = new Uint8Array(w * h)
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    lum[i] = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8
  }

  for (let y = 1; y < h - 1; y++) {
    const row = y * w
    for (let x = 1; x < w - 1; x++) {
      const i = row + x
      const center = lum[i]
      // Skip pure white paper background for speed & zero noise
      if (center >= 248) continue

      const avg =
        (lum[i - 1] + lum[i + 1] + lum[i - w] + lum[i + w]) * 0.25
      const delta = (center - avg) * strength
      if (delta > -2 && delta < 2) continue

      const p = i * 4
      const r = data[p] + delta
      const g = data[p + 1] + delta
      const b = data[p + 2] + delta
      data[p] = r < 0 ? 0 : r > 255 ? 255 : r | 0
      data[p + 1] = g < 0 ? 0 : g > 255 ? 255 : g | 0
      data[p + 2] = b < 0 ? 0 : b > 255 ? 255 : b | 0
    }
  }
}

export function applyDocumentFilter(
  sourceCanvas: HTMLCanvasElement,
  filter: FilterType
): HTMLCanvasElement {
  const w = sourceCanvas.width
  const h = sourceCanvas.height
  const out = document.createElement('canvas')
  out.width = w
  out.height = h
  const ctx = out.getContext('2d', { willReadFrequently: true })
  if (!ctx) return sourceCanvas

  ctx.drawImage(sourceCanvas, 0, 0)
  if (filter === 'original') return out

  if (filter === 'magic') {
    const cvMagic = enhanceMagicColorWithOpenCV(sourceCanvas)
    if (cvMagic) return cvMagic
  }

  const imgData = ctx.getImageData(0, 0, w, h)
  const data = imgData.data
  const bg = estimatePaperBackground(sourceCanvas, w, h)
  const total = w * h

  if (filter === 'bw') {
    const cvBw = applyBwAdaptiveWithOpenCV(sourceCanvas)
    if (cvBw) return cvBw

    // Fallback: Crisp flatbed-scanner Black & White: snow-white paper, deep sharp black text
    for (let i = 0, p = 0; i < total; i++, p += 4) {
      const bgLum = Math.max(50, (77 * bg[p] + 150 * bg[p + 1] + 29 * bg[p + 2]) >> 8)
      const pxLum = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8
      const norm = (pxLum * 255) / bgLum

      let v: number
      if (norm >= 216) {
        v = 255
      } else if (norm <= 135) {
        v = 12
      } else {
        // Smooth high-contrast curve for anti-aliased crisp glyphs
        const t = (norm - 135) / 81
        v = (12 + t * t * 243) | 0
      }

      data[p] = v
      data[p + 1] = v
      data[p + 2] = v
    }
    sharpenText(data, w, h, 0.45)
    ctx.putImageData(imgData, 0, 0)
    return out
  }

  if (filter === 'grayscale') {
    for (let i = 0, p = 0; i < total; i++, p += 4) {
      const bgLum = Math.max(50, (77 * bg[p] + 150 * bg[p + 1] + 29 * bg[p + 2]) >> 8)
      const pxLum = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8
      let v = ((pxLum * 255) / bgLum - 128) * 1.38 + 142
      if (v > 236) v = 255
      else if (v < 0) v = 0
      const byte = v | 0
      data[p] = byte
      data[p + 1] = byte
      data[p + 2] = byte
    }
    sharpenText(data, w, h, 0.45)
    ctx.putImageData(imgData, 0, 0)
    return out
  }

  // 'magic': CamScanner Clear Scan — pure #FFFFFF paper + deep, crisp, high-contrast text!
  // Step 1: Divide by local-max paper background to flatten lighting & remove yellow cast
  for (let i = 0, p = 0; i < total; i++, p += 4) {
    const bgR = bg[p] > 50 ? bg[p] : 50
    const bgG = bg[p + 1] > 50 ? bg[p + 1] : 50
    const bgB = bg[p + 2] > 50 ? bg[p + 2] : 50

    const nr = (data[p] * 255) / bgR
    const ng = (data[p + 1] * 255) / bgG
    const nb = (data[p + 2] * 255) / bgB

    data[p] = nr > 255 ? 255 : nr | 0
    data[p + 1] = ng > 255 ? 255 : ng | 0
    data[p + 2] = nb > 255 ? 255 : nb | 0
  }

  // Step 2: Sharpen fine 8pt text strokes BEFORE ink darkening (restores blurred strokes!)
  sharpenText(data, w, h, 0.85)

  // Step 3: Strong document ink gamma LUT — snaps paper (>=232) to #FFFFFF and deepens small text to crisp black
  const inkLut = new Uint8Array(256)
  for (let v = 0; v < 256; v++) {
    if (v >= 232) {
      inkLut[v] = 255
    } else if (v <= 55) {
      inkLut[v] = 0
    } else {
      const t = (v - 55) / (232 - 55)
      inkLut[v] = Math.round(255 * Math.pow(t, 2.85))
    }
  }

  for (let i = 0, p = 0; i < total; i++, p += 4) {
    data[p] = inkLut[data[p]]
    data[p + 1] = inkLut[data[p + 1]]
    data[p + 2] = inkLut[data[p + 2]]
  }

  ctx.putImageData(imgData, 0, 0)
  return out
}

export function rotateCanvas(
  sourceCanvas: HTMLCanvasElement,
  degrees: RotationDegrees
): HTMLCanvasElement {
  if (degrees === 0) return sourceCanvas

  const swap = degrees === 90 || degrees === 270
  const out = document.createElement('canvas')
  out.width = swap ? sourceCanvas.height : sourceCanvas.width
  out.height = swap ? sourceCanvas.width : sourceCanvas.height

  const ctx = out.getContext('2d')
  if (!ctx) return sourceCanvas

  ctx.translate(out.width / 2, out.height / 2)
  ctx.rotate((degrees * Math.PI) / 180)
  ctx.drawImage(sourceCanvas, -sourceCanvas.width / 2, -sourceCanvas.height / 2)
  return out
}

export async function renderProcessedPage(
  originalUrl: string,
  quad: Quad,
  filter: FilterType,
  rotation: RotationDegrees,
  maxOutputDim = 1850
): Promise<string> {
  const img = await loadImage(originalUrl)
  const warped = warpPerspective(img, quad, maxOutputDim)
  const filtered = applyDocumentFilter(warped, filter)
  const deskewed = deskewCanvasWithOpenCV(filtered)
  const rotated = rotateCanvas(deskewed, rotation)
  return rotated.toDataURL('image/jpeg', 0.92)
}
