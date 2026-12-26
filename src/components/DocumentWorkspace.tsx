import { useRef, useState } from 'react'
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  ImagePlus,
  RotateCw,
  ScanLine,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import type { PageSizeOption, ScannedPage } from '../types'
import type { AiModelName, AiStatus } from '../utils/aiDetector'
import type { OpenCvStatus } from '../utils/opencvEngine'

interface DocumentWorkspaceProps {
  pages: ScannedPage[]
  docName: string
  pageSize: PageSizeOption
  isExporting: boolean
  canNativeShare: boolean
  aiStatus: AiStatus
  aiModel: AiModelName
  openCvStatus: OpenCvStatus
  onChangeDocName: (name: string) => void
  onChangePageSize: (size: PageSizeOption) => void
  onOpenCamera: () => void
  onPickFiles: (files: FileList) => void
  onEditPage: (page: ScannedPage) => void
  onQuickRotatePage: (pageId: string) => void
  onMovePage: (index: number, direction: -1 | 1) => void
  onDeletePage: (pageId: string) => void
  onClearAll: () => void
  onSharePdf: () => void
  onDownloadPdf: () => void
}

const FILTER_LABELS: Record<ScannedPage['filter'], string> = {
  magic: 'Magic',
  bw: 'Đen trắng',
  grayscale: 'Xám',
  original: 'Gốc',
}

