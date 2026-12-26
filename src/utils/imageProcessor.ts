import type { FilterType, Point, Quad, RotationDegrees } from '../types'

export const FULL_QUAD: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]

export const DEFAULT_INSET_QUAD: Quad = [
  { x: 0.07, y: 0.1 },
  { x: 0.93, y: 0.1 },
  { x: 0.93, y: 0.9 },
  { x: 0.07, y: 0.9 },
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
 * Normalizes large photos to a fast, crisp maximum dimension (~1400px).
 */
export async function normalizeSourceImage(
  fileOrDataUrl: File | Blob | string,
  maxDimension = 1400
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

    return canvas.toDataURL('image/jpeg', 0.9)
  } finally {
    if (shouldRevoke) {
      URL.revokeObjectURL(url)
    }
  }
}

/**
 * Detects a single connected bright paper sheet centered in the frame against
 * a darker contrasting surface. Ignores disconnected lights/glare and falls
 * back cleanly to DEFAULT_INSET_QUAD when confidence is low.
 */
function detectQuadFromImageData(
  data: Uint8ClampedArray,
  w: number,
  h: number
): QuadDetectionResult {
  const total = w * h
  const gray = new Uint8Array(total)
  const hist = new Uint32Array(256)

  for (let i = 0, p = 0; i < total; i++, p += 4) {
    const lum = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8
    gray[i] = lum
    hist[lum]++
  }

  // Otsu threshold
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

  // Need clear contrast separation between paper and desk/background
  if (maxVar < 420) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  // Build binary mask of bright pixels
  const mask = new Uint8Array(total)
  for (let i = 0; i < total; i++) {
    mask[i] = gray[i] > threshold ? 1 : 0
  }

  // Find a seed near the center of the frame
  const cx = w >> 1
  const cy = h >> 1
  let seed = -1
  for (let r = 0; r <= Math.min(w, h) * 0.15 && seed === -1; r += 2) {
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

  // Flood-fill (BFS) ONLY the connected document sheet containing the center seed
  const visited = new Uint8Array(total)
  const queue = new Int32Array(total)
  let qHead = 0
  let qTail = 0

  visited[seed] = 1
  queue[qTail++] = seed

  let minSum = Infinity
  let maxDiff = -Infinity
  let maxSum = -Infinity
  let minDiff = Infinity
  let tl: Point = { x: 0, y: 0 }
  let tr: Point = { x: 1, y: 0 }
  let br: Point = { x: 1, y: 1 }
  let bl: Point = { x: 0, y: 1 }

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

    // 4-neighbor expansion
    if (x > 0) {
      const n = idx - 1
      if (mask[n] && !visited[n]) {
        visited[n] = 1
        queue[qTail++] = n
      }
    }
    if (x < w - 1) {
      const n = idx + 1
      if (mask[n] && !visited[n]) {
        visited[n] = 1
        queue[qTail++] = n
      }
    }
    if (y > 0) {
      const n = idx - w
      if (mask[n] && !visited[n]) {
        visited[n] = 1
        queue[qTail++] = n
      }
    }
    if (y < h - 1) {
      const n = idx + w
      if (mask[n] && !visited[n]) {
        visited[n] = 1
        queue[qTail++] = n
      }
    }
  }

  const areaRatio = blobPixels / total
  const perimeter = 2 * (w + h)
  // Reject if blob bleeds into screen borders (bright background) or is too small/huge
  if (areaRatio < 0.14 || areaRatio > 0.9 || borderTouches > perimeter * 0.28) {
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

  // Check rectangularity: blob should fill most of its bounding quad (at least 65%)
  if (quadArea < 0.14 || areaRatio / quadArea < 0.62) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  // Ensure non-degenerate corner ordering
  if (
    tl.x >= tr.x - 0.15 ||
    bl.x >= br.x - 0.15 ||
    tl.y >= bl.y - 0.15 ||
    tr.y >= br.y - 0.15
  ) {
    return { quad: DEFAULT_INSET_QUAD, detected: false }
  }

  return { quad: pts, detected: true }
}

/**
 * Fast live detection from an HTMLVideoElement or HTMLImageElement.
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

  const maxSide = 150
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

/**
 * Performs 4-corner perspective correction.
 * Uses hardware-accelerated drawImage fast-path when the quad is rectangular.
 */
export function warpPerspective(
  img: HTMLImageElement,
  quad: Quad,
  maxOutputDim = 1350
): HTMLCanvasElement {
  const srcW = img.naturalWidth
  const srcH = img.naturalHeight

  // Ultra-fast GPU path (<2ms) for axis-aligned rectangular crops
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
  const r = Math.max(1, radius | 0)
  const stride = w + 1
  const x1 = x > r ? x - r : 0
  const y1 = y > r ? y - r : 0
  const x2 = x + r < w ? x + r : w - 1
  const y2 = y + r < h ? y + r : h - 1

  const count = (x2 - x1 + 1) * (y2 - y1 + 1)
  const sum =
    integral[(y2 + 1) * stride + (x2 + 1)] -
    integral[y1 * stride + (x2 + 1)] -
    integral[(y2 + 1) * stride + x1] +
    integral[y1 * stride + x1]

  return sum / count
}

/**
 * Applies fast CamScanner-style document enhancement filters.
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
      const v = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8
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
    const invRange = 255 / Math.max(20, high - low)

    for (let i = 0, p = 0; i < total; i++, p += 4) {
      let s = ((lum[i] - low) * invRange) | 0
      if (s < 0) s = 0
      else if (s > 255) s = 255
      data[p] = s
      data[p + 1] = s
      data[p + 2] = s
    }
    ctx.putImageData(imgData, 0, 0)
    return out
  }

  const lum = new Uint8Array(total)
  for (let i = 0, p = 0; i < total; i++, p += 4) {
    lum[i] = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8
  }
  const integral = buildIntegralImage(lum, w, h)
  const radius = Math.max(12, Math.round(Math.min(w, h) * 0.035))

  if (filter === 'bw') {
    for (let y = 0; y < h; y++) {
      const rowOff = y * w
      for (let x = 0; x < w; x++) {
        const i = rowOff + x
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
          outVal = (15 + ((v - (thresh - 10)) / 16) * 240) | 0
        }

        data[p] = outVal
        data[p + 1] = outVal
        data[p + 2] = outVal
      }
    }
    ctx.putImageData(imgData, 0, 0)
    return out
  }

  // 'magic': Fast single-pass shadow removal + paper whitening + crisp text contrast
  const bgRadius = Math.round(radius * 1.4)
  for (let y = 0; y < h; y++) {
    const rowOff = y * w
    for (let x = 0; x < w; x++) {
      const p = (rowOff + x) * 4
      const localMean = queryWindowMean(integral, w, h, x, y, bgRadius)
      const localBg = localMean > 60 ? localMean : 60
      const gain = 248 / localBg

      let r = (data[p] * gain - 128) * 1.32 + 138
      let g = (data[p + 1] * gain - 128) * 1.32 + 138
      let b = (data[p + 2] * gain - 128) * 1.32 + 138

      if (r > 232 && g > 232 && b > 232) {
        r = 255
        g = 255
        b = 255
      }

      data[p] = r < 0 ? 0 : r > 255 ? 255 : r | 0
      data[p + 1] = g < 0 ? 0 : g > 255 ? 255 : g | 0
      data[p + 2] = b < 0 ? 0 : b > 255 ? 255 : b | 0
    }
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
  maxOutputDim = 1350
): Promise<string> {
  const img = await loadImage(originalUrl)
  const warped = warpPerspective(img, quad, maxOutputDim)
  const filtered = applyDocumentFilter(warped, filter)
  const rotated = rotateCanvas(filtered, rotation)
  return rotated.toDataURL('image/jpeg', 0.88)
}
