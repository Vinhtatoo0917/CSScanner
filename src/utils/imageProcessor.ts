import type { FilterType, Point, Quad, RotationDegrees } from '../types'

export const FULL_QUAD: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]

export const DEFAULT_INSET_QUAD: Quad = [
  { x: 0.08, y: 0.1 },
  { x: 0.92, y: 0.1 },
  { x: 0.92, y: 0.9 },
  { x: 0.08, y: 0.9 },
]

export interface QuadDetectionResult {
  quad: Quad
  detected: boolean
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = (err) => reject(err)
    img.src = src
  })
}

/**
 * Normalizes large camera photos to a safe maximum dimension so canvas
 * processing stays fast and memory-safe on mobile browsers.
 */
export async function normalizeSourceImage(
  fileOrDataUrl: File | Blob | string,
  maxDimension = 1800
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

/**
 * Core lightweight document boundary detector operating on an ImageData buffer.
 * Detects a bright rectangular document region against a contrasting background
 * and returns normalized 0..1 corner coordinates.
 */
function detectQuadFromImageData(
  data: Uint8ClampedArray,
  w: number,
  h: number
): QuadDetectionResult {
  const gray = new Uint8Array(w * h)
  const hist = new Uint32Array(256)
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const lum = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2])
    gray[i] = lum
    hist[lum]++
  }

  // Otsu threshold
  const total = w * h
  let sum = 0
  for (let t = 0; t < 256; t++) sum += t * hist[t]
  let sumB = 0
  let wB = 0
  let maxVar = 0
  let threshold = 140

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
      threshold = t
    }
  }

  // Require meaningful contrast separation between document & background
  if (maxVar < 260) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  // Check if border pixels are mostly darker than document
  let borderBright = 0
  let borderCount = 0
  for (let x = 0; x < w; x++) {
    if (gray[x] > threshold) borderBright++
    if (gray[(h - 1) * w + x] > threshold) borderBright++
    borderCount += 2
  }
  for (let y = 0; y < h; y++) {
    if (gray[y * w] > threshold) borderBright++
    if (gray[y * w + (w - 1)] > threshold) borderBright++
    borderCount += 2
  }

  if (borderBright / borderCount > 0.68) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  let tl: Point | null = null
  let tr: Point | null = null
  let br: Point | null = null
  let bl: Point | null = null

  let minSum = Infinity
  let maxDiff = -Infinity
  let maxSum = -Infinity
  let minDiff = Infinity
  let brightPixels = 0

  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      if (gray[y * w + x] <= threshold) continue
      let neighbors = 0
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * w
        for (let dx = -1; dx <= 1; dx++) {
          if (gray[row + x + dx] > threshold) neighbors++
        }
      }
      if (neighbors < 6) continue

      brightPixels++
      const s = x + y
      const d = x - y
      if (s < minSum) {
        minSum = s
        tl = { x: x / w, y: y / h }
      }
      if (d > maxDiff) {
        maxDiff = d
        tr = { x: x / w, y: y / h }
      }
      if (s > maxSum) {
        maxSum = s
        br = { x: x / w, y: y / h }
      }
      if (d < minDiff) {
        minDiff = d
        bl = { x: x / w, y: y / h }
      }
    }
  }

  const areaRatio = brightPixels / total
  if (!tl || !tr || !br || !bl || areaRatio < 0.1 || areaRatio > 0.94) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  const pts: Quad = [tl, tr, br, bl]
  const quadArea =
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

  if (quadArea < 0.1) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  // Ensure corners are convex & non-degenerate (top above bottom, left before right)
  if (
    tl.x >= tr.x - 0.08 ||
    bl.x >= br.x - 0.08 ||
    tl.y >= bl.y - 0.08 ||
    tr.y >= br.y - 0.08
  ) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  return { quad: pts, detected: true }
}

/**
 * Fast live detection from an HTMLVideoElement or HTMLImageElement.
 * Pass a reusable scratchCanvas in camera loops to avoid GC churn.
 */
export function detectDocumentQuadLive(
  source: HTMLVideoElement | HTMLImageElement,
  scratchCanvas?: HTMLCanvasElement,
  roi?: { sx: number; sy: number; sw: number; sh: number }
): QuadDetectionResult {
  const srcW =
    source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth
  const srcH =
    source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight

  if (srcW < 16 || srcH < 16) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  const sx = roi ? roi.sx : 0
  const sy = roi ? roi.sy : 0
  const sw = roi ? roi.sw : srcW
  const sh = roi ? roi.sh : srcH

  const maxSide = 180
  const scale = Math.min(1, maxSide / Math.max(sw, sh))
  const w = Math.max(24, Math.round(sw * scale))
  const h = Math.max(24, Math.round(sh * scale))

  const canvas = scratchCanvas ?? document.createElement('canvas')
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h

  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return { quad: DEFAULT_INSET_QUAD, detected: false }

  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h)
  const { data } = ctx.getImageData(0, 0, w, h)
  return detectQuadFromImageData(data, w, h)
}

export function detectDocumentQuad(img: HTMLImageElement): Quad {
  return detectDocumentQuadLive(img).quad
}

/**
 * Solves an 8x8 linear system Ax = b via Gaussian elimination with partial pivoting.
 */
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

/**
 * Computes projective homography H mapping destination rectangle (u, v) -> source quad (x, y).
 */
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

/**
 * Performs 4-corner perspective correction (homography warp with bilinear interpolation).
 */
