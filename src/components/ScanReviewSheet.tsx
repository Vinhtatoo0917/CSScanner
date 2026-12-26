import { useState } from 'react'
import { Camera, Check, Crop, RefreshCcw, RotateCw } from 'lucide-react'
import type { Quad, RotationDegrees } from '../types'
import { renderProcessedPage } from '../utils/imageProcessor'

interface ScanReviewSheetProps {
  originalUrl: string
  initialProcessedUrl: string
  quad: Quad
  pageNumber: number
  onRetake: () => void
  onEditCorners: (current: { quad: Quad; rotation: RotationDegrees }) => void
  onSaveAndContinue: (result: {
    processedUrl: string
    quad: Quad
    rotation: RotationDegrees
  }) => void
  onSaveAndFinish: (result: {
    processedUrl: string
    quad: Quad
    rotation: RotationDegrees
  }) => void
}

export function ScanReviewSheet({
  originalUrl,
  initialProcessedUrl,
  quad,
  pageNumber,
  onRetake,
  onEditCorners,
  onSaveAndContinue,
  onSaveAndFinish,
}: ScanReviewSheetProps) {
  const [rotation, setRotation] = useState<RotationDegrees>(0)
  const [processedUrl, setProcessedUrl] = useState<string>(initialProcessedUrl)
  const [busy, setBusy] = useState(false)

  const handleRotate = async () => {
    if (busy) return
    const next = ((rotation + 90) % 360) as RotationDegrees
    setRotation(next)
    setBusy(true)
    try {
      const rendered = await renderProcessedPage(
        originalUrl,
        quad,
        'magic',
        next,
        1600
      )
      setProcessedUrl(rendered)
    } finally {
      setBusy(false)
    }
  }

  const payload = { processedUrl, quad, rotation }

  return (
    <div className="review-screen" role="dialog" aria-modal="true">
      <header className="editor-topbar">
        <button
          type="button"
          className="tool-chip"
          onClick={onRetake}
          disabled={busy}
        >
          <RefreshCcw size={15} />
          <span>Chụp lại</span>
        </button>

        <div className="review-badge">Trang {pageNumber} • Magic</div>

        <div className="review-top-right">
          <button
            type="button"
            className="icon-btn dark"
            onClick={handleRotate}
            disabled={busy}
            aria-label="Xoay 90 độ"
            title="Xoay 90 độ"
          >
            <RotateCw size={18} />
          </button>
          <button
            type="button"
            className="tool-chip"
            onClick={() => onEditCorners({ quad, rotation })}
            disabled={busy}
          >
            <Crop size={15} />
            <span>Góc</span>
          </button>
        </div>
      </header>

      <div className="review-stage">
        {busy && (
          <div className="processing-pill">
            <span className="spinner" />
            Đang xử lý...
          </div>
        )}
        <img
          src={processedUrl}
          alt={`Xem nhanh trang ${pageNumber}`}
          className="review-preview-img"
        />
      </div>

      <footer className="review-footer">
        <div className="review-cta-row">
          <button
            type="button"
            className="btn secondary review-btn-continue"
            onClick={() => onSaveAndContinue(payload)}
            disabled={busy}
          >
            <Camera size={18} />
            <span>Quét tiếp</span>
          </button>
          <button
            type="button"
            className="btn primary review-btn-done"
            onClick={() => onSaveAndFinish(payload)}
            disabled={busy}
          >
            <Check size={19} />
            <span>Xong • Xuất PDF</span>
          </button>
        </div>
      </footer>
    </div>
  )
}
