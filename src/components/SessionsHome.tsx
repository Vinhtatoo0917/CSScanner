import { useMemo, useRef, useState } from 'react'
import {
  Camera,
  Download,
  FileText,
  FolderOpen,
  ImagePlus,
  Pencil,
  RefreshCw,
  ScanLine,
  Smartphone,
  Trash2,
} from 'lucide-react'
import {
  DOCUMENT_CATEGORIES,
  type DocumentCategory,
  type ScanSession,
} from '../types'
import type { AiModelName, AiStatus } from '../utils/aiDetector'
import type { OpenCvStatus } from '../utils/opencvEngine'

interface SessionsHomeProps {
  sessions: ScanSession[]
  aiStatus: AiStatus
  aiModel: AiModelName
  openCvStatus: OpenCvStatus
  showInstallBtn: boolean
  onTriggerInstall: () => void
  onHardReload: () => void
  onStartNewScan: (category: DocumentCategory) => void
  onPickFilesNewSession: (files: FileList, category: DocumentCategory) => void
  onOpenSession: (sessionId: string) => void
  onRenameSession: (sessionId: string, newName: string) => void
  onDeleteSession: (sessionId: string) => void
}

const CATEGORY_MAP: Record<DocumentCategory, string> = Object.fromEntries(
  DOCUMENT_CATEGORIES.map((c) => [c.id, c.label])
) as Record<DocumentCategory, string>

function formatShortDate(ts: number): string {
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ts))
}

export function SessionsHome({
  sessions,
  aiStatus,
  aiModel,
  openCvStatus,
  showInstallBtn,
  onTriggerInstall,
  onHardReload,
  onStartNewScan,
  onPickFilesNewSession,
  onOpenSession,
  onRenameSession,
  onDeleteSession,
}: SessionsHomeProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [activeCategory, setActiveCategory] = useState<'all' | DocumentCategory>('all')

  const filteredSessions = useMemo(() => {
    const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)
    if (activeCategory === 'all') return sorted
    return sorted.filter((s) => s.category === activeCategory)
  }, [sessions, activeCategory])

  const defaultNewCategory: DocumentCategory =
    activeCategory === 'all' ? 'giay-to' : activeCategory

  const handleQuickRename = (session: ScanSession, e: React.MouseEvent) => {
    e.stopPropagation()
    const next = window.prompt('Đổi tên file PDF:', session.name)
    if (next !== null && next.trim()) {
      onRenameSession(session.id, next.trim())
    }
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
                  title="AI nhận diện 4 góc giấy A4"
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
              <span className="brand-sub">Lưu cục bộ trên máy • Không lên server</span>
            </div>
          </div>

          <div className="header-right-actions">
            <button
              type="button"
              className="icon-btn ghost"
              onClick={onHardReload}
              title="Tải lại trang & cập nhật bản mới"
              aria-label="Tải lại trang"
            >
              <RefreshCw size={18} />
            </button>
            {showInstallBtn && (
              <button
                type="button"
                className="install-pill-btn"
                onClick={onTriggerInstall}
                title="Đưa ứng dụng ra màn hình chính"
              >
                <Smartphone size={15} />
                <span>Cài app</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="workspace-main">
        {sessions.length === 0 ? (
          <section className="empty-hero">
            <div className="hero-visual" aria-hidden="true">
              <div className="hero-icon-ring">
                <ScanLine size={38} />
              </div>
            </div>

            <h2>Quét tài liệu &amp; xuất PDF nhanh</h2>
            <p className="hero-desc">
              Tự động cắt giấy A4 bằng AI, làm nét Magic rõ chữ &amp; dấu mộc, phân loại
              phiên scan cục bộ ngay trên điện thoại.
            </p>

            <div className="hero-cta-group">
              <button
                type="button"
                className="btn primary lg"
                onClick={() => onStartNewScan('giay-to')}
              >
                <Camera size={21} />
                Quét tài liệu mới
              </button>
              <button
                type="button"
                className="btn secondary lg"
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus size={20} />
                Chọn ảnh từ thư viện
              </button>
              {showInstallBtn && (
                <button
                  type="button"
                  className="btn outline lg"
                  onClick={onTriggerInstall}
                >
                  <Download size={19} />
                  Đưa ra màn hình chính
                </button>
              )}
            </div>
          </section>
        ) : (
          <section className="sessions-section">
            <div className="category-tabs" role="tablist" aria-label="Phân loại giấy tờ">
              <button
                type="button"
                role="tab"
                aria-selected={activeCategory === 'all'}
                className={`category-chip ${activeCategory === 'all' ? 'active' : ''}`}
                onClick={() => setActiveCategory('all')}
              >
                Tất cả ({sessions.length})
              </button>
              {DOCUMENT_CATEGORIES.map((cat) => {
                const count = sessions.filter((s) => s.category === cat.id).length
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={activeCategory === cat.id}
                    className={`category-chip ${activeCategory === cat.id ? 'active' : ''}`}
                    onClick={() => setActiveCategory(cat.id)}
                  >
                    {cat.label}
                    {count > 0 ? ` (${count})` : ''}
                  </button>
                )
              })}
            </div>

            {filteredSessions.length === 0 ? (
              <div className="empty-category-box">
                <FolderOpen size={34} />
                <p>Chưa có phiên scan nào trong mục này</p>
                <button
                  type="button"
                  className="btn primary sm"
                  onClick={() => onStartNewScan(defaultNewCategory)}
                >
                  <Camera size={16} />
                  Quét vào mục {CATEGORY_MAP[defaultNewCategory]}
                </button>
              </div>
            ) : (
              <div className="sessions-list">
                {filteredSessions.map((session) => {
                  const cover = session.pages[0]?.processedUrl
                  return (
                    <article
                      key={session.id}
                      className="session-card"
                      onClick={() => onOpenSession(session.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          onOpenSession(session.id)
                        }
                      }}
                    >
                      <div className="session-thumb">
                        {cover ? (
                          <img src={cover} alt={session.name} loading="lazy" />
                        ) : (
                          <FileText size={26} />
                        )}
                      </div>

                      <div className="session-info">
                        <h3 className="session-title">{session.name}.pdf</h3>
                        <div className="session-meta">
                          <span className="session-cat-tag">
                            {CATEGORY_MAP[session.category]}
                          </span>
                          <span>{session.pages.length} trang</span>
                          <span>• {formatShortDate(session.updatedAt)}</span>
                        </div>
                      </div>

                      <div className="session-actions">
                        <button
                          type="button"
                          className="icon-btn ghost"
                          onClick={(e) => handleQuickRename(session, e)}
                          title="Đổi tên file"
                          aria-label="Đổi tên file"
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn ghost danger"
                          onClick={(e) => {
                            e.stopPropagation()
                            onDeleteSession(session.id)
                          }}
                          title="Xóa phiên scan"
                          aria-label="Xóa phiên scan"
                        >
                          <Trash2 size={17} />
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        )}
      </main>

      {sessions.length > 0 && (
        <footer className="export-dock">
          <div className="export-dock-inner">
            <button
              type="button"
              className="btn secondary home-dock-gallery"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus size={19} />
              <span>Từ thư viện</span>
            </button>

            <button
              type="button"
              className="btn primary home-dock-scan"
              onClick={() => onStartNewScan(defaultNewCategory)}
            >
              <Camera size={20} />
              <span>Quét tài liệu mới</span>
            </button>
          </div>
        </footer>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onPickFilesNewSession(e.target.files, defaultNewCategory)
          }
          e.target.value = ''
        }}
      />
    </div>
  )
}
