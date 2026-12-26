import { jsPDF } from 'jspdf'
import type { PageSizeOption, ScannedPage } from '../types'
import { loadImage } from './imageProcessor'

export function formatDefaultDocName(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const y = now.getFullYear()
  const m = pad(now.getMonth() + 1)
  const d = pad(now.getDate())
  const h = pad(now.getHours())
  const min = pad(now.getMinutes())
  return `CSScanner_${y}${m}${d}_${h}${min}`
}

export function sanitizePdfFilename(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, '_')
  const base = cleaned || formatDefaultDocName()
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`
}

export async function generatePdfBlob(
  pages: ScannedPage[],
  docName: string,
  pageSize: PageSizeOption = 'a4'
): Promise<{ blob: Blob; filename: string; sizeBytes: number }> {
  if (pages.length === 0) {
    throw new Error('Chưa có trang nào để xuất PDF')
  }

  const filename = sanitizePdfFilename(docName)
  let pdf: jsPDF | null = null

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i]
    const img = await loadImage(page.processedUrl)
    const imgW = img.naturalWidth
    const imgH = img.naturalHeight
    const isLandscape = imgW > imgH

    if (pageSize === 'a4') {
      const orientation = isLandscape ? 'landscape' : 'portrait'
      const pageW = isLandscape ? 297 : 210
      const pageH = isLandscape ? 210 : 297
      const margin = 6 // 6mm clean white margin

      if (!pdf) {
        pdf = new jsPDF({ orientation, unit: 'mm', format: 'a4', compress: true })
      } else {
        pdf.addPage('a4', orientation)
      }

      const maxW = pageW - margin * 2
      const maxH = pageH - margin * 2
      const ratio = Math.min(maxW / imgW, maxH / imgH)
      const drawW = imgW * ratio
      const drawH = imgH * ratio
      const x = (pageW - drawW) / 2
      const y = (pageH - drawH) / 2

      pdf.addImage(page.processedUrl, 'JPEG', x, y, drawW, drawH, undefined, 'FAST')
    } else {
      // Fit page exactly to image aspect ratio (scaled to ~210mm long/short edge)
      const pxToMm = 210 / Math.min(imgW, imgH)
      const pageW = Math.round(imgW * pxToMm * 10) / 10
      const pageH = Math.round(imgH * pxToMm * 10) / 10
      const orientation = isLandscape ? 'landscape' : 'portrait'

      if (!pdf) {
        pdf = new jsPDF({
          orientation,
          unit: 'mm',
          format: [pageW, pageH],
          compress: true,
        })
      } else {
        pdf.addPage([pageW, pageH], orientation)
      }

      pdf.addImage(page.processedUrl, 'JPEG', 0, 0, pageW, pageH, undefined, 'FAST')
    }
  }

  if (!pdf) {
    throw new Error('Không thể khởi tạo file PDF')
  }

  const blob = pdf.output('blob')
  return { blob, filename, sizeBytes: blob.size }
}

export function canShareFiles(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false
  }
  if (typeof navigator.canShare !== 'function') {
    return false
  }
  try {
    const testFile = new File(['test'], 'test.pdf', { type: 'application/pdf' })
    return navigator.canShare({ files: [testFile] })
  } catch {
    return false
  }
}

export type ShareResult = 'shared' | 'aborted' | 'unsupported'

export async function sharePdfFile(blob: Blob, filename: string): Promise<ShareResult> {
  if (!canShareFiles()) {
    return 'unsupported'
  }

  const file = new File([blob], filename, { type: 'application/pdf' })
  try {
    await navigator.share({
      files: [file],
      title: filename,
      text: 'Tài liệu được quét bằng CSScanner Web',
    })
    return 'shared'
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'aborted'
    }
    return 'unsupported'
  }
}

export function downloadPdfBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
