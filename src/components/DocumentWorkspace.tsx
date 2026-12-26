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
  magic: 'Magic Color',
  bw: 'Đen trắng',
  grayscale: 'Thang xám',
  original: 'Ảnh gốc',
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
  const [lightboxPage, setLightboxPage] = useState<ScannedPage | null>(null)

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
                      ? 'Đang tải AI...'
                      : openCvStatus === 'ready'
                        ? 'OpenCV'
                        : 'Chế độ nhẹ'}
                </span>
              </div>
              <span>Quét tài liệu &amp; Xuất PDF • {__BUILD_TIME__}</span>
            </div>
          </div>

          {pages.length > 0 && (
            <div className="header-doc-meta">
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
              <button
                type="button"
                className="icon-btn ghost danger"
                onClick={onClearAll}
                title="Xóa tất cả trang"
                aria-label="Xóa tất cả trang"
              >
                <Trash2 size={18} />
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="workspace-main">
        {pages.length === 0 ? (
          <section className="empty-hero">
            <div className="hero-badge">
              <ScanLine size={15} />
              <span>100% xử lý trên trình duyệt • Bảo mật tuyệt đối</span>
            </div>
            <h2>Biến ảnh chụp thành file PDF sắc nét chỉ trong vài giây</h2>
            <p className="hero-desc">
              Chụp tài liệu bằng camera điện thoại hoặc chọn ảnh có sẵn, kéo 4 góc để căn
              thẳng, lọc nền trắng sạch như máy scan rồi gửi thẳng PDF sang Zalo, Gmail,
              Messenger hoặc tải về máy.
            </p>

            <div className="hero-cta-group">
              <button type="button" className="btn primary lg" onClick={onOpenCamera}>
                <Camera size={20} />
                Mở Camera quét ngay
              </button>
              <button
                type="button"
                className="btn secondary lg"
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus size={20} />
                Chọn ảnh từ thiết bị
              </button>
            </div>

            <div className="feature-steps">
              <div className="step-card">
                <span className="step-num">1</span>
                <h3>Chụp hoặc tải ảnh</h3>
                <p>Hỗ trợ camera sau sắc nét hoặc chọn nhiều ảnh tài liệu cùng lúc.</p>
              </div>
              <div className="step-card">
                <span className="step-num">2</span>
                <h3>Căn 4 góc &amp; làm nét</h3>
                <p>Tự động căn thẳng phối cảnh, khử bóng mờ với bộ lọc Magic Color &amp; Đen trắng.</p>
              </div>
              <div className="step-card">
                <span className="step-num">3</span>
                <h3>Xuất &amp; gửi file PDF</h3>
                <p>Ghép nhiều trang thành 1 file PDF khổ A4 và chia sẻ ngay sang ứng dụng khác.</p>
              </div>
            </div>
          </section>
        ) : (
          <section className="pages-section">
            <div className="pages-section-header">
              <div className="pages-count">
                <strong>{pages.length} trang</strong>
                <span>đã sẵn sàng xuất PDF</span>
              </div>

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

            <div className="pages-grid">
              {pages.map((page, index) => (
                <article key={page.id} className="page-card">
                  <div
                    className="page-thumb-wrap"
                    onClick={() => setLightboxPage(page)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setLightboxPage(page)
                      }
                    }}
                    aria-label={`Xem phóng to trang ${index + 1}`}
                  >
                    <span className="page-index-badge">Trang {index + 1}</span>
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
                      className="card-action-btn"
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
                    >
                      <RotateCw size={15} />
                    </button>
                    <button
                      type="button"
                      className="card-action-btn"
                      onClick={() => onMovePage(index, -1)}
                      disabled={index === 0}
                      title="Chuyển lên trước"
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      className="card-action-btn"
                      onClick={() => onMovePage(index, 1)}
                      disabled={index === pages.length - 1}
                      title="Chuyển ra sau"
                    >
                      <ChevronRight size={16} />
                    </button>
                    <button
                      type="button"
                      className="card-action-btn danger"
                      onClick={() => onDeletePage(page.id)}
                      title="Xóa trang này"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </article>
              ))}

              <button
                type="button"
                className="add-page-card"
                onClick={onOpenCamera}
              >
                <Camera size={28} />
                <span>Quét thêm trang</span>
              </button>
            </div>
          </section>
        )}
      </main>

      {pages.length > 0 && (
        <footer className="export-dock">
          <div className="export-dock-inner">
            <div className="dock-left-actions">
              <button
                type="button"
                className="btn secondary"
                onClick={onOpenCamera}
                disabled={isExporting}
              >
                <Camera size={18} />
                <span className="hide-xs">Quét thêm</span>
              </button>
              <button
                type="button"
                className="btn secondary"
                onClick={() => fileInputRef.current?.click()}
                disabled={isExporting}
              >
                <ImagePlus size={18} />
                <span className="hide-xs">Thêm ảnh</span>
              </button>
            </div>

            <div className="dock-right-actions">
              <button
                type="button"
                className="btn outline"
                onClick={onDownloadPdf}
                disabled={isExporting}
              >
                <Download size={18} />
                <span>Tải PDF</span>
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={onSharePdf}
                disabled={isExporting}
              >
                <Share2 size={18} />
                <span>
                  {isExporting
                    ? 'Đang tạo PDF...'
                    : canNativeShare
                      ? 'Gửi sang app khác'
                      : 'Xuất & Chia sẻ PDF'}
                </span>
              </button>
            </div>
          </div>
        </footer>
      )}

      {lightboxPage && (
        <div
          className="lightbox-backdrop"
          onClick={() => setLightboxPage(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="lightbox-content" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="icon-btn dark lightbox-close"
              onClick={() => setLightboxPage(null)}
              aria-label="Đóng xem trước"
            >
              <X size={20} />
            </button>
            <img src={lightboxPage.processedUrl} alt="Xem trước trang tài liệu" />
            <div className="lightbox-actions">
              <button
                type="button"
                className="btn primary sm"
                onClick={() => {
                  const target = lightboxPage
                  setLightboxPage(null)
                  onEditPage(target)
                }}
              >
                <SlidersHorizontal size={16} />
                Chỉnh lại 4 góc &amp; bộ lọc
              </button>
            </div>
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