export function DocumentWorkspace({
  pages,
  docName,
  pageSize,
  isExporting,
  canNativeShare,
  aiStatus,
  aiModel,
  openCvStatus,
  onChangeDocName,
  onChangePageSize,
  onOpenCamera,
  onPickFiles,
  onEditPage,
  onQuickRotatePage,
  onMovePage,
  onDeletePage,
  onClearAll,
  onSharePdf,
  onDownloadPdf,
}: DocumentWorkspaceProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const touchStartXRef = useRef<number | null>(null)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)

  const lightboxPage =
    lightboxIndex !== null && lightboxIndex >= 0 && lightboxIndex < pages.length
      ? pages[lightboxIndex]
      : null

  const goLightbox = (delta: -1 | 1) => {
    setLightboxIndex((cur) => {
      if (cur === null) return null
      const next = cur + delta
      if (next < 0 || next >= pages.length) return cur
      return next
    })
  }

  return (
    <div className="workspace-shell">
      <header className="app-header">
        <div className="header-inner">
          <div className="brand">
            <div className="brand-logo" aria-hidden="true">
              CS
            </div>
            <div className="brand-text">
              <div className="brand-title-row">
                <h1>CSScanner</h1>
                <span
                  className="version-badge"
                  title={`Cập nhật lúc ${__BUILD_TIME__}`}
                >
                  v{__APP_VERSION__}
                </span>
                <span
                  className={`ai-badge ${aiStatus}`}
                  title="Mô hình AI DocAligner nhận diện 4 góc tài liệu"
                >
                  {aiStatus === 'ready'
                    ? aiModel === 'fastvit'
                      ? 'AI FastViT'
                      : 'AI LCNet'
                    : aiStatus === 'loading'
                      ? 'Tải AI...'
                      : openCvStatus === 'ready'
                        ? 'OpenCV'
                        : 'Nhẹ'}
                </span>
              </div>
              <span className="brand-sub">Quét tài liệu A4 &amp; Xuất PDF</span>
            </div>
          </div>

          {pages.length > 0 && (
            <button
              type="button"
              className="icon-btn ghost danger"
              onClick={onClearAll}
              title="Xóa tất cả trang"
              aria-label="Xóa tất cả trang"
            >
              <Trash2 size={19} />
            </button>
          )}
        </div>
      </header>

      <main className="workspace-main">
        {pages.length === 0 ? (
          <section className="empty-hero">
            <div className="hero-visual" aria-hidden="true">
              <div className="hero-icon-ring">
                <ScanLine size={38} />
              </div>
            </div>

            <h2>Quét tài liệu &amp; xuất PDF nhanh</h2>
            <p className="hero-desc">
              AI tự động bắt 4 góc giấy A4, làm nét rõ chữ, giữ chuẩn màu dấu mộc và
              gửi thẳng PDF sang Zalo, Gmail, Messenger.
            </p>

            <div className="hero-cta-group">
              <button type="button" className="btn primary lg" onClick={onOpenCamera}>
                <Camera size={21} />
                Mở Camera quét ngay
              </button>
              <button
                type="button"
                className="btn secondary lg"
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus size={20} />
                Chọn ảnh từ thư viện
              </button>
            </div>

            <div className="mobile-highlights">
              <div className="highlight-pill">
                <ScanLine size={15} />
                <span>Tự cắt A4</span>
              </div>
              <div className="highlight-pill">
                <Sparkles size={15} />
                <span>Rõ chữ &amp; mộc</span>
              </div>
              <div className="highlight-pill">
                <Share2 size={15} />
                <span>Gửi PDF 1 chạm</span>
              </div>
            </div>
          </section>
        ) : (
          <section className="pages-section">
            <div className="doc-settings-bar">
              <div className="doc-name-field">
                <FileText size={16} className="doc-name-icon" />
                <input
                  type="text"
                  value={docName}
                  onChange={(e) => onChangeDocName(e.target.value)}
                  placeholder="Tên file PDF..."
                  aria-label="Tên file PDF"
                />
                <span className="pdf-ext">.pdf</span>
              </div>

              <div className="doc-settings-row">
                <span className="pages-count-pill">
                  <strong>{pages.length}</strong> trang
                </span>
                <div className="page-size-toggle" role="group" aria-label="Khổ giấy PDF">
                  <button
                    type="button"
                    className={pageSize === 'a4' ? 'active' : ''}
                    onClick={() => onChangePageSize('a4')}
                  >
                    Khổ A4
                  </button>
                  <button
                    type="button"
                    className={pageSize === 'fit' ? 'active' : ''}
                    onClick={() => onChangePageSize('fit')}
                  >
                    Vừa ảnh
                  </button>
                </div>
              </div>
            </div>

            <div className="pages-grid">
              {pages.map((page, index) => (
                <article key={page.id} className="page-card">
                  <div
                    className="page-thumb-wrap"
                    onClick={() => setLightboxIndex(index)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setLightboxIndex(index)
                      }
                    }}
                    aria-label={`Xem phóng to trang ${index + 1}`}
                  >
                    <span className="page-index-badge">{index + 1}</span>
                    <span className="page-filter-badge">
                      {FILTER_LABELS[page.filter]}
                    </span>
                    <img
                      src={page.processedUrl}
                      alt={`Trang ${index + 1}`}
                      className="page-thumb"
                    />
                  </div>

                  <div className="page-card-actions">
                    <button
                      type="button"
                      className="card-action-btn primary-tint"
                      onClick={() => onEditPage(page)}
                      title="Chỉnh 4 góc & bộ lọc"
                    >
                      <SlidersHorizontal size={15} />
                      <span>Sửa</span>
                    </button>
                    <button
                      type="button"
                      className="card-action-btn"
                      onClick={() => onQuickRotatePage(page.id)}
                      title="Xoay 90 độ"
                      aria-label="Xoay 90 độ"
                    >
                      <RotateCw size={15} />
                    </button>
                    <button
                      type="button"
                      className="card-action-btn danger"
                      onClick={() => onDeletePage(page.id)}
                      title="Xóa trang này"
                      aria-label="Xóa trang"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>

                  {pages.length > 1 && (
                    <div className="page-reorder-row">
                      <button
                        type="button"
                        className="reorder-btn"
                        onClick={() => onMovePage(index, -1)}
                        disabled={index === 0}
                        aria-label="Chuyển lên trước"
                      >
                        <ChevronLeft size={15} />
                        <span>Trước</span>
                      </button>
                      <button
                        type="button"
                        className="reorder-btn"
                        onClick={() => onMovePage(index, 1)}
                        disabled={index === pages.length - 1}
                        aria-label="Chuyển ra sau"
                      >
                        <span>Sau</span>
                        <ChevronRight size={15} />
                      </button>
                    </div>
                  )}
                </article>
              ))}

              <button
                type="button"
                className="add-page-card"
                onClick={onOpenCamera}
              >
                <div className="add-page-icon">
                  <Camera size={24} />
                </div>
                <span>Quét thêm trang</span>
              </button>
            </div>
          </section>
        )}
      </main>

      {pages.length > 0 && (
        <footer className="export-dock">
          <div className="export-dock-inner">
            <div className="dock-quick-icons">
              <button
                type="button"
                className="dock-icon-btn"
                onClick={onOpenCamera}
                disabled={isExporting}
                aria-label="Quét thêm trang"
              >
                <Camera size={20} />
                <span>Quét</span>
              </button>
              <button
                type="button"
                className="dock-icon-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={isExporting}
                aria-label="Thêm ảnh từ thư viện"
              >
                <ImagePlus size={20} />
                <span>Ảnh</span>
              </button>
              <button
                type="button"
                className="dock-icon-btn"
                onClick={onDownloadPdf}
                disabled={isExporting}
                aria-label="Tải xuống PDF"
              >
                <Download size={20} />
                <span>Tải về</span>
              </button>
            </div>

            <button
              type="button"
              className="btn primary dock-share-cta"
              onClick={onSharePdf}
              disabled={isExporting}
            >
              <Share2 size={18} />
              <span>
                {isExporting
                  ? 'Đang tạo PDF...'
                  : canNativeShare
                    ? 'Gửi PDF'
                    : 'Xuất PDF'}
              </span>
            </button>
          </div>
        </footer>
      )}

      {lightboxPage && lightboxIndex !== null && (
        <div
          className="lightbox-backdrop"
          onClick={() => setLightboxIndex(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="lightbox-shell" onClick={(e) => e.stopPropagation()}>
            <header className="lightbox-topbar">
              <span className="lightbox-counter">
                Trang {lightboxIndex + 1} / {pages.length}
              </span>
              <button
                type="button"
                className="icon-btn dark"
                onClick={() => setLightboxIndex(null)}
                aria-label="Đóng xem trước"
              >
                <X size={21} />
              </button>
            </header>

            <div
              className="lightbox-stage"
              onTouchStart={(e) => {
                touchStartXRef.current = e.touches[0]?.clientX ?? null
              }}
              onTouchEnd={(e) => {
                const startX = touchStartXRef.current
                touchStartXRef.current = null
                if (startX === null) return
                const endX = e.changedTouches[0]?.clientX ?? startX
                const dx = endX - startX
                if (dx > 48) goLightbox(-1)
                else if (dx < -48) goLightbox(1)
              }}
            >
              {pages.length > 1 && lightboxIndex > 0 && (
                <button
                  type="button"
                  className="lightbox-nav prev"
                  onClick={() => goLightbox(-1)}
                  aria-label="Trang trước"
                >
                  <ChevronLeft size={24} />
                </button>
              )}
              <img src={lightboxPage.processedUrl} alt="Xem trước trang tài liệu" />
              {pages.length > 1 && lightboxIndex < pages.length - 1 && (
                <button
                  type="button"
                  className="lightbox-nav next"
                  onClick={() => goLightbox(1)}
                  aria-label="Trang sau"
                >
                  <ChevronRight size={24} />
                </button>
              )}
            </div>

            <footer className="lightbox-bottombar">
              <button
                type="button"
                className="tool-chip"
                onClick={() => onQuickRotatePage(lightboxPage.id)}
              >
                <RotateCw size={16} />
                <span>Xoay</span>
              </button>
              <button
                type="button"
                className="btn primary sm"
                onClick={() => {
                  const target = lightboxPage
                  setLightboxIndex(null)
                  onEditPage(target)
                }}
              >
                <SlidersHorizontal size={16} />
                <span>Chỉnh 4 góc &amp; lọc</span>
              </button>
              <button
                type="button"
                className="tool-chip danger-chip"
                onClick={() => {
                  const id = lightboxPage.id
                  setLightboxIndex(null)
                  onDeletePage(id)
                }}
              >
                <Trash2 size={16} />
                <span>Xóa</span>
              </button>
            </footer>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onPickFiles(e.target.files)
          }
          e.target.value = ''
        }}
      />
    </div>
  )
}
