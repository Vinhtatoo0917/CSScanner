import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  Crop,
  Maximize2,
  RotateCw,
  Sparkles,
  Wand2,
} from 'lucide-react'
import type { FilterType, Quad, RotationDegrees } from '../types'
import {
  FULL_QUAD,
  detectDocumentQuadBestAsync,
  loadImage,
  renderProcessedPage,
} from '../utils/imageProcessor'

interface CropEditorProps {
  originalUrl: string
  initialQuad?: Quad
  initialFilter?: FilterType
  initialRotation?: RotationDegrees
  isEditingExisting?: boolean
  onCancel: () => void
  onConfirm: (result: {
    processedUrl: string
    quad: Quad
    filter: FilterType
    rotation: RotationDegrees
  }) => void
}

const FILTERS: { id: FilterType; label: string; desc: string }[] = [
  { id: 'magic', label: 'Magic Color', desc: 'Sáng giấy, giữ màu chữ' },
  { id: 'bw', label: 'Đen trắng', desc: 'Sắc nét như máy in' },
  { id: 'grayscale', label: 'Thang xám', desc: 'Xám tương phản cao' },
  { id: 'original', label: 'Ảnh gốc', desc: 'Không lọc màu' },
]

function clamp01(v: number): number {
  return Math.max(0.005, Math.min(0.995, v))
}