export function warpPerspective(
  img: HTMLImageElement,
  quad: Quad,
  maxOutputDim = 1650
): HTMLCanvasElement {
  const srcW = img.naturalWidth
  const srcH = img.naturalHeight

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

/**
 * Computes an integral image (summed-area table) over a single-channel luminance array
 * for O(1) local window averages.
 */
function buildIntegralImage(lum: Uint8Array, w: number, h: number): Float64Array {
  const stride = w + 1
  const integral = new Float64Array(stride * (h + 1))

  for (let y = 1; y <= h; y++) {
    let rowSum = 0
    const lumOffset = (y - 1) * w
    const curRow = y * stride
    const prevRow = (y - 1) * stride
    for (let x = 1; x <= w; x++) {
      rowSum += lum[lumOffset + (x - 1)]
      integral[curRow + x] = integral[prevRow + x] + rowSum
    }
  }
  return integral
}

function queryWindowMean(
  integral: Float64Array,
  w: number,
  h: number,
  x: number,
  y: number,
  radius: number
): number {
  const stride = w + 1
  const x1 = Math.max(0, x - radius)
  const y1 = Math.max(0, y - radius)
  const x2 = Math.min(w - 1, x + radius)
  const y2 = Math.min(h - 1, y + radius)

  const count = (x2 - x1 + 1) * (y2 - y1 + 1)
  const sum =
    integral[(y2 + 1) * stride + (x2 + 1)] -
    integral[y1 * stride + (x2 + 1)] -
    integral[(y2 + 1) * stride + x1] +
    integral[y1 * stride + x1]

  return sum / count
}

/**
 * Fast 3x3 sharpening pass (unsharp-mask style) to make scanned document text crisp.
 */
function sharpenImageData(data: Uint8ClampedArray, w: number, h: number, amount = 0.45): void {
  const copy = new Uint8ClampedArray(data)
  const rowStride = w * 4

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * rowStride + x * 4
      for (let c = 0; c < 3; c++) {
        const center = copy[idx + c]
        const neighbors =
          (copy[idx - 4 + c] +
            copy[idx + 4 + c] +
            copy[idx - rowStride + c] +
            copy[idx + rowStride + c]) *
          0.25
        const sharpened = center + (center - neighbors) * amount
        data[idx + c] = sharpened < 0 ? 0 : sharpened > 255 ? 255 : Math.round(sharpened)
      }
    }
  }
}

/**
 * Applies CamScanner-style document enhancement filters to a warped canvas.
 */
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

  const imgData = ctx.getImageData(0, 0, w, h)
  const data = imgData.data
  const total = w * h

  if (filter === 'grayscale') {
    const lum = new Uint8Array(total)
    const hist = new Uint32Array(256)
    for (let i = 0, p = 0; i < total; i++, p += 4) {
      const v = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2])
      lum[i] = v
      hist[v]++
    }

    let acc = 0
    let low = 0
    let high = 255
    for (let i = 0; i < 256; i++) {
      acc += hist[i]
      if (acc >= total * 0.02 && low === 0) low = i
      if (acc >= total * 0.92) {
        high = i
        break
      }
    }
    const range = Math.max(20, high - low)

    for (let i = 0, p = 0; i < total; i++, p += 4) {
      const stretched = Math.max(0, Math.min(255, Math.round(((lum[i] - low) / range) * 255)))
      data[p] = stretched
      data[p + 1] = stretched
      data[p + 2] = stretched
    }
    sharpenImageData(data, w, h, 0.35)
    ctx.putImageData(imgData, 0, 0)
    return out
  }

  const lum = new Uint8Array(total)
  for (let i = 0, p = 0; i < total; i++, p += 4) {
    lum[i] = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2])
  }
  const integral = buildIntegralImage(lum, w, h)
  const radius = Math.max(12, Math.round(Math.min(w, h) * 0.035))

  if (filter === 'bw') {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        const p = i * 4
        const localMean = queryWindowMean(integral, w, h, x, y, radius)
        const v = lum[i]
        const thresh = localMean * 0.87

        let outVal: number
        if (v < thresh - 10) {
          outVal = 15
        } else if (v > thresh + 6) {
          outVal = 255
        } else {
          const t = (v - (thresh - 10)) / 16
          outVal = Math.round(15 + t * 240)
        }

        data[p] = outVal
        data[p + 1] = outVal
        data[p + 2] = outVal
      }
    }
    ctx.putImageData(imgData, 0, 0)
    return out
  }

  // 'magic': CamScanner Magic Color — removes shadows, whitens paper, sharpens text!
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const p = i * 4
      const localBg = Math.max(60, queryWindowMean(integral, w, h, x, y, radius * 1.4))

      const gain = 248 / localBg
      let r = data[p] * gain
      let g = data[p + 1] * gain
      let b = data[p + 2] * gain

      r = (r - 128) * 1.28 + 136
      g = (g - 128) * 1.28 + 136
      b = (b - 128) * 1.28 + 136

      if (r > 230 && g > 230 && b > 230) {
        r = 255
        g = 255
        b = 255
      }

      data[p] = Math.max(0, Math.min(255, Math.round(r)))
      data[p + 1] = Math.max(0, Math.min(255, Math.round(g)))
      data[p + 2] = Math.max(0, Math.min(255, Math.round(b)))
    }
  }

  sharpenImageData(data, w, h, 0.5)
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
  maxOutputDim = 1600
): Promise<string> {
  const img = await loadImage(originalUrl)
  const warped = warpPerspective(img, quad, maxOutputDim)
  const filtered = applyDocumentFilter(warped, filter)
  const rotated = rotateCanvas(filtered, rotation)
  return rotated.toDataURL('image/jpeg', 0.88)
}
