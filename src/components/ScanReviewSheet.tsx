import { useState } from 'react'
import {
  Camera,
  Check,
  Crop,
  RefreshCcw,
  RotateCw,
  Sparkles,
} from 'lucide-react'
import type { FilterType, Quad, RotationDegrees } from '../types'
import { renderProcessedPage } from '../utils/imageProcessor'

interface ScanReviewSheetProps {
  originalUrl: string
  initialProcessedUrl: string
  quad: Quad
  initialFilter: FilterType
  pageNumber: number
  onRetake: () => void
  onEditCorners: (current: {
    quad: Quad
    filter: FilterType
    rotation: RotationDegrees
  }) => void
  onSaveAndContinue: (result: {
    processedUrl: string
    quad: Quad
    filter: FilterType
    rotation: RotationDegrees
  }) => void
  onSaveAndFinish: (result: {
    processedUrl: string
    quad: Quad
    filter: FilterType
    rotation: RotationDegrees
  }) => void
}

const FILTERS: { id: FilterType; label: string }[] = [
  { id: 'magic', label: 'Magic' },
  { id: 'bw', label: 'Đen trắng' },
  { id: 'grayscale', label: 'Xám' },
  { id: 'original', label: 'Gốc' },
]

export function ScanReviewSheet({
  originalUrl,
  initialProcessedUrl,
  quad,
  initialFilter,
  pageNumber,
  onRetake,
  onEditCorners,
  onSaveAndContinue,
  onSaveAndFinish,
}: ScanReviewSheetProps) {
  const [filter, setFilter] = useState<FilterType>(initialFilter)
  const [rotation, setRotation] = useState<RotationDegrees>(0)
  const [processedUrl, setProcessedUrl] = useState<string>(initialProcessedUrl)
  const [busy, setBusy] = useState(false)

  const reprocess = async (nextFilter: FilterType, nextRotation: RotationDegrees) => {
    setBusy(true)
    try {
      const rendered = await renderProcessedPage(
        originalUrl,
        quad,
        nextFilter,
        nextRotation,
        1600
      )
      setProcessedUrl(rendered)
    } finally {
      setBusy(false)
    }
  }

  const handleSelectFilter = (next: FilterType) => {
    if (next === filter || busy) return
    setFilter(next)
    void reprocess(next, rotation)
  }

  const handleRotate = () => {
    if (busy) return
    const next = ((rotation + 90) % 360) as RotationDegrees
    setRotation(next)
    void reprocess(filter, next)
  }

  const payload = { processedUrl, quad, filter, rotation }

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

        <div className="review-badge">Trang {pageNumber}</div>

        <button
          type="button"
          className="tool-chip"
          onClick={() => onEditCorners({ quad, filter, rotation })}
          disabled={busy}
        >
          <Crop size={15} />
          <span>Chỉnh góc</span>
        </button>
      </header>

      <div className="review-stage">
        {busy && (
          <div className="processing-pill">
            <span className="spinner" />
            Đang áp dụng...
          </div>
        )}
        <img
          src={processedUrl}
          alt={`Xem nhanh trang ${pageNumber}`}
          className="review-preview-img"
        />
      </div>

      <footer className="review-footer">
        <div className="review-quick-row">
          <div className="filter-strip" role="radiogroup" aria-label="Chọn nhanh bộ lọc">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`filter-pill ${filter === f.id ? 'active' : ''}`}
                onClick={() => handleSelectFilter(f.id)}
                disabled={busy}
              >
                <Sparkles size={13} />
                <span>{f.label}</span>
              </button>
            ))}
          </div>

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
        </div>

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