export function CropEditor({
  originalUrl,
  initialQuad,
  initialFilter = 'magic',
  initialRotation = 0,
  isEditingExisting = false,
  onCancel,
  onConfirm,
}: CropEditorProps) {
  const [step, setStep] = useState<'crop' | 'enhance'>('crop')
  const [quad, setQuad] = useState<Quad>(
    initialQuad ?? [
      { x: 0.08, y: 0.08 },
      { x: 0.92, y: 0.08 },
      { x: 0.92, y: 0.92 },
      { x: 0.08, y: 0.92 },
    ]
  )
  const [filter, setFilter] = useState<FilterType>(initialFilter)
  const [rotation, setRotation] = useState<RotationDegrees>(initialRotation)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [processing, setProcessing] = useState(false)
  const [activeCorner, setActiveCorner] = useState<number | null>(null)
  const [imgDimensions, setImgDimensions] = useState<{ w: number; h: number } | null>(null)

  const imgBoxRef = useRef<HTMLDivElement | null>(null)
  const imgElRef = useRef<HTMLImageElement | null>(null)
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null)

  // Auto-detect quad on new scans
  useEffect(() => {
    let cancelled = false
    loadImage(originalUrl).then(async (img) => {
      if (cancelled) return
      setImgDimensions({ w: img.naturalWidth, h: img.naturalHeight })
      if (!initialQuad) {
        const { quad: detected } = await detectDocumentQuadBestAsync(img)
        if (!cancelled) setQuad(detected)
      }
    })
    return () => {
      cancelled = true
    }
  }, [originalUrl, initialQuad])

  // Render warped + filtered preview when in 'enhance' step
  useEffect(() => {
    if (step !== 'enhance') return
    let cancelled = false
    setProcessing(true)

    const timer = window.setTimeout(async () => {
      try {
        const rendered = await renderProcessedPage(
          originalUrl,
          quad,
          filter,
          rotation,
          1550
        )
        if (!cancelled) {
          setPreviewUrl(rendered)
        }
      } finally {
        if (!cancelled) {
          setProcessing(false)
        }
      }
    }, 30)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [step, originalUrl, quad, filter, rotation])

  // Draw magnifier loupe while dragging a corner
  useEffect(() => {
    if (activeCorner === null) return
    const loupe = loupeCanvasRef.current
    const img = imgElRef.current
    if (!loupe || !img || !img.complete || img.naturalWidth === 0) return

    const ctx = loupe.getContext('2d')
    if (!ctx) return

    const pt = quad[activeCorner]
    const cx = pt.x * img.naturalWidth
    const cy = pt.y * img.naturalHeight
    const sampleSize = Math.min(img.naturalWidth, img.naturalHeight) * 0.16

    ctx.clearRect(0, 0, loupe.width, loupe.height)
    ctx.fillStyle = '#0f172a'
    ctx.fillRect(0, 0, loupe.width, loupe.height)

    ctx.drawImage(
      img,
      cx - sampleSize / 2,
      cy - sampleSize / 2,
      sampleSize,
      sampleSize,
      0,
      0,
      loupe.width,
      loupe.height
    )

    // Crosshair
    ctx.strokeStyle = '#10b981'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(loupe.width / 2, 0)
    ctx.lineTo(loupe.width / 2, loupe.height)
    ctx.moveTo(0, loupe.height / 2)
    ctx.lineTo(loupe.width, loupe.height / 2)
    ctx.stroke()

    ctx.fillStyle = '#10b981'
    ctx.beginPath()
    ctx.arc(loupe.width / 2, loupe.height / 2, 4, 0, Math.PI * 2)
    ctx.fill()
  }, [activeCorner, quad])

  const updatePointFromPointer = useCallback(
    (clientX: number, clientY: number, index: number) => {
      const box = imgBoxRef.current
      if (!box) return
      const rect = box.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return

      const nx = clamp01((clientX - rect.left) / rect.width)
      const ny = clamp01((clientY - rect.top) / rect.height)

      setQuad((prev) => {
        const next: Quad = [
          { ...prev[0] },
          { ...prev[1] },
          { ...prev[2] },
          { ...prev[3] },
        ]
        next[index] = { x: nx, y: ny }
        return next
      })
    },
    []
  )

  const handlePointerDown = (index: number) => (e: React.PointerEvent) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    setActiveCorner(index)
    updatePointFromPointer(e.clientX, e.clientY, index)
  }

  const handlePointerMove = (index: number) => (e: React.PointerEvent) => {
    if (activeCorner !== index) return
    e.preventDefault()
    updatePointFromPointer(e.clientX, e.clientY, index)
  }

  const handlePointerUp = () => {
    setActiveCorner(null)
  }

  const handleAutoDetect = async () => {
    const img = await loadImage(originalUrl)
    const { quad: detected } = await detectDocumentQuadBestAsync(img)
    setQuad(detected)
  }

  const handleSave = async () => {
    setProcessing(true)
    try {
      const finalUrl =
        previewUrl ??
        (await renderProcessedPage(originalUrl, quad, filter, rotation, 1600))
      onConfirm({
        processedUrl: finalUrl,
        quad,
        filter,
        rotation,
      })
    } finally {
      setProcessing(false)
    }
  }

  const polygonPoints = quad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')

  return (
    <div className="editor-screen">
      <header className="editor-topbar">
        <button
          type="button"
          className="icon-btn dark"
          onClick={() => {
            if (step === 'enhance') {
              setStep('crop')
            } else {
              onCancel()
            }
          }}
          aria-label="Quay lại"
        >
          <ArrowLeft size={20} />
        </button>

        <div className="editor-title">
          <h2>{step === 'crop' ? 'Căn chỉnh 4 góc tài liệu' : 'Làm nét & Bộ lọc'}</h2>
          <span>
            {step === 'crop'
              ? 'Kéo 4 chấm tròn vào 4 góc trang giấy'
              : isEditingExisting
                ? 'Chọn bộ lọc phù hợp rồi lưu lại'
                : 'Kiểm tra kết quả trước khi thêm trang'}
          </span>
        </div>

        {step === 'crop' ? (
          <button
            type="button"
            className="btn primary sm"
            onClick={() => setStep('enhance')}
          >
            Tiếp tục
          </button>
        ) : (
          <button
            type="button"
            className="btn primary sm"
            onClick={handleSave}
            disabled={processing}
          >
            <Check size={16} />
            Lưu trang
          </button>
        )}
      </header>

      <div className="editor-stage">
        {step === 'crop' ? (
          <div className="crop-stage-inner">
            <div
              ref={imgBoxRef}
              className="crop-image-box"
              style={
                imgDimensions
                  ? { aspectRatio: `${imgDimensions.w} / ${imgDimensions.h}` }
                  : undefined
              }
            >
              <img
                ref={imgElRef}
                src={originalUrl}
                alt="Ảnh gốc cần căn chỉnh"
                className="crop-source-img"
                draggable={false}
              />

              <svg
                className="crop-overlay-svg"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                <defs>
                  <mask id="quad-cutout-mask">
                    <rect x="0" y="0" width="100" height="100" fill="white" />
                    <polygon points={polygonPoints} fill="black" />
                  </mask>
                </defs>
                <rect
                  x="0"
                  y="0"
                  width="100"
                  height="100"
                  fill="rgba(15, 23, 42, 0.52)"
                  mask="url(#quad-cutout-mask)"
                />
                <polygon
                  points={polygonPoints}
                  fill="rgba(16, 185, 129, 0.06)"
                  stroke="#10b981"
                  strokeWidth="0.65"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>

              {quad.map((pt, idx) => (
                <button
                  key={idx}
                  type="button"
                  className={`crop-handle ${activeCorner === idx ? 'dragging' : ''}`}
                  style={{
                    left: `${pt.x * 100}%`,
                    top: `${pt.y * 100}%`,
                  }}
                  onPointerDown={handlePointerDown(idx)}
                  onPointerMove={handlePointerMove(idx)}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  aria-label={`Góc ${idx + 1}`}
                >
                  <span className="crop-handle-dot" />
                </button>
              ))}
            </div>

            {activeCorner !== null && (
              <div
                className={`loupe-wrapper ${
                  quad[activeCorner].x < 0.5 && quad[activeCorner].y < 0.5
                    ? 'right'
                    : ''
                }`}
                aria-hidden="true"
              >
                <canvas ref={loupeCanvasRef} width={116} height={116} />
              </div>
            )}
          </div>
        ) : (
          <div className="enhance-stage-inner">
            {processing && (
              <div className="processing-pill">
                <span className="spinner" />
                Đang xử lý ảnh...
              </div>
            )}
            {previewUrl && (
              <img
                src={previewUrl}
                alt="Bản xem trước sau khi quét"
                className="enhance-preview-img"
              />
            )}
          </div>
        )}
      </div>

      <footer className="editor-toolbar">
        {step === 'crop' ? (
          <div className="crop-actions-row">
            <button type="button" className="tool-chip" onClick={handleAutoDetect}>
              <Wand2 size={17} />
              <span>Tự động</span>
            </button>
            <button
              type="button"
              className="tool-chip"
              onClick={() => setQuad(FULL_QUAD)}
            >
              <Maximize2 size={17} />
              <span>Toàn ảnh</span>
            </button>
            <button
              type="button"
              className="tool-chip"
              onClick={() =>
                setRotation((r) => ((r + 90) % 360) as RotationDegrees)
              }
            >
              <RotateCw size={17} />
              <span>Xoay ({rotation}°)</span>
            </button>
          </div>
        ) : (
          <div className="enhance-toolbar-content">
            <div className="filter-strip" role="radiogroup" aria-label="Bộ lọc tài liệu">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`filter-pill ${filter === f.id ? 'active' : ''}`}
                  onClick={() => setFilter(f.id)}
                >
                  <Sparkles size={14} />
                  <span>{f.label}</span>
                </button>
              ))}
            </div>
            <div className="enhance-sub-actions">
              <button
                type="button"
                className="tool-chip"
                onClick={() => setStep('crop')}
              >
                <Crop size={16} />
                <span>Chỉnh lại góc</span>
              </button>
              <button
                type="button"
                className="tool-chip"
                onClick={() =>
                  setRotation((r) => ((r + 90) % 360) as RotationDegrees)
                }
              >
                <RotateCw size={16} />
                <span>Xoay 90°</span>
              </button>
            </div>
          </div>
        )}
      </footer>
    </div>
  )
}
